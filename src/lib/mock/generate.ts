/**
 * Deterministic synthetic bank data, shaped like the organisers' Customer_Master
 * and Last_5_Transactions sheets. Used for tests, and for
 * seeding when the official Excel is not on this computer. Every record here is fictional.
 */

export const ACCOUNT_TYPES = ["BSBDA", "Vikaas", "Digital", "Value", "Platinum", "Royale"] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

/** From the problem statement: account type → debit card variant. */
export const DEBIT_CARD_FOR_ACCOUNT: Record<AccountType, string> = {
  BSBDA: "RuPay Classic",
  Vikaas: "RuPay Classic",
  Digital: "RuPay Platinum",
  Value: "Visa Gold",
  Platinum: "Platinum Debit Card",
  Royale: "Royale Debit Card",
};

export const CREDIT_CARD_TYPES = ["AU LIT", "AU Altura", "AU Altura Plus", "AU Vetta", "AU Zenith"];
/** Card types in the organisers' data. Some cards there have no type and are stored as "AU credit card". */
export const OFFICIAL_CREDIT_CARD_TYPES = ["Zenith+", "Ananta", "Laksya", "AU credit card"];

const FIRST = ["Aarav", "Vivaan", "Aditya", "Arjun", "Rohan", "Kabir", "Ishaan", "Rahul", "Vikram", "Sanjay",
  "Priya", "Ananya", "Diya", "Kavya", "Meera", "Pooja", "Neha", "Sunita", "Lakshmi", "Fatima",
  "Imran", "Gurpreet", "Harpreet", "Suresh", "Ramesh", "Deepak", "Anjali", "Rekha", "Mohan", "Asha"];
const LAST = ["Sharma", "Verma", "Gupta", "Meena", "Choudhary", "Rathore", "Jain", "Agarwal", "Patel", "Shah",
  "Joshi", "Kulkarni", "Deshmukh", "Singh", "Gill", "Khan", "Qureshi", "Yadav", "Mishra", "Saini"];

const DEBIT_DESCRIPTIONS = ["UPI/Swiggy", "UPI/Zomato", "POS/Reliance Smart", "ATM WDL/Jaipur", "UPI/Electricity Bill JVVNL",
  "NACH/Loan EMI", "POS/DMart", "UPI/Amazon", "IMPS/Rent", "UPI/Airtel Recharge", "POS/Petrol Pump", "UPI/Flipkart"];
const CREDIT_DESCRIPTIONS = ["NEFT/Salary", "UPI/Received", "IMPS/Refund", "Interest Credit", "Cash Deposit", "NEFT/Business Receipt"];

export interface MockCustomer {
  cifId: string;
  name: string;
  mobile: string;
  accounts: { accountNumber: string; slot: number; accountType: AccountType; balance: number }[];
  fd: { balance: number; interestRate: number; maturityDate: string } | null;
  loan: { balance: number; emiAmount: number; emisPaid: number; emisLeft: number; emiDueDate: string } | null;
  debitCard: { cardLast4: string; cardType: string; linkedAccount: string; ecom: boolean; pos: boolean; atm: boolean };
  creditCard: { cardLast4: string; cardType: string; outstanding: number; creditLimit: number; dueDate: string; billDate: string } | null;
  transactions: { accountNumber: string; txnDate: string; description: string; direction: "CR" | "DR"; amount: number }[];
}

/** mulberry32: small, fast, deterministic PRNG. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const AS_OF = Date.UTC(2026, 11, 1); // 1 Dec 2026: the "today" of the mock data
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function generateMockCustomers(count = 100, seed = 20261210): MockCustomer[] {
  const r = rng(seed);
  const int = (min: number, max: number) => Math.floor(r() * (max - min + 1)) + min;
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  const amount = (min: number, max: number) => Math.round((r() * (max - min) + min) * 100) / 100;
  const digits = (n: number) => Array.from({ length: n }, () => int(0, 9)).join("");
  const usedLast4 = new Set<string>();
  const last4 = () => {
    let v: string;
    do v = digits(4); while (usedLast4.has(v));
    usedLast4.add(v);
    return v;
  };

  const out: MockCustomer[] = [];
  for (let i = 1; i <= count; i++) {
    const cifId = `CIF${String(10_000_000 + i * 7919).padStart(8, "0")}`;
    const name = `${pick(FIRST)} ${pick(LAST)}`;
    const mobile = `9${String(100_000_000 + i * 104_729).slice(-9)}`;

    const nAccounts = r() < 0.6 ? 1 : r() < 0.75 ? 2 : 3;
    const accounts = Array.from({ length: nAccounts }, (_, s) => {
      const accountType = pick(ACCOUNT_TYPES);
      const balanceCap = accountType === "BSBDA" ? 50_000 : accountType === "Royale" ? 2_500_000 : 400_000;
      return { accountNumber: `2402${digits(10)}`, slot: s + 1, accountType, balance: amount(150, balanceCap) };
    });

    const fd = r() < 0.45
      ? { balance: int(10, 500) * 1000, interestRate: pick([6.75, 7.1, 7.25, 7.5, 7.75, 8.0]), maturityDate: iso(AS_OF + int(20, 900) * DAY) }
      : null;

    let loan: MockCustomer["loan"] = null;
    if (r() < 0.4) {
      const tenure = pick([12, 24, 36, 48, 60, 84]);
      const emisPaid = int(1, tenure - 1);
      const emiAmount = int(15, 600) * 100;
      loan = { balance: Math.round(emiAmount * (tenure - emisPaid) * 0.92), emiAmount, emisPaid, emisLeft: tenure - emisPaid, emiDueDate: iso(AS_OF + int(1, 28) * DAY) };
    }

    const primary = accounts[0];
    const debitCard = {
      cardLast4: last4(), cardType: DEBIT_CARD_FOR_ACCOUNT[primary.accountType], linkedAccount: primary.accountNumber,
      ecom: r() < 0.8, pos: r() < 0.9, atm: r() < 0.95,
    };

    let creditCard: MockCustomer["creditCard"] = null;
    if (r() < 0.55) {
      const creditLimit = int(5, 50) * 10_000;
      const bill = AS_OF - int(1, 20) * DAY;
      creditCard = { cardLast4: last4(), cardType: pick(CREDIT_CARD_TYPES), outstanding: amount(0, creditLimit * 0.7), creditLimit, billDate: iso(bill), dueDate: iso(bill + 20 * DAY) };
    }

    const transactions = accounts.flatMap((a) =>
      Array.from({ length: 5 }, (_, k) => {
        const credit = r() < 0.3;
        return {
          accountNumber: a.accountNumber,
          txnDate: iso(AS_OF - (k * int(1, 4) + int(0, 2)) * DAY),
          description: credit ? pick(CREDIT_DESCRIPTIONS) : pick(DEBIT_DESCRIPTIONS),
          direction: (credit ? "CR" : "DR") as "CR" | "DR",
          amount: credit ? amount(500, 60_000) : amount(49, 15_000),
        };
      }),
    );

    out.push({ cifId, name, mobile, accounts, fd, loan, debitCard, creditCard, transactions });
  }
  return out;
}
