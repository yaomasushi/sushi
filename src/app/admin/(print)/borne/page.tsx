import type { Metadata } from "next";
import { KioskScreen } from "@/components/kiosk/KioskScreen";
import type { PosProduct } from "@/components/admin/PosScreen";
import { adminRestaurant } from "@/lib/admin";
import { readConfig } from "@/lib/config";
import { db } from "@/lib/db";
import { loadMenu } from "@/lib/menu";
import { getSiteSettings } from "@/lib/restaurants";

export const metadata: Metadata = { title: "Borne de commande", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Borne de commande en libre-service (tablette du restaurant, appairée comme la caisse). */
export default async function KioskPage() {
  const { current } = await adminRestaurant("pos.sell");
  const [menu, restaurant, settings] = await Promise.all([
    loadMenu(current.id),
    db.restaurant.findUniqueOrThrow({ where: { id: current.id }, select: { dineInEnabled: true, pickupEnabled: true } }),
    getSiteSettings(),
  ]);
  const products: (PosProduct & { description: string })[] = menu.products
    .filter((p) => p.active)
    .map((p) => ({
      id: p.id, name: p.name, description: p.description ?? "", priceCents: p.priceCents, fromPriceCents: p.fromPriceCents, outOfStock: p.outOfStock,
      image: (p.imageLarge ?? p.image)?.src ?? null, isExtra: !!p.isExtra, categoryIds: p.categoryIds,
      variants: p.variants.filter((v) => v.active).map((v) => ({ id: v.id, label: v.label, priceCents: v.priceCents, outOfStock: v.outOfStock })),
      optionGroups: p.optionGroups.map((g) => ({ id: g.id, name: g.name, minSelect: g.minSelect, maxSelect: g.maxSelect, options: g.options.filter((o) => o.active).map((o) => ({ id: o.id, name: o.name, priceDeltaCents: o.priceDeltaCents })) })),
    }));
  const categories = menu.categories
    .map((c) => ({ id: c.id, name: c.name, kind: c.kind, productIds: c.productIds.filter((id) => products.some((p) => p.id === id)) }))
    .filter((c) => c.productIds.length);
  return (
    <KioskScreen
      restaurantId={current.id}
      brand={settings.brandName || current.name}
      categories={categories}
      products={products}
      modes={{ dineIn: restaurant.dineInEnabled, pickup: restaurant.pickupEnabled }}
      simulate={(await readConfig()).printing.kioskSimulate}
    />
  );
}
