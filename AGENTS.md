# AGENTS.md — Almacén Don Pepe

## 1. Architecture & Stack (Non-Negotiable)
- **100% Local & Offline:** Windows-first local web app. No cloud databases, no external APIs, no auth servers.
- **Strict Separation:**
  - `frontend/`: Vite + React (TypeScript preferred for type safety).
  - `backend/`: Node.js (ESM) using built-in `node:sqlite` ONLY. NEVER install `better-sqlite3`, `sqlite3`, or ORMs.
  - `data/`: Local SQLite DB (`store.db`), WAL files, and `VACUUM INTO` backups.
- **Hard Exclusions:** NEVER build or scaffold Transbank/POS integrations, SII/boleta electrónica/IVA engines, or cloud sync.

## 2. Domain & Data Integrity
- **Language:** All code, file names, comments, and SQL identifiers MUST be in English. All UI text, labels, and errors MUST be in natural Chilean Spanish (`es-CL`).
- **Numbers:** Store all currency as integer CLP (no floats/decimals; format as `$1.500`). Store all weights as integer `grams`.
- **Immutable Fiado Ledger:** Strictly append-only. NEVER `UPDATE` or `DELETE` historical fiado rows; corrections MUST be new offsetting entries.
- **Audit Trail:** Every sensitive write (fiado, merma/shrinkage, price change, cash close) MUST record `operator_id` (PIN-authenticated) and ISO-8601 timestamp.

## 3. Concurrency, Safety & Engineering Standards
- **SQLite Hygiene:** On startup, ALWAYS run:
  - `PRAGMA journal_mode = WAL;`
  - `PRAGMA foreign_keys = ON;`
  - `PRAGMA busy_timeout = 5000;`
- **Race Conditions:** Wrap all multi-step or balance-affecting DB writes in `BEGIN IMMEDIATE` transactions. On the frontend, disable submit buttons and guard against double-clicks/rapid barcode scans during in-flight requests.
- **Error Handling:** NEVER leave empty `catch` blocks or swallow errors silently. Return structured HTTP status codes and clear `es-CL` messages to the UI.
- **Code Quality:** No dead code, no hardcoded magic numbers, no unvalidated user input at API boundaries. Use parameterized SQL queries exclusively.

## 4. UI/UX Standards
- **Multi-Generational Usability:** Built for an older adult, a ~40-year-old, and 18+ staff. High-contrast, modern, clean—never childish or cluttered.
- **Mistake-Proofing:** Large click/tap targets, clear active states, and explicit confirmation modals for any irreversible action.

## 5. Agent Workflow & Self-Critique Protocol
- **Plan First:** For every new phase or feature, propose a concise plan (files to create/edit, schema changes, edge cases) and wait for approval before writing code.
- **Strict Scope:** Build ONLY the requested phase. Do not pre-build future modules.
- **Verify Before Handing Off:** Before marking any task done, you MUST:
  1. Check syntax and types (`tsc --noEmit` / `node --check` / build check).
  2. Audit your own diff for race conditions, unhandled promises, and SQLite locking issues.
  3. Confirm `.gitignore` excludes `node_modules/`, `data/*.db*`, and backups.
  4. Report any tradeoffs, risks, or edge cases you noticed.
