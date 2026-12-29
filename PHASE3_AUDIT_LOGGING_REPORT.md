# Phase 3 Audit Logging & Security Events Report

---

## 1. Implementation Architecture

- **Model**: `backend/models/auditLogModel.js` (`auditlogs` collection)
- **Service**: `backend/services/auditService.js` (`recordAuditEvent`, `sanitizeAuditMetadata`)
- **Correlation IDs**: `correlationIdMiddleware` (`backend/middleware/security.js`) assigns a UUID (or validates incoming `X-Correlation-Id`) to every request and echoes it in response headers and audit records.
- **Admin Viewer**: `GET /api/admin/audit-logs` (`adminController.getAuditLogs`) + `admin/src/pages/admin/AuditLogs.jsx` (protected by `authAdmin` + `requirePermission('audit:read')`).

---

## 2. Recorded Security & Privacy Events

| Event Type | Trigger |
|---|---|
| `AUTH_LOGIN_SUCCESS`, `AUTH_LOGIN_FAILURE`, `AUTH_LOGOUT` | Patient, Doctor, and Admin logins (including failed MFA/password attempts) and explicit session logouts |
| `USER_REGISTERED`, `ACCOUNT_VERIFIED` | Patient registration and email verification |
| `PASSWORD_RESET_REQUEST`, `PASSWORD_CHANGED` | Password reset token issuance and single-use reset completion |
| `CONSENT_GRANTED`, `CONSENT_WITHDRAWN` | Patient consent updates and withdrawals |
| `PATIENT_PROFILE_UPDATE`, `PATIENT_DATA_EXPORT`, `PATIENT_ERASURE_REQUEST` | Profile updates, DPDP data access exports, and controlled deletion requests |
| `PATIENT_RECORD_ACCESS` | Doctor access (granted or denied) to patient documents or health profile info |
| `DOCUMENT_UPLOAD`, `DOCUMENT_DOWNLOAD`, `DOCUMENT_DELETE`, `DOCUMENT_MALWARE_DETECTED` | Encrypted vault upload, download, deletion, and malware/signature rejection |
| `DOCTOR_CREATED`, `DOCTOR_PROFILE_UPDATE`, `DOCTOR_VERIFICATION_CHANGE` | Doctor onboarding, availability/profile updates, and admin credential verification changes |
| `ACCOUNT_STATUS_CHANGE` | Admin suspension or reactivation of patient, doctor, or admin accounts |
| `APPOINTMENT_CREATE`, `APPOINTMENT_CANCEL`, `APPOINTMENT_COMPLETE` | Booking, cancellation (patient/doctor/admin), and completion |
| `PAYMENT_ORDER_CREATE`, `PAYMENT_VERIFY` | Razorpay order creation and HMAC verification (success or denial) |
| `PERMISSION_DENIED`, `RATE_LIMIT_EXCEEDED`, `SECURITY_NOSQL_INJECTION_BLOCKED`, `SECURITY_CONFIG_CHANGE` | RBAC failures, rate limit hits, blocked `$` / `.` injection payloads, and MFA setup/enablement |
| `AI_REQUEST` | Consented AI chat/symptom/scan requests and consent-denied attempts |

---

## 3. Sensitive Data Redaction & Immutability

- `sanitizeAuditMetadata()` recursively redacts keys matching `/password|token|secret|authorization|cookie|buffer|rawreport|extractedtext|mfasecret|signature/i` and truncates strings over 500 characters.
- `auditLogSchema` attaches `pre` hooks on `updateOne`, `updateMany`, `findOneAndUpdate`, `deleteOne`, `deleteMany`, and `findOneAndDelete` that throw `'Audit logs are immutable and cannot be modified or deleted'`, preventing ordinary application code from altering audit history (verified in automated tests).
