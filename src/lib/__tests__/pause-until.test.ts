import { describe, expect, it } from "vitest";
import { INDEFINITE, pauseUntilFor } from "../pause";

describe("pause des commandes : fin de la pause choisie", () => {
  const now = new Date("2026-12-19T18:00:00Z"); // 19 h à Paris
  it("minutes, journée, date incluse, nouvel ordre, réouverture", () => {
    expect(pauseUntilFor("30", "", "Europe/Paris", now)!.toISOString()).toBe("2026-12-19T18:30:00.000Z");
    expect(pauseUntilFor("today", "", "Europe/Paris", now)!.toISOString()).toBe("2026-12-19T23:00:00.000Z");
    expect(pauseUntilFor("date", "2026-12-24", "Europe/Paris", now)!.toISOString()).toBe("2026-12-24T23:00:00.000Z");
    expect(pauseUntilFor("indefinite", "", "Europe/Paris", now)).toEqual(INDEFINITE);
    expect(pauseUntilFor("", "", "Europe/Paris", now)).toBeNull();
  });
  it("refuse une date passée ou mal écrite", () => {
    expect(pauseUntilFor("date", "2026-12-01", "Europe/Paris", now)).toBeUndefined();
    expect(pauseUntilFor("date", "24/12", "Europe/Paris", now)).toBeUndefined();
  });
});
