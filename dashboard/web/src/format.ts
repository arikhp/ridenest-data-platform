// Number / date formatting shared by cards, charts and tables.
const eur0 = new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const eur2 = new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const int = new Intl.NumberFormat("en-IE", { maximumFractionDigits: 0 });
const one = new Intl.NumberFormat("en-IE", { maximumFractionDigits: 1, minimumFractionDigits: 1 });

export function eurCompact(v: number | null | undefined): string {
  if (v == null || Number.isNaN(v)) return "—";
  const a = Math.abs(v);
  if (a >= 1_000_000) return `€${(v / 1_000_000).toFixed(2)}M`;
  if (a >= 10_000) return `€${(v / 1_000).toFixed(1)}k`;
  return eur0.format(v);
}
export const eur = (v: number | null | undefined) => (v == null ? "—" : eur2.format(v));
export const num = (v: number | null | undefined) => (v == null ? "—" : int.format(v));
export const dec1 = (v: number | null | undefined) => (v == null ? "—" : one.format(v));
export const pct = (v: number | null | undefined, digits = 1) => (v == null ? "—" : `${(v * 100).toFixed(digits)}%`);

/** Relative change current vs prior; null when there is no prior to compare with. */
export function change(current: number | null | undefined, prior: number | null | undefined): number | null {
  if (current == null || prior == null || prior === 0) return null;
  return (current - prior) / Math.abs(prior);
}

const dShort = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const dLong = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const mShort = new Intl.DateTimeFormat("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" });
const asDate = (iso: string) => new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso.endsWith("Z") ? iso : `${iso}Z`);
export const dayShort = (iso: string) => dShort.format(asDate(iso));
export const dayLong = (iso: string) => dLong.format(asDate(iso));
export const monthShort = (iso: string) => mShort.format(asDate(iso));

export function ago(minutes: number | null | undefined): string {
  if (minutes == null) return "no data";
  if (minutes < 1) return "just now";
  if (minutes < 90) return `${Math.round(minutes)} min ago`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / 1440)} days ago`;
}
