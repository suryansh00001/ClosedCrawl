import "dotenv/config";
import {
  ClosedCrawlRepository,
  createEmbeddingProvider,
  createPool,
  runMigrations,
} from "@closedcrawl/db";
import { createStorageFromEnv } from "@closedcrawl/storage";
import { buildApp } from "./app.js";

async function connectAndMigrateWithRetry(pool: ReturnType<typeof createPool>, maxAttempts = 15) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await runMigrations(pool);
      return;
    } catch (err) {
      if (attempt === maxAttempts) throw err;
      console.warn(
        `[api] Database not ready (attempt ${attempt}/${maxAttempts}), retrying in 2s:`,
        (err as Error).message
      );
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

async function main() {
  const port = Number(process.env.PORT ?? 4000);
  const host = process.env.HOST || "0.0.0.0";
  const jwtSecret = process.env.JWT_SECRET || "dev-insecure-jwt-secret-change-me";
  const publicUrl = process.env.PUBLIC_URL || `http://localhost:3000`;

  const pool = createPool();
  await connectAndMigrateWithRetry(pool);

  const storage = createStorageFromEnv();
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      await storage.ensureReady();
      break;
    } catch (err) {
      if (attempt === 6) {
        console.warn("[api] Storage init warning:", (err as Error).message);
      } else {
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
  }

  const embeddings = createEmbeddingProvider();
  const repo = new ClosedCrawlRepository(pool, embeddings);

  const { app } = await buildApp({
    repo,
    storage,
    jwtSecret,
    publicUrl,
    cookieSecure: process.env.COOKIE_SECURE === "true",
    allowOpenRegistration: process.env.ALLOW_OPEN_REGISTRATION !== "false",
    defaultWorkspaceName: process.env.DEFAULT_WORKSPACE_NAME || "Team Workspace",
    embeddingProviderName: embeddings ? `${embeddings.kind}:${embeddings.model}` : "none",
  });

  await app.listen({ port, host });
  console.log(`[api] ClosedCrawl API listening on http://${host}:${port}`);
}

main().catch((err) => {
  console.error("[api] Fatal startup error:", err);
  process.exit(1);
});
