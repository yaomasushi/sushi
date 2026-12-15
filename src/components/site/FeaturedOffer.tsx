import Link from "next/link";
import type { CurrentOffer } from "@/lib/menu";

const eur = (c: number) => `${(c / 100).toFixed(2).replace(".", ",").replace(",00", "")} €`;

/**
 * Offre en une de l'accueil (ex. Box de Noël) : grand visuel, composition détaillée, prix,
 * remise de précommande et bouton de commande. Remplace la présentation du restaurant.
 * Texte de l'offre : une ligne par élément ; « 6 california saumon » → liste de composition,
 * les autres lignes → paragraphe de présentation.
 */
export function FeaturedOffer({ offer: o, brandLine, orderHref, menuHref, status }: {
  offer: CurrentOffer;
  brandLine: string;
  orderHref: string;
  menuHref: string;
  status?: React.ReactNode;
}) {
  const total = o.items.reduce((a, i) => a + i.priceCents, 0);
  const regular = o.items.reduce((a, i) => a + i.regularPriceCents, 0);
  const lines = o.description.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const list = lines.flatMap((l) => {
    const m = /^(\d+)\s*[x×]?\s+(.+?)[.,;]?$/i.exec(l);
    return m ? [{ qty: m[1]!, name: m[2]! }] : [];
  });
  const intro = lines.filter((l) => !/^\d+\s/.test(l));
  // Nombre de pièces : la quantité, ou « (8 pièces) » quand un élément en contient plusieurs.
  const pieces = list.reduce((a, x) => a + (Number(/(\d+)\s*pi[eè]ces/i.exec(x.name)?.[1]) || Number(x.qty)), 0);
  const preorder = o.preorderDiscountCents > 0 ? Math.max(0, total - o.preorderDiscountCents) : null;

  return (
    <section className="relative isolate overflow-hidden bg-[#120e0b] text-[#f6ead2]" aria-labelledby="featured-offer">
      {/* Lueurs dorées discrètes */}
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_15%_10%,rgba(212,166,74,0.22),transparent_45%),radial-gradient(ellipse_at_85%_90%,rgba(212,166,74,0.16),transparent_50%)]" />
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 opacity-40 [background-image:radial-gradient(rgba(244,210,140,0.55)_1px,transparent_1px)] [background-size:38px_38px] [mask-image:linear-gradient(to_bottom,black,transparent_70%)]" />

      <div className="wrap grid items-center gap-10 lg:items-stretch pb-14 pt-8 sm:pt-12 lg:grid-cols-[1fr_1.05fr] lg:gap-14 lg:pb-20 lg:pt-14">
        <div className="order-2 min-w-0 lg:order-1">
          <p className="text-xs font-semibold uppercase tracking-[0.28em] text-[#d4a64a]">{brandLine}</p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {o.badge && <span className="rounded-full bg-[#d4a64a] px-3 py-1 text-xs font-bold uppercase tracking-wider text-[#120e0b]">{o.badge}</span>}
            <span className="rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-wider ring-1 ring-[#d4a64a]/60">{o.when}</span>
          </div>
          <h1 id="featured-offer" className="mt-5 bg-gradient-to-b from-[#fbe7b5] via-[#e2b85c] to-[#b8862f] bg-clip-text font-display text-6xl leading-none text-transparent sm:text-7xl lg:text-8xl">
            {o.title}
          </h1>
          {intro.length > 0 && <p className="mt-5 max-w-xl text-lg leading-relaxed text-[#f6ead2]/80">{intro.join(" ")}</p>}

          {list.length > 0 && (
            <div className="mt-7 max-w-xl rounded-2xl border border-[#d4a64a]/35 bg-white/[0.03] p-5">
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#d4a64a]">Composition{pieces > 0 ? ` · ${pieces} pièces` : ""}</p>
              <ul className="mt-3 grid gap-x-6 gap-y-1.5 text-[0.95rem] sm:grid-cols-2">
                {list.map((x) => (
                  <li key={x.name} className="flex gap-2.5">
                    <span className="w-5 shrink-0 text-end font-bold text-[#e2b85c]">{x.qty}</span>
                    <span className="min-w-0">{x.name}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="mt-7 flex flex-wrap items-end gap-x-6 gap-y-4">
            <p className="flex items-baseline gap-3">
              {regular > total && <s className="text-xl text-[#f6ead2]/50">{eur(regular)}</s>}
              <span className="font-display text-6xl leading-none text-[#f3cf7f]">{eur(total)}</span>
            </p>
            {preorder !== null && (
              <p className="rounded-2xl bg-[#d4a64a] px-4 py-2.5 text-[#120e0b]">
                <span className="block text-sm font-extrabold uppercase tracking-wide">Précommande : −{eur(o.preorderDiscountCents)}</span>
                <span className="block text-sm">soit <strong className="text-lg">{eur(preorder)}</strong> en commandant la veille ou avant</span>
              </p>
            )}
          </div>

          <div className="mt-8 flex flex-wrap gap-3">
            <Link href={orderHref} className="btn rounded-full bg-[#e2b85c] px-7 text-lg font-bold text-[#120e0b] hover:bg-[#f3cf7f]">Commander la {o.title}</Link>
            <Link href={menuHref} className="btn rounded-full px-7 text-lg text-[#f6ead2] ring-1 ring-[#f6ead2]/30 hover:bg-white/5">Voir toute la carte</Link>
          </div>
          {status && <div className="mt-6">{status}</div>}
        </div>

        <div className="relative order-1 lg:order-2 lg:py-6">
          <div className="h-full overflow-hidden rounded-[2rem] shadow-[0_40px_80px_-30px_rgba(0,0,0,0.9)] ring-1 ring-[#d4a64a]/50">
            {(o.imageLarge ?? o.image) && (
              <img src={(o.imageLarge ?? o.image)!.src} srcSet={(o.imageLarge ?? o.image)!.srcSet} sizes="(min-width: 1024px) 620px, 100vw"
                alt={o.title} fetchPriority="high" className="aspect-[4/3] w-full object-cover lg:aspect-auto lg:h-full" />
            )}
          </div>
          {preorder !== null && (
            <div className="absolute -bottom-5 end-4 grid h-28 w-28 rotate-6 place-items-center rounded-full bg-[#e2b85c] text-center text-[#120e0b] shadow-xl sm:h-32 sm:w-32 lg:-end-5">
              <span className="leading-tight"><span className="block text-xs font-bold uppercase">Précommande</span><span className="block font-display text-3xl">−{eur(o.preorderDiscountCents)}</span></span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
