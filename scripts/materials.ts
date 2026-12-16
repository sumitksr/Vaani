/**
 * Reads the organisers' files (customer Excel and knowledge base documents) from
 * materials_by_au_bank/. That folder is git-ignored: the files go into the
 * database, never into this public repo.
 *
 * .xlsx and .docx are zip files of XML, so a few small readers are enough.
 */
import { strFromU8, unzipSync } from "fflate";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DEBIT_CARD_FOR_ACCOUNT, type AccountType } from "../src/lib/mock/generate";
import type { BankCustomer } from "../src/lib/mock/seed";
import type { Passage } from "../src/lib/kb/search";

const ROOT = path.join(process.cwd(), "materials_by_au_bank");

function findFiles(match: RegExp, dir = ROOT): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? findFiles(match, p) : match.test(e.name) && !e.name.startsWith("~$") ? [p] : [];
  });
}
export const customerFile = () => findFiles(/^Inbound_Voice_Agent_Dummy_Data.*\.xlsx$/i)[0] ?? null;
export const knowledgeFiles = () => findFiles(/KB\.docx$/i);
export const hasMaterials = () => !!customerFile() && knowledgeFiles().length > 0;

const unescapeXml = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, "&");

// ---------------------------------------------------------------------------
// Excel
// ---------------------------------------------------------------------------

type Cell = string | number | null;

function readSheets(file: string): Record<string, Cell[][]> {
  const zip = unzipSync(readFileSync(file));
  const xml = (name: string) => (zip[name] ? strFromU8(zip[name]) : "");
  const textOf = (s: string) => unescapeXml([...s.matchAll(/<t(?: [^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(""));
  const shared = [...xml("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
  const targets = Object.fromEntries([...xml("xl/_rels/workbook.xml.rels").matchAll(/<Relationship [^>]*>/g)].map(([r]) => [/ Id="([^"]+)"/.exec(r)![1], / Target="([^"]+)"/.exec(r)![1]]));

  const out: Record<string, Cell[][]> = {};
  for (const [s] of xml("xl/workbook.xml").matchAll(/<sheet [^>]*>/g)) {
    const target = targets[/ r:id="([^"]+)"/.exec(s)![1]].replace(/^\/?(xl\/)?/, "xl/");
    out[unescapeXml(/ name="([^"]+)"/.exec(s)![1])] = [...xml(target).matchAll(/<row [^>]*>([\s\S]*?)<\/row>/g)].map(([, row]) => {
      const cells: Cell[] = [];
      for (const [, attrs, body = ""] of row.matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const col = [...(/r="([A-Z]+)/.exec(attrs)![1])].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
        const type = / ?t="(\w+)"/.exec(attrs)?.[1];
        const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
        cells[col] = type === "inlineStr" ? textOf(body) : v === undefined ? null : type === "s" ? shared[+v] : type === "str" ? unescapeXml(v) : Number(v);
      }
      return Array.from(cells, (c) => c ?? null);
    });
  }
  return out;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** The sheet mixes real Excel dates (day numbers) with text such as "14-May-2028". */
function isoDate(v: Cell): string {
  if (typeof v === "number") return new Date(Date.UTC(1899, 11, 30) + v * 86_400_000).toISOString().slice(0, 10);
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(String(v).trim());
  const month = m ? MONTHS.indexOf(m[2].toLowerCase()) : -1;
  if (!m || month < 0) throw new Error(`Not a date: ${v}`);
  return `${m[3]}-${String(month + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

const asRecords = (rows: Cell[][]) => {
  const [head, ...rest] = rows;
  return rest.filter((r) => r.some((c) => c !== null)).map((r) => Object.fromEntries(head.map((h, i) => [String(h).trim(), r[i] ?? null])) as Record<string, Cell>);
};

/** The organisers' customers, kept exactly as given. */
export function readCustomers(file: string): BankCustomer[] {
  const sheets = readSheets(file);
  const four = (v: Cell) => String(v).padStart(4, "0");
  const num = (v: Cell) => {
    if (typeof v !== "number" || Number.isNaN(v)) throw new Error(`Not a number: ${v}`);
    return v;
  };
  const customers = asRecords(sheets.Customer_Master).map((r): BankCustomer => {
    const accounts = [1, 2, 3].filter((n) => r[`Savings Acct ${n}`]).map((n) => ({
      accountNumber: String(r[`Savings Acct ${n}`]), slot: n, accountType: String(r[`Savings Acct ${n} Type`]) as AccountType, balance: num(r[`Balance ${n}`]),
    }));
    for (const a of accounts) if (!(a.accountType in DEBIT_CARD_FOR_ACCOUNT)) throw new Error(`Unknown account type: ${a.accountType}`);
    const on = (v: Cell) => v === "Enabled";
    return {
      cifId: String(r["CIF ID"]), name: String(r["Customer Name"]), mobile: String(r["Mobile No"]), accounts,
      fd: r["FD Balance"] === null ? null : { balance: num(r["FD Balance"]), interestRate: parseFloat(String(r["FD Interest Rate"])), maturityDate: isoDate(r["FD Maturity Date"]) },
      loan: r["Loan Balance"] === null ? null : { balance: num(r["Loan Balance"]), emiAmount: num(r["EMI Amount"]), emisPaid: num(r["EMIs Paid"]), emisLeft: num(r["EMIs Left"]), emiDueDate: isoDate(r["Emi Due Date"]) },
      // The sheet has one debit card per customer and doesn't say which account it belongs to: use the first.
      debitCard: r["Debit Card Last4"] === null ? null : {
        cardLast4: four(r["Debit Card Last4"]), cardType: DEBIT_CARD_FOR_ACCOUNT[accounts[0].accountType], linkedAccount: accounts[0].accountNumber,
        ecom: on(r.ECOM), pos: on(r.POS), atm: on(r.ATM),
      },
      creditCard: r["Credit Card Last4"] === null ? null : {
        cardLast4: four(r["Credit Card Last4"]), cardType: r["Credit Card Type"] ? String(r["Credit Card Type"]) : "AU credit card",
        outstanding: num(r["CC Outstanding"]), creditLimit: num(r["CC Limit"]), dueDate: isoDate(r["CC Due Date"]), billDate: isoDate(r["CC Bill Date"]),
      },
      transactions: [],
    };
  });

  const owner = new Map(customers.flatMap((c) => c.accounts.map((a) => [a.accountNumber, c] as const)));
  for (const t of asRecords(sheets.Last_5_Transactions)) {
    const accountNumber = String(t["Account No"]);
    const c = owner.get(accountNumber);
    if (!c) throw new Error("A transaction belongs to an unknown account");
    c.transactions.push({ accountNumber, txnDate: isoDate(t["Txn Date"]), description: String(t["Txn Description"]), direction: t["Txn Type"] === "Credit" ? "CR" : "DR", amount: num(t.Amount) });
  }
  return customers;
}

// ---------------------------------------------------------------------------
// Word documents → short passages
// ---------------------------------------------------------------------------

type Block = { kind: "heading" | "text"; text: string };

function readBlocks(file: string): Block[] {
  const xml = strFromU8(unzipSync(readFileSync(file))["word/document.xml"]);
  const textOf = (s: string) => unescapeXml([...s.matchAll(/<w:t(?: [^>]*)?>([\s\S]*?)<\/w:t>|<w:(?:br|tab)\/>/g)].map((m) => m[1] ?? " ").join(""))
    .replace(/\[au\.bank\.in\]/g, "").replace(/\s+/g, " ").trim();
  const out: Block[] = [];
  for (const [b] of xml.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>|<w:p(?: [^>]*[^/>])?>[\s\S]*?<\/w:p>/g)) {
    if (b.startsWith("<w:tbl>")) {
      const rows = [...b.matchAll(/<w:tr[ >][\s\S]*?<\/w:tr>/g)].map(([r]) => [...r.matchAll(/<w:tc>[\s\S]*?<\/w:tc>/g)].map(([c]) => textOf(c)));
      const [head, ...body] = rows;
      // "Minimum Balance: Digital = Zero, Value = Rs 5K-Rs 10K" reads well aloud; a grid doesn't.
      for (const r of body) out.push({ kind: "text", text: r.length === 2 ? `${r[0]}: ${r[1]}` : `${r[0]}: ${r.slice(1).map((c, i) => `${head[i + 1]} = ${c}`).join(", ")}` });
      continue;
    }
    const text = textOf(b);
    if (!text) continue;
    const runs = [...b.matchAll(/<w:r[ >][\s\S]*?<\/w:r>/g)].map(([r]) => r).filter((r) => textOf(r));
    const bold = runs.every((r) => /<w:b(?: w:val="(?:1|true)")?\/>/.test(r));
    out.push({ kind: bold && !b.includes("<w:numPr>") ? "heading" : "text", text });
  }
  return out;
}

const PRODUCT = /^(AU (?!0101)[\w+ -]*\b(Account|Loans?|Vehicle|Funds|Insurance|Deposits|Program)( for Company Secretaries)?|Current Accounts)$/;
/**
 * The documents quote headline rates ("up to 6.75%") that differ from the bank's dated
 * rate sheet, or that only apply to balances above ₹25 crore. Point to get_rates instead.
 */
const HEADLINE_RATE = /up to (?:6\.75|7\.40|7\.90)%(?: p\.a\.?)?/gi;
const MAX_CHARS = 700;

export function readPassages(files: string[]): Passage[] {
  const out: Passage[] = [];
  const seen = new Set<string>();
  for (const file of files) {
    const source = path.basename(file, ".docx");
    let product = source;
    let cur: { sections: string[]; lines: string[] } = { sections: [], lines: [] };
    const flush = () => {
      const text = cur.lines.join(" ").replace(HEADLINE_RATE, "at the bank's current rate (see get_rates)").trim();
      const key = `${product}|${text}`;
      // The Royale section appears twice in the source document.
      if (text && !seen.has(key)) {
        seen.add(key);
        out.push({ source, product, section: [...new Set(cur.sections)].join(" / "), text });
      }
      cur = { sections: [], lines: [] };
    };
    let pendingHeadings: string[] = [];
    for (const b of readBlocks(file)) {
      if (b.kind === "heading") {
        if (PRODUCT.test(b.text)) {
          flush();
          product = b.text;
          pendingHeadings = [];
        } else pendingHeadings.push(b.text);
        continue;
      }
      const lead = pendingHeadings.map((h) => `${h.replace(/[:.]$/, "")}:`).join(" ");
      const line = `${lead} ${/[.:?!]$/.test(b.text) ? b.text : `${b.text}.`}`.trim();
      // Start a new passage at a heading, so a section is cut in the middle only when it is very long.
      const size = cur.lines.join(" ").length;
      if ((pendingHeadings.length && size > MAX_CHARS * 0.6) || size + line.length > MAX_CHARS * 1.4) {
        const carried = pendingHeadings.length ? [] : cur.sections.slice(-1);
        flush();
        cur.sections.push(...carried);
      }
      cur.sections.push(...pendingHeadings);
      cur.lines.push(line);
      pendingHeadings = [];
    }
    flush();
  }
  return out;
}
