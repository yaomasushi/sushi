import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/admin/forms";
import { requireStaffNo2faCheck } from "@/lib/auth/session";
import { changePasswordAction } from "../actions";

import { PasswordInput } from "@/components/PasswordInput";
export const dynamic = "force-dynamic";

export default async function SecurityPage() {
  await requireStaffNo2faCheck();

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
      </div>
    </div>
  );
}
