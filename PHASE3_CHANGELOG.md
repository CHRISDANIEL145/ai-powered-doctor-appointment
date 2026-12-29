# Phase 3 Changelog — Security, Privacy, RBAC & Healthcare Safeguards

**Branch:** `phase-2/core-stabilization`  
**Date:** 2026-12-02

---

## 1. New Dependencies
- **`backend/package.json`**: Added `helmet` (`^8.x`) and `express-rate-limit` (`^7.x`/`^8.x`).

## 2. Environment Variables
| Variable | Service | Purpose |
|---|---|---|
| `JWT_ISSUER`, `JWT_AUDIENCE` | `backend` | Explicit JWT `iss` and `aud` validation (`prescripto-api`, `prescripto-clients`) |
| `JWT_EXPIRES_IN`, `JWT_ADMIN_EXPIRES_IN`, `REFRESH_TOKEN_TTL_DAYS` | `backend` | Access (`1h` / `30m`) & refresh (`7d`) token lifetimes |
| `BCRYPT_ROUNDS` | `backend` | Configurable bcrypt cost (`12` default) |
| `DOCUMENT_ENCRYPTION_KEY`, `DOCUMENT_ENCRYPTION_KEY_VERSION` | `backend` | 32-byte AES-256-GCM key + key version for private medical vault |
| `DOCUMENT_VAULT_DIR` | `backend` | Non-public directory for encrypted medical documents |
| `BACKUP_ENCRYPTION_KEY`, `BACKUP_DIR` | `backend` | AES-256-GCM key & isolated directory for backups |
| `MFA_ENCRYPTION_KEY` | `backend` | Key for encrypting admin TOTP MFA secrets |
| `CORS_ALLOWED_ORIGINS` | `backend`, `ai_service` | Comma-separated origin allowlist |
| `INTERNAL_AI_SERVICE_TOKEN` | `backend`, `ai_service` | Shared internal auth secret (`X-Internal-Service-Token`) |
| `AI_REQUEST_TIMEOUT_MS`, `REQUEST_TIMEOUT_MS` | `backend` | Request timeout caps |
| `RATE_LIMIT_*_MAX` | `backend` | Optional rate-limiter ceiling overrides |

---

## 3. Changed & Added Files

### Backend Models (`backend/models/`)
- `sessionModel.js` *(new)*: Tracks active `sid`, hashed refresh tokens, token family rotation, and revocations.
- `adminModel.js` *(new)*: DB-backed admin accounts with bcrypt hash, granular permissions, suspension status, lockout, and optional TOTP MFA.
- `auditLogModel.js` *(new)*: Immutable append-only audit trail (`pre` hooks block updates/deletes).
- `consentModel.js` *(new)*: Per-purpose consent ledger with immutable `history`.
- `medicalDocumentModel.js` *(new)*: Encrypted vault metadata, SHA-256 checksum, malware status, sharing, and retention lock.
- `userModel.js` *(updated)*: Added account `status`, email verification, password reset hash/expiry, lockout, and erasure timestamps.
- `doctorModel.js` *(updated)*: Added `status`, medical license/registration fields, `verificationStatus`, lockout, and password reset fields.

### Backend Middleware & Services (`backend/middleware/`, `backend/services/`)
- `middleware/authorize.js` *(new)*: Centralized RBAC (`authorize(...)`, `requirePermission(...)`) checking JWT claims, session revocation, and account status.
- `middleware/authUser.js`, `authDoctor.js`, `authAdmin.js` *(updated)*: Delegated to centralized `authorize(...)`.
- `middleware/security.js` *(new)*: Correlation IDs, strict CORS allowlist, Express-5-safe NoSQL injection guard, request timeouts, and 8 route-specific rate limiters.
- `services/auditService.js` *(new)*: Redacted immutable audit logging helper.
- `services/tokenService.js` *(new)*: `HS256` JWT issuance/verification, refresh rotation with reuse detection, password strength validation, single-use token hashing, notification hook.
- `services/totpService.js` *(new)*: RFC 6238 TOTP generation/verification + AES-256-GCM secret encryption.
- `services/consentService.js` *(new)*: Consent grant/withdrawal + downstream enforcement (archives AI chats, revokes sharing, deletes unlocked unretained reports).
- `services/documentService.js` *(new)*: Private AES-256-GCM vault storage, magic-byte validation, malware scan hook, and doctor relationship+consent check.
- `services/backupService.js` *(new)*: Timestamped encrypted MongoDB + vault + sanitized config backup, SHA-256 manifest verification, and isolated test restore.

### Backend Controllers, Routes, App & Scripts
- `controllers/adminController.js`, `routes/adminRoute.js`: Replaced hardcoded `.env` admin login with `adminModel` + MFA + lockout + logout/refresh; added doctor verification (`PATCH /api/admin/doctors/:docId/verification`), account suspension (`PATCH /api/admin/accounts/:role/:targetId/status`), and audit log viewer (`GET /api/admin/audit-logs`).
- `controllers/doctorController.js`, `routes/doctorRoute.js`: Added lockout, logout/refresh, single-use password reset, `GET /api/doctor/patients/:patientId/health-info` (relationship + consent gated), and audit logging.
- `controllers/userController.js`, `routes/userRoute.js`: Added password strength, lockout, logout/refresh, email verification, single-use password reset, `GET /api/user/export-data`, `POST /api/user/request-deletion`, and audit logging.
- `controllers/aiController.js`, `routes/aiRoute.js`: Added consent gates, PII minimization, `X-Internal-Service-Token`, timeouts, and persistence to `conversationModel`, `feedbackModel`, and `medicalDocumentModel`.
- `controllers/consentController.js`, `routes/consentRoute.js` *(new)*: Patient consent management API (`/api/consents`).
- `controllers/documentController.js`, `routes/documentRoute.js` *(new)*: Access-controlled encrypted medical document API (`/api/documents`).
- `app.js` *(updated)*: Wired `helmet()`, CORS allowlist, `100kb` JSON limit, `sanitizeNoSqlInjection`, timeouts, and mounted new routers.
- `scripts/createAdmin.js`, `scripts/backup.js`, `scripts/restore.js` *(new)*: Manual admin provisioning and encrypted backup/restore CLI scripts.

### Python AI Service (`ai_service/`)
- `config.py`, `models/schemas.py`, `main.py`: Bound default host to `127.0.0.1`, restricted CORS origins, added `X-Internal-Service-Token` (`hmac.compare_digest`) dependency on all `/api/*` endpoints, and added Pydantic string length limits.

### Frontends (`frontend/`, `admin/`) & Config
- `frontend/src/pages/PrivacyConsents.jsx` *(new)*, `App.jsx`, `Navbar.jsx`, `Login.jsx`, `AIContext.jsx`: Added consent & encrypted document UI, data export/deletion actions, server logout revocation, and `CONSENT_REQUIRED` error handling.
- `admin/src/pages/admin/AuditLogs.jsx` *(new)*, `DoctorsList.jsx`, `App.jsx`, `Sidebar.jsx`, `Navbar.jsx`, `Login.jsx`, `DoctorContext.jsx`: Added Audit Logs viewer, manual doctor credential verification modal, MFA login field, and server logout revocation.
- `.gitignore`: Added `backups/` and `private_vault/`.

### Tests Added
- `backend/tests/phase3.security.test.js`, `ai_service/tests/test_security.py` (plus updated `backend/tests/phase2.test.js` admin seeding).

---

## 4. Database Migration & Rollback Instructions

### Migration (Existing Databases)
1. **Backup first**: `cd backend && node scripts/backup.js`
2. **Provision Admin Account** (since hardcoded `.env` admin login is removed):
   ```powershell
   cd backend
   node scripts/createAdmin.js --email "<admin-email>" --password "<strong-12+-char-password>"
   ```
3. **Sync New Indexes**: Mongoose creates indexes automatically on startup for `sessions`, `admins`, `auditlogs`, `consents`, and `medicaldocuments`.
4. **Existing Doctors**: Existing doctors without `verificationStatus` will default to `'pending'` until reviewed and marked `'verified'` by an admin via the Doctors List verification UI or `PATCH /api/admin/doctors/:docId/verification`.
5. **Existing Patients**: All 7 consent purposes default to `'withdrawn'` (opt-in). Existing patients must grant consent in **Privacy & Consents** before using AI chat, report scanning, or encrypted report sharing.

### Rollback
1. Restore pre-Phase-3 backup if needed using `node scripts/restore.js --dir "<backup-dir>" --target-db "<db>"`.
2. Switch back to `main` (`git checkout main`) or reset Phase 3 changes on a separate rollback branch. Note that new optional fields on `users` and `doctors` are backward-compatible and do not break Phase 2 queries.
