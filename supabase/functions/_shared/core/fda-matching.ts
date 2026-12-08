/**
 * Firm-name matching used when FDA files a record under a name rather than our
 * supplier's FEI (import refusals and compliance actions often name the shipper;
 * recalls are only searchable by firm). Ported from Vettly 1 fda-monitor v15/v16.
 * Name matches are ALWAYS flagged needs_match_review — a person confirms them.
 */

/** Words that carry no identity (legal forms, generic trade words, articles). */
export const GENERIC_WORDS =
  /^(LTD|LTDA|INC|LLC|SA|SAC|SARL|SRL|SPA|AG|GMBH|BV|NV|CV|PLC|PTE|PVT|PRIVATE|PUBLIC|S|A|CO|CORP|CORPORATION|COMPANY|LIMITED|LDA|GROUP|EXPORT|EXPORTS|IMPORT|TRADING|INTERNATIONAL|FOOD|FOODS|ALIMENTOS|ALIMENTARES|PRODUTOS|INDUSTRIA|INDUSTRIAL|COMERCIO|AGRICOLA|THE|AND|DE|DA|DO|DOS|DAS|DEL|LA|LAS|LOS|EL|LE|ET|E|Y|OF|FILHOS|JSC)$/;

export const normName = (x: string) => x.toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Z0-9 ]/g, " ");

/** Distinctive words of a firm name (two-letter words count: "KJ World" ≠ every "World"). */
export function significantWords(name: string): string[] {
  return normName(name.replace(/\(.*?\)/g, " "))
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !GENERIC_WORDS.test(w));
}

/** The single most selective word to send to an FDA search filter. */
export function searchKey(name: string): string | null {
  const words = significantWords(name);
  if (words.length) return words.reduce((a, b) => (b.length > a.length ? b : a));
  const whole = normName(name).replace(/\s+/g, " ").trim();
  return whole || null;
}

/** Every distinctive word of our supplier's name must appear as a whole word in the FDA firm name. */
export function nameMatches(ourName: string, fdaName: string): boolean {
  const words = significantWords(ourName);
  const hay = ` ${normName(fdaName).replace(/\s+/g, " ").trim()} `;
  if (!words.length) return hay.trim() === normName(ourName).replace(/\s+/g, " ").trim();
  return words.every((w) => hay.includes(` ${w} `));
}

/** Same firm: identical FEI, or same country + same leading word + at most one extra distinctive word. */
export function sameFirm(
  ours: { name: string; country: string | null; fei: string | null },
  theirs: { name: string; country: string | null; fei: string | null },
): boolean {
  if (ours.fei && theirs.fei && ours.fei === theirs.fei) return true;
  if (!theirs.fei || !ours.country || !theirs.country || ours.country !== theirs.country) return false;
  const a = significantWords(ours.name);
  const b = significantWords(theirs.name);
  if (!a.length || !b.length || a[0] !== b[0]) return false;
  return a.every((w) => b.includes(w)) && b.filter((w) => !a.includes(w)).length <= 1;
}

/** ISO-2 → English country name used by openFDA's `country` field. */
export const COUNTRY_NAMES: Record<string, string> = {
  AE: "United Arab Emirates", AR: "Argentina", AU: "Australia", BR: "Brazil", CA: "Canada", CL: "Chile",
  CN: "China", CO: "Colombia", CR: "Costa Rica", DO: "Dominican Republic", EC: "Ecuador", EG: "Egypt",
  ES: "Spain", FR: "France", GR: "Greece", GT: "Guatemala", HK: "Hong Kong", ID: "Indonesia", IN: "India",
  IT: "Italy", JP: "Japan", KR: "South Korea", LK: "Sri Lanka", MA: "Morocco", MX: "Mexico", MY: "Malaysia",
  NL: "Netherlands", NZ: "New Zealand", PE: "Peru", PH: "Philippines", PK: "Pakistan", PT: "Portugal",
  SG: "Singapore", TH: "Thailand", TR: "Turkey", VN: "Vietnam", ZA: "South Africa",
};
export const countryName = (iso2: string) => COUNTRY_NAMES[iso2] ?? iso2;
