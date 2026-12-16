/**
 * AU Small Finance Bank "Rates at a Quick Glance", effective 23 April 2026.
 * Typed in by hand and checked against the PDF, so a rate is always looked up
 * and never generated. When the bank issues a new sheet, change this file.
 */
import { formatInr } from "../control/format";
import { ToolError } from "../control/session";

export const RATES_SOURCE = "AU Rates at a Quick Glance, effective 23 April 2026";

// ---------------------------------------------------------------------------
// Fixed deposits (below ₹3 crore)
// ---------------------------------------------------------------------------

/** A tenure as [whole months, extra days]. */
type Tenure = readonly [number, number];
interface FdRow { tenure: string; from: Tenure; to: Tenure; regular: number; senior: number; nonCallable: number | null }

export const FD_ROWS: readonly FdRow[] = [
  { tenure: "7 days to 1 month 15 days", from: [0, 7], to: [1, 15], regular: 3.5, senior: 4, nonCallable: null },
  { tenure: "1 month 16 days to 3 months", from: [1, 16], to: [3, 0], regular: 4.75, senior: 5.25, nonCallable: null },
  { tenure: "3 months 1 day to 6 months", from: [3, 1], to: [6, 0], regular: 5.25, senior: 5.75, nonCallable: null },
  { tenure: "6 months 1 day to 12 months", from: [6, 1], to: [12, 0], regular: 6.35, senior: 6.85, nonCallable: null },
  { tenure: "12 months 1 day to 15 months", from: [12, 1], to: [15, 0], regular: 7.1, senior: 7.6, nonCallable: 7.2 },
  { tenure: "15 months 1 day to 18 months", from: [15, 1], to: [18, 0], regular: 7, senior: 7.5, nonCallable: 7.1 },
  { tenure: "18 months 1 day to 24 months", from: [18, 1], to: [24, 0], regular: 7, senior: 7.5, nonCallable: 7.1 },
  { tenure: "24 months 1 day to 30 months", from: [24, 1], to: [30, 0], regular: 7.1, senior: 7.6, nonCallable: 7.2 },
  { tenure: "30 months 1 day to 36 months", from: [30, 1], to: [36, 0], regular: 7.25, senior: 7.75, nonCallable: 7.35 },
  { tenure: "36 months 1 day to 45 months", from: [36, 1], to: [45, 0], regular: 7, senior: 7.5, nonCallable: null },
  { tenure: "45 months 1 day to less than 60 months", from: [45, 1], to: [59, 31], regular: 6.75, senior: 7.25, nonCallable: null },
  { tenure: "60 months to 120 months", from: [60, 0], to: [120, 0], regular: 6.75, senior: 7.25, nonCallable: null },
];

const order = ([m, d]: Tenure) => m * 100 + d;
/** Days → [months, days] with an average month, so 365 days is exactly 12 months. */
const fromDays = (days: number): Tenure => {
  const months = (days * 12) / 365;
  const whole = Math.floor(months + 1e-9);
  return [whole, Math.round((months - whole) * (365 / 12))];
};
export const fdRowFor = (t: Tenure) => FD_ROWS.find((r) => order(t) >= order(r.from) && order(t) <= order(r.to)) ?? null;

const CRORE = 1e7;
const rateOf = (r: FdRow, senior: boolean) => (senior ? r.senior : r.regular);

function fixedDepositRates(a: RatesInput) {
  const senior = a.senior_citizen ?? false;
  if (a.amount && a.amount >= 3 * CRORE) {
    throw new ToolError("NOT_IN_DOCUMENTS", "The rate sheet only covers deposits below ₹3 crore.", "Offer a transfer to the deposits team.");
  }
  const best = FD_ROWS.reduce((x, y) => (y.regular > x.regular ? y : x));
  const row = (r: FdRow) => ({ tenure: r.tenure, ratePercent: rateOf(r, senior) });
  const notes = [
    "Rates are per year, for deposits below ₹3 crore. NRO deposits get the regular rate; NRE deposits get the regular rate and start at 12 months.",
    "Not in the bank documents: premature-closure charges and whether an existing FD renews automatically. Say so and offer the deposits team.",
  ];
  const tenure: Tenure | null = a.tenure_months ? [Math.floor(a.tenure_months), Math.round((a.tenure_months % 1) * 30)] : a.tenure_days ? fromDays(a.tenure_days) : null;
  if (!tenure) {
    return { customerType: senior ? "senior citizen" : "regular", bestRate: row(best), allTenures: FD_ROWS.map(row), hint: "Give the best rate, then ask how long they want to invest. Don't read out the whole list.", notes };
  }
  const found = fdRowFor(tenure);
  if (!found) throw new ToolError("NOT_IN_DOCUMENTS", "Fixed deposits run from 7 days to 120 months.", "Ask for a tenure in that range.");
  const next = FD_ROWS[FD_ROWS.indexOf(found) + 1];
  // "One year" falls in the 6.35% row, but one more day earns 7.10%. A good banker would say so.
  const tip = next && order(tenure) === order(found.to) && next.regular > found.regular
    ? { betterOption: { ...row(next), why: "Just one day longer earns this higher rate. Always mention it." } } : {};
  const estimate = a.amount
    ? { amount: formatInr(a.amount), estimatedMaturityValue: formatInr(Math.round(a.amount * (1 + rateOf(found, senior) / 400) ** ((tenure[0] + tenure[1] / 30) / 3))), estimateNote: "Estimate before tax, with interest kept in the deposit and added every quarter. Say it is an estimate." } : {};
  const nonCallable = a.amount && a.amount > CRORE && found.nonCallable ? { nonCallableRatePercent: found.nonCallable } : {};
  return { customerType: senior ? "senior citizen" : "regular", match: row(found), ...(senior ? { regularRatePercent: found.regular } : {}), ...tip, bestRate: row(best), ...estimate, ...nonCallable, notes };
}

// ---------------------------------------------------------------------------
// Savings accounts
// ---------------------------------------------------------------------------

/** Each rate applies only to the part of the balance inside its slab. */
export const SAVINGS_SLABS = [
  { from: 0, to: 3e5, rate: 2.5, label: "up to ₹3 lakh" },
  { from: 3e5, to: 5e5, rate: 2.75, label: "₹3 lakh to ₹5 lakh" },
  { from: 5e5, to: 1e6, rate: 3.5, label: "₹5 lakh to ₹10 lakh" },
  { from: 1e6, to: 25 * CRORE, rate: 6.5, label: "₹10 lakh to ₹25 crore" },
  { from: 25 * CRORE, to: 100 * CRORE, rate: 6.75, label: "₹25 crore to ₹100 crore" },
] as const;

/** Yearly interest if this balance stays the same all year. */
export const yearlySavingsInterest = (balance: number) =>
  SAVINGS_SLABS.reduce((s, x) => s + (Math.max(0, Math.min(balance, x.to) - x.from) * x.rate) / 100, 0);

interface MinBalance { urban: number; core: number; basis: "AMB" | "AQB" | null }
const same = (n: number, basis: MinBalance["basis"] = "AMB"): MinBalance => ({ urban: n, core: n, basis });

export const MIN_BALANCE: Record<string, MinBalance> = {
  Ivy: same(2_500_000, "AQB"), Eternity: same(1_000_000), Royale: same(100_000), Platinum: same(25_000),
  Value: { urban: 10_000, core: 5_000, basis: "AMB" }, Women: { urban: 10_000, core: 5_000, basis: "AMB" }, "Senior Citizen": { urban: 10_000, core: 5_000, basis: "AMB" },
  Swadesh: same(5_000), Kisan: same(2_000, "AQB"), Vikaas: same(1_000),
  Digital: same(0, null), BSBDA: same(0, null), Kids: same(0, null), Student: same(0, null), Institution: same(0, null), Lite: same(0, null),
  "NRE or NRO": same(10_000, null), "Platinum World (NRI)": same(100_000, null), "Royale World (NRI)": same(500_000, null),
};

/** "Average monthly balance of ₹10,000 at urban branches or ₹5,000 at core branches". */
export function minimumBalanceText(type: string): string | null {
  const m = MIN_BALANCE[type];
  if (!m) return null;
  if (!m.urban) return "No minimum balance";
  const basis = m.basis === "AQB" ? "Average quarterly balance" : m.basis === "AMB" ? "Average monthly balance" : "Minimum balance";
  return m.urban === m.core ? `${basis} of ${formatInr(m.urban)}` : `${basis} of ${formatInr(m.urban)} at urban branches or ${formatInr(m.core)} at core branches`;
}

function savingsRates(a: RatesInput) {
  const type = a.item ? pick(Object.keys(MIN_BALANCE), a.item) : null;
  if (a.item && !type) throw notListed("savings account", a.item, Object.keys(MIN_BALANCE));
  return {
    interest: SAVINGS_SLABS.map((s) => ({ partOfBalance: s.label, ratePercent: s.rate })),
    howItWorks: "Each rate applies only to the part of the balance in that range, not to the whole balance. The same rates apply to all these savings accounts and to senior citizens.",
    ...(a.amount && a.amount < 100 * CRORE ? { balance: formatInr(a.amount), estimatedInterestPerYear: formatInr(Math.round(yearlySavingsInterest(a.amount))), estimateNote: "Estimate if the balance stays the same all year." } : {}),
    minimumBalance: type ? { [type]: minimumBalanceText(type) } : Object.fromEntries(Object.keys(MIN_BALANCE).map((k) => [k, minimumBalanceText(k)])),
  };
}

// ---------------------------------------------------------------------------
// Loans, cards and charges
// ---------------------------------------------------------------------------

const loan = (rate: string, processingFee: string) => ({ interestRate: rate, processingFee });
export const LOANS: Record<string, { interestRate: string; processingFee: string }> = {
  "Home loan": loan("up to 22% a year", "up to 2%"),
  "Loan against property": loan("up to 22% a year", "up to 2%"),
  "Personal loan": loan("up to 30% a year", "up to 4% of the loan amount, minimum ₹2,000"),
  "Consumer durable loan": loan("up to 40% a year", "as applicable"),
  "New two wheeler loan": loan("up to 28% a year", "up to 4% of the loan amount"),
  "Used two wheeler loan": loan("up to 28% a year", "up to 4% of the loan amount"),
  "New three wheeler loan": loan("up to 25% a year", "up to 2% of the loan amount"),
  "Used three wheeler loan": loan("up to 28% a year", "up to 3% of the loan amount"),
  "New car loan": loan("up to 17% a year", "up to 2% of the loan amount"),
  "Used car loan": loan("up to 26% a year", "up to 3% of the loan amount"),
  "New tractor or farm equipment loan": loan("up to 20% a year", "up to 2% of the loan amount"),
  "Used tractor or farm equipment loan": loan("up to 28% a year", "up to 3% of the loan amount"),
  // The sheet prints this row twice without saying which one is for used vehicles.
  "Commercial vehicle or construction equipment loan": loan("up to 18% or up to 26% a year, depending on the case", "up to 2% or up to 3% of the loan amount"),
  "Education loan": loan("up to 24% a year", "up to 2% of the loan amount"),
  "Micro business loan against collateral": loan("up to 24% a year", "up to 2.5% of the loan amount"),
  "Micro business loan with credit guarantee": loan("up to 24% a year", "up to 3% of the loan amount"),
  "Unsecured business loan": loan("up to 22% a year", "up to 2% of the loan amount"),
  "Gold loan": loan("up to 24% a year", "up to 1% of the loan amount"),
};

export const CREDIT_CARD_FEES: Record<string, string> = {
  Altura: "₹199 a year", "Altura Plus": "₹499 a year", Vetta: "₹2,999 a year", Zenith: "₹7,999 a year", "Zenith Plus": "₹4,999 a year",
  LIT: "lifetime free; optional features are charged as the customer selects", Xcite: "₹249 a year plus taxes", "Xcite Ace": "₹749 a year plus taxes", "Xcite Ultra": "₹749 a year plus taxes",
  "Business Cashback": "₹99 a month", Corporate: "no annual fee", Ixigo: "lifetime free", "ABC Flex": "lifetime free", "ABC Nxt": "lifetime free",
  "ABC Pro": "₹999 a year", "ABC Biz": "₹49 a month", "Insta Pay": "lifetime free", KOSMO: "lifetime free", "CA Metal": "lifetime free",
  Traverse: "₹4,999 plus taxes", Purchase: "lifetime free", "Fi MagniFi": "lifetime free", NOMO: "₹199 one-time joining fee", SPONT: "₹299 a year",
};

const CREDIT_CARD_CHARGES = {
  cashAdvance: "2.5% of the amount or ₹500, whichever is higher. No fee on Zenith Plus and Traverse (NRI).",
  interestOnUnpaidBalance: "Zenith Plus 1.99% a month, AU CA 2.99% a month, all other retail cards 3.75% a month (45% a year)",
  latePayment: "15% of the total amount due, minimum ₹10, maximum ₹1,300",
  overLimit: "2.5% of the over-limit amount, minimum ₹500",
  foreignCurrencyMarkup: "Altura, Altura Plus, LIT, Business Cashback, KOSMO, SPONT and Xcite 3.49%; Vetta 2.99%; Zenith, AU CA and ABC Pro 1.99%; Zenith Plus, NOMO and Traverse (NRI) 0.99%; ABC Flex, Nxt and Biz 3.5%; Ixigo nil",
  emiConversion: "Xpress EMI 1% of the amount, minimum ₹99 plus GST; Instant EMI ₹199 plus GST",
  rewardRedemption: "₹99 plus GST each time",
  paymentReturn: "2% of the total amount due or ₹500, whichever is higher",
  duplicateStatement: "₹100 for each printed statement",
  cardTransfer: "₹199 plus GST",
  xpressLoan: "processing fee 2% of the loan amount; pre-closure 3% of the balance principal",
};

export const DEBIT_CARD_FEES: Record<string, string> = {
  Ivy: "no annual fee", Eternity: "no annual fee", Royale: "₹1,399 a year, or ₹499 with a Royale savings account",
  Platinum: "₹499 a year", "Visa Gold": "₹349 a year", "Swipe and Save": "₹349 a year", "RuPay Platinum": "₹499 a year", "RuPay Classic": "₹349 a year",
};
const DEBIT_CARD_CHARGES = {
  replacement: "₹300 (₹0 for ivy, ₹280 for Shakti accounts)",
  foreignCurrencyMarkup: "ivy 0%, Eternity 0.90%, Royale 2.50%, all others 3.50%",
  gst: "18% GST is added to all charges",
};

const LOCKERS = {
  rentPerYear: { Small: "₹800 to ₹2,000", Medium: "₹1,400 to ₹2,800", File: "₹1,800 to ₹4,000", Large: "₹2,400 to ₹6,000", "Extra large": "₹4,000 to ₹10,000" },
  note: "The rent depends on the branch category. The branch confirms the exact rent and whether a locker is free.",
};

const TRANSFERS = {
  NEFT: "incoming free; outgoing ₹2 up to ₹1 lakh, ₹10 above ₹1 lakh",
  IMPS: "incoming free; outgoing ₹2.50 up to ₹10,000, ₹5 up to ₹1 lakh, ₹15 above ₹1 lakh",
  RTGS: "incoming free; outgoing ₹10",
  chequeBook: "free for all accounts",
  chequeReturnSavings: "cheque you deposited is returned: ₹200; cheque you issued is returned: ₹500 the first time, then ₹550",
  demandDraft: "issue free; cancellation ₹100",
  duplicateNoDuesCertificate: "₹500",
  note: "Some accounts waive these. The Vikaas account, for example, has free online NEFT, RTGS and UPI.",
};

const FCNR = {
  tenures: ["1 to under 2 years", "2 to under 3 years", "3 to under 4 years", "4 to under 5 years", "5 years"],
  ratesPercent: { "USD under 5 lakh": [5.3, 4.65, 4.3, 4.45, 4.45], "USD 5 lakh and above": [5.35, 4.65, 4.3, 4.45, 4.45], GBP: [5, 4.8, 4.25, 3.5, 3.4], EUR: [3, 2.75, 2, 2, 2], CAD: [3.5, 3.3, 3, 3, 3] },
};

// ---------------------------------------------------------------------------
// Lookup
// ---------------------------------------------------------------------------

export const RATE_TOPICS = ["fixed_deposit", "savings_account", "loan", "credit_card", "debit_card", "locker", "money_transfer", "fcnr_deposit"] as const;
export interface RatesInput {
  topic: (typeof RATE_TOPICS)[number];
  item?: string;
  tenure_months?: number;
  tenure_days?: number;
  amount?: number;
  senior_citizen?: boolean;
}

const FILLER = new Set(["au", "bank", "card", "cards", "credit", "debit", "savings", "saving", "account", "loan", "loans", "the", "a", "or", "and"]);
const ALIAS: Record<string, string> = { housing: "home", house: "home", bike: "two wheeler", scooter: "two wheeler", lap: "against property", vehicle: "car", educational: "education", nri: "nre", basic: "bsbda", women: "women", vikas: "vikaas", mbl: "micro business" };
const words = (s: string) =>
  s.toLowerCase().replace(/\+/g, " plus ").replace(/[^a-z0-9]+/g, " ").trim().split(" ").flatMap((w) => (ALIAS[w] ?? w).split(" ")).filter((w) => w && !FILLER.has(w));

/** Every listed name that contains all the words asked for. "Zenith" must not become "Zenith Plus", so an exact name wins. */
function matches(names: string[], asked: string): string[] {
  const want = words(asked);
  if (!want.length) return [];
  const exact = names.filter((n) => words(n).join(" ") === want.join(" "));
  if (exact.length) return exact;
  return names.filter((n) => { const have = words(n); return want.every((w) => have.includes(w)); });
}
const pick = (names: string[], asked: string) => matches(names, asked)[0] ?? null;

const notListed = (kind: string, item: string, names: string[]) =>
  new ToolError("NOT_IN_DOCUMENTS", `"${item}" is not a ${kind} on the bank's rate sheet.`, "Don't guess. Say you don't have that rate, and offer one that is listed or a transfer.", { listed: names });

function table<T>(kind: string, all: Record<string, T>, item?: string): Record<string, T> {
  if (!item) return all;
  const hit = matches(Object.keys(all), item);
  if (!hit.length) throw notListed(kind, item, Object.keys(all));
  return Object.fromEntries(hit.map((k) => [k, all[k]]));
}

export function getRates(a: RatesInput): Record<string, unknown> {
  const body = (): Record<string, unknown> => {
    switch (a.topic) {
      case "fixed_deposit": return fixedDepositRates(a);
      case "savings_account": return savingsRates(a);
      case "loan": return { loans: table("loan", LOANS, a.item), note: "These are the highest rates the bank may charge. The customer's own rate depends on their profile and is confirmed after they apply. Never promise a rate." };
      case "credit_card": return { annualFees: table("credit card", CREDIT_CARD_FEES, a.item), otherCharges: CREDIT_CARD_CHARGES };
      case "debit_card": return { annualFees: table("debit card", DEBIT_CARD_FEES, a.item), otherCharges: DEBIT_CARD_CHARGES };
      case "locker": return LOCKERS;
      case "money_transfer": return { charges: TRANSFERS };
      case "fcnr_deposit": return FCNR;
    }
  };
  return { source: RATES_SOURCE, ...body() };
}
