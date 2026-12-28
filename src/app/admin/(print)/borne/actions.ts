"use server";

import { authorize } from "@/lib/admin";
import { readConfig } from "@/lib/config";
import { createKioskCart, simulateKioskOrder } from "@/lib/kiosk";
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
    // Borne en simulation (Configuration) : rien n'est transmis à la caisse.
    if ((await readConfig()).printing.kioskSimulate) return await simulateKioskOrder(input);
    return { ...(await createKioskCart(input)), simulated: false as const, ticket: null };
  } catch (e) {
    return { ok: false as const, message: (e as Error).message || "Commande impossible." };
  }
}
