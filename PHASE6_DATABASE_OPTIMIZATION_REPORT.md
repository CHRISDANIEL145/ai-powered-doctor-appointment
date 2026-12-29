# PHASE 6 — MONGODB RELIABILITY & DATABASE OPTIMIZATION REPORT (STAGE 6.8)

**Models Audited:** All 13 schemas under `backend/models/`  
**Connection Pool Config:** [backend/config/mongodb.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/config/mongodb.js)

---

## 1. Connection Pooling & Timeout Tuning (`backend/config/mongodb.js`)
- `maxPoolSize`: Upgraded from `10` -> **`50`** (configurable via `MONGO_MAX_POOL_SIZE`) to support up to 1,000+ HTTP sessions efficiently.
- `minPoolSize`: **`5`** warm sockets (configurable via `MONGO_MIN_POOL_SIZE`).
- `maxIdleTimeMS`: `30000`
- `serverSelectionTimeoutMS`: Reduced from `15000` -> **`5000`** for fast failure signaling on database outages.
- `socketTimeoutMS`: **`30000`**, `retryWrites: true`.
- Exported `getDatabaseHealth()` feeding `/health` and `/health/ready`.

---

## 2. Schema & Compound Index Audit Across Core Collections

| Model (`backend/models/`) | Existing & Phase 6 Indexes Verified | Primary Query Optimization Target |
|---|---|---|
| `appointmentModel.js` | `unique_active_doctor_slot` (`{ docId: 1, slotDate: 1, slotTime: 1 }`, partial `cancelled: false`), `unique_user_idempotency_key`, `{ userId: 1, date: -1 }`, `{ docId: 1, date: -1 }`, `{ date: -1 }`, **Added:** `{ payment: 1, cancelled: 1, date: -1 }`, `{ docId: 1, slotDate: 1, cancelled: 1 }` | Atomic booking locks, patient/doctor history pagination, admin `verifiedRevenue` aggregations |
| `doctorModel.js` | `{ email: 1 }` unique, `{ speciality: 1, available: 1 }`, `status`, `verificationStatus`, **Added:** `{ verificationStatus: 1, status: 1, available: 1, speciality: 1 }`, `{ verificationStatus: 1, date: -1 }` | Verified-only patient discovery & AI doctor matching |
| `userModel.js` | `{ email: 1 }` unique, `status`, **Added:** `{ deletedAt: 1, status: 1, createdAt: -1 }` | Paginated admin patient directory |
| `conversationModel.js` | `{ userId: 1, createdAt: -1 }`, **Added:** `{ userId: 1, deletedAt: 1, updatedAt: -1 }` | Patient conversation history sorted by `updatedAt` excluding soft-deleted threads |
| `medicalDocumentModel.js` | `{ userId: 1 }`, `storageKey` unique, `processingStatus`, `deletedAt`, `{ userId: 1, deletedAt: 1, createdAt: -1 }` | Encrypted patient report listing & review status lookups |
| `sessionModel.js` | `sid` unique, `userId`, `refreshTokenHash`, `familyId`, `{ userId: 1, role: 1, revokedAt: 1 }`, **Updated:** TTL index `{ expiresAt: 1 }, { expireAfterSeconds: 0 }` (removed duplicate single-field `index: true`) | Immediate token revocation & automatic expired session cleanup |
| `feedbackModel.js` | `{ userId: 1, createdAt: -1 }`, `{ conversationId: 1 }`, `{ rating: 1, usedForTraining: 1 }` | Feedback analytics aggregations |
| `healthProfileModel.js` | `userId` unique | 1:1 patient intake & HealthDashboard reads |
| `consentModel.js` | `{ userId: 1, purpose: 1 }` unique, `userId` | Sub-millisecond consent gate checks |
| `auditLogModel.js` | `eventType`, `actorId`, `actorRole`, `targetId`, `result`, `correlationId`, `timestamp`, `{ timestamp: -1, eventType: 1 }` | Append-only security auditing with immutable Mongoose hooks |
| `consultationNoteModel.js` | `appointmentId`, `docId`, `patientId`, `{ appointmentId: 1, docId: 1 }` | Clinician-authored manual notes on pre-visit/patient views |
| `knowledgeSourceModel.js` | `status`, `{ status: 1, updatedAt: -1 }` | Admin KB moderation & FAISS sync |
| `adminModel.js` | `email` unique, `status` | Admin auth & MFA verification |

---

## 3. Backward-Compatible Pagination Verification
- Updated `userController.listAppointment` and `doctorController.appointmentsDoctor` to support `?page=&limit=` (`1..100`) returning `{ appointments, pagination: { page, limit, total, pages } }` when supplied, while returning clean unpaginated arrays when omitted (`backend/tests/phase6.reliability.test.js` verified both modes).
