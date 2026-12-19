import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/admin/forms";
import { requireStaffNo2faCheck } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { changePasswordAction, revokePhoneAction } from "../actions";

import { PasswordInput } from "@/components/PasswordInput";
export const dynamic = "force-dynamic";

export default async function SecurityPage() {
  const ctx = await requireStaffNo2faCheck();
  const phones = await db.session.findMany({
    where: { userId: ctx.user.id, platform: { not: "" }, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    select: { id: true, userAgent: true, createdAt: true, lastSeenAt: true, pushToken: true },
  });
  const when = (d: Date) => d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

  return (
    <div className="min-h-dvh bg-neutral-100 px-4 py-10">
      <div className="mx-auto max-w-xl space-y-6">
        <Link href="/admin" className="text-sm font-semibold underline">← Retour au back-office</Link>
        <h1 className="text-5xl">Sécurité du compte</h1>


        <section className="card p-6">
          <h2 className="text-3xl">Changer de mot de passe</h2>
          <ActionForm action={changePasswordAction} className="mt-3 grid gap-3" resetOnSuccess>
            <div><label className="label" htmlFor="cur">Mot de passe actuel</label><PasswordInput id="cur" name="current" autoComplete="current-password" required className="input" /></div>
            <div><label className="label" htmlFor="new">Nouveau (10 caractères minimum)</label><PasswordInput id="new" name="next" autoComplete="new-password" minLength={10} required className="input" /></div>
            <div><label className="label" htmlFor="conf">Confirmer</label><PasswordInput id="conf" name="confirm" autoComplete="new-password" minLength={10} required className="input" /></div>
            <SubmitButton className="btn-dark">Modifier</SubmitButton>
          </ActionForm>
        </section>

        <section className="card p-6">
          <h2 className="text-3xl">Application Yaoma Gérant</h2>
          <p className="mt-1 text-sm text-neutral-700">Téléphones connectés à votre compte. Téléphone perdu ou changé : déconnectez-le ici (changer de mot de passe les déconnecte tous).</p>
          {phones.length === 0 ? <p className="mt-3 text-sm text-neutral-600">Aucun téléphone connecté.</p> : (
            <ul className="mt-3 divide-y divide-neutral-200">
              {phones.map((p) => (
                <li key={p.id.slice(0, 12)} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0 text-sm">
                    <p className="font-semibold">📱 {p.userAgent || "Téléphone"}</p>
                    <p className="text-neutral-600">Connecté le {when(p.createdAt)}{p.lastSeenAt ? ` · vu le ${when(p.lastSeenAt)}` : ""} · notifications {p.pushToken ? "activées" : "désactivées"}</p>
                  </div>
                  <form action={revokePhoneAction}><input type="hidden" name="ref" value={p.id.slice(0, 16)} /><button className="btn-ghost text-sm">Déconnecter</button></form>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
