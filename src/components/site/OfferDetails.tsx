"use client";

import { useState } from "react";

/** Découpe une composition (« 6 california saumon », une par ligne ou séparées par des virgules). */
export function parseComposition(text: string): { qty: string; name: string }[] {
  return text.split(/\n|,\s*/).map((l) => l.trim().replace(/[.;]$/, "")).filter(Boolean).map((l) => {
    const m = /^(\d+)\s*[x×]?\s+(.+)$/i.exec(l);
    return m ? { qty: m[1]!, name: m[2]! } : { qty: "", name: l };
  });
}

/** Bouton « Voir le détail » / « Masquer le détail » et composition d'une offre (box, plateau…). */
export function OfferDetails({ text, className = "" }: { text: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const items = parseComposition(text);
  if (!items.length) return null;
  return (
    <div className={className}>
      <button type="button" onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }} aria-expanded={open}
        className="inline-flex items-center gap-2 rounded-full bg-linen px-4 py-2 text-sm font-semibold text-char ring-1 ring-line transition hover:ring-char/40">
        {open ? "Masquer le détail" : "Voir le détail"}
        <svg viewBox="0 0 20 20" aria-hidden className={`h-4 w-4 transition ${open ? "rotate-180" : ""}`}>
          <path d="M5 8l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <div className="mt-3 rounded-2xl bg-paper p-4 ring-1 ring-line">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gold">Composition</p>
          <ul className="mt-2 grid gap-x-5 gap-y-1.5 text-sm sm:grid-cols-2">
            {items.map((x) => (
              <li key={x.name} className="flex gap-2">
                {x.qty && <span className="w-5 shrink-0 text-end font-bold text-brand-700">{x.qty}</span>}
                <span className="min-w-0">{x.name}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
