import { describe, expect, it } from "vitest";
import { closureLabel } from "../closures";

describe("libellés de fermeture", () => {
  it("fermeture à une heure", () => {
    expect(closureLabel({ startDate: "2026-12-24", endDate: "2026-12-24", startTime: "16:00" })).toBe("Le 24/12, fermeture exceptionnelle à 16h");
  });
  it("journée entière, plage horaire, plusieurs jours", () => {
    expect(closureLabel({ startDate: "2026-12-25", endDate: "2026-12-25" })).toBe("Le 25/12, fermeture exceptionnelle toute la journée");
    expect(closureLabel({ startDate: "2026-12-24", endDate: "2026-12-24", startTime: "14:30", endTime: "18:00" })).toBe("Le 24/12, fermeture exceptionnelle de 14h30 à 18h");
    expect(closureLabel({ startDate: "2026-12-24", endDate: "2026-12-26" })).toBe("Fermeture exceptionnelle du 24/12 au 26/12 inclus");
  });
});
