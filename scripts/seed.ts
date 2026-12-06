/**
 * Seeds the database with synthetic customers.
 *   npm run db:seed                 → local embedded Postgres in ./.pglite
 *   DATABASE_URL=... npm run db:seed → that Postgres (run migrations first)
 * Set DEMO_MOBILE_OVERRIDES="CIF...=98xxxxxxxx" to make your own phone a known caller.
 */
import { getDb } from "../src/lib/db/client";
import { generateMockCustomers } from "../src/lib/mock/generate";
import { parseMobileOverrides, seedBank } from "../src/lib/mock/seed";

async function main() {
  const db = await getDb();
  const customers = generateMockCustomers();
  const overrides = parseMobileOverrides(process.env.DEMO_MOBILE_OVERRIDES);
  await seedBank(db, customers, overrides);
  const txns = customers.reduce((n, c) => n + c.transactions.length, 0);
  console.log(`Seeded ${customers.length} synthetic customers, ${txns} transactions.`);
  if (Object.keys(overrides).length) console.log(`Mobile overrides applied for: ${Object.keys(overrides).join(", ")}`);
  console.log("Sample callers (CIF · mobile · debit card last 4):");
  for (const c of customers.slice(0, 5)) {
    console.log(`  ${c.cifId} · ${overrides[c.cifId] ?? c.mobile} · ${c.debitCard.cardLast4} · ${c.name}`);
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
