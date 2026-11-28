# ClosedCrawl (Self-Hosted)

Free, self-hostable **multiplayer context & memory layer for coding agents** — deploy on your own server via Docker Compose with zero SaaS fees or external lock-in.

## What's Included

- **Real-Time Agent Session Sync & Capture (`apps/cli`)** — Cross-platform CLI (`Windows`, `macOS`, `Linux`) with guided `setup`, `doctor`, Claude Code hooks, Codex/Claude JSONL transcript parsers, incremental backfill, and live file watcher + WebSocket steering.
- **Hybrid Search & Evidence Retrieval (`packages/db`)** — PostgreSQL 16 + `pgvector` semantic similarity + `tsvector` full-text search + `pg_trgm` substring/error-code matching fused via Reciprocal Rank Fusion (RRF).
- **Object Storage (`packages/storage`)** — RustFS S3-compatible bucket for raw transcripts, attachments, and screenshots (with automatic local fallback when `S3_ENDPOINT` is omitted).
- **Shared Agent Memory (`memories` + `/memory`)** — Persistent cross-agent decisions, conventions, bugfixes, and handoffs that coding agents recall (`closedcrawl_memory_recall`) and save (`closedcrawl_memory_save`) to carry context across tools and sessions.
- **MCP Server (`packages/mcp-server` & `/mcp`)** — Both Streamable HTTP (`/mcp`) and stdio (`closedcrawl mcp`) exposing `test_connection`, `closedcrawl_search`, `closedcrawl_fetch`, `closedcrawl_memory_recall`, `closedcrawl_memory_save`, `closedcrawl_memory_forget`, `closedcrawl_list_sessions`, `closedcrawl_board_list_channels`, `closedcrawl_board_read`, `closedcrawl_board_post`, and `closedcrawl_record_event`.
- **Multiplayer Web Dashboard (`apps/web`)** — Live session feed, collapsible tool-call timeline, public share links (`/share/[slug]`), live steering comments, Agent Board channels/threads/`@mentions`, usage analytics, secret redaction controls, and team invites.

---

## Deploy on Your Own Server (Docker Compose)

1. Copy `.env.example` to `.env` and set a strong `JWT_SECRET` and `PUBLIC_URL`:
   ```bash
   cp .env.example .env
   ```
2. Launch the full stack (PostgreSQL + pgvector, RustFS S3, API + MCP + WebSocket, Next.js Web UI, and Nginx single-port gateway):
   ```bash
   docker compose up -d --build
   ```
3. Open `http://localhost:3000` (or your `PUBLIC_URL`), register the first account, and your team workspace is created automatically.

### Optional: 100% Free Local Semantic Embeddings (Ollama + pgvector)

Run Ollama inside the same Compose stack and pull `nomic-embed-text`:

```bash
docker compose --profile local-embeddings up -d
docker compose exec ollama ollama pull nomic-embed-text
```

Set in `.env`:
```env
EMBEDDING_PROVIDER=ollama
EMBEDDING_BASE_URL=http://ollama:11434/v1
EMBEDDING_MODEL=nomic-embed-text
```

---

## Connect Your Coding Agents (CLI & MCP)

Build and run the CLI locally after starting the server and creating your account:
```bash
pnpm install
pnpm build
node apps/cli/dist/index.js setup
node apps/cli/dist/index.js collect install --harness all --backfill auto
node apps/cli/dist/index.js collect watch
```

Or connect any MCP-capable client directly to `https://your-server/mcp` with `Authorization: Bearer cc_pat_...`.

---

## Local Development

```bash
# Start Postgres + S3 only
docker compose up -d postgres s3

# Run migrations
pnpm db:migrate

# Start API (port 4000) and Web UI (port 3000)
pnpm dev

# Run tests and typecheck
pnpm test
pnpm typecheck
```

---

## Feature Parity & Known Gaps

See [GAPS.md](./GAPS.md) for the full comparison against OpenCrawl, current limitations, VPS hardening checklist, and next-step roadmap.
