"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { kioskPreviewAction, kioskSubmitAction } from "@/app/admin/(print)/borne/actions";
import type { PosProduct } from "@/components/admin/PosScreen";
import type { Ticket, TicketLine } from "@/lib/print/ticket";

/**
 * Borne de commande en libre-service : grandes photos, quelques touches, un numéro à la fin.
 * Le client paie au comptoir ; la caisse reprend la commande (bouton « Borne »).
 */

type Product = PosProduct & { description: string };
interface Category { id: string; name: string; kind: string; productIds: string[] }
interface Line { key: string; productId: string; variantId: string | null; optionIds: string[]; quantity: number; name: string; detail: string; unitCents: number; image: string | null }
type Mode = "DINE_IN" | "PICKUP";
type Step = "welcome" | "menu" | "cart" | "done";

const eur = (c: number) => `${(c / 100).toFixed(2).replace(".", ",")} €`;
const IDLE_MS = 90_000; // sans toucher l'écran : « Vous êtes toujours là ? »
const CONFIRM_S = 20; // puis retour à l'accueil
const DONE_S = 30; // écran du numéro

export function KioskScreen(props: { restaurantId: string; brand: string; categories: Category[]; products: Product[]; modes: { dineIn: boolean; pickup: boolean }; simulate?: boolean }) {
  const { restaurantId, products } = props;
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const extrasCats = props.categories.filter((c) => c.kind === "EXTRAS");
  const menuCats = props.categories.filter((c) => c.kind !== "EXTRAS");
  const extras = extrasCats.flatMap((c) => c.productIds).map((id) => byId.get(id)!).filter((p) => p && !p.outOfStock);

  const [step, setStep] = useState<Step>("welcome");
  const [mode, setMode] = useState<Mode>(props.modes.dineIn ? "DINE_IN" : "PICKUP");
  const [cat, setCat] = useState(menuCats[0]?.id ?? "");
  const [lines, setLines] = useState<Line[]>([]);
  const [picking, setPicking] = useState<Product | null>(null);
  const [noExtras, setNoExtras] = useState(false);
  const [preview, setPreview] = useState<{ totalCents: number; extrasDiscountCents: number; error?: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ number: number | null; totalCents: number; ticket: Ticket | null; simulated: boolean } | null>(null);
  const [idle, setIdle] = useState<number | null>(null);
  const lastTouch = useRef(Date.now());

  const reset = useCallback(() => {
    setStep("welcome"); setLines([]); setPicking(null); setNoExtras(false); setPreview(null); setError(""); setDone(null); setIdle(null);
    setCat(menuCats[0]?.id ?? "");
  }, [menuCats]);

  // Inactivité : question, puis retour à l'accueil (le panier est effacé).
  useEffect(() => {
    const touch = () => { lastTouch.current = Date.now(); setIdle(null); };
    window.addEventListener("pointerdown", touch);
    const id = setInterval(() => {
      if (step === "welcome") return;
      const quiet = Date.now() - lastTouch.current;
      if (step === "done") { if (quiet > DONE_S * 1000) reset(); return; }
      if (quiet > IDLE_MS + CONFIRM_S * 1000) reset();
      else if (quiet > IDLE_MS) setIdle(Math.ceil((IDLE_MS + CONFIRM_S * 1000 - quiet) / 1000));
    }, 1000);
    return () => { window.removeEventListener("pointerdown", touch); clearInterval(id); };
  }, [step, reset]);

  // Total exact (condiments offerts) calculé par le serveur, comme à la caisse.
  const payload = useCallback(() => ({
    restaurantId, mode, lines: lines.map((l) => ({ productId: l.productId, variantId: l.variantId, optionIds: l.optionIds, quantity: l.quantity })),
  }), [restaurantId, mode, lines]);
  const estimate = lines.reduce((a, l) => a + l.unitCents * l.quantity, 0);
  useEffect(() => {
    if (!lines.length) { setPreview(null); return; }
    const id = setTimeout(() => {
      kioskPreviewAction(payload())
        .then((r) => setPreview(r.ok ? r : { totalCents: estimate, extrasDiscountCents: 0, error: r.message }))
        .catch(() => {});
    }, 250);
    return () => clearTimeout(id);
  }, [payload, lines.length, estimate]);
  const total = preview?.totalCents ?? estimate;
  const count = lines.reduce((a, l) => a + l.quantity, 0);
  const hasExtras = lines.some((l) => byId.get(l.productId)?.isExtra);

  const add = (p: Product, variantId: string | null, optionIds: string[], quantity = 1) => {
    const v = p.variants.find((x) => x.id === variantId);
    const opts = p.optionGroups.flatMap((g) => g.options).filter((o) => optionIds.includes(o.id));
    const unit = (v?.priceCents ?? p.priceCents) + opts.reduce((a, o) => a + o.priceDeltaCents, 0);
    const key = `${p.id}|${variantId ?? ""}|${[...optionIds].sort().join(",")}`;
    setLines((ls) => {
      const found = ls.find((l) => l.key === key);
      if (found) return ls.map((l) => (l.key === key ? { ...l, quantity: Math.min(50, l.quantity + quantity) } : l));
      return [...ls, { key, productId: p.id, variantId, optionIds, quantity, name: p.name, detail: [v?.label, ...opts.map((o) => o.name)].filter(Boolean).join(" · "), unitCents: unit, image: p.image }];
    });
  };
  const tap = (p: Product) => {
    if (p.outOfStock) return;
    if (p.id.startsWith("offer_")) return add(p, null, p.optionGroups.flatMap((g) => g.options.map((o) => o.id)));
    setPicking(p);
  };
  const setQty = (key: string, q: number) => setLines((ls) => (q <= 0 ? ls.filter((l) => l.key !== key) : ls.map((l) => (l.key === key ? { ...l, quantity: Math.min(50, q) } : l))));

  const submit = async () => {
    setSending(true); setError("");
    const r = await kioskSubmitAction({ ...payload(), extrasDeclined: noExtras && !hasExtras }).catch(() => ({ ok: false as const, message: "Connexion perdue, réessayez." }));
    setSending(false);
    if (!r.ok) { setError(r.message); return; }
    setDone({ number: r.number, totalCents: r.totalCents, ticket: r.ticket, simulated: r.simulated });
    setStep("done");
    lastTouch.current = Date.now();
  };

  const start = (m: Mode) => { setMode(m); setStep("menu"); lastTouch.current = Date.now(); };
  const visible = (menuCats.find((c) => c.id === cat)?.productIds ?? []).map((id) => byId.get(id)!).filter(Boolean);

  // ───────── Accueil ─────────
  if (step === "welcome") {
    return (
      <main className="flex h-dvh select-none flex-col items-center justify-center gap-10 bg-ink px-6 text-center text-white">
        <div>
          <p className="font-display text-7xl sm:text-8xl">{props.brand}</p>
          <p className="mt-4 text-2xl text-white/70">Commandez ici, payez au comptoir</p>
        </div>
        <div className="grid w-full max-w-3xl gap-5 sm:grid-cols-2">
          {props.modes.dineIn && (
            <button type="button" onClick={() => start("DINE_IN")} className="rounded-[2rem] bg-white px-6 py-14 text-ink shadow-xl active:scale-95">
              <span className="block text-6xl" aria-hidden>🍽️</span>
              <span className="mt-4 block font-display text-4xl">Sur place</span>
            </button>
          )}
          {props.modes.pickup && (
            <button type="button" onClick={() => start("PICKUP")} className="rounded-[2rem] bg-brand-600 px-6 py-14 text-white shadow-xl active:scale-95">
              <span className="block text-6xl" aria-hidden>🛍️</span>
              <span className="mt-4 block font-display text-4xl">À emporter</span>
            </button>
          )}
        </div>
        <p className="animate-pulse text-xl text-white/60">Touchez pour commencer</p>
        {props.simulate && <p className="rounded-full bg-amber-400 px-6 py-2 text-lg font-extrabold text-ink">MODE SIMULATION : les commandes ne sont pas transmises à la caisse</p>}
      </main>
    );
  }

  // ───────── Numéro de commande ─────────
  if (step === "done" && done?.simulated) {
    return (
      <main className="flex h-dvh select-none flex-col items-center gap-5 overflow-y-auto bg-ink px-6 py-8 text-center text-white">
        <p className="rounded-full bg-amber-400 px-6 py-2 text-xl font-extrabold text-ink">SIMULATION : commande non transmise à la caisse</p>
        <p className="text-2xl text-white/80">Voici le ticket que la borne imprimera :</p>
        {done.ticket && <TicketPaper ticket={done.ticket} />}
        <button type="button" onClick={reset} className="rounded-2xl bg-white/10 px-10 py-5 text-2xl font-bold">Terminer</button>
      </main>
    );
  }

  if (step === "done" && done) {
    return (
      <main className="flex h-dvh select-none flex-col items-center justify-center gap-6 bg-ink px-6 text-center text-white" onClick={reset}>
        <p className="text-3xl text-white/80">Merci ! Votre numéro</p>
        <p className="font-display text-[10rem] leading-none text-brand-500">{done.number}</p>
        <div className="rounded-3xl bg-white px-10 py-6 text-ink">
          <p className="text-2xl font-bold">Payez au comptoir en donnant ce numéro</p>
          <p className="mt-2 font-display text-5xl">{eur(done.totalCents)}</p>
        </div>
        <p className="text-xl text-white/70">{mode === "DINE_IN" ? "Votre commande est préparée dès le paiement." : "Votre commande à emporter est préparée dès le paiement."}</p>
        <button type="button" onClick={reset} className="mt-4 rounded-2xl bg-white/10 px-10 py-5 text-2xl font-bold">Terminer</button>
      </main>
    );
  }

  return (
    <div className="flex h-dvh select-none flex-col overflow-hidden bg-neutral-100 text-ink">
      <header className="flex items-center gap-3 bg-ink px-5 py-3 text-white">
        <span className="font-display text-3xl">{props.brand}</span>
        <span className="rounded-full bg-white/15 px-4 py-1 text-lg font-bold">{mode === "DINE_IN" ? "🍽️ Sur place" : "🛍️ À emporter"}</span>
        <button type="button" onClick={reset} className="ml-auto rounded-xl bg-white/10 px-5 py-3 text-lg font-bold">✕ Recommencer</button>
      </header>

      {step === "menu" && (
        <div className="flex min-h-0 flex-1">
          <nav className="flex w-56 shrink-0 flex-col gap-2 overflow-y-auto bg-white p-3 shadow-sm">
            {menuCats.map((c) => (
              <button key={c.id} type="button" onClick={() => setCat(c.id)}
                className={`rounded-2xl px-4 py-5 text-left text-xl font-bold leading-tight ${cat === c.id ? "bg-brand-600 text-white" : "bg-neutral-100"}`}>{c.name}</button>
            ))}
          </nav>
          <section className="grid min-w-0 flex-1 auto-rows-min gap-4 overflow-y-auto p-4 [grid-template-columns:repeat(auto-fill,minmax(220px,1fr))]">
            {visible.map((p) => (
              <button key={p.id} type="button" onClick={() => tap(p)} disabled={p.outOfStock}
                className={`flex flex-col overflow-hidden rounded-3xl bg-white text-left shadow-sm active:scale-95 ${p.outOfStock ? "opacity-50" : ""}`}>
                <span className="relative block aspect-[4/3] w-full bg-neutral-200">
                  {p.image && <img src={p.image} alt="" className="h-full w-full object-cover" />}
                  {p.outOfStock && <span className="absolute left-3 top-3 rounded-full bg-red-600 px-3 py-1 text-sm font-bold text-white">Épuisé</span>}
                </span>
                <span className="flex flex-1 flex-col justify-between gap-2 p-4">
                  <span className="text-xl font-bold leading-tight">{p.name}</span>
                  <span className="text-2xl font-extrabold text-brand-700">{p.variants.length > 1 ? `dès ${eur(p.fromPriceCents)}` : eur(p.variants[0]?.priceCents ?? p.priceCents)}</span>
                </span>
              </button>
            ))}
          </section>
        </div>
      )}

      {step === "cart" && (
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          <div className="mx-auto max-w-4xl space-y-5">
            <h1 className="font-display text-5xl">Ma commande</h1>
            <ul className="divide-y rounded-3xl bg-white shadow-sm">
              {lines.map((l) => (
                <li key={l.key} className="flex items-center gap-4 p-4">
                  {l.image ? <img src={l.image} alt="" className="h-20 w-20 shrink-0 rounded-2xl object-cover" /> : <span className="h-20 w-20 shrink-0 rounded-2xl bg-neutral-100" />}
                  <div className="min-w-0 flex-1">
                    <p className="text-xl font-bold">{l.name}</p>
                    {l.detail && <p className="text-neutral-500">{l.detail}</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={() => setQty(l.key, l.quantity - 1)} className="h-14 w-14 rounded-2xl bg-neutral-100 text-3xl font-bold" aria-label="Retirer un">−</button>
                    <span className="w-10 text-center text-2xl font-bold">{l.quantity}</span>
                    <button type="button" onClick={() => setQty(l.key, l.quantity + 1)} className="h-14 w-14 rounded-2xl bg-neutral-100 text-3xl font-bold" aria-label="Ajouter un">+</button>
                  </div>
                  <span className="w-28 text-right text-xl font-bold">{l.unitCents * l.quantity ? eur(l.unitCents * l.quantity) : "offert"}</span>
                </li>
              ))}
              {!lines.length && <li className="p-8 text-center text-xl text-neutral-500">Votre panier est vide.</li>}
            </ul>

            {extras.length > 0 && lines.length > 0 && (
              <section className="rounded-3xl bg-white p-5 shadow-sm">
                <h2 className="font-display text-3xl">{extrasCats[0]?.name ?? "Condiments"}</h2>
                <p className="text-lg text-neutral-600">Sauces, gingembre, wasabi, baguettes… (une partie est offerte)</p>
                <div className="mt-4 grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(180px,1fr))]">
                  {extras.map((p) => {
                    const q = lines.filter((l) => l.productId === p.id).reduce((a, l) => a + l.quantity, 0);
                    return (
                      <button key={p.id} type="button" onClick={() => { setNoExtras(false); if (p.variants.length > 1 || p.optionGroups.length) setPicking(p); else add(p, p.variants[0]?.id ?? null, []); }}
                        className={`rounded-2xl p-4 text-left text-lg font-bold ${q ? "bg-brand-50 ring-2 ring-brand-600" : "bg-neutral-100"}`}>
                        {p.name}
                        <span className="block text-base font-semibold text-neutral-600">{(p.variants[0]?.priceCents ?? p.priceCents) ? `+ ${eur(p.variants[0]?.priceCents ?? p.priceCents)}` : "gratuit"}{q ? ` · ×${q}` : ""}</span>
                      </button>
                    );
                  })}
                  {!hasExtras && (
                    <button type="button" onClick={() => setNoExtras((x) => !x)} className={`rounded-2xl p-4 text-left text-lg font-bold ${noExtras ? "bg-ink text-white" : "bg-neutral-100"}`}>
                      Pas de condiments {noExtras ? "✓" : ""}
                    </button>
                  )}
                </div>
              </section>
            )}
          </div>
        </div>
      )}

      {/* Barre du bas : total et suite */}
      <footer className="flex items-center gap-4 border-t bg-white px-5 py-4 shadow-[0_-4px_16px_rgba(0,0,0,0.06)]">
        {step === "cart" ? (
          <button type="button" onClick={() => setStep("menu")} className="rounded-2xl bg-neutral-100 px-6 py-5 text-xl font-bold">‹ Continuer mes achats</button>
        ) : (
          <span className="text-xl text-neutral-600">{count ? `${count} article${count > 1 ? "s" : ""}` : "Touchez un plat pour l'ajouter"}</span>
        )}
        <div className="ml-auto text-right">
          {preview?.extrasDiscountCents ? <p className="text-base text-green-700">Condiments offerts : −{eur(preview.extrasDiscountCents)}</p> : null}
          <p className="font-display text-4xl">{eur(total)}</p>
        </div>
        {step === "menu" ? (
          <button type="button" disabled={!count} onClick={() => setStep("cart")} className="rounded-2xl bg-brand-600 px-8 py-5 text-2xl font-extrabold text-white disabled:bg-neutral-300">
            Ma commande ({count}) ›
          </button>
        ) : (
          <button type="button" disabled={!count || sending || !!preview?.error || (extras.length > 0 && !hasExtras && !noExtras)} onClick={submit}
            className="rounded-2xl bg-green-600 px-8 py-5 text-2xl font-extrabold text-white disabled:bg-neutral-300">
            {sending ? "Envoi…" : "Valider ma commande"}
          </button>
        )}
      </footer>
      {step === "cart" && (error || preview?.error || (extras.length > 0 && count > 0 && !hasExtras && !noExtras)) && (
        <p className="bg-amber-100 px-5 py-3 text-center text-lg font-semibold text-amber-900">
          {error || preview?.error || "Choisissez vos condiments, ou touchez « Pas de condiments »."}
        </p>
      )}

      {picking && <Picker product={picking} onClose={() => setPicking(null)} onAdd={(v, o, q) => { add(picking, v, o, q); setPicking(null); }} />}

      {idle !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
          <div className="max-w-xl rounded-[2rem] bg-white p-10 text-center">
            <p className="font-display text-5xl">Vous êtes toujours là ?</p>
            <p className="mt-3 text-xl text-neutral-600">Retour à l&apos;accueil dans {idle} s</p>
            <button type="button" onClick={() => setIdle(null)} className="mt-6 w-full rounded-2xl bg-brand-600 py-5 text-2xl font-extrabold text-white">Oui, je continue</button>
          </div>
        </div>
      )}
    </div>
  );
}

function Picker({ product: p, onClose, onAdd }: { product: Product; onClose: () => void; onAdd: (variantId: string | null, optionIds: string[], qty: number) => void }) {
  const [variant, setVariant] = useState<string | null>(p.variants.find((v) => !v.outOfStock)?.id ?? null);
  const [opts, setOpts] = useState<string[]>([]);
  const [qty, setQty] = useState(1);
  const toggle = (gId: string, oId: string) => {
    const g = p.optionGroups.find((x) => x.id === gId)!;
    setOpts((cur) => {
      if (cur.includes(oId)) return cur.filter((x) => x !== oId);
      const inGroup = cur.filter((x) => g.options.some((o) => o.id === x));
      if (g.maxSelect === 1) return [...cur.filter((x) => !inGroup.includes(x)), oId];
      if (g.maxSelect > 0 && inGroup.length >= g.maxSelect) return cur;
      return [...cur, oId];
    });
  };
  const missing = p.optionGroups.find((g) => g.options.filter((o) => opts.includes(o.id)).length < g.minSelect);
  const unit = (p.variants.find((v) => v.id === variant)?.priceCents ?? p.priceCents)
    + p.optionGroups.flatMap((g) => g.options).filter((o) => opts.includes(o.id)).reduce((a, o) => a + o.priceDeltaCents, 0);
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 sm:items-center sm:p-6" onClick={onClose}>
      <div className="flex max-h-[94dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-[2rem] bg-white sm:rounded-[2rem]" onClick={(e) => e.stopPropagation()}>
        {p.image && <img src={p.image} alt="" className="h-64 w-full shrink-0 object-cover" />}
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-6">
          <div>
            <h2 className="font-display text-4xl">{p.name}</h2>
            {p.description && <p className="mt-2 text-lg text-neutral-600">{p.description}</p>}
          </div>
          {p.variants.length > 1 && (
            <div className="grid grid-cols-2 gap-3">
              {p.variants.map((v) => (
                <button key={v.id} type="button" disabled={v.outOfStock} onClick={() => setVariant(v.id)}
                  className={`rounded-2xl p-4 text-left text-lg font-bold ${variant === v.id ? "bg-ink text-white" : "bg-neutral-100"} disabled:opacity-40`}>
                  {v.label}<span className="block text-xl">{eur(v.priceCents)}</span>
                </button>
              ))}
            </div>
          )}
          {p.optionGroups.map((g) => (
            <div key={g.id}>
              <p className="mb-2 text-xl font-bold">{g.name} <span className="text-base font-normal text-neutral-500">{g.minSelect > 0 ? "(obligatoire)" : g.maxSelect > 0 ? `(jusqu'à ${g.maxSelect})` : ""}</span></p>
              <div className="grid grid-cols-2 gap-3">
                {g.options.map((o) => (
                  <button key={o.id} type="button" onClick={() => toggle(g.id, o.id)}
                    className={`rounded-2xl p-4 text-left text-lg font-semibold ${opts.includes(o.id) ? "bg-brand-600 text-white" : "bg-neutral-100"}`}>
                    {o.name}{o.priceDeltaCents ? <span className="block">+ {eur(o.priceDeltaCents)}</span> : null}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-4 border-t p-5">
          <button type="button" onClick={onClose} className="rounded-2xl bg-neutral-100 px-6 py-5 text-xl font-bold">Annuler</button>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setQty((q) => Math.max(1, q - 1))} className="h-14 w-14 rounded-2xl bg-neutral-100 text-3xl font-bold" aria-label="Moins">−</button>
            <span className="w-10 text-center text-2xl font-bold">{qty}</span>
            <button type="button" onClick={() => setQty((q) => Math.min(20, q + 1))} className="h-14 w-14 rounded-2xl bg-neutral-100 text-3xl font-bold" aria-label="Plus">+</button>
          </div>
          <button type="button" disabled={!!missing} onClick={() => onAdd(variant, opts, qty)}
            className="ml-auto rounded-2xl bg-brand-600 px-8 py-5 text-2xl font-extrabold text-white disabled:bg-neutral-300">
            {missing ? `Choisir : ${missing.name}` : `Ajouter · ${eur(unit * qty)}`}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Aperçu du ticket de la borne (même contenu que l'impression), façon rouleau thermique 80 mm. */
function TicketPaper({ ticket }: { ticket: Ticket }) {
  const row = (l: TicketLine, i: number) => {
    switch (l.kind) {
      case "title": return <p key={i} className="text-center text-6xl font-black">{l.text}</p>;
      case "big": return <p key={i} className="text-center text-2xl font-extrabold">{l.text}</p>;
      case "center": return <p key={i} className="text-center">{l.text}</p>;
      case "text": return <p key={i} className={l.bold ? "font-bold" : ""}>{l.text}</p>;
      case "item": return (
        <div key={i}>
          <p className="flex justify-between gap-3 font-bold"><span>{l.qty} × {l.name}</span><span className="shrink-0">{l.price}</span></p>
          {l.details.map((d, j) => <p key={j} className="pl-5 text-sm">· {d}</p>)}
        </div>
      );
      case "pair": return <p key={i} className={`flex justify-between gap-3 ${l.bold ? "text-xl font-black" : ""}`}><span>{l.left}</span><span>{l.right}</span></p>;
      case "rule": return <hr key={i} className="my-1 border-dashed border-neutral-400" />;
      case "feed": return <div key={i} className="h-3" />;
    }
  };
  return (
    <div className="w-full max-w-sm space-y-1 rounded-sm bg-white px-5 py-6 text-left font-mono text-base text-black shadow-2xl">
      {ticket.lines.map(row)}
    </div>
  );
}
