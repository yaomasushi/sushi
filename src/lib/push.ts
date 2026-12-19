import { createSign } from "node:crypto";
import { db } from "./db";
import { can, type Actor } from "./permissions";

/**
 * Notifications de l'application mobile du restaurant, envoyées par Firebase Cloud Messaging (API v1).
 * Compte de service Firebase dans FCM_SERVICE_ACCOUNT (le fichier JSON téléchargé depuis la console
 * Firebase, tel quel). Sans cette variable, aucune notification n'est envoyée (rien ne casse).
 */

interface ServiceAccount { project_id: string; client_email: string; private_key: string }

function serviceAccount(): ServiceAccount | null {
  const raw = process.env.FCM_SERVICE_ACCOUNT ?? "";
  if (!raw.trim()) return null;
  try {
    const sa = JSON.parse(raw.trim().startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8")) as ServiceAccount;
    return sa.project_id && sa.client_email && sa.private_key ? sa : null;
  } catch {
    return null;
  }
}

export const pushConfigured = () => serviceAccount() !== null;

let cached: { token: string; exp: number } | null = null;

/** Jeton d'accès OAuth du compte de service (JWT signé RS256), gardé ~55 min. */
async function accessToken(sa: ServiceAccount): Promise<string> {
  if (cached && cached.exp > Date.now() + 60_000) return cached.token;
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 })}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(sa.private_key.replace(/\\n/g, "\n")).toString("base64url");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${signature}` }),
  });
  if (!res.ok) throw new Error(`Firebase : authentification refusée (${res.status})`);
  const j = (await res.json()) as { access_token: string; expires_in: number };
  cached = { token: j.access_token, exp: Date.now() + (j.expires_in - 300) * 1000 };
  return j.access_token;
}

export interface PushMessage {
  title: string;
  body: string;
  /** Canal Android : « orders » (sonnerie forte) ou « alerts ». */
  channel: "orders" | "alerts";
  data?: Record<string, string>;
}

/** Envoie à un téléphone. Renvoie false si le jeton n'est plus valable (appli désinstallée). */
async function sendOne(sa: ServiceAccount, token: string, m: PushMessage): Promise<boolean> {
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await accessToken(sa)}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      message: {
        token,
        notification: { title: m.title, body: m.body },
        data: { channel: m.channel, ...(m.data ?? {}) },
        android: { priority: "high", ttl: "3600s", notification: { channel_id: m.channel, sound: "default", default_vibrate_timings: true } },
      },
    }),
  });
  if (res.ok) return true;
  const text = await res.text();
  if (res.status === 404 || res.status === 400 && /UNREGISTERED|INVALID_ARGUMENT.*token/i.test(text)) return false;
  throw new Error(`Firebase : envoi refusé (${res.status}) ${text.slice(0, 200)}`);
}

type Pref = "newOrder" | "alerts";

/** Téléphones connectés à l'application, autorisés à voir les commandes de ce restaurant. */
async function recipients(restaurantId: string, pref: Pref) {
  const sessions = await db.session.findMany({
    where: { platform: { not: "" }, pushToken: { not: "" }, expiresAt: { gt: new Date() }, pending2fa: false, user: { active: true } },
    include: { user: { include: { restaurants: { select: { restaurantId: true } } } } },
  });
  return sessions.filter((s) => {
    const prefs = (s.notifyPrefs ?? {}) as Partial<Record<Pref, boolean>>;
    if (prefs[pref] === false || !s.user) return false;
    const actor: Actor = { id: s.user.id, role: s.user.role, restaurantIds: s.user.restaurants.map((r) => r.restaurantId) };
    return can(actor, "orders.view", restaurantId);
  });
}

/** Notifie tous les téléphones concernés ; les jetons périmés sont oubliés. */
export async function pushToRestaurant(restaurantId: string, pref: Pref, m: PushMessage): Promise<number> {
  const sa = serviceAccount();
  if (!sa) return 0;
  const list = await recipients(restaurantId, pref);
  let sent = 0;
  for (const token of new Set(list.map((s) => s.pushToken))) {
    if (await sendOne(sa, token, m)) sent++;
    else await db.session.updateMany({ where: { pushToken: token }, data: { pushToken: "" } });
  }
  return sent;
}
