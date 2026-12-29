# PHASE 5 — PATIENT HEALTH DASHBOARD REPORT

**Frontend:** `frontend/src/pages/HealthDashboard.jsx`, `frontend/src/App.jsx`, `frontend/src/components/Navbar.jsx`  
**Backend:** `backend/models/healthProfileModel.js`, `backend/models/consultationNoteModel.js`, `backend/controllers/userController.js`, `backend/routes/userRoute.js`

---

## 1. Pre-Existing Issues Resolved
During the Phase 5 audit, `HealthDashboard.jsx` existed in `frontend/src/pages/` but had three critical gaps:
1. It was **not routed** in `frontend/src/App.jsx` and had no navigation links in `Navbar.jsx`.
2. It contained hardcoded zeros (`reportsUploaded: 0`, `consultationsCompleted: 0`) and stubbed callbacks (`() => {}`).
3. `healthProfileModel.js` defined a duplicate Mongoose index on `userId` and had no controller or routes backing it.

All three gaps were resolved cleanly without altering core app layout:
- Removed duplicate `userId` index in `backend/models/healthProfileModel.js` (eliminating Mongoose duplicate-index warnings cleanly in tests).
- Mounted `/health-dashboard` in `frontend/src/App.jsx` and added dropdown + mobile navigation links in `Navbar.jsx`.

---

## 2. Backend APIs & Real MongoDB Aggregations

### A. Patient Health Profile (`GET /api/user/health-profile`, `PUT /api/user/health-profile`)
- Protected by `authUser`; reads/writes strictly to `userId` from verified JWT (`upsertHealthProfile`).
- Persists patient-provided demographics & clinical intake fields: `bloodGroup`, `height`, `weight`, `medicalHistory` (`condition`, `status`, `notes`), `allergies` (`allergen`, `severity`, `reaction`), `currentMedications`, and emergency contact fields.

### B. Unified Dashboard Summary (`GET /api/user/health-dashboard`)
- Aggregates live data scoped solely to `req.body.userId`:
  - `overview`: Real MongoDB counts (`upcomingCount`, `completedCount`, `cancelledCount`, `reportsUploaded`, `reviewedReportsCount`, `aiConversationsCount`).
  - `healthProfile`: Latest `healthProfileModel` record (`null` if never created).
  - `upcomingAppointments` & `recentAppointments`.
  - `recentDocuments`: Latest encrypted uploads with `processingStatus`, `aiSummary`, and `doctorReview`.
  - `recentConversations`: Non-deleted AI conversations from `conversationModel`.
  - `consultationNotes`: Doctor-authored records from `consultationNoteModel` explicitly marked `visibleToPatient: true` (`source: 'doctor_manual'`).

---

## 3. UI Capabilities (`frontend/src/pages/HealthDashboard.jsx`)
- **No Fabricated Numbers:** Zero placeholder vitals, charts, or mocked counters; every metric reflects database records or displays an explicit empty state inviting patient input.
- **Sections Implemented:**
  1. **Overview KPIs & Quick Actions:** Live counts for Upcoming Appointments, Completed Visits, Encrypted Reports, and AI Conversations, plus deep-links to Doctors, Privacy/Consents, and AI Assistant.
  2. **Editable Health Profile Form:** Allows the patient to record/update blood group, height, weight, allergies, conditions, and medications with persistence verification via `PUT /api/user/health-profile`.
  3. **Encrypted Medical Reports Manager:** Upload (`POST /api/documents/upload`), trigger/retry AI scan (`POST /api/documents/:id/analyze`), view doctor review status badges (`pending_review` / `reviewed` / `followup_required`), secure authenticated download, and delete.
  4. **Doctor Consultation Records:** Displays clinician-authored manual assessment & follow-up notes clearly separated from AI summaries.
  5. **Recent Appointments & AI Activity:** Real lists linked to `/my-appointments` and `/ai-assistant`.

---

## 4. Verification Evidence
- `backend/tests/phase5.integration.test.js`: Verified `PUT /api/user/health-profile` + real appointment count increase (`upcomingCount === 1`) in `GET /api/user/health-dashboard`, and verified cross-patient dashboard isolation (`p2Token` sees `upcomingCount: 0`, `healthProfile: null`).
- `frontend/src/tests/phase5.test.jsx`: Rendered `HealthDashboard.jsx`, confirmed real metric display, and tested interactive profile form submission.
