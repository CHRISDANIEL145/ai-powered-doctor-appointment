# Phase 2 Test Report

**Date:** 2026-12-02  
**Branch:** `phase-2/core-stabilization`  
**Environment:** Windows 11, Node.js `v24.18.0`, npm `11.16.0`, Conda env `ai` (Python `3.11.3`)

---

## 1. Test Execution Summary

| Suite / Check | Command | Test Count | Passed | Failed | Skipped | Status |
|---|---|---:|---:|---:|---:|---|
| Backend API, Auth, Upload, Concurrency & Razorpay | `cd backend && npm test` | 12 | 12 | 0 | 0 | **PASS** |
| Patient Frontend UI Workflows | `cd frontend && npm test` | 4 | 4 | 0 | 0 | **PASS** |
| Admin Panel UI Workflows | `cd admin && npm test` | 3 | 3 | 0 | 0 | **PASS** |
| Frontend Production Build | `cd frontend && npm run build` | — | — | — | — | **PASS** |
| Admin Production Build | `cd admin && npm run build` | — | — | — | — | **PASS** |
| Cross-Platform Case-Sensitivity Check | Node import scanner across `backend/`, `frontend/src/`, `admin/src/` | All relative imports | 100% | 0 errors | 0 | **PASS** |
| Destructive Seed Guard Check | `node scripts/seed.js` & `NODE_ENV=production node scripts/seed.js --confirm-destroy` | 2 | 2 | 0 | 0 | **PASS** |
| Backend Server Startup & HTTP Probe | `node server.js` -> `GET http://localhost:4000/` | 1 | 1 | 0 | 0 | **PASS** |
| AI Service Import Check | `conda activate ai && python -c "import main"` | 1 | 1 | 0 | 0 | **PASS** |

---

## 2. Detailed Backend Test Results (`backend/tests/phase2.test.js`)

Executed against a dedicated in-memory MongoDB `8.2.6` instance (`mongodb-memory-server`) with `prescripto_test` database and all Mongoose indexes synced (`syncIndexes()`):

1. **Authentication & RBAC (4/4 passed)**
   - Patient, Doctor, and Admin logins issue JWTs containing explicit `role` (`'patient'`, `'doctor'`, `'admin'`) and `exp > iat`.
   - Unauthenticated requests to `/api/user/get-profile`, `/api/doctor/profile`, `/api/admin/dashboard` return `401`.
   - Expired JWTs return `401`.
   - Cross-role token rejection verified in all 6 combinations (patient->doctor, patient->admin, doctor->patient, doctor->admin, admin->patient, admin->doctor) -> `403`.

2. **Doctor Management, Availability & File Uploads (4/4 passed)**
   - Admin `addDoctor` succeeds (`201`) with valid PNG image upload (and path-traversal filename `../../evil.png` neutralized); duplicate email rejected (`409`); temporary upload directory contains 0 leftover files.
   - Invalid MIME (`text/plain`), spoofed PNG MIME with executable magic bytes (`MZ_...`), and oversized >5 MB upload rejected (`400` / `413`).
   - Patient `updateProfile` image upload succeeds (`200`) and removes temporary file.
   - Admin availability toggle (`200`), Doctor self-availability toggle (`200`), cross-doctor availability modification blocked (`403`), invalid ObjectId rejected (`400`), and `updateDoctorProfile` persists `about` and `fees`.

3. **Appointments, Concurrency Protection & Cancellations (3/3 passed)**
   - Invalid past slot (`1_1_2020`), invalid calendar date (`31_2_2027`), and out-of-hours time (`22:00`) rejected (`400`).
   - Valid booking returns `201` and normalizes `'10:30 AM'` to `'10:30'`; repeated request with same `idempotencyKey` returns `200` (`idempotent: true`) without duplicate booking; second patient booking same slot rejected (`409`).
   - **Concurrency Test (15 simultaneous requests)**: 15 distinct authenticated patients fired `Promise.all` requests simultaneously for the exact same doctor, `slotDate`, and `slotTime` (`14:00`):
     - **Result:** **1** request returned `201 Created` (`success: true`), **14** requests returned `409 Conflict` (`success: false`), and `appointmentModel.countDocuments({ cancelled: false })` verified **exactly 1** active appointment in MongoDB.
   - Patient cancellation (`200`), double-cancellation rejection (`409`), rebooking released slot, Doctor cancellation (`200`), rebooking released slot, and Admin cancellation (`200`) all verified; `slots_booked[slotDate]` confirmed empty afterwards and `adminDashboard` counts (`doctors: 1`, `patients: 2`, `appointments: 3`) verified accurate.

4. **Razorpay Payment Security (1/1 passed)**
   - Unauthorized user attempting `/api/user/payment-razorpay` rejected (`403`).
   - Owner order creation succeeds (`200`) and binds `razorpayOrderId`.
   - Invalid HMAC-SHA256 signature rejected (`400`).
   - Wrong owner attempting `/api/user/verifyRazorpay` with valid signature rejected (`403`).
   - Amount mismatch (`100` vs `50000` paise) rejected (`400`).
   - Valid signature, ownership, amount, and currency succeeds (`200`).
   - Duplicate verification attempt rejected (`409`).

---

## 3. Frontend & Admin Test Results

- **`frontend/src/tests/phase2.test.jsx` (4/4 passed)**:
  - Patient login form submission, token storage, and state update.
  - Doctor specialty filtering (`/doctors/general-physician`) and navigation to `/appointment/:docId`.
  - Future slot generation, selection, and canonical `POST /api/user/book-appointment` payload (`slotTime: '10:00'`, `Idempotency-Key` header).
  - `MyAppointments` formatting for January (`15_1_2027` -> `15 Jan 2027 | 02:30 PM`) and December (`20_12_2027` -> `20 Dec 2027 | 10:00 AM`), cancelled appointment badge visibility, disabled Stripe button (`Unavailable`), and appointment cancellation API call.
- **`admin/src/tests/phase2.test.jsx` (3/3 passed)**:
  - `AppContext` `slotDateFormat` (`Jan` / `Dec`) and `calculateAge('Not Selected') === 'N/A'`.
  - `AddDoctor` multipart `FormData` submission with `aToken`.
  - `DoctorsList` checkbox invoking `changeAvailability(docId)`.

---

## 4. Known Limitations & Test Scope Notes

1. **External Services Mocked in Automated Tests**:
   - `cloudinary.uploader.upload` and `razorpayInstance.orders.{create, fetch}` were stubbed in `backend/tests/phase2.test.js` so tests do not hit live third-party APIs or create real charges.
   - Frontend and Admin Vitest suites mock `axios` and run in `jsdom` rather than a full headless browser against live servers.
2. **Host MongoDB Service**:
   - No standalone `mongod` service is installed on this Windows 11 host (`localhost:27017` is closed); therefore backend tests executed against `mongodb-memory-server` (real MongoDB 8.2.6 binary), and `backend/server.js` logs `MongoNetworkError: connect ECONNREFUSED 127.0.0.1:27017` when started without a local/remote MongoDB instance.
3. **Stripe Integration**:
   - Stripe checkout remains disabled (`Unavailable`) because no Stripe backend routes or SDK exist; full payment gateway expansion or Stripe removal is deferred per Phase 2 instructions.
