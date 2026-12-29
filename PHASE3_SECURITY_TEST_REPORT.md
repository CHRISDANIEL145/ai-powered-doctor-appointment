# Phase 3 Security Test Report

**Date:** 2026-12-02  
**Branch:** `phase-2/core-stabilization`  
**Test Databases:** In-memory MongoDB `8.2.6` (`prescripto_sec_test`, `prescripto_test`, isolated `prescripto_restore_test`) — dummy synthetic data only; zero production data touched.

---

## 1. Test Execution Summary

| Test Suite | Command | Total | Passed | Failed | Skipped | Status |
|---|---|---:|---:|---:|---:|---|
| Backend Phase 2 Core + Concurrency (`tests/phase2.test.js`) | `cd backend && npm test` | 12 | 12 | 0 | 0 | **PASS** |
| Backend Phase 3 Security, Privacy, RBAC, Audit & Backup (`tests/phase3.security.test.js`) | `cd backend && npm test` | 11 | 11 | 0 | 0 | **PASS** |
| Python AI Service Security (`ai_service/tests/test_security.py`) | `cd ai_service && conda activate ai && pytest tests/test_security.py -v` | 2 | 2 | 0 | 0 | **PASS** |
| Patient Frontend UI & Build | `cd frontend && npm test && npm run build` | 4 | 4 | 0 | 0 | **PASS** |
| Admin Panel UI & Build | `cd admin && npm test && npm run build` | 3 | 3 | 0 | 0 | **PASS** |
| Cross-Platform Case-Sensitivity Check | Node import scanner (`backend`, `frontend/src`, `admin/src`) | All imports | 100% | 0 | 0 | **PASS** |

---

## 2. Detailed Verification Coverage (`backend/tests/phase3.security.test.js` & `test_security.py`)

### Authentication (4 tests)
- Missing, malformed, and expired JWTs rejected with `401`.
- Wrong-role tokens rejected with `403` across patient, doctor, and admin routes.
- Logout immediately revokes active access JWT via MongoDB `sessions` check (`401`).
- Refresh token rotation works and replaying a previously rotated refresh token revokes the entire session family (`401`).
- Forgot-password prevents account enumeration (generic `200` for unknown and known emails); reset tokens expire, consume atomically (single-use), and invalidate existing sessions.
- Admin TOTP MFA setup, code verification, and login enforcement (`mfaRequired: true` -> `401` without code, `200` with valid TOTP code).

### Authorization & Doctor Verification (2 tests)
- Patient 2 blocked (`403`) from downloading or deleting Patient 1's medical documents.
- Doctor 1 blocked (`403`) from accessing Patient 1's documents without an active appointment, AND blocked (`403`) even with an appointment until Patient 1 grants `share_reports_with_doctor`.
- Unrelated Doctor 2 remains blocked (`403`); Doctor 2 blocked (`403`) from modifying Doctor 1's availability.
- Admin account suspension immediately invalidates Patient 1's active token (`401`).
- Newly added doctors default to `verificationStatus: 'pending'`; doctor self-verification blocked (`403`); admin verification requires `registrationNumber` and `issuingAuthority` (`400` without, `200` with).

### File Security (1 test)
- Plain text (`text/plain`), spoofed PDF magic bytes, EICAR malware signature inside PDF header, and oversized (>10 MB) uploads rejected (`400` / `413`).
- Path-traversal filename (`../../windows/system32/cmd.png`) neutralized; raw vault blob on disk verified encrypted (PNG header absent); decrypted download matches original byte-for-byte.

### API Security (2 tests)
- NoSQL injection payloads (`{ $ne: '' }` in JSON body and `speciality[$ne]` in query string) blocked with `400`.
- Oversized JSON payload (>100 KB) rejected (`413`).
- Disallowed `Origin` rejected by CORS (`403`).
- Rate-limit threshold (`RATE_LIMIT_LOGIN_MAX=2`) verified returning `429` on 3rd attempt.
- Verified `getProfile`, `doctorList`, `exportMyData`, and `auditLogs` never leak `password`, `passwordHash`, `passwordResetTokenHash`, or `mfaSecretEncrypted`.

### Privacy, Consent, Internal AI Auth & Audit Immutability (1 test + 2 pytest tests)
- `/api/ai/chat` blocked (`403 CONSENT_REQUIRED`) without `ai_conversation_storage` consent.
- With consent granted, backend forwards minimized payload with `X-Internal-Service-Token`; spoofed `userId` in request body is ignored.
- Withdrawing `ai_conversation_storage` archives existing conversations, records immutable `granted` -> `withdrawn` consent history, and blocks future AI chat (`403`).
- `auditLogModel.updateOne` and `auditLogModel.deleteMany` throw `Audit logs are immutable` via Mongoose `pre` hooks.
- FastAPI `TestClient` tests verify missing `X-Internal-Service-Token` (`401`), invalid token (`403`), oversized message (`422`), and untrusted CORS origin rejection.

### Backup & Restore (1 test)
- Encrypted backup created with `backup-manifest.json` and sanitized `config/env-inventory.json` (zero secret values).
- Integrity check passes on clean backup and fails (`Checksum mismatch`) when a single byte is flipped.
- Test restoration into `prescripto_restore_test` + isolated restore vault succeeds with matching user and medical document counts while source `prescripto_sec_test` remains untouched; attempting restore onto `prescripto` without override is rejected.

---

## 3. Known Limitations & Environment Notes
1. **Localhost Malware Scanner Hook**: `scanDocumentForMalware()` performs built-in EICAR, PE/ELF binary header, and embedded `<script>` checks; production deployments should wire an external ClamAV daemon via `setMalwareScanner()`.
2. **Notification Sink**: Password reset and email verification dispatch via `dispatchSecurityNotification()` hook rather than a live SMTP server in development/testing.
3. **Browser Token Storage**: SPA sessions preserve `localStorage` compatibility; transitioning refresh tokens to `HttpOnly; Secure; SameSite=Strict` cookies is recommended once HTTPS termination is deployed.
4. **Live MongoDB Host Service**: Automated integration tests ran against `mongodb-memory-server` (MongoDB 8.2.6) because no standalone `mongod` service is running on host `localhost:27017`.
