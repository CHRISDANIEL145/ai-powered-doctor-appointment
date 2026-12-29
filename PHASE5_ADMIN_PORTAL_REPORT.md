# PHASE 5 — ADMIN PORTAL INTEGRATION REPORT

**Frontend:** `admin/src/App.jsx`, `admin/src/components/Sidebar.jsx`, `admin/src/context/AdminContext.jsx`, `admin/src/pages/admin/{Dashboard,DoctorsList,AllAppointments,Patients,KnowledgeBase,AddDoctor,AuditLogs}.jsx`  
**Backend:** `backend/controllers/adminController.js`, `backend/routes/adminRoute.js`, `backend/models/knowledgeSourceModel.js`  
**AI Index Sync:** `ai_service/main.py` (`POST /api/knowledge/rebuild`)

---

## 1. Admin Workflows & Permission Enforcement
All admin endpoints sit behind `authAdmin`, `adminLimiter`, and granular `requirePermission(...)` checks (`doctors:manage`, `doctors:verify`, `users:manage`, `appointments:manage`, `audit:read`, `security:manage`).

### A. Real Clinical Operations Analytics (`Dashboard.jsx`, `GET /api/admin/dashboard`, `GET /api/admin/analytics`)
- **Date-Range Filtering:** Accepts optional `startDate` / `endDate` filters.
- **Strict Paid Revenue Accuracy (`verifiedRevenue`):** Aggregates only paid appointments (`payment === true`), never counting unpaid bookings as earned revenue (verified in `phase5.integration.test.js`: paid Rs. 500 + unpaid Rs. 900 yields `verifiedRevenue === 500`).
- **Operational Counts (No PHI Content):** Returns `doctors`, `verifiedDoctors`, `pendingDoctors`, `patients`, `appointments`, `specialtyDemand` breakdown, `aiUsage` (total conversations, document scans, feedback stats without exposing clinical text or transcripts), and `latestAppointments`.

### B. Doctor Directory, Editing, Credential Verification & Account Suspension (`DoctorsList.jsx`)
- **Search, Filter & Pagination (`GET /api/admin/all-doctors`):** Supports text search, verification status filtering, and pagination controls.
- **Edit Doctor Metadata (`PATCH /api/admin/doctors/:docId`):** Allows authorized admins to edit non-credential fields (`speciality`, `degree`, `experience`, `fees`, `about`, `address`).
- **Credential Verification (`PATCH /api/admin/doctors/:docId/verification`, `requirePermission('doctors:verify')`):** Manual admin approval/rejection updating `verificationStatus`, `registrationNumber`, and `issuingAuthority`, logged in `auditLogModel`.
- **Availability & Account Suspension (`POST /api/admin/change-availability`, `PATCH /api/admin/accounts/doctor/:targetId/status`):** Allows suspending or reinstating doctor accounts.

### C. Privacy-Preserving Patient Directory (`Patients.jsx`, `GET /api/admin/patients`, `GET /api/admin/patients/:patientId`)
- Allows admins to search patients, paginate results, view account status & appointment counts, and suspend/reinstate accounts (`PATCH /api/admin/accounts/patient/:targetId/status`).
- **Strict Data Minimization:** Never returns `password`, reset tokens, `healthProfile` clinical history, uploaded medical reports, or AI conversation transcripts in admin directory/detail responses (verified in `phase5.integration.test.js`).

### D. Appointment Management (`AllAppointments.jsx`, `GET /api/admin/appointments`)
- Adds search, status filters (`upcoming`, `completed`, `cancelled`), payment status visibility, pagination controls, and slot-releasing cancellation (`POST /api/admin/cancel-appointment`).

### E. Admin-Moderated AI Knowledge Base (`KnowledgeBase.jsx`)
- **Registry Model (`knowledgeSourceModel.js`):** Tracks `title`, `source` (`WHO`, `CDC`, etc.), `category`, `content`, `status` (`pending_review` -> `approved` | `inactive`), version metadata, and last index sync outcome.
- **Moderation & FAISS Rebuild Workflow:**
  - `POST /api/admin/knowledge` creates new entries strictly as `pending_review`.
  - `PATCH /api/admin/knowledge/:sourceId/status` approves or deactivates entries; upon approval/deactivation, triggers FastAPI `POST /api/knowledge/rebuild` with all `status === 'approved'` sources (`INTERNAL_AI_SERVICE_TOKEN`).
  - `POST /api/admin/knowledge/rebuild` supports manual FAISS index resynchronization.

---

## 2. Verification Evidence
- `backend/tests/phase5.integration.test.js`: Verified `verifiedRevenue === 500`, `verifiedDoctors === 2`, `pendingDoctors === 1`, absence of passwords/PHI in `/api/admin/patients`, and KB `pending_review` -> `approved` -> `syncOutcome.indexed === true`.
- `admin/src/tests/phase5.test.jsx` + `admin/src/tests/phase2.test.jsx` (`6/6` tests passed) and `vite build` (`124 modules transformed`, built cleanly).
