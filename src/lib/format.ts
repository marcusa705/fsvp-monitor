export const fmtDate = (d: string | null | undefined) =>
  d ? new Date(d.length === 10 ? `${d}T12:00:00Z` : d).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }) : "—";
export const fmtDateTime = (d: string | null | undefined) =>
  d ? new Date(d).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) : "—";
export const label = (s: string | null | undefined) => (s ? s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "—");
export const daysUntil = (d: string) => Math.round((Date.parse(`${d}T12:00:00Z`) - Date.parse(`${new Date().toISOString().slice(0, 10)}T12:00:00Z`)) / 864e5);
export const COUNTRY: Record<string, string> = { IT: "Italy", VN: "Vietnam", MX: "Mexico", PE: "Peru", IN: "India", TR: "Türkiye", CL: "Chile", TH: "Thailand", ES: "Spain", GR: "Greece", EC: "Ecuador", BO: "Bolivia", PT: "Portugal", BR: "Brazil", CA: "Canada", CN: "China" };
export const country = (c: string | null | undefined) => (c ? `${COUNTRY[c] ?? c}` : "—");
/** YYYY-MM-DD n days from now (server components: request-time "today"). */
export const isoDaysFromNow = (n: number) => new Date(new Date().getTime() + n * 864e5).toISOString().slice(0, 10);
/** True if an ISO timestamp is missing or older than `hours`. */
export const olderThan = (ts: string | null | undefined, hours: number) => !ts || new Date().getTime() - Date.parse(ts) > hours * 36e5;
