# PHASE 7 — DATABASE ACCESS LAYER REPORT (STAGE 7.4)

**Engine:** PostgreSQL `19.0`  
**Driver & Query Builder:** `pg@^8.23.1` + `knex@^3.3.0` (single unified database strategy across the entire Node.js backend)  
**Verified Compatibility:** Executed cleanly on Node.js `v24.18.0` against `PostgreSQL 19.0`.

---

## 1. Centralized Connection Manager & Knex Configuration
- **[backend/database/knexfile.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/database/knexfile.js):** Configures `development`, `application` (`DATABASE_URL`), `test` (`TEST_DATABASE_URL`), and `production` environments cleanly using environment variables (never hardcoded credentials), configurable pool bounds (`PG_POOL_MIN=2`, `PG_POOL_MAX=25`), `acquireTimeoutMillis: 10000`, `idleTimeoutMillis: 30000`, and `migrations.directory`.
- **[backend/database/connection.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/database/connection.js):**
  - Enforces UTC session timezone (`SET TIME ZONE 'UTC'`) and query `statement_timeout` (`PG_STATEMENT_TIMEOUT_MS`, default `15000ms`) on every physical pool connection (`afterCreate`).
  - Exports singleton pool helpers: `initDatabase()`, `getDb()`, `withTransaction()`, `closeDatabase()`, `getDatabaseHealth()` (sub-millisecond `SELECT 1` probe for `/health` and `/health/ready`), `runMigrations()`, `rollbackMigrations()`, and `isValidUuid()`.

---

## 2. Versioned Knex Migrations (Applied & Rollback-Verified)
1. [20261202_001_initial_schema.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/database/migrations/20261202_001_initial_schema.js):
   - Creates `24` domain/migration tables with `UUID` primary keys (`gen_random_uuid()`), foreign keys, `TIMESTAMPTZ` columns, `NUMERIC(12,2)` monetary columns, partial unique indexes (`unique_active_doctor_slot`, `unique_user_idempotency_key`), check constraints, and PostgreSQL engine-level trigger `trg_audit_logs_immutable` blocking `UPDATE`/`DELETE` on `audit_logs`.
2. [20261202_002_seed_specialties.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/database/migrations/20261202_002_seed_specialties.js):
   - Seeds the 6 canonical clinical specialties (`General physician`, `Gynecologist`, `Dermatologist`, `Pediatricians`, `Neurologist`, `Gastroenterologist`).

---

## 3. Parameterized Relational Repository Layer (`backend/database/repositories/`)
All queries execute exclusively through parameterized Knex bindings (zero SQL string concatenation):
- [mappers.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/database/repositories/mappers.js) — Centralized SQL row-to-DTO adapters (`NUMERIC` parsed to `Number`, `_id`/`id` continuity).
- [userRepository.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/database/repositories/userRepository.js) & [adminRepository.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/database/repositories/adminRepository.js)
- [doctorRepository.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/database/repositories/doctorRepository.js) — Includes normalized `doctor_verifications` audit history inserts.
- [sessionRepository.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/database/repositories/sessionRepository.js) & [auditLogRepository.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/database/repositories/auditLogRepository.js)
- [appointmentRepository.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/database/repositories/appointmentRepository.js) & [paymentRepository.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/database/repositories/paymentRepository.js)
- [consentRepository.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/database/repositories/consentRepository.js) & [healthProfileRepository.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/database/repositories/healthProfileRepository.js)
- [medicalDocumentRepository.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/database/repositories/medicalDocumentRepository.js) & [consultationNoteRepository.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/database/repositories/consultationNoteRepository.js)
- [conversationRepository.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/database/repositories/conversationRepository.js), [feedbackRepository.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/database/repositories/feedbackRepository.js) & [knowledgeSourceRepository.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/database/repositories/knowledgeSourceRepository.js)
