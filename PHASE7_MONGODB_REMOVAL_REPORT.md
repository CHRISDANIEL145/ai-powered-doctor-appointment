# Phase 7 — MongoDB & Mongoose Removal Report

## 1. Objective & Data Safety Compliance

MongoDB and Mongoose have been completely removed from all active runtime execution paths, configuration templates, container orchestration, and `backend` npm dependencies, while preserving the standalone offline migration utility (`tools/database_migration/mongodb_to_postgresql/`) for any historical migration audit. No historical MongoDB files or external backups were destroyed during cutover.

## 2. Files Removed from Active Backend Runtime

- Deleted `backend/config/mongodb.js` (legacy Mongoose connection module).
- Deleted `backend/models/` directory and all 13 Mongoose schemas (`adminModel.js`, `appointmentModel.js`, `auditLogModel.js`, `consentModel.js`, `consultationNoteModel.js`, `conversationModel.js`, `doctorModel.js`, `feedbackModel.js`, `healthProfileModel.js`, `knowledgeSourceModel.js`, `medicalDocumentModel.js`, `sessionModel.js`, `userModel.js`).

## 3. Dependency Removal & Security Audit

Executed in `backend/`:

```powershell
npm uninstall mongoose mongodb-memory-server
npm audit --audit-level=moderate
npm ls mongoose
```

- **Uninstalled:** 58 packages (`mongoose`, `mongodb-memory-server`, and transitive `mongodb`/`bson` sub-dependencies).
- **`npm audit --audit-level=moderate`:** `found 0 vulnerabilities`.
- **`npm ls mongoose`:** `(empty)` — confirmed zero direct or transitive Mongoose dependencies remain in `backend/`.

## 4. Infrastructure & Code Reference Cleanup

- Updated `docker-compose.yml`: replaced `mongodb` (`mongo:8.0`) service and `mongodb_data` volume with `postgres` (`postgres:19-alpine`) and `postgres_data`, switching `backend` `depends_on` and environment variable from `MONGODB_URI` to `DATABASE_URL`.
- Updated `backend/.env.example`: replaced `MONGODB_URI`, `MONGO_MAX_POOL_SIZE`, `MONGO_MIN_POOL_SIZE` with `DATABASE_URL`, `MIGRATION_DATABASE_URL`, `TEST_DATABASE_URL`, `PG_POOL_MAX`, and `PG_POOL_MIN`.
- Updated `backend/controllers/consentController.js` to import `CONSENT_PURPOSES` from `../services/consentService.js`.
- Refactored `backend/load_server.mjs` and all CLI scripts (`backend/scripts/{createAdmin,seed,backup,restore,updateDoctorImages}.js`) off MongoDB/Mongoose onto PostgreSQL + Knex.
- Removed unused `mongodb_uri` and `mongodb_db` from `ai_service/config.py`.
