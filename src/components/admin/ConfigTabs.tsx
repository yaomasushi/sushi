import Link from "next/link";
import { adminContext } from "@/lib/admin";
import { can, type Permission } from "@/lib/permissions";

/** Onglets de la Configuration : pages de gestion regroupées sous une seule entrée du menu. */
export const CONFIG_TABS: { href: string; label: string; icon: string; perm: Permission }[] = [
  { href: "/admin/configuration", label: "Général", icon: "🎛️", perm: "tech.config" },
  { href: "/admin/reglages", label: "Textes & mentions légales", icon: "🛠️", perm: "tech.config" },
  { href: "/admin/traductions", label: "Traductions", icon: "🌍", perm: "tech.config" },
  { href: "/admin/api", label: "API & webhooks", icon: "🔌", perm: "tech.config" },
  { href: "/admin/statistiques", label: "Statistiques", icon: "📈", perm: "accounting.view" },
  { href: "/admin/utilisateurs", label: "Utilisateurs", icon: "👥", perm: "users.manage" },
  { href: "/admin/journal", label: "Journal", icon: "📜", perm: "audit.view" },
];

export async function ConfigTabs({ active }: { active: string }) {
  const { staff, current } = await adminContext();
  const tabs = CONFIG_TABS.filter((t) => can(staff.actor, t.perm, current?.id));
  return (
    <nav aria-label="Configuration" className="flex flex-wrap gap-2 border-b border-neutral-200 pb-3">
      {tabs.map((t) => (
        <Link key={t.href} href={t.href} aria-current={t.href === active ? "page" : undefined}
          className={`inline-flex min-h-10 items-center gap-2 rounded-full px-4 text-sm font-semibold ring-1 ${t.href === active ? "bg-neutral-900 text-white ring-neutral-900" : "bg-white text-neutral-800 ring-neutral-300 hover:ring-neutral-500"}`}>
          <span aria-hidden>{t.icon}</span>{t.label}
        </Link>
      ))}
    </nav>
  );
}
