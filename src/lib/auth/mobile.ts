import { randomToken, sha256 } from "../crypto";
import { db } from "../db";
import { clientIpFrom, json } from "../http";
import { can, type Actor, type Permission, type Role } from "../permissions";
import type { StaffContext } from "./session";

/**
 * Application mobile du restaurant : jeton « ysm_… » envoyé dans `Authorization: Bearer`.
 * Il s'appuie sur les sessions du back-office (seule l'empreinte sha256 est stockée) :
 * changer de mot de passe, désactiver le compte ou « Déconnecter » le téléphone le coupe aussitôt.
 */

export const MOBILE_TTL_DAYS = 180;

export async function startMobileSession(userId: string, req: Request, platform: string, deviceName: string): Promise<string> {
  const token = `ysm_${randomToken()}`;
  await db.session.create({
    data: {
      id: sha256(token), userId, expiresAt: new Date(Date.now() + MOBILE_TTL_DAYS * 86400_000),
      ip: clientIpFrom(req), userAgent: deviceName.slice(0, 300), platform: platform.slice(0, 20) || "android", lastSeenAt: new Date(),
    },
  });
  return token;
}

export interface MobileContext extends StaffContext {
  sessionId: string;
}

function bearer(req: Request): string {
  const h = req.headers.get("authorization") ?? "";
  const t = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  return /^ysm_[A-Za-z0-9_-]{20,80}$/.test(t) ? t : "";
}

export async function mobileStaff(req: Request): Promise<MobileContext | null> {
  const token = bearer(req);
  if (!token) return null;
  const s = await db.session.findUnique({ where: { id: sha256(token) } });
  if (!s?.userId || !s.platform || s.pending2fa || s.expiresAt < new Date()) return null;
  const user = await db.user.findUnique({ where: { id: s.userId }, include: { restaurants: { select: { restaurantId: true } } } });
  if (!user || !user.active) return null;
  // « Vu » au plus une fois par minute.
  if (!s.lastSeenAt || Date.now() - s.lastSeenAt.getTime() > 60_000) await db.session.update({ where: { id: s.id }, data: { lastSeenAt: new Date(), ip: clientIpFrom(req) } });
  const actor: Actor = { id: user.id, role: user.role as Role, restaurantIds: user.restaurants.map((r) => r.restaurantId) };
  return {
    sessionId: s.id,
    sessionPending2fa: false,
    user: { id: user.id, email: user.email, name: user.name, role: user.role as Role, totpEnabled: user.totpEnabled },
    actor,
    label: `${user.name} (appli)`,
  };
}

export const unauthorized = () => json({ error: "Session expirée : reconnectez-vous." }, 401);
export const forbidden = () => json({ error: "Vous n'avez pas le droit de faire cela." }, 403);

/** Contexte + droit sur le restaurant, ou la réponse d'erreur à renvoyer. */
export async function mobileAuthorize(req: Request, permission: Permission, restaurantId: string): Promise<MobileContext | Response> {
  const ctx = await mobileStaff(req);
  if (!ctx) return unauthorized();
  if (!restaurantId || !can(ctx.actor, permission, restaurantId)) return forbidden();
  return ctx;
}
