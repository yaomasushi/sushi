"use server";

import { authorize } from "@/lib/admin";
import { createKioskCart } from "@/lib/kiosk";
import { previewSale } from "@/lib/pos";

/** Total exact du panier de la borne (condiments offerts compris). */
export async function kioskPreviewAction(input: { restaurantId: string } & Record<string, unknown>) {
  await authorize("pos.sell", String(input.restaurantId));
  return previewSale(input);
}

/** Valide la commande de la borne : le client reçoit son numéro et paie au comptoir. */
export async function kioskSubmitAction(input: { restaurantId: string } & Record<string, unknown>) {
  try {
    await authorize("pos.sell", String(input.restaurantId));
    return await createKioskCart(input);
  } catch (e) {
    return { ok: false as const, message: (e as Error).message || "Commande impossible." };
  }
}
