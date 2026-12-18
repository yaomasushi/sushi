import { ConfigTabs } from "@/components/admin/ConfigTabs";
import Link from "next/link";
import { adminContext } from "@/lib/admin";
import { db } from "@/lib/db";
import { euros } from "@/lib/money";
import { addDays, localDate, zonedTime } from "@/lib/time";

export const metadata = { title: "Statistiques" };
export const dynamic = "force-dynamic";

type SP = { jours?: string };

const PAGE_NAMES: [RegExp, string][] = [
  [/^\/$/, "Accueil"],
  [/^\/commander\/[^/]+\/valider$/, "Validation de commande"],
  [/^\/commander\/[^/]+$/, "La carte"],
  [/^\/commander$/, "Choix du restaurant"],
  [/^\/commande\//, "Suivi de commande"],
  [/^\/livraison\/(.+)$/, "Livraison — $1"],
  [/^\/livraison$/, "Livraison"],
  [/^\/fidelite$/, "Fidélité"],
  [/^\/compte/, "Mon compte"],
  [/^\/restaurants\//, "Page du restaurant"],
];
const pageName = (p: string) => {
  for (const [re, name] of PAGE_NAMES) if (re.test(p)) return p.replace(re, name);
  return p;
};
const pct = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toFixed(1).replace(".", ",")} %` : "—");
const frDay = (d: string) => d.split("-").reverse().slice(0, 2).join("/");

export default async function StatsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const { current } = await adminContext("accounting.view");
  const days = [7, 30, 90].includes(Number((await searchParams).jours)) ? Number((await searchParams).jours) : 30;
  const today = localDate(new Date());
  const from = addDays(today, -(days - 1));

  const [visitorsByDay, pages, sources, orders] = await Promise.all([
    db.$queryRaw<{ date: string; n: bigint }[]>`SELECT "date", COUNT(*) AS n FROM "StatVisitor" WHERE "date" >= ${from} GROUP BY "date"`,
    db.$queryRaw<{ path: string; v: bigint }[]>`SELECT "path", SUM("views") AS v FROM "StatPage" WHERE "date" >= ${from} GROUP BY "path" ORDER BY v DESC`,
    db.$queryRaw<{ source: string; v: bigint }[]>`SELECT "source", SUM("visits") AS v FROM "StatSource" WHERE "date" >= ${from} GROUP BY "source" ORDER BY v DESC LIMIT 12`,
    db.order.findMany({
      where: {
        ...(current ? { restaurantId: current.id } : {}), source: "WEB", status: { notIn: ["PENDING_PAYMENT", "CANCELLED"] },
        placedAt: { gte: zonedTime(from, "00:00") },
      },
      select: { totalCents: true },
    }),
  ]);

  const perDay = new Map(visitorsByDay.map((r) => [r.date, Number(r.n)]));
  const series = Array.from({ length: days }, (_, i) => addDays(from, i)).map((d) => ({ date: d, n: perDay.get(d) ?? 0 }));
  const visitors = series.reduce((s, x) => s + x.n, 0);
  const views = pages.reduce((s, x) => s + Number(x.v), 0);
  const viewsOf = (test: (p: string) => boolean) => pages.filter((x) => test(x.path)).reduce((s, x) => s + Number(x.v), 0);
  const menuViews = viewsOf((p) => /^\/commander\/[^/]+$/.test(p));
  const checkoutViews = viewsOf((p) => /^\/commander\/[^/]+\/valider$/.test(p));
  const revenue = orders.reduce((s, o) => s + o.totalCents, 0);
  const max = Math.max(1, ...series.map((x) => x.n));
  const sourceTotal = sources.reduce((s, x) => s + Number(x.v), 0);

  const tiles = [
    { label: "Visiteurs", value: visitors.toLocaleString("fr-FR"), note: `sur ${days} jours` },
    { label: "Pages vues", value: views.toLocaleString("fr-FR"), note: visitors ? `${(views / visitors).toFixed(1).replace(".", ",")} par visiteur` : "" },
    { label: "Commandes en ligne", value: orders.length.toLocaleString("fr-FR"), note: euros(revenue) },
    { label: "Taux de commande", value: pct(orders.length, visitors), note: "commandes / visiteurs" },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <h1 className="text-5xl">Configuration</h1>
      <ConfigTabs active="/admin/statistiques" />
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="mr-auto text-3xl">Statistiques</h2>
        <div className="flex gap-2" role="group" aria-label="Période">
          {[7, 30, 90].map((d) => (
            <Link key={d} href={`/admin/statistiques?jours=${d}`} aria-current={d === days ? "true" : undefined}
              className={`rounded-full px-4 py-2 text-sm font-semibold ${d === days ? "bg-neutral-900 text-white" : "bg-white ring-1 ring-neutral-300"}`}>{d} jours</Link>
          ))}
        </div>
      </div>
      <p className="text-sm text-neutral-600">Visites du site public, sans cookie ni service extérieur : aucun bandeau de consentement n&apos;est nécessaire. Les robots et le back-office ne sont pas comptés.</p>

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map((x) => (
          <div key={x.label} className="card p-5">
            <p className="text-sm text-neutral-600">{x.label}</p>
            <p className="mt-1 text-4xl font-semibold tabular-nums">{x.value}</p>
            {x.note && <p className="mt-1 text-sm text-neutral-500">{x.note}</p>}
          </div>
        ))}
      </section>

      <section className="card p-5">
        <h2 className="text-3xl">Visiteurs par jour</h2>
        <div className="mt-4 flex h-48 items-end gap-[2px] border-b border-neutral-300" role="img" aria-label={`Visiteurs par jour sur ${days} jours : ${visitors} au total`}>
          {series.map((x) => (
            <div key={x.date} className="group relative flex h-full flex-1 items-end" title={`${frDay(x.date)} : ${x.n} visiteur${x.n > 1 ? "s" : ""}`}>
              <div className="w-full rounded-t-[4px] bg-brand-600 transition group-hover:bg-brand-700" style={{ height: `${(x.n / max) * 100}%`, minHeight: x.n ? 2 : 0 }} />
              <span className="pointer-events-none absolute -top-7 left-1/2 hidden -translate-x-1/2 whitespace-nowrap rounded bg-neutral-900 px-2 py-0.5 text-xs text-white group-hover:block">{frDay(x.date)} · {x.n}</span>
            </div>
          ))}
        </div>
        <div className="mt-1 flex justify-between text-xs text-neutral-500"><span>{frDay(from)}</span><span>max {max}</span><span>{frDay(today)}</span></div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card p-5">
          <h2 className="text-3xl">Du visiteur à la commande</h2>
          <table className="mt-3 w-full text-sm">
            <tbody className="divide-y">
              <tr><td className="py-2">Visiteurs</td><td className="py-2 text-right font-semibold tabular-nums">{visitors}</td><td className="py-2 text-right text-neutral-500">100 %</td></tr>
              <tr><td className="py-2">Ont ouvert la carte (pages vues)</td><td className="py-2 text-right font-semibold tabular-nums">{menuViews}</td><td className="py-2 text-right text-neutral-500">—</td></tr>
              <tr><td className="py-2">Sont allés jusqu&apos;à la validation (pages vues)</td><td className="py-2 text-right font-semibold tabular-nums">{checkoutViews}</td><td className="py-2 text-right text-neutral-500">—</td></tr>
              <tr><td className="py-2">Ont commandé</td><td className="py-2 text-right font-semibold tabular-nums">{orders.length}</td><td className="py-2 text-right text-neutral-500">{pct(orders.length, visitors)}</td></tr>
            </tbody>
          </table>
        </section>

        <section className="card p-5">
          <h2 className="text-3xl">D&apos;où viennent les visiteurs</h2>
          {sources.length === 0 ? <p className="mt-3 text-sm text-neutral-500">Pas encore de données.</p> : (
            <table className="mt-3 w-full text-sm">
              <tbody className="divide-y">
                {sources.map((x) => (
                  <tr key={x.source}><td className="py-2">{x.source}</td><td className="py-2 text-right font-semibold tabular-nums">{Number(x.v)}</td><td className="py-2 text-right text-neutral-500">{pct(Number(x.v), sourceTotal)}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>

      <section className="card p-5">
        <h2 className="text-3xl">Pages les plus vues</h2>
        {pages.length === 0 ? <p className="mt-3 text-sm text-neutral-500">Pas encore de données : les visites sont comptées à partir d&apos;aujourd&apos;hui.</p> : (
          <table className="mt-3 w-full text-sm">
            <thead><tr className="text-left text-neutral-500"><th className="py-2 font-normal">Page</th><th className="py-2 text-right font-normal">Vues</th></tr></thead>
            <tbody className="divide-y">
              {pages.slice(0, 20).map((x) => (
                <tr key={x.path}><td className="py-2">{pageName(x.path)} <span className="text-xs text-neutral-400">{x.path}</span></td><td className="py-2 text-right font-semibold tabular-nums">{Number(x.v)}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
