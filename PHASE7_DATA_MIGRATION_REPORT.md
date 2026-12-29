# PHASE 7 — DATA MIGRATION UTILITY & EXECUTION REPORT (STAGE 7.5)

**Standalone Migration Toolkit Location:** [tools/database_migration/mongodb_to_postgresql/](file:///c:/project/AI%20based%20Doctor-Appointment-booking/tools/database_migration/mongodb_to_postgresql/migrator.mjs)  
**Isolated Dependencies:** Own `package.json` (`mongodb`, `knex`, `pg`, `dotenv`) keeping MongoDB drivers strictly isolated outside active Express runtime code.

---

## 1. Local MongoDB Inventory Status
- Pre-migration check confirmed `127.0.0.1:27017` MongoDB daemon was stopped (`ECONNREFUSED`), with no live local MongoDB data directories (`C:\data\db`, `C:\Program Files\MongoDB`) or active Mongo containers present.
- Per Phase 7 rules, zero existing MongoDB databases or backup artifacts were deleted.

---

## 2. Capabilities of `migrator.mjs`
1. **Supported Execution Modes (`--mode=...`):**
   - `inventory`: Non-destructively counts source MongoDB collections without writing to PostgreSQL.
   - `dry-run`: Maps BSON ObjectIds, dates, nested JSONB, arrays, and monetary amounts in memory without mutating PostgreSQL tables.
   - `full`: Migrates all `12` domain collections in configurable batches (`batchSize = 200`), populates `legacy_id_mapping(source_collection, legacy_mongo_id, pg_uuid)`, logs batch status in `migration_runs`, captures per-record failure details (`migration-failures-*.json`), and supports idempotent resume (`.onConflict('legacy_mongo_id').ignore().returning('id')` ensuring parent + child records such as `messages` and `consent_history` never duplicate across interrupted re-runs).
   - `validate`: Reconciles counts, foreign-key orphans, and monetary checks across all target PostgreSQL tables.
   - `rollback`: Marks migration run state rolled back safely for controlled staging retries.
2. **PHI Safety:** Never logs patient names, emails, report text, password hashes, or tokens.
