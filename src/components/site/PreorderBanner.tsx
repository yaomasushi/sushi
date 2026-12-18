import Link from "next/link";
import { closureLabel, type ClosureLike } from "@/lib/closures";

/**
 * Bandeau de l'accueil avant une fermeture exceptionnelle (ex. le 24/12 à partir de 16h00) :
 * invite à précommander pendant qu'il reste des créneaux.
 */
export function PreorderBanner({ closure, reason, orderHref, extra }: { closure: ClosureLike; reason: string; orderHref?: string; extra?: string }) {
  return (
    <section aria-label="Précommandes" className="bg-brand-600 text-white">
      <div className="wrap flex flex-col gap-4 py-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-white/80">{reason || "Fermeture exceptionnelle"} · pensez à précommander</p>
          <p className="mt-1 text-lg font-semibold leading-snug text-balance sm:text-xl">
            Fermeture exceptionnelle {closureLabel(closure).replace(/^L/, "l").replace(/^D/, "d")}.
          </p>
          <p className="mt-1 text-sm text-white/90">
            Réservez votre créneau dès maintenant, jusqu&apos;à plusieurs jours à l&apos;avance.{extra ? ` ${extra}` : ""}
          </p>
        </div>
        {orderHref && <Link href={orderHref} className="inline-flex min-h-12 shrink-0 items-center justify-center rounded-full bg-white px-7 font-semibold text-brand-700 transition hover:bg-brand-50">
          Précommander
        </Link>}
      </div>
    </section>
  );
}
