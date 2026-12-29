# Phase 7 — Backend Refactor Report (MongoDB/Mongoose to PostgreSQL 19 + Knex)

**Branch:** `phase-7/postgresql-migration`  
**Database Engine:** PostgreSQL 19.0 (`pg@^8.23.1` + `knex@^3.3.0`)

## 1. Entrypoints, Connection Pool & Health Readiness

- **`backend/server.js`**: Replaced MongoDB connection initialization with `initDatabase()` from `backend/database/connection.js`, and added `closeDatabase()` inside graceful shutdown hooks.
- **`backend/app.js`**: Converted `/health`, `/health/ready`, and `/metrics` handlers to `async` callers of `await getDatabaseHealth()`. `/health/ready` returns `503` whenever PostgreSQL connectivity fails and reports `database: { readyState, status, engine: 'postgresql', latencyMs }`.
- **`backend/services/observabilityService.js`**: Replaced `prescripto_mongodb_connected` gauge metric with `prescripto_postgresql_connected`.
- **`backend/middleware/authorize.js`**: Replaced `mongoose.Types.ObjectId.isValid` with UUID v4 validation `isValidUuid(id)` and refactored session/account lookups to `sessionRepo`, `userRepo`, `doctorRepo`, and `adminRepo`.
- **`backend/middleware/security.js`**: Preserved `sanitizeNoSqlInjection` operator-key (`$` / `.`) payload sanitization across `req.body`, `req.params`, and `req.query` cleanly as a generic payload security guard.

## 2. Refactored Application Services

| Service | PostgreSQL Integration Summary |
|---|---|
| `backend/services/auditService.js` | Writes immutable append-only records to `audit_logs` via `auditLogRepo.createAuditLog` |
| `backend/services/tokenService.js` | Manages JWT session persistence, refresh token rotation, and reuse revocation via `sessionRepo` (`account_sessions`) |
| `backend/services/consentService.js` | Queries and writes DPDP/healthcare consents atomically via `consentRepo` (`consent_records` + `consent_history`), enforcing cascading archival/unsharing/soft-deletion on withdrawal |
| `backend/services/documentService.js` | Reads/writes encrypted medical document metadata in `medical_documents` via `medicalDocumentRepo`, preserving AES-256-GCM encrypted vault blobs |
| `backend/services/appointmentService.js` | Executes row-locked PostgreSQL transactions (`FOR UPDATE`) for booking (`bookAppointmentAtomic`), cancellation (`cancelAppointmentAtomic`), and atomic rescheduling (`rescheduleAppointmentAtomic`) |
| `backend/services/backupService.js` | Exports all 22 operational/lookup PostgreSQL tables into AES-256-GCM `.json.enc` archives + SHA-256 manifest, verifies integrity, and restores to isolated target PostgreSQL databases while blocking primary live database overwrite |

## 3. Refactored Express Controllers

All 6 backend controllers now operate exclusively through Knex repositories (`backend/database/repositories/*`) and PostgreSQL connection helpers (`isValidUuid`, `getDb`):

- **`backend/controllers/userController.js`**: Registration, login/lockout, logout, refresh rotation, atomic email verification (`userRepo.consumeVerificationToken`), password reset (`userRepo.consumeResetToken`), profile updates, DPDP data export, controlled erasure, appointment booking/listing/cancellation, Razorpay order/signature verification + transactional settlement (`paymentRepo.settleAppointmentPayment`), health profile CRUD, and patient health dashboard.
- **`backend/controllers/doctorController.js`**: Login/lockout, logout, refresh rotation, password reset (`doctorRepo.consumeResetToken`), appointment listing, consent-gated patient health info & pre-visit briefing, clinician-authored consultation notes (`consultationNoteRepo.upsertNote`), atomic completion (`appointmentRepo.completeByDoctorAtomic`), cancellation, minimized public doctor directory (`doctorRepo.listPublicDoctors`), availability toggle (`doctorRepo.toggleAvailability`), and SQL dashboard aggregates (`appointmentRepo.getDoctorDashboardStats`).
- **`backend/controllers/adminController.js`**: Bcrypt + TOTP MFA admin login, logout, refresh rotation, admin appointments filtering/pagination, cancellation, doctor creation (`pending` verification by default), credential verification (`doctorRepo.updateById` + `doctorRepo.recordVerificationEvent`), account suspension/reactivation, audit log filtering, doctor editing, minimized patient directory, paid-only analytics dashboard (`appointmentRepo.getAdminDashboardAggregates`), and knowledge base moderation + FAISS rebuild trigger.
- **`backend/controllers/aiController.js`**: Proxy chat, SSE streaming chat, conversation listing/fetching/archival/deletion, feedback submission, consent-gated document upload/analysis, and doctor recommendations backed by PostgreSQL repositories.
- **`backend/controllers/documentController.js`**: AES-256-GCM vault upload, single-document retrieval, consent/relationship-gated doctor download, doctor review updates, and retention-aware deletion.
- **`backend/controllers/consentController.js`**: Updated `CONSENT_PURPOSES` import directly from `../services/consentService.js`.

## 4. Refactored CLI Operations & Synthetic Load Target

- Updated `backend/scripts/createAdmin.js`, `backend/scripts/seed.js`, `backend/scripts/backup.js`, `backend/scripts/restore.js`, `backend/scripts/updateDoctorImages.js`, and `backend/load_server.mjs` to use PostgreSQL via `backend/database/connection.js`, Knex repositories, and `DATABASE_URL` / `TEST_DATABASE_URL`.
