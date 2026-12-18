import Link from "next/link";
import type { Prisma } from "@/generated/prisma/client";
import { adminRestaurant } from "@/lib/admin";
import { MODE_LABELS, PAYMENT_METHOD_LABELS, PAYMENT_STATUS_LABELS, STATUS_LABELS } from "@/lib/catalog-constants";
import { db } from "@/lib/db";
import { euros } from "@/lib/money";
import { addDays, formatDateTime, localDate, localHHMM, zonedTime } from "@/lib/time";

export const metadata = { title: "Historique des commandes" };

const PAGE = 50;
type SP = { p?: string; du?: string; au?: string; etat?: string; statut?: string; mode?: string; paiement?: string; origine?: string; q?: string; page?: string };

const PERIODS = [
  { id: "jour", label: "Aujourd'hui" },
  { id: "hier", label: "Hier" },
  { id: "7j", label: "7 jours" },
  { id: "30j", label: "30 jours" },
  { id: "mois", label: "Ce mois-ci" },
  { id: "moisprec", label: "Mois dernier" },
  { id: "tout", label: "Tout" },
] as const;

/** Regroupements simples des statuts (le statut précis reste dans « Plus de filtres »). */
const STATES = {
  cours: { label: "En cours", statuses: ["NEW", "ACCEPTED", "PREPARING", "READY", "OUT_FOR_DELIVERY"] },
  terminees: { label: "Terminées", statuses: ["COMPLETED"] },
  annulees: { label: "Annulées", statuses: ["CANCELLED"] },
} as const;

const STATUS_CHIP: Record<string, string> = {
  PENDING_PAYMENT: "bg-neutral-200 text-neutral-700",
  NEW: "bg-red-100 text-red-800",
  ACCEPTED: "bg-amber-100 text-amber-900",
  PREPARING: "bg-amber-100 text-amber-900",
  READY: "bg-sky-100 text-sky-900",
  OUT_FOR_DELIVERY: "bg-sky-100 text-sky-900",
  COMPLETED: "bg-green-100 text-green-800",
  CANCELLED: "bg-neutral-200 text-neutral-600 line-through",
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function periodRange(p: string, today: string): [string, string] | null {
  const month = today.slice(0, 7);
  switch (p) {
    case "jour": return [today, today];
    case "hier": return [addDays(today, -1), addDays(today, -1)];
    case "7j": return [addDays(today, -6), today];
    case "mois": return [`${month}-01`, today];
    case "moisprec": { const end = addDays(`${month}-01`, -1); return [`${end.slice(0, 7)}-01`, end]; }
    case "tout": return null;
    default: return [addDays(today, -29), today];
  }
}

export default async function History({ searchParams }: { searchParams: Promise<SP> }) {
  const { current } = await adminRestaurant("orders.view");
  const sp = await searchParams;
  const today = localDate(new Date());
  const q = (sp.q ?? "").trim().slice(0, 80);
  const custom = DATE.test(sp.du ?? "") || DATE.test(sp.au ?? "");
  // Une recherche sans période choisie cherche dans tout l'historique.
  const period = custom ? "perso" : sp.p && PERIODS.some((x) => x.id === sp.p) ? sp.p : q ? "tout" : "30j";
  const range: [string, string] | null = custom
    ? [DATE.test(sp.du ?? "") ? sp.du! : "2000-01-01", DATE.test(sp.au ?? "") ? sp.au! : today]
    : periodRange(period, today);
  const page = Math.max(1, Number(sp.page) || 1);
  const state = sp.etat && sp.etat in STATES ? (sp.etat as keyof typeof STATES) : "";

  // Recherche : chaque mot doit se retrouver (nom, téléphone, e-mail, référence, n°).
  const digits = q.replace(/[\s.\-()]/g, "");
  const phoneVariants = /^\+?\d{4,}$/.test(digits)
    ? [...new Set([digits, digits.replace(/^0/, "+33"), digits.replace(/^\+33/, "0")])]
    : [];
  const words = q.split(/\s+/).filter(Boolean);
  const search: Prisma.OrderWhereInput | null = q ? {
    OR: [
      ...phoneVariants.map((v) => ({ customerPhone: { contains: v } })),
      ...(/^\d+$/.test(q) ? [{ number: Number(q) }, { dailyNumber: Number(q) }] : []),
      { reference: { contains: q, mode: "insensitive" as const } },
      { customerEmail: { contains: q, mode: "insensitive" as const } },
      { AND: words.map((w) => ({ customerName: { contains: w, mode: "insensitive" as const } })) },
    ],
  } : null;

  const where: Prisma.OrderWhereInput = {
    restaurantId: current.id,
    ...(range ? { placedAt: { gte: zonedTime(range[0], "00:00"), lt: zonedTime(addDays(range[1], 1), "00:00") } } : {}),
    ...(sp.statut && sp.statut in STATUS_LABELS
      ? { status: sp.statut as keyof typeof STATUS_LABELS }
      : state ? { status: { in: [...STATES[state].statuses] } } : {}),
    ...(sp.mode && sp.mode in MODE_LABELS ? { mode: sp.mode as keyof typeof MODE_LABELS } : {}),
    ...(sp.paiement && sp.paiement in PAYMENT_METHOD_LABELS ? { paymentMethod: sp.paiement as keyof typeof PAYMENT_METHOD_LABELS } : {}),
    // Origine : commandes du nouveau site, ou historique importé de l'ancien site (hors comptabilité).
    ...(sp.origine === "nouveau" ? { source: { not: "IMPORT_WP" as const } } : sp.origine === "ancien" ? { source: "IMPORT_WP" as const } : {}),
    ...(search ?? {}),
  };
  const [orders, total, sum] = await Promise.all([
    db.order.findMany({ where, orderBy: { placedAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE }),
    db.order.count({ where }),
    db.order.aggregate({ where: { AND: [where, { status: { notIn: ["CANCELLED", "PENDING_PAYMENT"] } }] }, _sum: { totalCents: true }, _count: true }),
  ]);
  const valid = sum._count;

  /** Lien qui garde les filtres en cours et en change certains (retour page 1). */
  const href = (over: Partial<SP>) => {
    const next: SP = { ...sp, page: undefined, ...over };
    return `?${new URLSearchParams(Object.entries(next).filter(([, v]) => v) as [string, string][]).toString()}`;
  };
  const chip = (active: boolean) =>
    `rounded-full px-3.5 py-1.5 text-sm font-semibold ring-1 transition ${active ? "bg-neutral-900 text-white ring-neutral-900" : "bg-white text-neutral-800 ring-neutral-300 hover:ring-neutral-500"}`;
  const advanced = !!(sp.statut || sp.paiement || sp.origine || custom);
  const fmt = (d: string) => d.split("-").reverse().join("/");
  const anyFilter = !!(q || state || sp.mode || advanced || (sp.p && sp.p !== "30j"));

  return (
    <div className="space-y-4">
      <h1 className="text-5xl">Historique</h1>

      <section className="card space-y-4 p-4">
        {/* Recherche : un seul champ, garde les autres filtres */}
        <form className="flex gap-2">
          {Object.entries(sp).filter(([k, v]) => v && !["q", "page"].includes(k)).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          <input name="q" type="search" defaultValue={q} placeholder="Rechercher : nom du client, téléphone, e-mail, n° de commande…" className="input min-w-0 flex-1 text-lg" aria-label="Rechercher une commande" />
          <button className="btn-dark px-6">Rechercher</button>
        </form>

        <div className="flex flex-wrap items-center gap-2">
          <span className="w-16 text-sm font-semibold text-neutral-500">Période</span>
          {PERIODS.map((x) => <Link key={x.id} href={href({ p: x.id, du: undefined, au: undefined })} className={chip(period === x.id)}>{x.label}</Link>)}
          {custom && <span className={chip(true)}>{fmt(range![0])} → {fmt(range![1])}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-16 text-sm font-semibold text-neutral-500">État</span>
          <Link href={href({ etat: undefined, statut: undefined })} className={chip(!state && !sp.statut)}>Toutes</Link>
          {Object.entries(STATES).map(([k, v]) => <Link key={k} href={href({ etat: k, statut: undefined })} className={chip(state === k && !sp.statut)}>{v.label}</Link>)}
          <span className="mx-2 hidden h-6 w-px bg-neutral-200 sm:block" />
          <span className="text-sm font-semibold text-neutral-500">Mode</span>
          <Link href={href({ mode: undefined })} className={chip(!sp.mode)}>Tous</Link>
          {Object.entries(MODE_LABELS).map(([k, v]) => <Link key={k} href={href({ mode: k })} className={chip(sp.mode === k)}>{v}</Link>)}
        </div>

        <details open={advanced} className="rounded-xl bg-neutral-50 p-3">
          <summary className="cursor-pointer text-sm font-semibold">Plus de filtres (dates précises, statut, paiement, origine)</summary>
          <form className="mt-3 grid gap-3 sm:grid-cols-3 lg:grid-cols-6 lg:items-end">
            {q && <input type="hidden" name="q" value={q} />}
            {sp.mode && <input type="hidden" name="mode" value={sp.mode} />}
            <div><label className="label" htmlFor="du">Du</label><input id="du" name="du" type="date" defaultValue={range?.[0] ?? ""} className="input" /></div>
            <div><label className="label" htmlFor="au">Au</label><input id="au" name="au" type="date" defaultValue={range?.[1] ?? ""} className="input" /></div>
            <div><label className="label" htmlFor="statut">Statut précis</label>
              <select id="statut" name="statut" defaultValue={sp.statut ?? ""} className="input"><option value="">Tous</option>{Object.entries(STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            <div><label className="label" htmlFor="paiement">Paiement</label>
              <select id="paiement" name="paiement" defaultValue={sp.paiement ?? ""} className="input"><option value="">Tous</option>{Object.entries(PAYMENT_METHOD_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            <div><label className="label" htmlFor="origine">Origine</label>
              <select id="origine" name="origine" defaultValue={sp.origine ?? ""} className="input"><option value="">Toutes</option><option value="nouveau">Nouveau site</option><option value="ancien">Ancien site (archives)</option></select></div>
            <button className="btn-dark">Appliquer</button>
          </form>
        </details>
      </section>

      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <p className="text-lg text-neutral-800">
          <strong>{total}</strong> commande{total > 1 ? "s" : ""}
          {range ? <> du {fmt(range[0])} au {fmt(range[1])}</> : <> (tout l&apos;historique)</>}
          {valid > 0 && <> · <strong>{euros(sum._sum.totalCents ?? 0)}</strong> hors annulées · panier moyen {euros(Math.round((sum._sum.totalCents ?? 0) / valid))}</>}
        </p>
        {anyFilter && <Link href="/admin/commandes/historique" className="text-sm font-semibold underline">Réinitialiser les filtres</Link>}
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="bg-neutral-50 text-neutral-600">
            <tr><th className="p-3">Commande</th><th className="p-3">Client</th><th className="p-3">Passée le</th><th className="p-3">Créneau</th><th className="p-3">Mode</th><th className="p-3">Statut</th><th className="p-3">Paiement</th><th className="p-3 text-right">Total</th></tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {orders.map((o) => (
              <tr key={o.id} className="relative hover:bg-brand-50">
                <td className="p-3">
                  <Link href={`/admin/commandes/${o.id}`} className="font-semibold after:absolute after:inset-0 hover:underline">n° {o.dailyNumber}</Link>
                  <span className="block whitespace-nowrap text-xs text-neutral-500">{o.reference}</span>
                  {o.source === "IMPORT_WP" && <span className="chip mt-1 bg-neutral-200 text-neutral-700">Ancien site</span>}
                </td>
                <td className="p-3"><span className="font-medium">{o.customerName}</span><span className="block text-neutral-500">{o.customerPhone}</span></td>
                <td className="p-3 whitespace-nowrap">{formatDateTime(o.placedAt)}</td>
                <td className="p-3 whitespace-nowrap">{localDate(o.slotStart) === localDate(o.placedAt) ? "" : `${fmt(localDate(o.slotStart))} `}{localHHMM(o.slotStart)}</td>
                <td className="p-3">{MODE_LABELS[o.mode]}</td>
                <td className="p-3"><span className={`chip whitespace-nowrap ${STATUS_CHIP[o.status] ?? ""}`}>{STATUS_LABELS[o.status]}</span></td>
                <td className="p-3">{PAYMENT_METHOD_LABELS[o.paymentMethod]}<span className={`block ${o.paymentStatus === "PAID" ? "text-green-700" : "text-neutral-500"}`}>{PAYMENT_STATUS_LABELS[o.paymentStatus]}</span></td>
                <td className="p-3 text-right font-semibold whitespace-nowrap">{euros(o.totalCents)}</td>
              </tr>
            ))}
            {orders.length === 0 && <tr><td colSpan={8} className="p-6 text-center text-neutral-500">Aucune commande{q ? ` pour « ${q} »` : ""}.{anyFilter && <> <Link href="/admin/commandes/historique" className="underline">Réinitialiser les filtres</Link></>}</td></tr>}
          </tbody>
        </table>
      </div>
      <nav className="flex items-center gap-2" aria-label="Pages">
        {page > 1 && <Link href={`${href({})}&page=${page - 1}`} className="btn-ghost">← Précédent</Link>}
        {total > PAGE && <span className="text-sm text-neutral-600">Page {page} / {Math.ceil(total / PAGE)}</span>}
        {page * PAGE < total && <Link href={`${href({})}&page=${page + 1}`} className="btn-ghost">Suivant →</Link>}
      </nav>
      <p className="text-xs text-neutral-500">Les commandes « Ancien site » sont l&apos;historique importé de WordPress : consultables, mais hors comptabilité.</p>
    </div>
  );
}
