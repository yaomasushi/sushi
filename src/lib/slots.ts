import { addDays, hhmmOf, localDate, localHHMM, localWeekday, minutesOf, zonedTime } from "./time";

/**
 * Créneaux de retrait / livraison.
 * Une plage d'ouverture (ex. 10:00-14:00, midi) est découpée en créneaux de
 * `slotMinutes`. Un créneau est proposé si :
 *  - le restaurant n'est ni en pause (« fermer les commandes maintenant ») ni fermé ce jour-là ;
 *  - il commence au moins `prepMinutes` après l'ouverture de la plage ;
 *  - il laisse le temps de préparer (et de livrer) depuis maintenant ; en retrait,
 *    un créneau déjà commencé reste proposé tant que la commande peut être prête
 *    `PICKUP_READY_BEFORE_END` minutes avant sa fin (créneau 21h00-21h30 : commande
 *    possible jusqu'à 21h00 avec 20 min de préparation, prête à 21h20) ;
 *  - il n'est pas complet (`maxOrdersPerSlot`).
 * Tous les calculs se font dans le fuseau du restaurant (heure d'été comprise).
 */

export type Period = "LUNCH" | "DINNER";

export interface OpeningRange {
  weekday: number; // 0 = dimanche
  opens: string; // HH:MM
  closes: string;
  period: Period;
}

/** Horaires exceptionnels d'une date : remplacent ceux de la semaine ce jour-là. */
export interface SpecialRange {
  date: string; // AAAA-MM-JJ
  opens: string;
  closes: string;
  period: Period;
}

/** Plages d'ouverture d'une date : horaires exceptionnels s'il y en a, sinon ceux du jour de la semaine. */
export function rangesOn(date: string, hours: OpeningRange[], specials: SpecialRange[] = []): { opens: string; closes: string; period: Period }[] {
  const special = specials.filter((h) => h.date === date);
  const list = special.length ? special : hours.filter((h) => h.weekday === localWeekday(date));
  return [...list].sort((a, b) => minutesOf(a.opens) - minutesOf(b.opens));
}

export interface Closure {
  startDate: string; // AAAA-MM-JJ inclus
  endDate: string;
  /** Début le premier jour (HH:MM) ; vide = dès le matin. */
  startTime?: string;
  /** Fin le dernier jour (HH:MM) ; vide = jusqu'au soir. */
  endTime?: string;
}

export interface SlotSettings {
  prepMinutes: number;
  slotMinutes: number;
  maxOrdersPerSlot: number | null;
  maxDaysAhead: number;
  ordersPausedUntil: Date | null;
  timezone: string;
}

export interface Slot {
  start: Date;
  end: Date;
  /** « 12:15 » */
  label: string;
  period: Period;
  full: boolean;
}

export interface SlotDay {
  date: string;
  slots: Slot[];
}

export interface SlotQuery {
  now: Date;
  settings: SlotSettings;
  hours: OpeningRange[];
  closures: Closure[];
  /** Délai supplémentaire (ex. temps de livraison de la zone), en minutes. */
  extraMinutes?: number;
  /** Nombre de commandes déjà prises par début de créneau (clé : ISO). */
  taken?: Map<string, number>;
  /** Retrait (ou sur place) : le client vient chercher, voir PICKUP_READY_BEFORE_END. */
  pickup?: boolean;
  /** Horaires exceptionnels (remplacent ceux de la semaine à leur date). */
  specials?: SpecialRange[];
}

/** En retrait, la commande doit être prête au moins ce nombre de minutes avant la fin du créneau. */
export const PICKUP_READY_BEFORE_END = 10;

export function isPaused(settings: Pick<SlotSettings, "ordersPausedUntil">, now: Date): boolean {
  return !!settings.ordersPausedUntil && settings.ordersPausedUntil.getTime() > now.getTime();
}

/** Bornes d'une fermeture en heure locale, comparables comme texte (« 2026-12-24T16:00 »). */
function closureBounds(c: Closure): [string, string] {
  return [`${c.startDate}T${c.startTime || "00:00"}`, `${c.endDate}T${c.endTime || "24:00"}`];
}

/** Fermé toute la journée. */
export function isClosedOn(date: string, closures: Closure[]): boolean {
  return closures.some((c) => {
    const [from, to] = closureBounds(c);
    return from <= `${date}T00:00` && `${date}T24:00` <= to;
  });
}

/** Fermé sur une partie de la plage [début, fin[ (minutes depuis minuit, heure locale). */
export function isClosedDuring(date: string, startMinutes: number, endMinutes: number, closures: Closure[]): boolean {
  const s = `${date}T${hhmmOf(startMinutes)}`;
  const e = `${date}T${hhmmOf(endMinutes)}`;
  return closures.some((c) => {
    const [from, to] = closureBounds(c);
    return s < to && e > from;
  });
}

export function computeSlots(q: SlotQuery): SlotDay[] {
  const { now, settings, hours, closures } = q;
  if (isPaused(settings, now)) return [];
  const tz = settings.timezone;
  const step = Math.max(5, settings.slotMinutes);
  const earliest = now.getTime() + (settings.prepMinutes + (q.extraMinutes ?? 0)) * 60_000;
  const today = localDate(now, tz);
  const days: SlotDay[] = [];

  for (let i = 0; i <= settings.maxDaysAhead; i++) {
    const date = addDays(today, i);
    if (isClosedOn(date, closures)) continue;
    const ranges = rangesOn(date, hours, q.specials);
    const slots: Slot[] = [];
    for (const r of ranges) {
      const first = minutesOf(r.opens) + settings.prepMinutes;
      const last = minutesOf(r.closes) - step;
      // Premier créneau aligné sur l'horloge (créneaux d'1 h : 19h00-20h00, pas 19h30-20h30).
      const firstAligned = Math.ceil(first / step) * step;
      for (let m = firstAligned; m <= last; m += step) {
        if (isClosedDuring(date, m, m + step, closures)) continue;
        const start = zonedTime(date, hhmmOf(m), tz);
        const end = new Date(start.getTime() + step * 60_000);
        if (q.pickup ? end.getTime() - PICKUP_READY_BEFORE_END * 60_000 < earliest : start.getTime() < earliest) continue;
        const count = q.taken?.get(start.toISOString()) ?? 0;
        const full = settings.maxOrdersPerSlot !== null && count >= settings.maxOrdersPerSlot;
        slots.push({ start, end, label: `${hhmmOf(m).replace(":", "h")}-${hhmmOf(m + step).replace(":", "h")}`, period: r.period, full });
      }
    }
    if (slots.length) days.push({ date, slots });
  }
  return days;
}

/** Retrouve un créneau proposé (et non complet) à partir de son début ISO. */
export function findAvailableSlot(days: SlotDay[], startIso: string): Slot | null {
  for (const d of days) for (const s of d.slots) if (s.start.toISOString() === startIso && !s.full) return s;
  return null;
}

/** Ouvert en ce moment (pour l'affichage « Ouvert / Fermé »). */
export function isOpenAt(now: Date, hours: OpeningRange[], closures: Closure[], tz: string, specials: SpecialRange[] = []): boolean {
  const date = localDate(now, tz);
  if (isClosedOn(date, closures)) return false;
  const nowMin = minutesOf(localHHMM(now, tz));
  if (isClosedDuring(date, nowMin, nowMin + 1, closures)) return false;
  return rangesOn(date, hours, specials).some((h) => {
    const t = now.getTime();
    return zonedTime(date, h.opens, tz).getTime() <= t && t < zonedTime(date, h.closes, tz).getTime();
  });
}
