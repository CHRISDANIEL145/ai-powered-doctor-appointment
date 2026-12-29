# PHASE 6 — INITIAL AUDIT REPORT (STAGE 6.1)

**Branch:** `phase-6/production-readiness` (created from `phase-5/feature-integration` preserving all uncommitted Phase 5 work)  
**Hardware Observed:** NVIDIA GeForce RTX 5070 (`12227 MiB` total VRAM, `11673 MiB` free), Driver `621.40`, CUDA UMD `13.5`  
**Local AI Artifacts Verified on Disk:**
- `C:\AI_Runtime\llama-cpp\llama-server.exe` (`ggml-cuda.dll`, `cublas64_13.dll`, `cublasLt64_13.dll`, `cudart64_13.dll`)
- `C:\AI_Models\qwen2.5-vl-7b-instruct\Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf` (`4,683,072,032` bytes)
- `C:\AI_Models\qwen2.5-vl-7b-instruct\mmproj-Qwen2.5-VL-7B-Instruct-Q8_0.gguf` (`853,119,712` bytes)
- `C:\AI_Models\bge-small-en-v1.5\` (`model.safetensors` `133,466,304` bytes)

---

## 1. Phase 5 Baseline Verification
Direct verification of existing repositories prior to Phase 6 modifications confirmed:
- Patient workflows (`Doctor.jsx`, `Login.jsx`, `Appointment.jsx`, `HealthDashboard.jsx`, `AIAssistant.jsx`), doctor workflows (`DoctorDashboard.jsx`, `DoctorAppointments.jsx`), and admin workflows (`Dashboard.jsx`, `Patients.jsx`, `DoctorsList.jsx`, `AllAppointments.jsx`, `KnowledgeBase.jsx`, `AuditLogs.jsx`) are implemented and wired.
- Concurrency protection (`unique_active_doctor_slot`, `unique_user_idempotency_key`), AES-256-GCM document vault storage, consent checks, RBAC middleware, immutable `auditLogModel` hooks, and pre-LLM clinical safety red-flag bypass all exist in code and pass automated tests.
- Existing automated regression baseline: `backend` `28/28`, `ai_service` `21/21`, `frontend` `7/7` (+ build), `admin` `6/6` (+ build).

---

## 2. Genuine Gaps, Bottlenecks & Risks Identified by Code Inspection

### A. Dependency Security Vulnerabilities (`npm audit`)
- `backend/`: **11 vulnerabilities** (`9 high`, `2 critical` — `mongoose`, `proxy-addr`, `body-parser`, `multer`, `path-to-regexp`, `jws`, `validator`, `lodash`, `minimatch`, `picomatch`, `brace-expansion`).
- `frontend/`: **25 vulnerabilities** (`2 critical`, `15 high`, `5 moderate`, `3 low` — `cross-spawn`, `form-data`, `axios`, `react-router`, `react-router-dom`, `rollup`, `vite`, `postcss`, `browserslist`, etc.).
- `admin/`: **23 vulnerabilities** (`1 critical`, `16 high`, `5 moderate`, `1 low` — `cross-spawn`, `axios`, `react-router-dom`, `rollup`, `vite`, `postcss`, etc.).

### B. Local AI Streaming Concurrency Bypass (`ai_service/inference/runtime_client.py`)
- `RuntimeClient.chat`, `chat_structured`, and `analyze_image` route through `InferenceQueue` (`max_concurrent_gpu=1`), enforcing single-GPU admission control and bounded queue depth (`24`).
- **Defect Found:** `RuntimeClient.chat_stream` (`runtime_client.py:142-166`) calls `self.provider.chat_stream(...)` directly, bypassing `InferenceQueue` / GPU admission locking. Simultaneous streaming requests or concurrent streaming + vision tasks could overload `llama-server` (`-np 1`) and skew queue telemetry.

### C. Missing Health, Readiness & Prometheus Telemetry Endpoints
- `backend/app.js` only exposes `GET /` (`'API WORKING great'`), with no `/health`, `/health/live`, `/health/ready` (checking live MongoDB connection state and optional FastAPI health), or Prometheus `/metrics` route.
- `backend/server.js` lacks `SIGINT`/`SIGTERM` graceful HTTP + MongoDB shutdown handling.
- `ai_service/main.py` has `prometheus_client 0.26.0` installed in the `ai` environment, but does not expose `/metrics`, `/health/live`, or `/health/ready`, and lacks request latency / queue depth metrics and correlation-ID logging middleware.

### D. Database Index & Query Pagination Gaps (`backend/models/`, `backend/controllers/`)
- `doctorModel.js` lacks a compound index `{ verificationStatus: 1, status: 1, available: 1, speciality: 1 }` for verified doctor listing/recommendations.
- `appointmentModel.js` lacks `{ payment: 1, cancelled: 1, date: -1 }` (for paid-only admin revenue aggregations) and `{ docId: 1, slotDate: 1, cancelled: 1 }`.
- `conversationModel.js` indexes `{ userId: 1, createdAt: -1 }`, whereas `listConversations` filters `{ userId, deletedAt: null }` and sorts by `updatedAt: -1`.
- `userModel.js` lacks `{ deletedAt: 1, status: 1, createdAt: -1 }` for paginated admin directory queries.
- `sessionModel.js` lacks a TTL index on `expiresAt` to prune expired sessions automatically.
- `userController.listAppointment` and `doctorController.appointmentsDoctor` return full result lists without optional `page`/`limit` pagination support.

### E. Frontend Bundle Splitting & Resilience (`frontend/`, `admin/`)
- Production builds produce single monolithic JS entry chunks (`357.59 kB` in `frontend`, `382.20 kB` in `admin`).
- Neither `frontend/src/App.jsx` nor `admin/src/App.jsx` uses `React.lazy` + `Suspense` route splitting or a React `ErrorBoundary`, and context fetchers lack unmount/route-change `AbortController` cleanup.

### F. Missing Reproducibility, Monitoring, Load Testing & CLI Tools
- `k6`, `locust`, `mongosh`, and `mongodump` were not pre-installed in global PATH (`docker` Desktop and Python `conda env ai` are installed).
- No Dockerfiles, `docker-compose.yml`, `.dockerignore`, `.env.example`, or Prometheus configuration exist yet in repository root.

---

## 3. Remediation Plan (Stages 6.2 – 6.12)
1. Apply non-breaking `npm audit fix` updates across `backend`, `frontend`, and `admin`, add CSP/security headers audit & verification, and run Stage 6.3 security remediation.
2. Add `chat_stream` GPU semaphore/queue gating in `ai_service`, verify offline local `bge-small-en-v1.5` embedding load path, add `/health/live`, `/health/ready`, `/metrics` (Prometheus), structured correlation logging, graceful shutdown, connection pool config, MongoDB compound/TTL indexes, and backward-compatible pagination in `backend`.
3. Implement `React.lazy` + `Suspense`, `ErrorBoundary`, `AbortController`, and responsive/accessibility audits in `frontend` and `admin`.
4. Benchmark real local RTX 5070 `llama-server` workloads, execute staged load tests using an open-source framework (`locust` or `autocannon`/open-source load generator — selecting the cleanest local open-source tool with exact license verification), test failure-recovery scenarios, create local Docker/Compose + Prometheus observability assets, verify backup/restore, and run full regression suites before generating all 21 Phase 6 deliverables.
