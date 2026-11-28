import { createPool, runMigrations } from "./client.js";

async function main() {
  const pool = createPool();
  try {
    await runMigrations(pool);
    console.log("[db] Migrations applied successfully.");
  } finally {
    await pool.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("migrate.js")) {
  main().catch((err) => {
    console.error("[db] Migration failed:", err);
    process.exit(1);
  });
}
