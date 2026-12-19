"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { ADMIN_RESTAURANT_COOKIE, authorize, logAction } from "@/lib/admin";
import { requireStaff } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { can, canAccessRestaurant, restaurantScope } from "@/lib/permissions";
import { pauseUntilFor } from "@/lib/pause";

export async function switchRestaurantAction(form: FormData) {
  const staff = await requireStaff();
  const id = String(form.get("restaurantId") ?? "");
  if (!canAccessRestaurant(staff.actor, id)) return;
  (await cookies()).set(ADMIN_RESTAURANT_COOKIE, id, { httpOnly: true, sameSite: "lax", path: "/admin", secure: process.env.NODE_ENV === "production", maxAge: 31536000 });
  revalidatePath("/admin", "layout");
}

/**
 * Fermer les commandes en ligne d'un restaurant (pause) : pendant la pause, aucun créneau n'est
 * proposé, quel que soit le jour. Durées : quelques minutes, la journée, jusqu'à une date incluse,
 * ou jusqu'à nouvel ordre. « reopen » rouvre immédiatement. Le message est affiché aux clients.
 */
export async function pauseOrdersAction(form: FormData) {
  const restaurantId = String(form.get("restaurantId") ?? "");
  const staff = await authorize("orders.update", restaurantId);
  const restaurant = await db.restaurant.findUnique({ where: { id: restaurantId }, select: { timezone: true } });
  if (!restaurant) return;
  const tz = restaurant.timezone;
  const duree = String(form.get("duree") ?? form.get("minutes") ?? "");
  const reason = String(form.get("reason") ?? "").trim().slice(0, 200);
  const until = pauseUntilFor(duree, String(form.get("date") ?? ""), tz);
  if (until === undefined) return;
  // « Tous mes restaurants » : appliqué à chaque restaurant que la personne peut gérer.
  const ids = form.get("scope") === "all"
    ? (await db.restaurant.findMany({ where: restaurantScope(staff.actor), select: { id: true } })).map((r) => r.id).filter((id) => can(staff.actor, "orders.update", id))
    : [restaurantId];
  for (const id of ids) {
    await db.restaurant.update({ where: { id }, data: { ordersPausedUntil: until, ordersPausedReason: until ? reason : "" } });
    await logAction(staff, until ? "restaurant.pause" : "restaurant.resume", "Restaurant", id, id, { until, reason, all: ids.length > 1 });
  }
  revalidatePath("/", "layout");
}
