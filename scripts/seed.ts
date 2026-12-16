/**
 * Loads the bank data and the knowledge base.
 *   npm run db:seed            → local embedded Postgres in ./.pglite (when DATABASE_URL is empty)
 *   npm run db:seed -- --live  → the Postgres in DATABASE_URL (run db:migrate first)
 *
 * Uses the organisers' files in ./materials_by_au_bank when they are there,
 * otherwise 100 generated customers and no knowledge base.
 * It REPLACES all customers, including ones added in the admin area, so a live
 * database needs --live. Call records stay but are no longer linked to a customer.
 *   --kb-only  → only replaces the knowledge base; customers stay.
 *
 * Set DEMO_MOBILE_OVERRIDES="CIF...=98xxxxxxxx" to make your own phone a known caller.
 */
import { getDb } from "../src/lib/db/client";
import { generateMockCustomers } from "../src/lib/mock/generate";
import { parseMobileOverrides, seedBank, seedKnowledge, type BankCustomer } from "../src/lib/mock/seed";
import { customerFile, knowledgeFiles, readCustomers, readPassages } from "./materials";

async function main() {
  const url = process.env.DATABASE_URL;
  const target = url ? new URL(url).host : "./.pglite (local)";
  if (url && !process.argv.includes("--live")) {
    console.error(`DATABASE_URL points to ${target}. This would replace its data.\nAdd --live to do that, or empty DATABASE_URL to use the local database.`);
    process.exit(1);
  }
  console.log(`Target: ${target}`);
  const db = await getDb();

  const passages = readPassages(knowledgeFiles());
  if (passages.length) {
    await seedKnowledge(db, passages);
    console.log(`Knowledge base: ${passages.length} passages about ${new Set(passages.map((p) => p.product)).size} products.`);
  } else console.log("Knowledge base: no documents found, left as it was.");
  if (process.argv.includes("--kb-only")) process.exit(0);

  const file = customerFile();
  const customers: BankCustomer[] = file ? readCustomers(file) : generateMockCustomers();
  const overrides = parseMobileOverrides(process.env.DEMO_MOBILE_OVERRIDES);
  const unknown = Object.keys(overrides).filter((cif) => !customers.some((c) => c.cifId === cif));
  if (unknown.length) {
    console.error(`DEMO_MOBILE_OVERRIDES names customers that don't exist: ${unknown.join(", ")}. Customers were not changed.`);
    process.exit(1);
  }
  await seedBank(db, customers, overrides);
  console.log(`Customers: ${customers.length} (${file ? "organisers' data" : "generated"}), ${customers.reduce((n, c) => n + c.transactions.length, 0)} transactions.`);
  if (Object.keys(overrides).length) console.log(`Demo phone mapped to: ${Object.keys(overrides).join(", ")}`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
