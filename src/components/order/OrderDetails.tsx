import type { DetailLine } from "@/lib/orders/detail";

/** Détail d'une commande, replié par défaut : photo, quantité, nom, options, prix. */
export function OrderDetails({ lines, showLabel, hideLabel, className = "" }: { lines: DetailLine[]; showLabel: string; hideLabel: string; className?: string }) {
  if (!lines.length) return null;
  return (
    <details className={`group ${className}`}>
      <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 text-sm font-semibold underline underline-offset-2 [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="inline-block transition-transform group-open:rotate-90">›</span>
        <span className="group-open:hidden">{showLabel} ({lines.reduce((n, l) => n + l.quantity, 0)})</span>
        <span className="hidden group-open:inline">{hideLabel}</span>
      </summary>
      <ul className="mt-3 divide-y divide-neutral-100 rounded-xl bg-white ring-1 ring-neutral-200">
        {lines.map((l, i) => (
          <li key={i} className="flex items-center gap-3 p-2.5">
            {l.img ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={l.img.src} srcSet={l.img.srcSet} sizes="56px" alt="" loading="lazy" className="size-14 shrink-0 rounded-lg bg-white object-contain ring-1 ring-neutral-100" />
            ) : (
              <span aria-hidden className="grid size-14 shrink-0 place-items-center rounded-lg bg-neutral-100 text-xl">🥢</span>
            )}
            <span className="w-8 shrink-0 text-center font-semibold">{l.quantity}×</span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium leading-snug">{l.name}</span>
              {l.options && <span className="block text-xs text-neutral-500">{l.options}</span>}
            </span>
            <span className="shrink-0 text-sm font-semibold tabular-nums">{l.price}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}
