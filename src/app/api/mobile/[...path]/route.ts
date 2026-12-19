import { revalidatePath } from "next/cache";
import { audit } from "@/lib/audit";
import { mobileAuthorize, mobileStaff, startMobileSession, unauthorized, type MobileContext } from "@/lib/auth/mobile";
import { hashPassword, lockoutAfterFailure, verifyPassword } from "@/lib/auth/password";
import { verifyTotp } from "@/lib/auth/totp";
import { MODE_LABELS, PAYMENT_METHOD_LABELS, PAYMENT_STATUS_LABELS, STATUS_LABELS } from "@/lib/catalog-constants";
import { decryptSecret } from "@/lib/crypto";
import { db } from "@/lib/db";
import { clientIpFrom, json, readJson } from "@/lib/http";
import { boardOrders } from "@/lib/orders/board";
import { loadOrder, type OrderLineOption } from "@/lib/orders/load";
import { autoCompleteOrders, changeStatus, OrderError, recordPayment, stepBack } from "@/lib/orders/manage";
import { queueReprint } from "@/lib/orders/notify";
import { allowedTransitions, previousStatus, primaryNext, type OrderStatus } from "@/lib/order-status";
import { isIndefinite, pauseUntilFor } from "@/lib/pause";
import { can, restaurantScope, ROLE_LABELS, type Permission } from "@/lib/permissions";
import { loadMenu } from "@/lib/menu";
import { findPosCustomer, posToday, previewSale, queuePrinterJob, RECEIPT_METHODS, sellAtCounter } from "@/lib/pos";
import { pushConfigured } from "@/lib/push";
import { LIMITS, rateLimit } from "@/lib/rate-limit";
import { addDays, localDate, zonedTime } from "@/lib/time";

/**
 * API de l'application Android « Yaoma Gérant » (jeton Bearer ysm_…, voir lib/auth/mobile).
 * Mêmes droits et mêmes règles que le back-office : chaque action passe par les fonctions
 * du back-office (statuts, règlements, réimpression, ruptures, pause) et est inscrite au journal.
 */

type Ctx = { params: Promise<{ path: string[] }> };
type Body = Record<string, unknown>;

const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const fail = (message: string, status = 400) => json({ error: message }, status);
const PERMS: Permission[] = ["orders.view", "orders.update", "orders.print", "orders.payment", "stock.toggle", "accounting.view", "pos.sell"];
const PAY_METHODS = ["CASH", "CARD_TERMINAL", "MEAL_VOUCHER_PAPER", "MEAL_VOUCHER_CARD"] as const;
let dummyHash: Promise<string> | null = null;

async function body(req: Request): Promise<Body> {
  return ((await readJson(req).catch(() => null)) ?? {}) as Body;
}

function actor(ctx: MobileContext, req: Request) {
  return { userId: ctx.user.id, label: ctx.label, ip: clientIpFrom(req) };
}

async function log(ctx: MobileContext, req: Request, action: string, entityType: string, entityId: string, restaurantId: string, data: Record<string, unknown> = {}) {
  await audit({ userId: ctx.user.id, actor: ctx.label, action, entityType, entityId, restaurantId, data, ip: clientIpFrom(req) });
}

async function orderRestaurant(orderId: string): Promise<string> {
  return (await db.order.findUnique({ where: { id: orderId }, select: { restaurantId: true } }))?.restaurantId ?? "";
}

/** Renvoie l'erreur métier lisible (transition interdite, commande introuvable…). */
async function attempt(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof OrderError) return fail(e.message);
    console.error("[mobile]", e);
    return fail("Erreur inattendue, réessayez.", 500);
  }
}

// ───────────────────────────── Connexion ─────────────────────────────

async function login(req: Request): Promise<Response> {
  const b = await body(req);
  const email = str(b.email, 160).toLowerCase();
  const password = typeof b.password === "string" ? b.password.slice(0, 200) : "";
  const code = str(b.code, 10);
  const ip = clientIpFrom(req);
  if (!(await rateLimit(`login:${ip}`, LIMITS.login.limit, LIMITS.login.window))) return fail("Trop de tentatives. Réessayez dans 15 minutes.", 429);
  const user = await db.user.findUnique({ where: { email } });
  if (!user || !user.active) {
    await verifyPassword(await (dummyHash ??= hashPassword("compte-inexistant")), password);
    return fail("E-mail ou mot de passe incorrect.", 401);
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) return fail("Compte verrouillé après plusieurs échecs. Réessayez plus tard.", 423);
  if (!(await verifyPassword(user.passwordHash, password))) {
    const failed = user.failedLogins + 1;
    await db.user.update({ where: { id: user.id }, data: { failedLogins: failed, lockedUntil: lockoutAfterFailure(failed) } });
    await audit({ userId: user.id, actor: user.name, action: "auth.failed", entityType: "User", entityId: user.id, ip, data: { failed, app: true } });
    return fail("E-mail ou mot de passe incorrect.", 401);
  }
  // Double authentification : le mot de passe est redemandé avec le code (aucune session à moitié ouverte).
  if (user.totpEnabled) {
    if (!code) return json({ need2fa: true });
    if (!(await rateLimit(`totp:${user.id}`, 8, 900))) return fail("Trop de codes erronés. Patientez 15 minutes.", 429);
    if (!verifyTotp(decryptSecret(user.totpSecretEnc), code)) {
      await audit({ userId: user.id, actor: user.name, action: "auth.2fa_failed", entityType: "User", entityId: user.id, ip, data: { app: true } });
      return fail("Code incorrect. Vérifiez l'heure du téléphone.", 401);
    }
  }
  await db.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
  const token = await startMobileSession(user.id, req, str(b.platform, 20) || "android", str(b.device, 120) || "Téléphone");
  await audit({ userId: user.id, actor: user.name, action: "auth.login", entityType: "User", entityId: user.id, ip, data: { app: true, device: str(b.device, 120) } });
  return json({ token });
}

async function me(req: Request): Promise<Response> {
  const ctx = await mobileStaff(req);
  if (!ctx) return unauthorized();
  const restaurants = await db.restaurant.findMany({
    where: { ...restaurantScope(ctx.actor), archivedAt: null },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, name: true, timezone: true, ordersPausedUntil: true, ordersPausedReason: true, phones: true },
  });
  const session = await db.session.findUnique({ where: { id: ctx.sessionId }, select: { notifyPrefs: true, pushToken: true } });
  const now = new Date();
  return json({
    user: { name: ctx.user.name, email: ctx.user.email, role: ctx.user.role, roleLabel: ROLE_LABELS[ctx.user.role] },
    notifications: { configured: pushConfigured(), registered: !!session?.pushToken, prefs: { newOrder: true, alerts: true, ...((session?.notifyPrefs ?? {}) as object) } },
    restaurants: restaurants.filter((r) => can(ctx.actor, "orders.view", r.id)).map((r) => ({
      id: r.id, name: r.name,
      paused: !!r.ordersPausedUntil && r.ordersPausedUntil > now,
      pausedUntil: r.ordersPausedUntil && r.ordersPausedUntil > now && !isIndefinite(r.ordersPausedUntil) ? r.ordersPausedUntil.toISOString() : null,
      pausedReason: r.ordersPausedUntil && r.ordersPausedUntil > now ? r.ordersPausedReason : "",
      can: Object.fromEntries(PERMS.map((p) => [p, can(ctx.actor, p, r.id)])),
    })),
  });
}

async function push(req: Request): Promise<Response> {
  const ctx = await mobileStaff(req);
  if (!ctx) return unauthorized();
  const b = await body(req);
  const prefs = (b.prefs ?? {}) as Record<string, unknown>;
  const data: { pushToken?: string; notifyPrefs?: object } = {};
  if (typeof b.token === "string") data.pushToken = str(b.token, 400);
  if (b.prefs) data.notifyPrefs = { newOrder: prefs.newOrder !== false, alerts: prefs.alerts !== false };
  // Un téléphone n'appartient qu'à une session : le jeton est retiré des anciennes connexions.
  if (data.pushToken) await db.session.updateMany({ where: { pushToken: data.pushToken, id: { not: ctx.sessionId } }, data: { pushToken: "" } });
  await db.session.update({ where: { id: ctx.sessionId }, data });
  return json({ ok: true });
}

async function logout(req: Request): Promise<Response> {
  const ctx = await mobileStaff(req);
  if (ctx) {
    await db.session.delete({ where: { id: ctx.sessionId } }).catch(() => null);
    await log(ctx, req, "auth.logout", "User", ctx.user.id, "", { app: true });
  }
  return json({ ok: true });
}

// ───────────────────────────── Commandes ─────────────────────────────

function actionsFor(status: OrderStatus, mode: "PICKUP" | "DELIVERY" | "DINE_IN") {
  return { next: primaryNext(status, mode), previous: previousStatus(status, mode), allowed: allowedTransitions(status, mode) };
}

async function orders(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const restaurantId = url.searchParams.get("restaurant") ?? "";
  const ctx = await mobileAuthorize(req, "orders.view", restaurantId);
  if (ctx instanceof Response) return ctx;
  await autoCompleteOrders().catch(() => 0);
  const done = Math.min(24 * 60, Number(url.searchParams.get("done") ?? 0) || 0);
  const list = await boardOrders(restaurantId, { includeDoneMinutes: done });
  return json({
    at: new Date().toISOString(),
    orders: list.map((o) => ({ ...o, ...actionsFor(o.status as OrderStatus, o.mode as "PICKUP"), statusLabel: STATUS_LABELS[o.status as OrderStatus], modeLabel: MODE_LABELS[o.mode as "PICKUP"], paymentLabel: PAYMENT_METHOD_LABELS[o.paymentMethod as "CASH"] ?? o.paymentMethod })),
  });
}

async function history(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const restaurantId = url.searchParams.get("restaurant") ?? "";
  const ctx = await mobileAuthorize(req, "orders.view", restaurantId);
  if (ctx instanceof Response) return ctx;
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 80);
  const days = Math.min(90, Math.max(1, Number(url.searchParams.get("days") ?? 7) || 7));
  const digits = q.replace(/\D/g, "");
  const phoneVariants = digits.length >= 4 ? [digits, digits.startsWith("0") ? `+33${digits.slice(1)}` : digits.startsWith("33") ? `0${digits.slice(2)}` : digits] : [];
  const words = q.split(/\s+/).filter(Boolean);
  const list = await db.order.findMany({
    where: {
      restaurantId,
      status: { not: "PENDING_PAYMENT" },
      ...(q ? {
        OR: [
          { reference: { contains: q, mode: "insensitive" as const } },
          ...(/^\d{1,4}$/.test(q) ? [{ dailyNumber: Number(q) }] : []),
          ...phoneVariants.map((p) => ({ customerPhone: { contains: p } })),
          { AND: words.map((w) => ({ customerName: { contains: w, mode: "insensitive" as const } })) },
        ],
      } : { placedAt: { gte: new Date(Date.now() - days * 86400_000) } }),
    },
    orderBy: { placedAt: "desc" },
    take: 100,
    select: { id: true, reference: true, dailyNumber: true, status: true, mode: true, customerName: true, totalCents: true, placedAt: true, slotStart: true, paymentStatus: true },
  });
  return json({ orders: list.map((o) => ({ ...o, statusLabel: STATUS_LABELS[o.status], modeLabel: MODE_LABELS[o.mode], paid: o.paymentStatus === "PAID" || o.paymentStatus === "PARTIALLY_REFUNDED" })) });
}

async function orderDetail(req: Request, id: string): Promise<Response> {
  const ctx = await mobileAuthorize(req, "orders.view", await orderRestaurant(id));
  if (ctx instanceof Response) return ctx;
  const o = await loadOrder(id);
  if (!o) return fail("Commande introuvable.", 404);
  const r = o.restaurantId;
  const paid = o.paymentStatus === "PAID" || o.paymentStatus === "PARTIALLY_REFUNDED";
  return json({
    order: {
      id: o.id, reference: o.reference, dailyNumber: o.dailyNumber, status: o.status, statusLabel: STATUS_LABELS[o.status],
      mode: o.mode, modeLabel: MODE_LABELS[o.mode], source: o.source, tableLabel: o.tableLabel,
      placedAt: o.placedAt.toISOString(), slotStart: o.slotStart.toISOString(), slotEnd: o.slotEnd?.toISOString() ?? null,
      customer: { name: o.customerName, phone: o.customerPhone, email: o.customerEmail },
      address: o.mode === "DELIVERY" ? { street: o.addressStreet, extra: o.addressExtra, postalCode: o.postalCode, city: o.city, notes: o.deliveryNotes, zone: o.zoneName } : null,
      notes: o.notes, extrasDeclined: o.extrasDeclined,
      lines: o.lines.map((l) => ({ qty: l.quantity, name: l.name, detail: [l.variantLabel, ...(l.options as unknown as OrderLineOption[]).map((x) => x.name)].filter(Boolean).join(" · "), totalCents: l.totalCents })),
      amounts: {
        extrasDiscountCents: o.extrasDiscountCents, discountCents: o.discountCents, promoCode: o.promoCode,
        loyaltyDiscountCents: o.loyaltyDiscountCents, deliveryFeeCents: o.deliveryFeeCents, totalCents: o.totalCents,
      },
      payment: { method: o.paymentMethod, label: PAYMENT_METHOD_LABELS[o.paymentMethod], status: o.paymentStatus, statusLabel: PAYMENT_STATUS_LABELS[o.paymentStatus], paid },
      history: o.statusEvents.map((e) => ({ at: e.at.toISOString(), to: e.to, label: STATUS_LABELS[e.to], by: e.actor, note: e.note })),
      ...actionsFor(o.status, o.mode),
      can: {
        update: can(ctx.actor, "orders.update", r),
        pay: can(ctx.actor, "orders.payment", r) && !paid && o.paymentStatus !== "REFUNDED" && o.status !== "CANCELLED",
        print: can(ctx.actor, "orders.print", r),
      },
    },
  });
}

async function orderAction(req: Request, id: string, action: string): Promise<Response> {
  const restaurantId = await orderRestaurant(id);
  const perm: Permission = action === "paid" ? "orders.payment" : action === "reprint" ? "orders.print" : "orders.update";
  const ctx = await mobileAuthorize(req, perm, restaurantId);
  if (ctx instanceof Response) return ctx;
  const b = await body(req);
  return attempt(async () => {
    if (action === "status") {
      const to = str(b.to, 30) as OrderStatus;
      if (!(to in STATUS_LABELS)) return fail("Statut inconnu.");
      await changeStatus(id, to, actor(ctx, req), str(b.note, 300));
    } else if (action === "back") {
      await stepBack(id, actor(ctx, req));
    } else if (action === "paid") {
      const method = str(b.method, 30) as (typeof PAY_METHODS)[number];
      if (!PAY_METHODS.includes(method)) return fail("Moyen de paiement inconnu.");
      await recordPayment(id, method, actor(ctx, req));
    } else if (action === "reprint") {
      const n = await queueReprint(id);
      if (!n) return fail("Aucune imprimante connectée au site : vérifiez Mon restaurant → Imprimantes.");
      await log(ctx, req, "order.reprint", "Order", id, restaurantId, { app: true });
      return json({ ok: "Ticket envoyé à l'imprimante." });
    } else return fail("Action inconnue.", 404);
    revalidatePath("/admin/commandes");
    return json({ ok: true });
  });
}

// ───────────────────────────── Ruptures ─────────────────────────────

async function stock(req: Request): Promise<Response> {
  const restaurantId = new URL(req.url).searchParams.get("restaurant") ?? "";
  const ctx = await mobileAuthorize(req, "stock.toggle", restaurantId);
  if (ctx instanceof Response) return ctx;
  const [categories, overrides, variantOverrides] = await Promise.all([
    db.category.findMany({
      orderBy: { sortOrder: "asc" },
      include: {
        products: {
          orderBy: { sortOrder: "asc" },
          where: { product: { active: true, archived: false } },
          include: { product: { select: { id: true, name: true, variants: { where: { active: true }, orderBy: { sortOrder: "asc" }, select: { id: true, label: true } } } } },
        },
      },
    }),
    db.restaurantProduct.findMany({ where: { restaurantId }, select: { productId: true, outOfStock: true, active: true } }),
    db.restaurantVariant.findMany({ where: { restaurantId }, select: { variantId: true, outOfStock: true } }),
  ]);
  const po = new Map(overrides.map((x) => [x.productId, x]));
  const vo = new Map(variantOverrides.map((x) => [x.variantId, x.outOfStock]));
  return json({
    categories: categories.map((c) => ({
      id: c.id, name: c.name,
      products: c.products.filter((p) => po.get(p.productId)?.active !== false).map(({ product: p }) => ({
        id: p.id, name: p.name, outOfStock: po.get(p.id)?.outOfStock ?? false,
        variants: p.variants.map((v) => ({ id: v.id, label: v.label, outOfStock: vo.get(v.id) ?? false })),
      })),
    })).filter((c) => c.products.length),
  });
}

async function setStock(req: Request): Promise<Response> {
  const b = await body(req);
  const restaurantId = str(b.restaurantId, 40);
  const ctx = await mobileAuthorize(req, "stock.toggle", restaurantId);
  if (ctx instanceof Response) return ctx;
  const out = b.outOfStock === true;
  if (typeof b.variantId === "string") {
    const variantId = str(b.variantId, 40);
    await db.restaurantVariant.upsert({ where: { restaurantId_variantId: { restaurantId, variantId } }, create: { restaurantId, variantId, outOfStock: out }, update: { outOfStock: out } });
    await log(ctx, req, out ? "variant.out_of_stock" : "variant.back_in_stock", "ProductVariant", variantId, restaurantId, { app: true });
  } else {
    const productId = str(b.productId, 40);
    if (!productId) return fail("Produit manquant.");
    await db.restaurantProduct.upsert({ where: { restaurantId_productId: { restaurantId, productId } }, create: { restaurantId, productId, outOfStock: out }, update: { outOfStock: out } });
    await log(ctx, req, out ? "product.out_of_stock" : "product.back_in_stock", "Product", productId, restaurantId, { app: true });
  }
  revalidatePath("/admin/menu");
  revalidatePath("/commander", "layout");
  return json({ ok: true });
}

// ───────────────────────────── Pause des commandes ─────────────────────────────

async function pause(req: Request): Promise<Response> {
  const b = await body(req);
  const restaurantId = str(b.restaurantId, 40);
  const ctx = await mobileAuthorize(req, "orders.update", restaurantId);
  if (ctx instanceof Response) return ctx;
  const r = await db.restaurant.findUnique({ where: { id: restaurantId }, select: { timezone: true } });
  if (!r) return fail("Restaurant introuvable.", 404);
  const until = pauseUntilFor(str(b.duree, 20), str(b.date, 10), r.timezone);
  if (until === undefined) return fail("Date invalide.");
  const reason = until ? str(b.reason, 200) : "";
  await db.restaurant.update({ where: { id: restaurantId }, data: { ordersPausedUntil: until, ordersPausedReason: reason } });
  await log(ctx, req, until ? "restaurant.pause" : "restaurant.resume", "Restaurant", restaurantId, restaurantId, { until, reason, app: true });
  revalidatePath("/", "layout");
  return json({ ok: true });
}

// ───────────────────────────── Chiffres ─────────────────────────────

async function stats(req: Request): Promise<Response> {
  const restaurantId = new URL(req.url).searchParams.get("restaurant") ?? "";
  const ctx = await mobileAuthorize(req, "orders.view", restaurantId);
  if (ctx instanceof Response) return ctx;
  const r = await db.restaurant.findUniqueOrThrow({ where: { id: restaurantId }, select: { timezone: true } });
  const today = localDate(new Date(), r.timezone);
  const from = zonedTime(addDays(today, -6), "00:00", r.timezone);
  const orders = await db.order.findMany({
    where: { restaurantId, status: { notIn: ["PENDING_PAYMENT", "CANCELLED"] }, slotStart: { gte: from, lt: zonedTime(addDays(today, 7), "00:00", r.timezone) } },
    select: { slotStart: true, totalCents: true, mode: true, source: true },
  });
  const showMoney = can(ctx.actor, "accounting.view", restaurantId);
  const byDay = new Map<string, { count: number; cents: number }>();
  for (let i = 6; i >= 0; i--) byDay.set(addDays(today, -i), { count: 0, cents: 0 });
  const upcoming = { count: 0, cents: 0 };
  const modes: Record<string, number> = {};
  for (const o of orders) {
    const d = localDate(o.slotStart, r.timezone);
    if (d > today) { upcoming.count++; upcoming.cents += o.totalCents; continue; }
    const b = byDay.get(d);
    if (!b) continue;
    b.count++; b.cents += o.totalCents;
    if (d === today) modes[MODE_LABELS[o.mode]] = (modes[MODE_LABELS[o.mode]] ?? 0) + 1;
  }
  const t = byDay.get(today)!;
  const week = [...byDay.values()].reduce((s, x) => ({ count: s.count + x.count, cents: s.cents + x.cents }), { count: 0, cents: 0 });
  const hide = (c: number) => (showMoney ? c : null);
  return json({
    today: { date: today, count: t.count, cents: hide(t.cents), averageCents: hide(t.count ? Math.round(t.cents / t.count) : 0), modes },
    week: { count: week.count, cents: hide(week.cents) },
    upcoming: { count: upcoming.count, cents: hide(upcoming.cents) },
    days: [...byDay.entries()].map(([date, x]) => ({ date, count: x.count, cents: hide(x.cents) })),
  });
}

// ───────────────────────────── Caisse (prise de commande) ─────────────────────────────
// Même moteur que la caisse du back-office (lib/pos) : prix, condiments offerts, remise,
// ticket chaîné, envoi en cuisine, ticket client et tiroir.

async function posMenu(req: Request): Promise<Response> {
  const restaurantId = new URL(req.url).searchParams.get("restaurant") ?? "";
  const ctx = await mobileAuthorize(req, "pos.sell", restaurantId);
  if (ctx instanceof Response) return ctx;
  const [menu, printers, restaurant] = await Promise.all([
    loadMenu(restaurantId),
    db.printer.findMany({ where: { restaurantId, active: true, method: { in: [...RECEIPT_METHODS] } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.restaurant.findUniqueOrThrow({ where: { id: restaurantId }, select: { dineInEnabled: true, pickupEnabled: true } }),
  ]);
  const products = menu.products.filter((p) => p.active).map((p) => ({
    id: p.id, name: p.name, priceCents: p.priceCents, fromPriceCents: p.fromPriceCents, outOfStock: p.outOfStock,
    image: p.image?.src ?? null, isExtra: !!p.isExtra,
    variants: p.variants.filter((v) => v.active).map((v) => ({ id: v.id, label: v.label, priceCents: v.priceCents, outOfStock: v.outOfStock })),
    optionGroups: p.optionGroups.map((g) => ({ id: g.id, name: g.name, minSelect: g.minSelect, maxSelect: g.maxSelect, options: g.options.filter((o) => o.active).map((o) => ({ id: o.id, name: o.name, priceDeltaCents: o.priceDeltaCents })) })),
  }));
  const ids = new Set(products.map((p) => p.id));
  return json({
    categories: menu.categories.map((c) => ({ id: c.id, name: c.name, kind: c.kind, productIds: c.productIds.filter((id) => ids.has(id)) })).filter((c) => c.productIds.length),
    products,
    printers,
    modes: { dineIn: restaurant.dineInEnabled, pickup: restaurant.pickupEnabled },
  });
}

async function posPreview(req: Request): Promise<Response> {
  const b = await body(req);
  const ctx = await mobileAuthorize(req, "pos.sell", str(b.restaurantId, 40));
  if (ctx instanceof Response) return ctx;
  return json(await previewSale(b));
}

async function posSale(req: Request): Promise<Response> {
  const b = await body(req);
  const ctx = await mobileAuthorize(req, "pos.sell", str(b.restaurantId, 40));
  if (ctx instanceof Response) return ctx;
  return attempt(async () => json(await sellAtCounter(b, actor(ctx, req))));
}

async function posTodayRoute(req: Request): Promise<Response> {
  const restaurantId = new URL(req.url).searchParams.get("restaurant") ?? "";
  const ctx = await mobileAuthorize(req, "pos.sell", restaurantId);
  if (ctx instanceof Response) return ctx;
  return json(await posToday(restaurantId));
}

async function posCustomer(req: Request): Promise<Response> {
  const b = await body(req);
  const ctx = await mobileAuthorize(req, "pos.sell", str(b.restaurantId, 40));
  if (ctx instanceof Response) return ctx;
  return json({ customer: await findPosCustomer(str(b.query, 40)) });
}

/** Ticket client d'une vente (original puis duplicatas) ou ouverture du tiroir (motif obligatoire). */
async function posPrint(req: Request, kind: "receipt" | "drawer"): Promise<Response> {
  const b = await body(req);
  const restaurantId = str(b.restaurantId, 40);
  const ctx = await mobileAuthorize(req, "pos.sell", restaurantId);
  if (ctx instanceof Response) return ctx;
  const printer = await db.printer.findFirst({ where: { id: str(b.printerId, 40), restaurantId, active: true, method: { in: [...RECEIPT_METHODS] } } });
  if (!printer) return fail("Choisissez l'imprimante des tickets.");
  if (kind === "drawer") {
    const reason = str(b.reason, 200);
    if (!reason) return fail("Indiquez le motif d'ouverture du tiroir.");
    const anchor = await db.order.findFirst({ where: { restaurantId }, orderBy: { placedAt: "desc" }, select: { id: true } });
    if (!anchor) return fail("Aucune vente enregistrée pour l'instant.");
    await db.$transaction((tx) => queuePrinterJob(tx, printer, anchor.id, "DRAWER"));
    await log(ctx, req, "pos.drawer", "Restaurant", restaurantId, restaurantId, { reason, app: true });
    return json({ ok: "Tiroir ouvert." });
  }
  const order = await db.order.findFirst({ where: { id: str(b.orderId, 40), restaurantId, source: "POS" }, select: { id: true, printJobs: { where: { kind: { in: ["RECEIPT", "RECEIPT_DUP"] } }, select: { id: true } } } });
  if (!order) return fail("Ticket introuvable.", 404);
  await db.$transaction((tx) => queuePrinterJob(tx, printer, order.id, order.printJobs.length ? "RECEIPT_DUP" : "RECEIPT"));
  await log(ctx, req, order.printJobs.length ? "pos.reprint" : "pos.receipt", "Order", order.id, restaurantId, { app: true });
  return json({ ok: order.printJobs.length ? "Duplicata envoyé à l'imprimante." : "Ticket envoyé à l'imprimante." });
}

// ───────────────────────────── Routage ─────────────────────────────

export async function GET(req: Request, { params }: Ctx) {
  const [a, b] = (await params).path;
  if (a === "me") return me(req);
  if (a === "orders" && !b) return orders(req);
  if (a === "orders" && b) return orderDetail(req, b);
  if (a === "history") return history(req);
  if (a === "stock") return stock(req);
  if (a === "stats") return stats(req);
  if (a === "pos" && b === "menu") return posMenu(req);
  if (a === "pos" && b === "today") return posTodayRoute(req);
  return fail("Introuvable.", 404);
}

export async function POST(req: Request, { params }: Ctx) {
  const [a, b, c] = (await params).path;
  if (a === "login") return login(req);
  if (a === "logout") return logout(req);
  if (a === "push") return push(req);
  if (a === "orders" && b && c) return orderAction(req, b, c);
  if (a === "stock") return setStock(req);
  if (a === "pause") return pause(req);
  if (a === "pos" && b === "preview") return posPreview(req);
  if (a === "pos" && b === "sale") return posSale(req);
  if (a === "pos" && b === "customer") return posCustomer(req);
  if (a === "pos" && (b === "receipt" || b === "drawer")) return posPrint(req, b);
  return fail("Introuvable.", 404);
}
