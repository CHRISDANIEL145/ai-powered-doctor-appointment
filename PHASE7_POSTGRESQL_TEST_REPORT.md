# Phase 7 — PostgreSQL Test Report

**Test Database:** `doctor_appointment_test` (PostgreSQL 19.0 on `127.0.0.1:5432`)  
**Migration State Tested:** Both `20261202_001_initial_schema.js` and `20261202_002_seed_specialties.js` completed.

## 1. Backend Integration & Concurrency Tests (`backend/`)

Command executed after final edits:

```powershell
cd backend
npm test
# Runs: node --test --test-concurrency=1 tests/*.test.js
```

| Suite File | Key Behaviors Verified Against Live PostgreSQL 19 | Outcome |
|---|---|---|
| `tests/phase2.test.js` | Auth/RBAC, file signature validation, 15 concurrent booking race (`1` `201` winner + `14` `409` conflicts), `idempotencyKey`, patient/doctor/admin slot cancellation release, Razorpay HMAC-SHA256 & settlement | Passed |
| `tests/phase3.security.test.js` | Session revocation & refresh reuse detection, single-use reset tokens, Admin TOTP MFA, doctor verification workflow, EICAR malware & AES-256-GCM vault, consent withdrawal cascading, PostgreSQL `trg_audit_logs_immutable` trigger blocking `UPDATE`/`DELETE`, encrypted backup + isolated PG restore (`prescripto_restore_test`) + tamper detection | Passed |
| `tests/phase5.integration.test.js` | Health profile CRUD + ownership, patient conversations/feedback isolation, verified-only AI recommendations, consent-gated doctor pre-visit briefing & consultation notes, paid-only analytics (`verifiedRevenue`), moderated KB rebuild | Passed |
| `tests/phase6.reliability.test.js` | `/health/live`, `/health/ready`, Prometheus `/metrics` (`prescripto_postgresql_connected 1`), cursor/offset pagination, FastAPI timeout recovery & idempotent retry | Passed |
| `tests/phase7.postgresql.test.js` | PostgreSQL 19 version check, 26 tables, 6 seeded specialties, FK `23503` enforcement, partial unique `unique_active_doctor_slot` release & rebook, atomic `rescheduleAppointmentAtomic` swap & `409` rollback | Passed |

- **Backend Aggregate Result:** `tests 34`, `suites 15`, `pass 34`, `fail 0`, `cancelled 0`, `skipped 0` (`11492.9232ms`).

## 2. Full-Stack Companion Suite Results (Executed After Final Edits)

| Workspace | Command | Observed Result |
|---|---|---|
| `ai_service` | `$env:HF_HUB_OFFLINE='1'; conda run -n ai pytest tests/ -v` | **24 passed** (`0 failed`, `20.91s`) |
| `frontend` | `npm test; npm run build` | **7 passed** (2 files, `1.49s`); Vite production build succeeded (`1.35s`) |
| `admin` | `npm test; npm run build` | **6 passed** (2 files, `1.24s`); Vite production build succeeded (`1.34s`) |
| `tools/database_migration/mongodb_to_postgresql` | `node test_migration_reconcile.mjs` (recorded Stage 7.5 reconciliation) | End-to-end seeded migration + resumable idempotency + exact decimal & zero orphan reconciliation passed (`fullOk: true`, `resumableRepeatOk: true`, `validation.ok: true`) |
