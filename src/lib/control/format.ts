const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });

/** ₹1,23,456.78: Indian digit grouping, which is how callers say amounts. */
export const formatInr = (n: number) => inr.format(n);

/** "ending 4821": the only form in which an account or card number ever leaves the backend. */
export const last4 = (value: string) => value.replace(/\D/g, "").slice(-4);

/** Keeps the last 10 digits of an Indian number: +91 98765 43210 → 9876543210. */
export function normalizeMobile(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const d = raw.replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : null;
}

/** Masks card, account and phone numbers (9+ digits, spaces or dashes allowed) that a model may have written into free text. */
export const maskLongNumbers = (s: string) =>
  s.replace(/\d(?:[ -]?\d){8,}/g, (m) => `[number ending ${m.replace(/\D/g, "").slice(-4)}]`);

/** Whole days from today to an ISO date (negative if past). */
export function daysUntil(isoDate: string, now = new Date()): number {
  const target = Date.UTC(+isoDate.slice(0, 4), +isoDate.slice(5, 7) - 1, +isoDate.slice(8, 10));
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((target - today) / 86_400_000);
}
