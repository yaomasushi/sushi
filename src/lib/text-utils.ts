/** Slug ASCII stable : « Poké Thon – 6 pièces » → « poke-thon-6-pieces ». */
export function slugify(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " et ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

/**
 * Suggestion choisie : la base nationale ne connaît pas toujours le numéro de la maison (routes, chemins)
 * et propose alors la rue seule. On garde le numéro tapé par le client (« 523b », « 12 bis »…).
 */
export function keepHouseNumber(typed: string, picked: string): string {
  if (/^\s*\d/.test(picked)) return picked;
  const m = typed.trim().match(/^(\d+\s*(?:bis|ter|quater|[a-z])?)(?=[\s,]|$)/i);
  return m ? `${m[1]!.replace(/\s+/g, " ").trim()} ${picked}` : picked;
}
