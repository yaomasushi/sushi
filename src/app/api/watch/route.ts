import { autoCompleteOrders } from "@/lib/orders/manage";
import { rateLimit } from "@/lib/rate-limit";
import { runWatch } from "@/lib/watch";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Surveillance appelée toutes les 10 min (GitHub Actions, voir .github/workflows/surveillance.yml).
 * Sans secret : ne renvoie aucune donnée et ne tourne qu'une fois par minute au plus.
 */
export async function GET() {
  if (!(await rateLimit("watch", 1, 55))) return Response.json({ ok: true, skipped: true }, { headers: { "Cache-Control": "no-store" } });
  await autoCompleteOrders().catch((e) => console.error("[surveillance] terminer", e));
  await runWatch().catch((e) => console.error("[surveillance]", e));
  return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
