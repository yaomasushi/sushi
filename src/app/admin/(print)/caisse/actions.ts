"use server";

import { actorOf, authorize, logAction } from "@/lib/admin";
import { clientIp } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { cancelKioskCart, openKioskCarts } from "@/lib/kiosk";
import { findPosCustomer, posToday, previewSale, queuePrinterJob, RECEIPT_METHODS, sellAtCounter, type PosSaleResult } from "@/lib/pos";

type Result = { ok: true; message: string } | { ok: false; message: string };

/** Encaisser une vente au comptoir. */
export async function posSaleAction(input: { restaurantId: string } & Record<string, unknown>): Promise<PosSaleResult> {
  try {
    const staff = await authorize("pos.sell", String(input.restaurantId));
    return await sellAtCounter(input, actorOf(staff, await clientIp()));
  } catch (e) {
    return { ok: false, message: (e as Error).message || "Vente impossible." };
  }
}

/** Montants exacts du ticket en cours (petits plus offerts, remise). */
export async function posPreviewAction(input: { restaurantId: string } & Record<string, unknown>) {
  await authorize("pos.sell", String(input.restaurantId));
  return previewSale(input);
}

/** Client de la carte de fidélité : n° de carte (scan) ou téléphone. */
export async function posFindCustomerAction(restaurantId: string, query: string) {
  await authorize("pos.sell", restaurantId);
  return findPosCustomer(query);
}

/** Tickets de caisse du jour (réimpression, totaux par règlement). */
export async function posTodayAction(restaurantId: string) {
  await authorize("pos.sell", restaurantId);
  return posToday(restaurantId);
}

async function receiptPrinter(restaurantId: string, printerId: string) {
  return db.printer.findFirst({ where: { id: printerId, restaurantId, active: true, method: { in: [...RECEIPT_METHODS] } } });
}

/** Réimpression du ticket client (mention « DUPLICATA »). */
export async function posReprintAction(orderId: string, printerId: string): Promise<Result> {
  const order = await db.order.findUnique({ where: { id: orderId }, select: { id: true, restaurantId: true, reference: true, source: true } });
  if (!order || order.source !== "POS") return { ok: false, message: "Ticket introuvable." };
  const staff = await authorize("pos.sell", order.restaurantId);
  const printer = await receiptPrinter(order.restaurantId, printerId);
  if (!printer) return { ok: false, message: "Choisissez l'imprimante des tickets (réglages de la caisse)." };
  await db.$transaction((tx) => queuePrinterJob(tx, printer, order.id, "RECEIPT_DUP"));
  await logAction(staff, "pos.reprint", "Order", order.id, order.restaurantId, { reference: order.reference });
  return { ok: true, message: `Duplicata du ticket ${order.reference} envoyé.` };
}

/** Ticket client d'une vente déjà encaissée (le client le demande après coup). */
export async function posReceiptAction(orderId: string, printerId: string): Promise<Result> {
  const order = await db.order.findUnique({ where: { id: orderId }, select: { id: true, restaurantId: true, source: true, printJobs: { where: { kind: { in: ["RECEIPT", "RECEIPT_DUP"] } }, select: { id: true } } } });
  if (!order || order.source !== "POS") return { ok: false, message: "Ticket introuvable." };
  const staff = await authorize("pos.sell", order.restaurantId);
  const printer = await receiptPrinter(order.restaurantId, printerId);
  if (!printer) return { ok: false, message: "Choisissez l'imprimante des tickets (réglages de la caisse)." };
  // Le premier ticket remis est l'original, les suivants sont des duplicatas.
  await db.$transaction((tx) => queuePrinterJob(tx, printer, order.id, order.printJobs.length ? "RECEIPT_DUP" : "RECEIPT"));
  await logAction(staff, "pos.receipt", "Order", order.id, order.restaurantId, {});
  return { ok: true, message: "Ticket envoyé à l'imprimante." };
}

/** Ouverture du tiroir-caisse sans vente (tracée dans le journal). */
export async function posDrawerAction(restaurantId: string, printerId: string, reason: string): Promise<Result> {
  const staff = await authorize("pos.sell", restaurantId);
  if (!reason.trim()) return { ok: false, message: "Indiquez le motif d'ouverture du tiroir." };
  const printer = await receiptPrinter(restaurantId, printerId);
  if (!printer) return { ok: false, message: "Choisissez l'imprimante des tickets (réglages de la caisse)." };
  const anchor = await db.order.findFirst({ where: { restaurantId }, orderBy: { placedAt: "desc" }, select: { id: true } });
  if (!anchor) return { ok: false, message: "Aucune vente enregistrée pour l'instant." };
  await db.$transaction((tx) => queuePrinterJob(tx, printer, anchor.id, "DRAWER"));
  await logAction(staff, "pos.drawer", "Restaurant", restaurantId, restaurantId, { reason: reason.slice(0, 200) });
  return { ok: true, message: "Tiroir ouvert." };
}

/** Commandes de la borne en attente d'encaissement. */
export async function posKioskCartsAction(restaurantId: string) {
  await authorize("pos.sell", restaurantId);
  return openKioskCarts(restaurantId);
}

/** Commande de la borne abandonnée (client parti sans payer). */
export async function posKioskCancelAction(restaurantId: string, cartId: string): Promise<Result> {
  const staff = await authorize("pos.sell", restaurantId);
  if (!(await cancelKioskCart(cartId, restaurantId))) return { ok: false, message: "Commande introuvable ou déjà traitée." };
  await logAction(staff, "pos.kiosk_cancel", "KioskCart", cartId, restaurantId, {});
  return { ok: true, message: "Commande de la borne retirée." };
}
