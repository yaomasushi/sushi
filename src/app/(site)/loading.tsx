/** Affiché tout de suite pendant le chargement d'une page du site (retour immédiat au clic). */
export default function Loading() {
  return (
    <div className="wrap grid min-h-[50vh] place-items-center py-20" role="status" aria-live="polite">
      <span className="h-10 w-10 animate-spin rounded-full border-4 border-line border-t-brand-600" />
      <span className="sr-only">Chargement…</span>
    </div>
  );
}
