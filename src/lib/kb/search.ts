/**
 * Search over the bank's own product documents (the kb_chunks table).
 *
 * Keyword ranking (BM25), not embeddings: about 200 short passages, no extra
 * vendor or delay, and the same question always finds the same passage. The
 * voice agent translates the caller's question to English first.
 */
import { asc } from "drizzle-orm";
import { ToolError } from "../control/session";
import type { DB } from "../db/client";
import { kbChunks } from "../db/schema";

export interface Passage { source: string; product: string; section: string; text: string }

const STOP = new Set(("a an and any are as at be by can do does for from get give have how i if in is it me my need of on or our please should tell that the their them there this to " +
  "want was we what when where which who will with would you your about au bank kya hai ka ki ke ko mein main mujhe chahiye liye kaun kaunsa konsa sa se hain").split(" "));

/** Different words callers use → the words the documents use. Any one of them counts as a match. */
const SYNONYMS: Record<string, string[]> = {
  fd: ["deposit", "fixed"], rd: ["recurring"], sip: ["sip", "sips", "systematic"], mf: ["mutual"],
  paper: ["document"], papers: ["document"], paperwork: ["document"], kagaz: ["document"], kyc: ["kyc", "document"],
  house: ["home"], housing: ["home"], flat: ["home"], property: ["property", "home"],
  car: ["car", "vehicle"], bike: ["wheeler", "vehicle"], scooter: ["wheeler", "vehicle"], truck: ["commercial", "vehicle"], auto: ["vehicle"],
  child: ["kid", "child"], children: ["kid", "child"], son: ["kid"], daughter: ["kid"], minor: ["kid", "minor"],
  early: ["foreclosure", "prepayment", "premature"], close: ["closure", "foreclosure", "close"], preclosure: ["foreclosure", "prepayment"], prepay: ["prepayment"], break: ["premature", "penalty"], penalty: ["penalty", "charge"],
  eligible: ["eligibility", "eligible"], qualify: ["eligibility"], age: ["age", "year"],
  cost: ["charge", "fee"], fee: ["fee", "charge"], charge: ["charge", "fee"],
  minimum: ["minimum", "balance"], zero: ["zero", "nil", "no"], maintain: ["balance", "maintain"],
  farmer: ["farmer", "kisan"], kisan: ["kisan", "farmer"], nri: ["nri", "nre"], abroad: ["international", "nri", "forex"], foreign: ["forex", "foreign", "international"],
  share: ["demat", "trading", "share"], stock: ["demat", "trading", "equity"], elderly: ["senior"], old: ["senior"],
  shopping: ["cashback", "shopping", "spending"], reward: ["cashback", "reward"], offer: ["offer", "discount"],
  instalment: ["installment", "monthly", "emi"], installment: ["installment", "monthly", "emi"],
  medical: ["health", "medical"], hospital: ["hospitalization", "health"], salary: ["salary", "salaried"], jewellery: ["gold", "jewellery"],
  apply: ["apply", "open", "application"], withdraw: ["withdrawal"], restaurant: ["restaurant"], shop: ["shop", "store", "retail"],
  "एफडी": ["deposit", "fixed"], "खाता": ["account"], "लोन": ["loan"], "ऋण": ["loan"], "ब्याज": ["interest"], "कागज़": ["document"], "दस्तावेज़": ["document"], "सोना": ["gold"], "गोल्ड": ["gold"], "होम": ["home"], "पर्सनल": ["personal"], "बीमा": ["insurance"],
  byaj: ["interest"], khata: ["account"], karz: ["loan"], sona: ["gold"], bima: ["insurance"], umar: ["age"],
};

const stem = (w: string) => (w.length > 4 && w.endsWith("ies") ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
export const tokens = (s: string) => (s.toLowerCase().replace(/3[ -]?in[ -]?1/g, "3in1").match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).map(stem);

export interface Index { docs: { p: Passage; tf: Map<string, number>; len: number }[]; df: Map<string, number>; avg: number }

export function buildIndex(passages: Passage[]): Index {
  const df = new Map<string, number>();
  const docs = passages.map((p) => {
    const tf = new Map<string, number>();
    // The product name and headings say what a passage is about, so they count more.
    for (const [t, w] of [[p.product, 4], [p.section, 2], [p.text, 1]] as const) for (const k of tokens(t)) tf.set(k, (tf.get(k) ?? 0) + w);
    for (const k of tf.keys()) df.set(k, (df.get(k) ?? 0) + 1);
    return { p, tf, len: [...tf.values()].reduce((a, b) => a + b, 0) };
  });
  return { docs, df, avg: docs.reduce((a, d) => a + d.len, 0) / Math.max(1, docs.length) };
}

/** Share of the question (weighted by how telling each word is) that the best passage must cover. */
const MIN_COVERAGE = 0.6;

/** Words in product names that don't say which product is meant. */
const GENERIC = new Set(["account", "loan", "saving", "deposit", "insurance", "fund", "program", "au"]);

/**
 * When the question names a product ("home loan documents"), only that product's
 * passages may answer, so gold loan papers are never read out for a home loan.
 */
function namedProducts(ix: Index, terms: { alts: string[] }[]): Set<string> | null {
  let best = 1;
  let names = new Set<string>();
  for (const product of new Set(ix.docs.map((d) => d.p.product))) {
    const own = new Set(tokens(product));
    const hit = terms.filter((t) => t.alts.some((a) => own.has(a)));
    if (!hit.some((t) => t.alts.some((a) => own.has(a) && !GENERIC.has(a))) || hit.length < 2 || hit.length < best) continue;
    if (hit.length > best) names = new Set();
    best = hit.length;
    names.add(product);
  }
  return names.size ? names : null;
}

export function searchIndex(ix: Index, query: string, limit = 3): Passage[] {
  const raw = [...new Set(tokens(query))].filter((t) => !STOP.has(t) && t.length > 1);
  if (!raw.length || !ix.docs.length) return [];
  const terms = raw.map((t) => {
    const alts = [...new Set((SYNONYMS[t] ?? [t]).map(stem))];
    const df = Math.max(...alts.map((a) => ix.df.get(a) ?? 0));
    return { alts, idf: Math.log(1 + (ix.docs.length - df + 0.5) / (df + 0.5)) };
  });
  const total = terms.reduce((s, t) => s + t.idf, 0);
  const only = namedProducts(ix, terms);
  const ranked = ix.docs.filter((d) => !only || only.has(d.p.product)).map((d) => {
    let score = 0;
    let covered = 0;
    for (const t of terms) {
      const tf = Math.max(...t.alts.map((a) => d.tf.get(a) ?? 0));
      if (!tf) continue;
      covered += t.idf;
      score += (t.idf * tf * 2.2) / (tf + 1.2 * (0.25 + (0.75 * d.len) / ix.avg));
    }
    return { p: d.p, score: score * (covered / total), coverage: covered / total };
  }).filter((r) => r.coverage >= MIN_COVERAGE).sort((a, b) => b.score - a.score);
  return ranked.slice(0, limit).map((r) => r.p);
}

// The documents change only on import, so each server keeps its own index for a few minutes.
const TTL_MS = 5 * 60_000;
const cache = new WeakMap<DB, { at: number; index: Promise<Index> }>();

async function loadIndex(db: DB): Promise<Index> {
  const hit = cache.get(db);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.index;
  const index = db.select().from(kbChunks).orderBy(asc(kbChunks.id)).then(buildIndex);
  cache.set(db, { at: Date.now(), index });
  index.then((i) => { if (!i.docs.length) cache.delete(db); }, () => cache.delete(db));
  return index;
}

export async function searchBankInfo(db: DB, query: string) {
  const index = await loadIndex(db);
  if (!index.docs.length) throw new ToolError("KNOWLEDGE_NOT_LOADED", "The bank's product documents are not loaded.", "Say you can't look that up right now and offer a transfer to a human agent.");
  const found = searchIndex(index, query);
  if (!found.length) {
    throw new ToolError("NOT_IN_DOCUMENTS", "The bank documents don't cover this.", "Try once more with different English words. If that also fails, say you don't have that information and offer a transfer. Don't answer from memory.");
  }
  return {
    passages: found,
    note: "Answer only from these passages, in one or two short sentences, in the caller's language. If they don't contain the answer, say you don't have it and offer a transfer. For interest rates, fees and minimum balance use get_rates; if the two differ, say the get_rates figure.",
  };
}
