# PHASE 5 — AI ASSISTANT & MULTIMODAL INTEGRATION REPORT

**Frontend:** `frontend/src/context/AIContext.jsx`, `frontend/src/components/AIAssistant.jsx`  
**Backend Proxy:** `backend/controllers/aiController.js`, `backend/routes/aiRoute.js`  
**Local AI Service:** `ai_service/main.py`, `ai_service/inference/runtime_client.py`, `ai_service/models/providers/llamacpp_provider.py`, `ai_service/services/doctor_matcher.py`

---

## 1. Architecture & Privacy Boundaries
- All AI calls from the React patient portal go exclusively through authenticated Node.js endpoints (`authUser` + `aiLimiter`) under `/api/ai/*` rather than hitting FastAPI directly from the browser.
- Every endpoint checks explicit patient consent (`ai_conversation_storage`, `medical_document_processing`, `ai_report_summary`) on the backend before calling the local FastAPI microservice (`INTERNAL_AI_SERVICE_TOKEN` header).
- All inference runs locally via `ai_service/` (`llama.cpp` on RTX 5070 + CPU `faiss-cpu` + `rapidocr-onnxruntime`), with offline fallback if FastAPI is unreachable (`503` + `retryable: true` without disrupting appointment booking or core clinical workflows).

---

## 2. Integrated AI Capabilities

### A. Real-Time SSE Streaming Chat (`POST /api/ai/chat/stream`)
- **FastAPI (`ai_service/main.py`, `llamacpp_provider.py`, `runtime_client.py`):**
  - `POST /api/chat/stream` yields Server-Sent Events (`text/event-stream`) token deltas after running `ClinicalSafetyGuard` pre-LLM screening (immediate escalation response for emergency red flags without invoking generation).
  - Applies FAISS medical RAG citations and post-output safety guardrails before emitting the terminal metadata event (`sources`, `recommended_specialty`, `predicted_diseases`, `urgency`, `safety_flags`).
- **Node.js Proxy (`backend/controllers/aiController.js`):**
  - `chatWithAIStream` enforces `authUser` + `ai_conversation_storage` consent, pipes SSE chunks cleanly to the client, aborts upstream generation if the client disconnects (`AbortController`), and persists the completed turn into `conversationModel`.
- **Frontend UI (`AIContext.jsx`, `AIAssistant.jsx`):**
  - Implements incremental streaming updates (`sendMessageStream`) with a live **Stop streaming** (`stopStreaming`) button, source citation pills, safety warning banner, and `503` retryable offline notice.

### B. Persistent Patient-Scoped Conversation History
- **Endpoints (`backend/routes/aiRoute.js`):**
  - `GET /api/ai/conversations` (paginated, excludes soft-deleted conversations via `deletedAt`)
  - `GET /api/ai/conversations/:conversationId`
  - `PATCH /api/ai/conversations/:conversationId` (supports renaming `title` or archiving `status: 'archived'`)
  - `DELETE /api/ai/conversations/:conversationId` (soft deletion with `deletedAt`)
- **Ownership Enforcement:** Every query filters strictly by `userId: req.body.userId` (cross-patient reads return `404`, verified in `phase5.integration.test.js`).

### C. Structured Symptom Assessment & Verified Doctor Matching
- **Symptom Triage (`POST /api/ai/symptoms` -> FastAPI `/api/symptoms/analyze`):**
  - Returns structured urgency (`low`, `medium`, `high`, `emergency`), non-diagnostic predicted considerations (`predictedDiseases`), and aligned clinical specialty (`recommendedSpecialty`).
- **Verified-Only Recommendations (`POST /api/ai/recommendations` & `doctor_matcher.py`):**
  - Queries backend/MongoDB doctors requiring `verificationStatus === 'verified'` and `available === true`, filtering optional `min_experience` and `max_fees`. Suspended or unverified doctors are strictly excluded (`test_doctor_matcher_filters_unverified_and_suspended` and `phase5.integration.test.js` verified).

### D. Multimodal Image Analysis (`POST /api/ai/analyze-image`)
- Frontend `AIAssistant.jsx` (**Reports/Img** tab) provides an image preview uploader (`.png`, `.jpg`, `.jpeg`, `.webp`) and optional clinical question field.
- Backend `analyzeMedicalImage` runs upload validation (MIME, magic-byte inspection, malware check, size cap), enforces `medical_document_processing` and `ai_report_summary` consents, calls FastAPI `/api/multimodal/analyze`, optionally stores the encrypted document in `medicalDocumentModel`, and returns OCR/vision findings + disclaimer (`unverified: true`).

### E. Granular Response Feedback (`POST /api/ai/feedback`)
- `feedbackModel.js` supports categories including `'helpful'`, `'inaccurate'`, `'confusing'`, `'missing_info'`, `'unsafe'`, and `'other'`.
- `submitFeedback` records `optional_research_model_improvement` opt-in state (`eligibleForModelImprovement: false` unless explicitly consented).
- `AIAssistant.jsx` exposes all 5 quick-feedback actions (`Helpful`, `Not helpful`, `Inaccurate`, `Missing info`, `Report unsafe`).

---

## 3. Verification Evidence
- `ai_service/tests/test_phase5_stream_kb.py` (`3/3` passed): Emergency SSE bypass, grounded local fallback stream, and verified-only `doctor_matcher`.
- `backend/tests/phase5.integration.test.js`: Conversation persistence, cross-patient `404` isolation, archive/soft-delete, `5`-category feedback recording, `unverifiedDoctor` exclusion, and `503` retryable behavior when FastAPI fails with `ECONNREFUSED`.
- `frontend/src/tests/phase5.test.jsx`: Verified `AIAssistant.jsx` symptom mode & feedback triggers.
