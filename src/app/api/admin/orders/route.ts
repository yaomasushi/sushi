import { getStaff } from "@/lib/auth/session";
import { json } from "@/lib/http";
import { boardOrders } from "@/lib/orders/board";
import { autoCompleteOrders } from "@/lib/orders/manage";
import { can } from "@/lib/permissions";
import { db } from "@/lib/db";
import { inService } from "@/lib/print/jobs";

/** Empreinte des commandes du restaurant : change dès qu'une commande est créée ou modifiée. */
async function stamp(restaurantId: string): Promise<string> {
  const a = await db.order.aggregate({ where: { restaurantId, updatedAt: { gt: new Date(Date.now() - 36 * 3600_000) } }, _max: { updatedAt: true }, _count: true });
  return `${a._count}-${a._max.updatedAt?.getTime() ?? 0}`;
}

/**
 * GET /api/admin/orders?restaurant=<id> — commandes en cours (personnel uniquement).
 * Avec &check=<empreinte> : réponse légère { changed: false, wait } si rien n'a bougé
 * (les écrans interrogent ainsi souvent sans recharger la liste ; wait = secondes avant la prochaine visite).
 */
export async function GET(req: Request) {
  const staff = await getStaff();
  const url = new URL(req.url);
  const restaurantId = url.searchParams.get("restaurant") ?? "";
  if (!staff || staff.sessionPending2fa || !can(staff.actor, "orders.view", restaurantId)) return json({ error: "Non autorisé" }, 401);
  const done = Math.min(240, Number(url.searchParams.get("done") ?? 0) || 0);
  await autoCompleteOrders().catch(() => 0);
  const [s, open] = await Promise.all([stamp(restaurantId), inService(restaurantId)]);
  // Hors service : 10 min, pour que la base de données se mette en veille (elle s'endort après 5 min sans requête).
  const wait = open ? 10 : 600;
  if (url.searchParams.get("check") === s) return json({ changed: false, stamp: s, wait });
  return json({ orders: await boardOrders(restaurantId, { includeDoneMinutes: done }), at: new Date().toISOString(), stamp: s, wait });
}
