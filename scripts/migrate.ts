/**
 * Creates or updates the tables in the Postgres named by DATABASE_URL (Neon).
 *   npm run db:migrate
 * Locally without DATABASE_URL, the embedded database migrates itself on start.
 */
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { migrate } from "drizzle-orm/neon-http/migrator";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL is not set. Put it in .env.local (copy it from Vercel > Storage > your Neon database).");
    process.exit(1);
  }
  await migrate(drizzle(neon(url)), { migrationsFolder: "drizzle" });
  console.log(`Migrated ${new URL(url).host}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
