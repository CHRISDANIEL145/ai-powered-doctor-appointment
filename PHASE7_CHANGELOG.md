# Phase 7 — Database Migration & Backend Modernization Changelog

**Branch:** `phase-7/postgresql-migration` (from `phase-6/production-readiness`)  
**Scope:** Complete migration from MongoDB/Mongoose to PostgreSQL 19.0 (`pg` + `Knex`).

## Added

- **`backend/database/knexfile.js` & `backend/database/connection.js`**: Connection pool lifecycle (`initDatabase`, `closeDatabase`, `withTransaction`, `getDatabaseHealth`, `isValidUuid`, `runMigrations`) with UTC session timezone and statement timeout protection.
- **`backend/database/migrations/20261202_001_initial_schema.js`**: 26 relational PostgreSQL tables (`knex_migrations*` + 24 domain/security tables), foreign keys, partial unique indexes (`unique_active_doctor_slot`, `unique_user_idempotency_key`), and immutable `trg_audit_logs_immutable` trigger.
- **`backend/database/migrations/20261202_002_seed_specialties.js`**: Seeded 6 canonical medical specialties.
- **`backend/database/repositories/*` (15 modules)**: `mappers.js`, `userRepository.js`, `doctorRepository.js`, `adminRepository.js`, `sessionRepository.js`, `auditLogRepository.js`, `consentRepository.js`, `healthProfileRepository.js`, `medicalDocumentRepository.js`, `conversationRepository.js`, `feedbackRepository.js`, `consultationNoteRepository.js`, `knowledgeSourceRepository.js`, `paymentRepository.js`, `appointmentRepository.js`.
- **`backend/tests/pgTestSetup.js` & `backend/tests/phase7.postgresql.test.js`**: PostgreSQL test harness and schema/FK/partial-index/reschedule suite.
- **`tools/database_migration/init_pg19_local.ps1` & `tools/database_migration/mongodb_to_postgresql/`**: Least-privilege PG role provisioning script plus idempotent Mongo-to-PG migrator and reconciliation verifier.
- **18 Phase 7 deliverable reports (`PHASE7_*.md`)**.

## Changed

- **`backend/app.js` & `backend/server.js`**: PostgreSQL startup, shutdown, `/health`, `/health/ready`, and `/metrics` readiness reporting.
- **`backend/services/observabilityService.js`**: Replaced `prescripto_mongodb_connected` with `prescripto_postgresql_connected`.
- **`backend/middleware/authorize.js` & `backend/middleware/security.js`**: Switched entity ID checks to UUID v4 (`isValidUuid`), migrated session/account lookup to PG repositories, and updated operator-key sanitization comments.
- **`backend/services/{auditService,tokenService,consentService,documentService,appointmentService,backupService}.js`**: Rewritten onto PostgreSQL + Knex transactions (`FOR UPDATE` booking/cancel/reschedule + `.json.enc` table backups).
- **`backend/controllers/{userController,doctorController,adminController,aiController,documentController,consentController}.js`**: Refactored cleanly onto Knex repositories and `isValidUuid`.
- **`backend/scripts/{createAdmin,seed,backup,restore,updateDoctorImages}.js` & `backend/load_server.mjs`**: Migrated CLI tools and synthetic load server to PostgreSQL.
- **`backend/tests/{phase2,phase3.security,phase5.integration,phase6.reliability}.test.js` & `backend/package.json`**: Migrated all suites to live PostgreSQL (`doctor_appointment_test`) with serial execution (`--test-concurrency=1`).
- **`ai_service/{config.py,main.py,rag/graph_rag.py,services/doctor_matcher.py}`**: Removed unused MongoDB config keys and updated docstrings/comments for PostgreSQL backend alignment.
- **`docker-compose.yml` & `backend/.env.example`**: Replaced `mongo:8.0` / `MONGODB_URI` with `postgres:19-alpine` / `DATABASE_URL`.

## Removed

- Uninstalled `mongoose` and `mongodb-memory-server` from `backend/package.json` (`58` packages removed, `0` npm audit vulnerabilities).
- Deleted `backend/config/mongodb.js` and legacy `backend/models/` directory (`13` Mongoose model files).
