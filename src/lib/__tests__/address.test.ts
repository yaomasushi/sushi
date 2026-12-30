import { describe, expect, it } from "vitest";
import { keepHouseNumber } from "../text-utils";

describe("numéro de maison gardé quand on choisit une suggestion d'adresse", () => {
  it("rue seule proposée : le numéro tapé est conservé", () => {
    expect(keepHouseNumber("350 chemin de pibe", "Chemin de Piberaud")).toBe("350 Chemin de Piberaud");
    expect(keepHouseNumber("523b chemin de la ser", "Chemin de la Sereine")).toBe("523b Chemin de la Sereine");
    expect(keepHouseNumber("12 bis route", "Route de Lourmarin")).toBe("12 bis Route de Lourmarin");
  });
  it("suggestion déjà numérotée : elle est prise telle quelle", () => {
    expect(keepHouseNumber("350 chemin", "350 Chemin de Piberaud")).toBe("350 Chemin de Piberaud");
  });
  it("rien de tapé comme numéro : la suggestion seule", () => {
    expect(keepHouseNumber("route des jard", "Route des Jardinettes")).toBe("Route des Jardinettes");
    expect(keepHouseNumber("bastide", "Bastide Neuve")).toBe("Bastide Neuve");
  });
});
