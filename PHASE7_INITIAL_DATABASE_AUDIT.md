# PHASE 7 — INITIAL DATABASE AUDIT REPORT (STAGE 7.1)

**Branch:** `phase-7/postgresql-migration` (branched cleanly from `phase-6/production-readiness` preserving all Phase 2–6 uncommitted changes without committing or pushing)  
**Pre-Migration Baseline Status:** Phase 6 tests passed across all 4 workspaces (`backend` `31/31`, `ai_service` `24/24`, `frontend` `7/7` + build, `admin` `6/6` + build) with zero critical blockers.

---

## 1. Local Database Service & Data Inventory Check
- **Local Windows Services Inspected (`Get-Service "*postgres*","*mongo*"`):** Neither PostgreSQL nor MongoDB Windows services were running.
- **Local Docker Check:** No running MongoDB containers (`docker ps -a`).
- **Configured `backend/.env` Connection Probe:** `MONGODB_URI` points to a local endpoint (`localhost` / `127.0.0.1:27017`), which returned `ECONNREFUSED 127.0.0.1:27017` when probed non-destructively (no live MongoDB daemon running at Phase 7 start; no existing local `C:\Program Files\MongoDB` or `C:\data\db` service active). All tests use ephemeral isolated databases.

---

## 2. Repository-Wide MongoDB / Mongoose Inventory

### A. Active Backend Application Code (`backend/`)
- **Database Connection (`backend/config/mongodb.js`):** Mongoose connect logic, `MONGODB_URI`, pool configuration (`maxPoolSize: 50`, `minPoolSize: 5`), `getDatabaseHealth()`.
- **Models (`13` Mongoose Schemas under `backend/models/`):**
  1. `userModel.js` — Patient accounts, email verification/reset tokens, lockout, soft delete (`deletedAt`), status.
  2. `doctorModel.js` — Doctor credentials, specialty, fees, `slots_booked` object map, manual verification status, lockout.
  3. `adminModel.js` — Admin accounts, `permissions` string array, TOTP MFA encrypted secret, lockout.
  4. `appointmentModel.js` — Patient-doctor slot reservations, partial unique active slot index, idempotency key, Razorpay order/payment IDs, cancellation audit fields, embedded `userData`/`docData` snapshots.
  5. `sessionModel.js` — JWT refresh session tracking (`sid`, `familyId`, `refreshTokenHash`, `revokedAt`, TTL `expiresAt`).
  6. `consentModel.js` — Patient privacy consent states per purpose (`7` clinical/AI purposes) + embedded immutable `history` array.
  7. `auditLogModel.js` — Immutable append-only audit log entries with Mongoose mutation-blocking hooks.
  8. `healthProfileModel.js` — Patient demographics, `bloodGroup`, `height`, `weight`, embedded `medicalHistory`, `allergies`, `currentMedications`, `emergencyContact`, `preferences`, legacy `reports`.
  9. `medicalDocumentModel.js` — AES-256-GCM encrypted vault metadata (`storageKey`, `sha256Checksum`, `iv`, `authTag`), `processingStatus`, `aiSummary`, `doctorReview`, `sharedWithDoctors`, `linkedAppointmentIds`, `retentionLockUntil`.
  10. `conversationModel.js` — AI chat threads scoped by `userId`, embedded `messages` array (`role`, `content`, `timestamp`, `metadata`), `deletedAt`.
  11. `feedbackModel.js` — AI response ratings, `categories` array, `usedForTraining` flag.
  12. `consultationNoteModel.js` — Clinician-authored (`doctor_manual`) notes linked to `appointmentId`, `docId`, `userId`.
  13. `knowledgeSourceModel.js` — Admin-moderated medical RAG guidelines (`pending_review` / `approved` / `inactive`).
- **Controllers (`6`):** `userController.js`, `doctorController.js`, `adminController.js`, `aiController.js`, `documentController.js`, `consentController.js`.
- **Services (`5`):** `appointmentService.js`, `auditService.js`, `consentService.js`, `tokenService.js`, `backupService.js` (`mongoose.mongo.BSON.EJSON`).
- **Middleware (`2`):** `authorize.js` (`mongoose.Types.ObjectId.isValid`), `security.js` (`sanitizeNoSqlInjection`).
- **App Entry / Health (`2`):** `app.js` (`/health/ready`, `/metrics`), `server.js` (`connectDB()`, graceful `mongoose.connection.close`).
- **CLI Scripts & Test Suites (`10`):** `scripts/{seed,createAdmin,backup,restore,updateDoctorImages}.js`, `load_server.mjs`, `tests/{phase2,phase3.security,phase5.integration,phase6.reliability}.test.js`.

### B. Python FastAPI AI Service (`ai_service/`)
- Verified `ai_service/` uses **zero `pymongo` or `motor` imports** in runtime code (`doctor_matcher.py` queries Express REST `GET /api/doctor/list` over `httpx`).
- Only cleanup needed: remove dead `mongodb_uri` / `mongodb_db` fields from [ai_service/config.py](file:///c:/project/AI%20based%20Doctor-Appointment-booking/ai_service/config.py) and update MongoDB docstring wording in `doctor_matcher.py` / `graph_rag.py` while keeping `doctor.id` / `_id` API compatibility intact.

### C. Frontends (`frontend/`, `admin/`) & Infrastructure
- React apps communicate exclusively over Express REST/SSE APIs. Preserving compatible JSON shapes (`_id` alongside relational `id` or preserving `_id` key in serialized DTOs alongside UUID strings) ensures zero UI breakage.
- `docker-compose.yml` & `.env.example` will replace MongoDB `mongo:8.0` / `MONGODB_URI` with PostgreSQL `postgres:19` / `DATABASE_URL` upon Stage 7.10 cutover.
