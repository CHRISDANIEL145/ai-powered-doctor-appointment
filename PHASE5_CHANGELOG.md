# PHASE 5 — CHANGELOG

**Branch:** `phase-5/feature-integration` (branched from `phase-4/local-ai-infrastructure`)  
**Scope:** End-to-end functional, security, consent, clinical workflow, and UI integration across `ai_service/`, `backend/`, `frontend/`, and `admin/`.

---

## 1. Local AI Microservice (`ai_service/`)
- Added `chat_stream(...)` SSE generator in `ai_service/models/providers/llamacpp_provider.py` and `ai_service/inference/runtime_client.py`.
- Added `POST /api/chat/stream` (`StreamingResponse`, pre-LLM `ClinicalSafetyGuard` emergency bypass, RAG citations, post-output safety guardrails) and `POST /api/knowledge/rebuild` (base KB + approved dynamic sources) in `ai_service/main.py`.
- Extended `ai_service/models/schemas.py` (`DoctorRecommendationRequest`, `DoctorInfo`) and updated `ai_service/services/doctor_matcher.py` to strictly filter out unverified (`verificationStatus != 'verified'`), unavailable, or suspended doctors.
- Added automated test coverage in `ai_service/tests/test_phase5_stream_kb.py`.

## 2. Node.js / Express Backend (`backend/`)
- **Models (`backend/models/`):**
  - Removed duplicate `userId` index in `healthProfileModel.js`.
  - Extended `medicalDocumentModel.js` (`processingStatus`, `processingError`, enriched `aiSummary`, `doctorReview`), `conversationModel.js` (`deletedAt`, message triage/safety metadata), and `feedbackModel.js` (`'missing_info'`, `'unsafe'`).
  - Added `consultationNoteModel.js` (`source: 'doctor_manual'`, `visibleToPatient`) and `knowledgeSourceModel.js` (`pending_review` / `approved` / `inactive`).
- **Controllers & Routes (`backend/controllers/`, `backend/routes/`, `backend/services/`):**
  - `userController.js` / `userRoute.js`: Added `GET /api/user/health-profile`, `PUT /api/user/health-profile`, and `GET /api/user/health-dashboard`.
  - `documentService.js` / `documentController.js` / `documentRoute.js`: Added `analyze=true` option on `/api/documents/upload`, `POST /api/documents/:documentId/analyze`, and `PATCH /api/documents/:documentId/review` (`authDoctor` + relationship & consent validation).
  - `aiController.js` / `aiRoute.js`: Added `POST /api/ai/chat/stream` (SSE + `AbortController` + MongoDB persistence), paginated/scoped conversation APIs (`GET`, `GET/:id`, `PATCH/:id`, `DELETE/:id`), `POST /api/ai/analyze-image`, deterministic verified-only `getDoctorRecommendations`, expanded `submitFeedback`, and `503` retryable outage responses.
  - `doctorController.js` / `doctorRoute.js`: Upgraded `GET /api/doctor/dashboard` with MongoDB aggregations; added `GET /api/doctor/appointments/:appointmentId/previsit` and `POST /api/doctor/appointments/:appointmentId/consultation-note`.
  - `adminController.js` / `adminRoute.js`: Upgraded `appointmentsAdmin` and `allDoctors` with search/filtering/pagination; added `PATCH /api/admin/doctors/:docId`, `GET /api/admin/patients`, `GET /api/admin/patients/:patientId` (no PHI leak), date-filtered paid-only `adminDashboard` analytics, and knowledge-base moderation endpoints (`/api/admin/knowledge*`).
- Added integration test suite `backend/tests/phase5.integration.test.js`.

## 3. Patient Frontend (`frontend/src/`)
- Mounted `/health-dashboard` in `App.jsx` and added links in `Navbar.jsx`.
- Completed `HealthDashboard.jsx` (real MongoDB counts, encrypted report upload/analyze/download/delete, doctor review badges, patient-visible consultation notes, editable `HealthProfile` form, and AI history links).
- Upgraded `Doctor.jsx` & `Appointment.jsx` (search input, `Verified only` filter, fee/experience display, genuine `verificationStatus === 'verified'` badges).
- Upgraded `Login.jsx` (Sign In, Sign Up, Forgot Password, Reset Password, Verify Email).
- Upgraded `context/AIContext.jsx` & `components/AIAssistant.jsx` (SSE streaming with stop button, persistent History sidebar/list, Symptoms tab with verified doctor cards, Reports/Img multimodal uploader via `/api/ai/analyze-image`, and 5 feedback actions).
- Added component integration suite `frontend/src/tests/phase5.test.jsx`.

## 4. Admin & Doctor Frontend (`admin/src/`)
- Upgraded `context/DoctorContext.jsx`, `pages/doctor/DoctorDashboard.jsx`, and `pages/doctor/DoctorAppointments.jsx` (real KPIs, availability toggle, appointment search/status tabs, consent-gated Pre-Visit Briefing modal with unverified AI banner, report sign-off, and manual consultation record entry).
- Upgraded `context/AdminContext.jsx`, `pages/admin/Dashboard.jsx` (paid-only revenue & specialty/AI usage metrics), `pages/admin/DoctorsList.jsx` (search, pagination, edit/verify/suspend controls), `pages/admin/AllAppointments.jsx` (search, status filters, pagination), and added `pages/admin/Patients.jsx` & `pages/admin/KnowledgeBase.jsx` wired in `App.jsx` and `Sidebar.jsx`.
- Added component integration suite `admin/src/tests/phase5.test.jsx`.

## 5. Documentation Deliverables (`./PHASE5_*.md`)
- Generated all 11 Phase 5 technical, architectural, access-control, integration-test, and changelog documents in repository root.
