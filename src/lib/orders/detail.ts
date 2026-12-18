import { db } from "@/lib/db";
import { imageSources, type ImageFiles } from "@/lib/images";
import { euros } from "@/lib/money";
import type { OrderLineOption } from "@/lib/orders/load";

/** Ligne de commande prête à afficher (détail repliable : photo, quantité, prix). */
export interface DetailLine {
  name: string;
  options: string;
  quantity: number;
  price: string;
  img: { src: string; srcSet: string } | null;
}

interface LineIn {
  productId: string | null;
  name: string;
  variantLabel: string;
  options: unknown;
  quantity: number;
  totalCents: number;
}

/** Photos des produits commandés (une seule requête pour toutes les commandes). */
export async function productImages(lines: { productId: string | null }[]): Promise<Map<string, ImageFiles>> {
  const ids = [...new Set(lines.map((l) => l.productId).filter((x): x is string => !!x))];
  if (!ids.length) return new Map();
  const products = await db.product.findMany({ where: { id: { in: ids } }, select: { id: true, imageId: true } });
  const imageIds = products.map((p) => p.imageId).filter((x): x is string => !!x);
  const images = imageIds.length ? await db.image.findMany({ where: { id: { in: imageIds } }, select: { id: true, files: true } }) : [];
  const files = new Map(images.map((i) => [i.id, i.files as ImageFiles]));
  return new Map(products.flatMap((p) => (p.imageId && files.get(p.imageId) ? [[p.id, files.get(p.imageId)!] as const] : [])));
}

export function detailLines(lines: LineIn[], imgs: Map<string, ImageFiles>): DetailLine[] {
  return lines.map((l) => ({
    name: l.variantLabel ? `${l.name} – ${l.variantLabel}` : l.name,
    options: ((l.options as OrderLineOption[]) ?? []).map((o) => o.name).join(", "),
    quantity: l.quantity,
    price: euros(l.totalCents),
    img: l.productId ? imageSources(imgs.get(l.productId), 160) : null,
  }));
}
