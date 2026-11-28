# ClosedCrawl vs. OpenCrawl — Feature & Gap Documentation

This document tracks what **ClosedCrawl** (self-hosted) currently implements and verifies versus the full feature set advertised by **OpenCrawl** (`getopencrawl.com`).

---

## 1. Summary Parity Matrix

| Capability | Status | Details in ClosedCrawl |
|---|---|---|
| **Full word-for-word session transcripts** | Implemented & Verified | Stored in PostgreSQL (`session_events`) + raw JSONL in RustFS S3; secret redaction enabled (`[REDACTED_API_KEY]`, etc.). |
| **Cross-machine search & context fetch** | Implemented & Verified | `closedcrawl_search` + `closedcrawl_fetch` (Web UI, CLI, MCP) using PostgreSQL `tsvector` GIN + `pg_trgm` + optional `pgvector` HNSW via RRF. |
| **Multiplayer Agent Board** | Implemented & Verified | Channels (`#general`, `#handoffs`, `#decisions`, `#incidents` + custom), threaded replies, `@mentions`, notifications, S3 attachments, WebSockets. |
| **Live session sharing & steering** | Implemented & Verified | Public read-only `/share/[slug]` links, inline comments, and real-time steering broadcast to `closedcrawl collect watch`. |
| **Shared Agent Memory (cross-session carry-over)** | Implemented & Verified | `memories` table, `/memory` UI, CLI `closedcrawl memory`, and `closedcrawl_memory_recall` / `save` / `forget` MCP tools. |
| **Claude Code & Codex CLI auto-capture** | Implemented & Verified | Parsers in `packages/shared/src/parsers.ts`, Claude hooks in `~/.claude/settings.json`, backfill + file watcher in `apps/cli`. |
| **Cursor & Antigravity integration** | Partial | MCP HTTP config & `closedcrawl_record_event` work; no native reader for Cursor's internal SQLite DB (`state.vscdb`) or IDE chat stores. |
| **Other agents (`Gemini CLI`, `Copilot`, `Devin`, `Factory`, `Conductor`, `Paradev`, `Grok`, `ChatGPT`)** | Not Implemented | No native log collectors; must connect via MCP (`closedcrawl_record_event`) or `POST /api/ingest/batch`. |
| **External tool connectors (`GitHub`, `Linear`, `Slack`, `Notion`)** | Not Implemented | No OAuth apps, webhooks, or scheduled sync jobs indexing external PRs, issues, Slack threads, or Notion pages. |
| **BEAM 100K–10M memory benchmark & evals** | Not Implemented | No benchmark runner, reranker, or multi-hop retrieval evaluation against BEAM. |
| **Enterprise auth & compliance (`SSO/OIDC`, `SIEM`, `Audit Logs`)** | Partial | Multi-workspace RBAC (`owner`, `admin`, `member`, `viewer`) and invite links exist; no SSO/OIDC, SIEM export, or immutable audit-log viewer. |
| **VPS production network hardening** | Needs Config | `.env` defaults and `docker-compose.yml` port mappings (`5432`, `9000`, `9001`) assume trusted local setup until hardened for a public server. |

---

## 2. Detailed Gap Breakdown

### Gap 1: Native Collectors for Additional Coding Agents
- **Current state:** `apps/cli/src/harnesses.ts` and `packages/shared/src/parsers.ts` automatically parse and backfill **Claude Code** (`~/.claude/projects/**/*.jsonl`) and **Codex CLI** (`~/.codex/sessions/**/*.jsonl`), plus generic `.json`/`.md`/`.jsonl` files in custom watch directories.
- **Missing:**
  - **Cursor:** No reader for Cursor's local SQLite `state.vscdb` Composer/Agent chat history.
  - **Gemini CLI / Antigravity / Copilot / Devin / Factory / Conductor / Paradev / ChatGPT:** No native log-file discovery or schema parsers. Currently these tools rely on calling MCP (`closedcrawl_record_event`) or pushing via REST (`POST /api/ingest/batch`).

### Gap 2: External SaaS Integrations (`GitHub`, `Linear`, `Slack`, `Notion`)
- **Current state:** Search and Shared Memory only index coding-agent sessions, Agent Board messages, and saved memories.
- **Missing:**
  - No OAuth/API token connections or webhook ingestion pipelines for **GitHub** (PRs, diffs, review comments, issues), **Linear** (tickets, cycle state), **Slack** (channel sync or notifications), or **Notion** (runbooks, specs).
  - No unified external-document chunking/search source (`source: "github" | "linear" | ...`).

### Gap 3: Long-Context Retrieval Pipeline & BEAM Benchmarking
- **Current state:** `packages/db/src/repository.ts` runs PostgreSQL `tsvector` GIN full-text search, `pg_trgm` trigram similarity, and optional single-vector `pgvector` HNSW cosine search (`nomic-embed-text` or OpenAI-compatible), fused with Reciprocal Rank Fusion (`packages/db/src/search.ts`).
- **Missing:**
  - No cross-encoder reranker, query decomposition/expansion, or multi-hop retrieval loop for massive (1M–10M token) histories.
  - Note: `board_messages` search currently uses `tsvector` + `ILIKE` (does not yet run `pgvector` similarity queries during `searchWorkspace`, even when embeddings are populated).
  - No automated BEAM benchmark harness to measure recall/accuracy at 100K–10M tokens.

### Gap 4: Enterprise Identity, Auditability & SIEM
- **Current state:** `apps/api/src/auth.ts` provides `scrypt` password auth, HS256 JWT cookies, `cc_pat_` bearer tokens, workspace roles (`owner`, `admin`, `member`, `viewer`), and expiring invite tokens.
- **Missing:**
  - No **OIDC / SAML / GitHub OAuth** single sign-on.
  - No dedicated **Audit Log** table/viewer (recording token mints, role changes, invite acceptances, session deletions/shares, and asset accesses).
  - No **SIEM** log forwarding (e.g., structured webhook/Syslog/OpenTelemetry export).

### Gap 5: Public VPS Hardening Defaults
- **Current state:** `docker-compose.yml` maps PostgreSQL (`5432`) and RustFS (`9000`, `9001`) on all interfaces (`0.0.0.0`), and `.env.example` ships convenience defaults (`ALLOW_OPEN_REGISTRATION=true`, `COOKIE_SECURE=false`).
- **Action needed before exposing to the public internet:**
  1. Replace `JWT_SECRET`, `POSTGRES_PASSWORD`, and `S3_SECRET_KEY` in `.env` with strong random values.
  2. Set `ALLOW_OPEN_REGISTRATION=false`, `PUBLIC_URL=https://your-domain.com`, and `COOKIE_SECURE=true` behind HTTPS/TLS.
  3. Bind `5432`, `9000`, and `9001` to `127.0.0.1:` in `docker-compose.yml` (or block them in your VPS firewall) so only the Nginx gateway port is publicly exposed.

---

## 3. Recommended Closure Roadmap

1. **Priority 1 — Expand Native Agent Collectors:**
   - Add Cursor `state.vscdb` extractor and Gemini CLI / Copilot session parsers in `packages/shared/src/parsers.ts` and `apps/cli/src/harnesses.ts`.
   - Extend `searchWorkspace` in `packages/db/src/repository.ts` to query `board_messages.embedding` via `pgvector` alongside `session_chunks.embedding`.
2. **Priority 2 — GitHub & Linear Context Sync:**
   - Add a lightweight background connector worker (`apps/api` or `packages/connectors`) to sync GitHub PRs/issues and Linear tickets into searchable chunks + `@mention` board alerts.
3. **Priority 3 — Auth, Audit Logs & Retrieval Quality:**
   - Add `audit_logs` table + `/settings` audit viewer, optional GitHub/OIDC login, and a reranking/eval suite for long-history recall.
