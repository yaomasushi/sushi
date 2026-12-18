/** Libellés des fermetures exceptionnelles (« Le 24/12, fermeture exceptionnelle à 16h »…). */

export interface ClosureLike {
  startDate: string;
  endDate: string;
  startTime?: string;
  endTime?: string;
}

const day = (d: string) => d.split("-").reverse().slice(0, 2).join("/");
/** « 16:00 » → « 16h », « 16:30 » → « 16h30 ». */
const hour = (t: string) => t.replace(/:00$/, "h").replace(":", "h");

/**
 * Phrase complète, la même partout (bandeau, page restaurant, back-office) :
 *  - heure de début seule → « Le 24/12, fermeture exceptionnelle à 16h »
 *  - heure de fin seule   → « Le 24/12, fermé jusqu'à 18h (ouverture exceptionnelle à 18h) »
 */
export function closureLabel(c: ClosureLike): string {
  const st = c.startTime ?? "";
  const et = c.endTime ?? "";
  if (c.startDate === c.endDate) {
    const d = `Le ${day(c.startDate)}`;
    if (st && et) return `${d}, fermeture exceptionnelle de ${hour(st)} à ${hour(et)}`;
    if (st) return `${d}, fermeture exceptionnelle à ${hour(st)}`;
    if (et) return `${d}, ouverture exceptionnelle à ${hour(et)}`;
    return `${d}, fermeture exceptionnelle toute la journée`;
  }
  return `Fermeture exceptionnelle du ${day(c.startDate)}${st ? ` à ${hour(st)}` : ""} ${et ? `au ${day(c.endDate)} à ${hour(et)}` : `au ${day(c.endDate)} inclus`}`;
}

/** Prochaine fermeture qui commence dans les `days` jours (bandeau « pensez à précommander »). */
export function upcomingClosure<T extends ClosureLike>(closures: T[], days = 10, now = new Date()): T | null {
  const soon = new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  return closures.find((c) => c.startDate <= soon) ?? null;
}
