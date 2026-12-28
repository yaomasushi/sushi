import { z } from "zod";
import { db, type Tx } from "./db";
import { previewSale } from "./pos";
import { kioskTicket, type Ticket } from "./print/ticket";
import { addDays, localDate, zonedTime } from "./time";

/**
 * Borne de commande : le client compose sa commande et reçoit un numéro ; il paie au comptoir.
 * La borne n'encaisse rien et n'envoie rien en cuisine : la caisse reprend le panier et
 * l'encaisse comme une vente normale (ticket chaîné, cuisine, fidélité).
 */

export const KioskInput = z.object({
  restaurantId: z.string().min(1).max(40),
  mode: z.enum(["DINE_IN", "PICKUP"]),
  lines: z
    .array(z.object({
      productId: z.string().min(1).max(40),
      variantId: z.string().max(40).nullish(),
      optionIds: z.array(z.string().max(40)).max(20).optional(),
      quantity: z.number().int().min(1).max(50),
    }))
    .min(1, "Le panier est vide.")
    .max(60),
  extrasDeclined: z.boolean().default(false),
});
export type KioskInput = z.infer<typeof KioskInput>;

export type KioskLine = KioskInput["lines"][number];

/** Un panier de borne reste à encaisser pendant 3 heures, puis il disparaît de la caisse. */
const OPEN_HOURS = 3;

async function nextNumber(tx: Tx, restaurantId: string, date: string): Promise<number> {
  const rows = await tx.$queryRaw<{ value: number }[]>`
    INSERT INTO "Counter" ("key", "value") VALUES (${`kiosk:${restaurantId}:${date}`}, 1)
    ON CONFLICT ("key") DO UPDATE SET "value" = "Counter"."value" + 1 RETURNING "value"`;
  return rows[0]!.value;
}

/** Enregistre la commande de la borne (prix vérifiés par le même moteur que la caisse). */
export async function createKioskCart(raw: unknown, now = new Date()):
  Promise<{ ok: true; id: string; number: number; totalCents: number } | { ok: false; message: string }> {
  const parsed = KioskInput.safeParse(raw);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Commande incomplète." };
  const input = parsed.data;
  const restaurant = await db.restaurant.findUnique({ where: { id: input.restaurantId }, select: { id: true, timezone: true, archivedAt: true, dineInEnabled: true, pickupEnabled: true } });
  if (!restaurant || restaurant.archivedAt) return { ok: false, message: "Restaurant introuvable." };
  if (input.mode === "DINE_IN" ? !restaurant.dineInEnabled : !restaurant.pickupEnabled) return { ok: false, message: "Ce mode n'est pas proposé." };
  const priced = await previewSale({ restaurantId: input.restaurantId, mode: input.mode, lines: input.lines }, now);
  if (!priced.ok) return { ok: false, message: priced.message };
  const cart = await db.$transaction(async (tx) => {
    const number = await nextNumber(tx, restaurant.id, localDate(now, restaurant.timezone));
    return tx.kioskCart.create({
      data: {
        restaurantId: restaurant.id, number, mode: input.mode, totalCents: priced.totalCents, extrasDeclined: input.extrasDeclined,
        lines: input.lines.map((l) => ({ productId: l.productId, variantId: l.variantId ?? null, optionIds: l.optionIds ?? [], quantity: l.quantity })),
      },
    });
  });
  return { ok: true, id: cart.id, number: cart.number, totalCents: cart.totalCents };
}

/** Paniers de la borne à encaisser (du jour, moins de 3 heures). */
export async function openKioskCarts(restaurantId: string, now = new Date()) {
  const today = localDate(now);
  const carts = await db.kioskCart.findMany({
    where: {
      restaurantId, status: "OPEN",
      createdAt: { gte: new Date(Math.max(zonedTime(today, "00:00").getTime(), now.getTime() - OPEN_HOURS * 3600_000)), lt: zonedTime(addDays(today, 1), "00:00") },
    },
    orderBy: { createdAt: "asc" },
  });
  return carts.map((c) => ({
    id: c.id, number: c.number, mode: c.mode as "DINE_IN" | "PICKUP", totalCents: c.totalCents, extrasDeclined: c.extrasDeclined,
    createdAt: c.createdAt.toISOString(), lines: c.lines as unknown as KioskLine[],
  }));
}

/** Panier encaissé (dans la transaction de la vente) : il quitte la liste « à encaisser ». */
export async function markKioskCartPaid(tx: Tx, cartId: string, restaurantId: string, orderId: string, now: Date): Promise<number | null> {
  const cart = await tx.kioskCart.findFirst({ where: { id: cartId, restaurantId, status: "OPEN" }, select: { id: true, number: true } });
  if (!cart) return null;
  await tx.kioskCart.update({ where: { id: cart.id }, data: { status: "PAID", orderId, closedAt: now } });
  return cart.number;
}

/** Le client est parti sans payer : le panier est retiré (rien n'a été vendu). */
export async function cancelKioskCart(cartId: string, restaurantId: string) {
  const r = await db.kioskCart.updateMany({ where: { id: cartId, restaurantId, status: "OPEN" }, data: { status: "CANCELLED", closedAt: new Date() } });
  return r.count > 0;
}

/**
 * Simulation (borne en essai) : mêmes contrôles et mêmes prix qu'une vraie commande, ticket construit,
 * mais rien n'est enregistré : aucun numéro consommé, rien n'apparaît en caisse.
 */
export async function simulateKioskOrder(raw: unknown, now = new Date()):
  Promise<{ ok: true; simulated: true; number: null; totalCents: number; ticket: Ticket } | { ok: false; message: string }> {
  const parsed = KioskInput.safeParse(raw);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Commande incomplète." };
  const input = parsed.data;
  const restaurant = await db.restaurant.findUnique({ where: { id: input.restaurantId }, select: { name: true, archivedAt: true, dineInEnabled: true, pickupEnabled: true } });
  if (!restaurant || restaurant.archivedAt) return { ok: false, message: "Restaurant introuvable." };
  if (input.mode === "DINE_IN" ? !restaurant.dineInEnabled : !restaurant.pickupEnabled) return { ok: false, message: "Ce mode n'est pas proposé." };
  const priced = await previewSale({ restaurantId: input.restaurantId, mode: input.mode, lines: input.lines }, now);
  if (!priced.ok) return { ok: false, message: priced.message };
  const ticket = kioskTicket({
    restaurant: restaurant.name, number: null, mode: input.mode, at: now, simulated: true,
    lines: priced.lines, extrasDiscountCents: priced.extrasDiscountCents, totalCents: priced.totalCents,
  });
  return { ok: true, simulated: true, number: null, totalCents: priced.totalCents, ticket };
}
