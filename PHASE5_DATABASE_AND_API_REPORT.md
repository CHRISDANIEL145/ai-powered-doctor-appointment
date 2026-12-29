# PHASE 5 — DATABASE MODELS & API INTEGRATION REPORT

**Database:** MongoDB / Mongoose (`backend/models/`)  
**Express API:** `backend/routes/` + `backend/controllers/`  
**FastAPI Microservice:** `ai_service/main.py`

---

## 1. Schema Evolution (Non-Destructive Enhancements & New Models)

| Model File | Changes / Purpose | Key Privacy & Integrity Safeguards |
|---|---|---|
| `healthProfileModel.js` | Removed duplicate `userId` index (fixing Mongoose startup index warning) | Strictly 1:1 with `userId` (`patient` owned) |
| `medicalDocumentModel.js` | Added `processingStatus`, `processingError`, enriched structured `aiSummary`, and `doctorReview` | Stores only vault reference metadata; raw binary encrypted via AES-256-GCM in `private_vault/`; `aiSummary.unverified` preserved |
| `conversationModel.js` | Added `deletedAt`, plus `predictedDiseases`, `urgency`, and `safetyFlags` per message | Soft delete preserves auditability while hiding from active history; scoped strictly by `userId` |
| `feedbackModel.js` | Expanded `categories` enum with `'missing_info'` and `'unsafe'` | Tracks `eligibleForModelImprovement` gated by explicit user consent |
| `consultationNoteModel.js` *(new)* | Clinician-authored post/during-visit notes (`chiefComplaint`, `clinicalObservations`, `assessmentNote`, `followUpPlan`, `visibleToPatient`) | Enforces `source: 'doctor_manual'`; bound to `appointmentId`, `docId`, and `patientId` |
| `knowledgeSourceModel.js` *(new)* | Admin-moderated medical RAG content registry | New submissions default to `pending_review`; only `approved` entries rebuild FAISS |

---

## 2. Backend & AI API Surface Integrated in Phase 5

### User & Health Dashboard (`backend/routes/userRoute.js`)
- `POST /api/user/verify-email`, `POST /api/user/forgot-password`, `POST /api/user/reset-password`
- `GET /api/user/health-profile` (`authUser`) -> reads patient-owned `healthProfileModel`
- `PUT /api/user/health-profile` (`authUser`) -> upserts patient-provided vitals/history/allergies
- `GET /api/user/health-dashboard` (`authUser`) -> aggregates real appointment counts, documents, AI conversations, and patient-visible `consultationNoteModel` records

### Documents (`backend/routes/documentRoute.js`)
- `POST /api/documents/upload` (`authUser`, `uploadLimiter`) -> supports optional `analyze=true` pipeline
- `POST /api/documents/:documentId/analyze` (`authUser`) -> triggers/retries FastAPI `/api/report/scan`
- `GET /api/documents/my` (`authUser`) -> patient-owned documents with processing & doctor review status
- `GET /api/documents/patient/:patientId` (`authDoctor`) -> appointment- & consent-verified document listing
- `PATCH /api/documents/:documentId/review` (`authDoctor`) -> clinician review sign-off
- `GET /api/documents/:documentId/download` (`authorize('patient', 'doctor')`) -> decrypted stream

### AI Assistant & Proxy (`backend/routes/aiRoute.js` <-> `ai_service/main.py`)
- `POST /api/ai/chat` & `POST /api/ai/chat/stream` (`authUser`, `aiLimiter`) <-> FastAPI `POST /api/chat` & `POST /api/chat/stream` (`text/event-stream` SSE with pre-LLM red-flag bypass and disconnect `AbortController`)
- `GET /api/ai/conversations`, `GET /api/ai/conversations/:conversationId`, `PATCH /api/ai/conversations/:conversationId`, `DELETE /api/ai/conversations/:conversationId` (`authUser`)
- `POST /api/ai/symptoms` (`authUser`, `aiLimiter`)
- `POST /api/ai/scan-report` & `POST /api/ai/analyze-image` (`authUser`, `aiLimiter`, `uploadLimiter`) <-> FastAPI `/api/report/scan` & `/api/multimodal/analyze`
- `POST /api/ai/recommendations` (`authUser`) -> deterministic verified-only doctor recommendations (with FastAPI `doctor_matcher.py` updated to also enforce `verificationStatus === 'verified'`)
- `POST /api/ai/feedback` (`authUser`, `aiLimiter`)

### Doctor Portal (`backend/routes/doctorRoute.js`)
- `GET /api/doctor/dashboard` (`authDoctor`) -> MongoDB-aggregated metrics (`todayAppointments`, `upcomingCount`, `completedCount`, `cancelledCount`, `patients`, `earnings`, `available`, `verificationStatus`)
- `GET /api/doctor/appointments/:appointmentId/previsit` (`authDoctor`) -> appointment relationship + dual consent verification + `unverified: true` AI summary labeling
- `POST /api/doctor/appointments/:appointmentId/consultation-note` (`authDoctor`)

### Admin Portal (`backend/routes/adminRoute.js`)
- `GET /api/admin/patients`, `GET /api/admin/patients/:patientId` (`authAdmin`, `requirePermission('users:manage')`)
- `PATCH /api/admin/doctors/:docId` (`authAdmin`, `requirePermission('doctors:manage')`)
- `GET /api/admin/dashboard`, `GET /api/admin/analytics` (`authAdmin`) -> date-filtered, paid-only `verifiedRevenue`
- `GET /api/admin/knowledge`, `POST /api/admin/knowledge`, `PATCH /api/admin/knowledge/:sourceId/status`, `POST /api/admin/knowledge/rebuild` (`authAdmin`, `requirePermission('doctors:manage')`) <-> FastAPI `POST /api/knowledge/rebuild`

---

## 3. Verification Status
- Confirmed zero Mongoose duplicate-index warnings during full `backend` test execution (`28/28` tests pass across 13 suites).
- Verified `503` (`retryable: true`) degradation when FastAPI is unavailable, leaving core MongoDB appointment booking, document vault retrieval, and clinician workflows operational.
