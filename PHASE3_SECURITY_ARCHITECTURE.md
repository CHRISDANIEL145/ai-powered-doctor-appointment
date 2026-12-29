# Phase 3 Security Architecture

**Branch:** `phase-2/core-stabilization`  
**Date:** 2026-12-02

---

## 1. Security Architecture Overview

Phase 3 establishes defense-in-depth across the React SPAs, Express 5 API, MongoDB persistence layer, encrypted local medical document vault, and the internal FastAPI AI microservice:

```
[Patient SPA :5173]  [Admin/Doctor SPA :5174]
         |                     |
         +----------+----------+
                    | HTTPS / Strict CORS Allowlist / Helmet / Rate Limits
                    v
+-------------------------------------------------------------------+
| Express 5 API (:4000)                                             |
| 1. Correlation ID (`X-Correlation-Id`)                            |
| 2. Helmet + CORS Allowlist + 100kb JSON Cap + Request Timeout     |
| 3. Express-5-Safe NoSQL Injection Sanitizer                       |
| 4. Centralized RBAC (`authorize(...)` + `requirePermission(...)`) |
|    - HS256 JWT (issuer, audience, expiry, sid)                    |
|    - MongoDB `sessions` check (revocation + refresh rotation)     |
|    - Account status check (`active` vs `suspended`)               |
| 5. Backend Consent Gate (`consentService.js`)                     |
| 6. Immutable Audit Logger (`auditlogs` collection)                |
| 7. AES-256-GCM Private Document Vault (`private_vault/`)          |
+---------------+-------------------------------+-------------------+
                |                               | X-Internal-Service-Token
                v                               v
      [MongoDB :27017]                [FastAPI AI Service :8000/8001]
      - users, doctors, admins        - Bound to 127.0.0.1
      - appointments, sessions        - Constant-time token check
      - consents, medicaldocuments    - Restricted CORS (`localhost:4000`)
      - auditlogs, conversations      - Pydantic input length limits
```

---

## 2. Authentication & Session Security

- **Password Hashing**: `bcrypt` with default work factor `12` (`BCRYPT_ROUNDS` configurable in `10..14`). Plaintext passwords are never stored or logged.
- **Password Policy (`backend/services/tokenService.js`)**:
  - Patients & Doctors: minimum 8 characters with uppercase, lowercase, and numeric digit.
  - Admins: minimum 12 characters with uppercase, lowercase, digit, and special character.
- **Database-Backed Admin Auth (`backend/models/adminModel.js`)**:
  - Hardcoded `.env` `ADMIN_EMAIL`/`ADMIN_PASSWORD` authentication has been **removed**.
  - Admins are provisioned manually via `backend/scripts/createAdmin.js` and optionally protected with RFC 6238 TOTP MFA (`backend/services/totpService.js`), with secrets encrypted via AES-256-GCM.
- **JWT & Session Revocation (`backend/models/sessionModel.js`)**:
  - Every login issues a short-lived `HS256` access JWT (`1h` default for patient/doctor, `30m` for admin) validated against explicit `issuer`, `audience`, `algorithms: ['HS256']`, and an active unrevoked `sid` in `sessions`.
  - Logout (`/api/*/logout`), suspension (`/api/admin/accounts/:role/:targetId/status`), and password resets revoke active sessions immediately.
  - Refresh tokens are stored only as SHA-256 hashes, rotated on each refresh, and implement **reuse detection** (replaying a rotated refresh token revokes the entire session family).
- **Brute-Force Lockout & Single-Use Reset Tokens**:
  - 5 consecutive failed logins trigger a 15-minute `lockUntil` across patient, doctor, and admin accounts.
  - Password reset tokens (`15m` TTL) and email verification tokens (`24h` TTL) are stored strictly as SHA-256 hashes and consumed atomically on first use; `/forgot-password` returns a uniform `200` response to prevent account enumeration.
- **Browser Token Storage Note**:
  - Preserved existing `localStorage` SPA token compatibility (`token`, `aToken`, `dToken`, plus `refreshToken`/`aRefreshToken`/`dRefreshToken`) to avoid breaking existing frontend flows; production deployment over HTTPS should migrate refresh tokens to `HttpOnly; Secure; SameSite=Strict` cookies.

---

## 3. Medical Document Vault & Application-Level Encryption

- **Scope of Encryption**:
  - Uploaded medical reports (`medicalDocumentModel`) are stored in an isolated non-public directory (`DOCUMENT_VAULT_DIR`) encrypted with **AES-256-GCM** using `DOCUMENT_ENCRYPTION_KEY` (32-byte key), per-file random 12-byte IV, GCM authentication tag, and SHA-256 plaintext integrity verification.
  - Admin TOTP MFA secrets (`mfaSecretEncrypted`) are encrypted with AES-256-GCM.
  - Ordinary searchable fields (`name`, `speciality`, `slotDate`, `slotTime`) remain unencrypted in MongoDB to preserve indexed queries and appointment booking performance.
- **Key Management, Rotation & Recovery**:
  - Keys are supplied via environment variables (`DOCUMENT_ENCRYPTION_KEY`, `BACKUP_ENCRYPTION_KEY`, `MFA_ENCRYPTION_KEY`, `JWT_SECRET`) and never committed to Git.
  - Each `medicalDocument` records `encryption.keyVersion` (`v1` default) so future key rotation can decrypt legacy blobs with old key IDs and re-encrypt with `v2` incrementally.
  - In `NODE_ENV=production`, missing `DOCUMENT_ENCRYPTION_KEY`, `BACKUP_ENCRYPTION_KEY`, or `INTERNAL_AI_SERVICE_TOKEN` fails closed instead of falling back to defaults.

---

## 4. API & Internal Service Hardening

- **Express Hardening (`backend/app.js`, `backend/middleware/security.js`)**: `helmet()`, strict `CORS_ALLOWED_ORIGINS` allowlist, `100kb` JSON body limit, `30s` request timeout, Express-5-compatible recursive NoSQL operator/dot-key rejection (`$`, `.`, `[$`), and 8 endpoint-specific rate limiters.
- **Node -> FastAPI Trust (`aiController.js`, `ai_service/main.py`)**: FastAPI binds to `127.0.0.1` by default, restricts CORS to `http://localhost:4000`, enforces input bounds via Pydantic, and requires `X-Internal-Service-Token` verified with `hmac.compare_digest` on all `/api/*` endpoints.
