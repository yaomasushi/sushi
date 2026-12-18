/** Libellés des fermetures exceptionnelles (« Le 24/12 à partir de 16h00 »…). */

export interface ClosureLike {
  startDate: string;
  endDate: string;
  startTime?: string;
  endTime?: string;
}

const day = (d: string) => d.split("-").reverse().slice(0, 2).join("/");
const hour = (t: string) => t.replace(":", "h");

export function closureLabel(c: ClosureLike): string {
  const st = c.startTime ?? "";
  const et = c.endTime ?? "";
  if (c.startDate === c.endDate) {
    if (st && et) return `Le ${day(c.startDate)} de ${hour(st)} à ${hour(et)}`;
    if (st) return `Le ${day(c.startDate)} à partir de ${hour(st)}`;
    if (et) return `Le ${day(c.startDate)} jusqu'à ${hour(et)}`;
    return `Le ${day(c.startDate)}`;
  }
  return `Du ${day(c.startDate)}${st ? ` à partir de ${hour(st)}` : ""} au ${day(c.endDate)}${et ? ` jusqu'à ${hour(et)}` : " inclus"}`;
}

/** Prochaine fermeture qui commence dans les `days` jours (bandeau « pensez à précommander »). */
export function upcomingClosure<T extends ClosureLike>(closures: T[], days = 10, now = new Date()): T | null {
  const soon = new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  return closures.find((c) => c.startDate <= soon) ?? null;
}
