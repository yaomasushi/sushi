import Link from "next/link";

const TABS = [
  { href: "/admin/configuration", label: "Général", icon: "🎛️" },
  { href: "/admin/reglages", label: "Textes & mentions légales", icon: "🛠️" },
  { href: "/admin/traductions", label: "Traductions", icon: "🌍" },
  { href: "/admin/api", label: "API & webhooks", icon: "🔌" },
] as const;

/** Onglets de la Configuration (regroupe les pages techniques sous une seule entrée du menu). */
export function ConfigTabs({ active }: { active: (typeof TABS)[number]["href"] }) {
  return (
    <nav aria-label="Configuration" className="flex flex-wrap gap-2 border-b border-neutral-200 pb-3">
      {TABS.map((t) => (
        <Link key={t.href} href={t.href} aria-current={t.href === active ? "page" : undefined}
          className={`inline-flex min-h-10 items-center gap-2 rounded-full px-4 text-sm font-semibold ring-1 ${t.href === active ? "bg-neutral-900 text-white ring-neutral-900" : "bg-white text-neutral-800 ring-neutral-300 hover:ring-neutral-500"}`}>
          <span aria-hidden>{t.icon}</span>{t.label}
        </Link>
      ))}
    </nav>
  );
}
