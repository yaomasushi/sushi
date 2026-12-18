import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { clientIpFrom } from "@/lib/http";
import { localDate } from "@/lib/time";

/**
 * Statistiques de visite sans cookie ni service extérieur.
 * Un visiteur = empreinte du jour (IP + navigateur + date + secret) : impossible de suivre
 * quelqu'un d'un jour à l'autre, aucune donnée personnelle conservée.
 */
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse|monitor|curl|wget|python|node-fetch|vercel/i;

function sourceOf(referrer: string, host: string): string {
  if (!referrer) return "Direct";
  try {
    const h = new URL(referrer).hostname.replace(/^www\./, "");
    if (!h || h === host.replace(/^www\./, "")) return "";
    if (/google\./.test(h)) return "Google";
    if (/facebook\.|fb\./.test(h)) return "Facebook";
    if (/instagram\./.test(h)) return "Instagram";
    if (/bing\./.test(h)) return "Bing";
    return h.slice(0, 60);
  } catch {
    return "Direct";
  }
}

export async function POST(req: Request) {
  const ua = req.headers.get("user-agent") ?? "";
  if (!ua || BOT.test(ua)) return new Response(null, { status: 204 });
  let body: { p?: unknown; r?: unknown } = {};
  try { body = JSON.parse(await req.text()); } catch { return new Response(null, { status: 204 }); }
  const path = typeof body.p === "string" ? body.p.split("?")[0]!.slice(0, 120) : "";
  if (!path.startsWith("/") || path.startsWith("/admin") || path.startsWith("/api")) return new Response(null, { status: 204 });
  // Suivi de commande : chemin anonymisé (le jeton ne doit pas apparaître).
  const page = path.startsWith("/commande/") ? "/commande/…" : path;

  const date = localDate(new Date());
  const secret = process.env.APP_ENCRYPTION_KEY ?? "stats";
  const hash = createHash("sha256").update(`${secret}|${date}|${clientIpFrom(req)}|${ua}`).digest("hex").slice(0, 20);
  const host = new URL(req.url).hostname;
  try {
    const fresh = await db.$executeRaw`INSERT INTO "StatVisitor" ("date", "hash") VALUES (${date}, ${hash}) ON CONFLICT DO NOTHING`;
    await db.$executeRaw`INSERT INTO "StatPage" ("date", "path", "views") VALUES (${date}, ${page}, 1)
      ON CONFLICT ("date", "path") DO UPDATE SET "views" = "StatPage"."views" + 1`;
    const source = fresh ? sourceOf(typeof body.r === "string" ? body.r : "", host) : "";
    if (source) {
      await db.$executeRaw`INSERT INTO "StatSource" ("date", "source", "visits") VALUES (${date}, ${source}, 1)
        ON CONFLICT ("date", "source") DO UPDATE SET "visits" = "StatSource"."visits" + 1`;
    }
  } catch (e) {
    console.error("[stats]", e);
  }
  return new Response(null, { status: 204 });
}
