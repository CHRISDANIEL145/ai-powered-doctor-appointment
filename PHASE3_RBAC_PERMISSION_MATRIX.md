# Phase 3 RBAC Route-Permission Matrix

All protected routes pass through centralized RBAC middleware (`backend/middleware/authorize.js`) verifying:
1. Role-appropriate header (`token`, `dtoken`, `atoken`, or `Authorization: Bearer`)
2. `HS256` JWT signature, `issuer`, `audience`, and `exp`
3. Unrevoked, unexpired `sid` in MongoDB `sessions`
4. Account exists, not soft-deleted, not `suspended`, and `passwordChangedAt <= iat`
5. Granular admin permission check via `requirePermission(...)` where applicable

| Endpoint | Method | Allowed Roles | Permission / Ownership Rule |
|---|---|---|---|
| `/api/user/register` | `POST` | Public | Rate-limited (`registerLimiter`) |
| `/api/user/login` | `POST` | Public | Rate-limited (`loginLimiter`) + lockout |
| `/api/user/refresh-token` | `POST` | Public (Refresh token) | Role `'patient'` + reuse detection |
| `/api/user/verify-email` | `POST` | Public (Email token) | Single-use SHA-256 token |
| `/api/user/forgot-password` | `POST` | Public | Enumeration-safe `200`, `passwordResetLimiter` |
| `/api/user/reset-password` | `POST` | Public (Reset token) | Single-use SHA-256 token + revokes sessions |
| `/api/user/logout` | `POST` | `patient` | Revokes caller's `sid` |
| `/api/user/get-profile` | `GET` | `patient` | Self only (`req.user.id`) |
| `/api/user/update-profile` | `POST` | `patient` | Self only, allowlisted fields, image signature check |
| `/api/user/export-data` | `GET` | `patient` | Self only (`req.user.id`), sanitized JSON export |
| `/api/user/request-deletion` | `POST` | `patient` | Self only, controlled erasure respecting legal holds |
| `/api/user/book-appointment` | `POST` | `patient` | Self only (`req.user.id`), atomic slot lock |
| `/api/user/appointments` | `GET` | `patient` | Self only (`{ userId: req.user.id }`) |
| `/api/user/cancel-appointment` | `POST` | `patient` | Owner check (`appointment.userId === req.user.id`) |
| `/api/user/payment-razorpay` | `POST` | `patient` | Owner check (`appointment.userId === req.user.id`) |
| `/api/user/verifyRazorpay` | `POST` | `patient` | Owner check + HMAC-SHA256 + amount/currency check |
| `/api/consents` | `GET`, `POST` | `patient` | Self only (`req.user.id`) |
| `/api/consents/withdraw` | `POST` | `patient` | Self only (`req.user.id`) |
| `/api/documents/upload` | `POST` | `patient` | Self only + `medical_report_storage` consent + malware/magic check |
| `/api/documents/my` | `GET` | `patient` | Self only (`userId === req.user.id`) |
| `/api/documents/patient/:patientId` | `GET` | `doctor` | Non-cancelled appointment + `share_reports_with_doctor` consent |
| `/api/documents/:documentId/download` | `GET` | `patient`, `doctor` | Patient owner OR Doctor with appointment + `share_reports_with_doctor` |
| `/api/documents/:documentId` | `DELETE` | `patient` | Owner check + not under `retentionLockUntil` |
| `/api/ai/health` | `GET` | Public | Status probe only (no PHI) |
| `/api/ai/chat` | `POST` | `patient` | `ai_conversation_storage` consent + internal AI token |
| `/api/ai/symptoms` | `POST` | `patient` | `ai_conversation_storage` consent + internal AI token |
| `/api/ai/scan-report` | `POST` | `patient` | `medical_document_processing` + `ai_report_summary` consents |
| `/api/ai/recommendations` | `POST` | `patient` | Authenticated patient + internal AI token |
| `/api/ai/search` | `POST` | `patient` | Authenticated patient + internal AI token |
| `/api/ai/feedback` | `POST` | `patient` | Conversation owner + `optional_research_model_improvement` check |
| `/api/doctor/list` | `GET` | Public | Excludes suspended doctors, emails, passwords, verification notes |
| `/api/doctor/login`, `refresh-token`, `forgot-password`, `reset-password` | `POST` | Public | Rate-limited + single-use reset + lockout |
| `/api/doctor/logout` | `POST` | `doctor` | Revokes caller's `sid` |
| `/api/doctor/appointments` | `GET` | `doctor` | Self only (`docId: req.doctor.docId`) |
| `/api/doctor/patients/:patientId/health-info` | `GET` | `doctor` | Non-cancelled appointment + `share_health_info_for_appointment` consent |
| `/api/doctor/cancel-appointment` | `POST` | `doctor` | Owner check (`appointment.docId === req.doctor.docId`) |
| `/api/doctor/complete-appointment` | `POST` | `doctor` | Owner check (`appointment.docId === req.doctor.docId`) |
| `/api/doctor/change-availability` | `POST` | `doctor` | Self only (`req.body.docId` mismatch -> `403`) |
| `/api/doctor/profile`, `update-profile`, `dashboard` | `GET`, `POST` | `doctor` | Self only (`req.doctor.docId`), allowlisted fields |
| `/api/admin/login`, `refresh-token` | `POST` | Public | DB-backed bcrypt + optional TOTP MFA + lockout |
| `/api/admin/logout` | `POST` | `admin` | Revokes caller's `sid` |
| `/api/admin/mfa/setup`, `verify` | `POST` | `admin` | `security:manage` |
| `/api/admin/add-doctor`, `all-doctors`, `change-availability` | `GET`, `POST` | `admin` | `doctors:manage` |
| `/api/admin/doctors/:docId/verification` | `PATCH` | `admin` | `doctors:verify` |
| `/api/admin/accounts/:role/:targetId/status` | `PATCH` | `admin` | `users:manage` |
| `/api/admin/appointments`, `cancel-appointment` | `GET`, `POST` | `admin` | `appointments:manage` |
| `/api/admin/dashboard` | `GET` | `admin` | `admin` role |
| `/api/admin/audit-logs` | `GET` | `admin` | `audit:read` |
| `ai_service /api/*` (FastAPI) | `GET`, `POST` | Internal Backend | `X-Internal-Service-Token` (`hmac.compare_digest`) |
