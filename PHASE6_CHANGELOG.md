# PHASE 6 — CHANGELOG

**Branch:** `phase-6/production-readiness` (branched from `phase-5/feature-integration` preserving all Phase 2–5 changes without commits or pushes)

---

## 1. Security Remediation & Hardening (`backend/`, `frontend/`, `admin/`)
- Resolved **all `59` pre-existing npm audit vulnerabilities** down to **`0` total vulnerabilities** (`0` critical/high/moderate/low) across `backend/` (`11 -> 0`), `frontend/` (`25 -> 0`), and `admin/` (`23 -> 0`) via non-breaking `npm audit fix`.
- Hardened [backend/app.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/app.js) with strict API Helmet Content Security Policy (`default-src 'none'`, `frame-ancestors 'none'`), `referrerPolicy: 'no-referrer'`, and `/api/*` `Cache-Control: no-store, no-cache, must-revalidate, private`.
- Replaced standalone `expiresAt` index in [backend/models/sessionModel.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/models/sessionModel.js) with a MongoDB TTL index (`{ expireAfterSeconds: 0 }`) for automatic expired session cleanup.

## 2. Backend Performance, Database Indexes & Observability (`backend/`)
- Added [backend/services/observabilityService.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/services/observabilityService.js) providing PHI-free Prometheus metrics (`prescripto_http_requests_total`, duration histograms, error categories, event loop lag p95, heap/RSS, DB state, AI proxy counts, booking outcomes) and structured JSON logging with `X-Correlation-Id`.
- Added `/health/live`, `/health/ready`, `/health`, and `/metrics` (with optional `METRICS_TOKEN` Bearer protection) to [backend/app.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/app.js).
- Upgraded [backend/config/mongodb.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/config/mongodb.js) (`maxPoolSize: 50`, `minPoolSize: 5`, `serverSelectionTimeoutMS: 5000`, `getDatabaseHealth()`) and [backend/server.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/server.js) (`keepAliveTimeout = 65000`, `headersTimeout = 66000`, `SIGINT`/`SIGTERM` shutdown).
- Added shared HTTP/HTTPS keep-alive pooling (`maxSockets: 64`) in [backend/controllers/aiController.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/controllers/aiController.js) and backward-compatible `?page=&limit=` pagination in `userController.listAppointment` and `doctorController.appointmentsDoctor`.
- Added compound performance indexes in `doctorModel.js`, `appointmentModel.js`, `conversationModel.js`, and `userModel.js`.

## 3. FastAPI Local AI & GPU Queue Hardening (`ai_service/`)
- Fixed SSE streaming GPU concurrency bypass by adding `acquire_stream_slot()` sharing `_gpu_semaphore` (`max_concurrent_gpu=1`) in [ai_service/inference/inference_queue.py](file:///c:/project/AI%20based%20Doctor-Appointment-booking/ai_service/inference/inference_queue.py) and wiring it inside `RuntimeClient.chat_stream` ([ai_service/inference/runtime_client.py](file:///c:/project/AI%20based%20Doctor-Appointment-booking/ai_service/inference/runtime_client.py)).
- Updated [ai_service/rag/embeddings.py](file:///c:/project/AI%20based%20Doctor-Appointment-booking/ai_service/rag/embeddings.py) to resolve cached local `C:\AI_Models\bge-small-en-v1.5` before Hub attempts.
- Added [ai_service/observability.py](file:///c:/project/AI%20based%20Doctor-Appointment-booking/ai_service/observability.py) (`prometheus_client` `AI_REGISTRY`) and mounted `/health/live`, `/health/ready`, `/metrics`, and `X-Correlation-Id` middleware in [ai_service/main.py](file:///c:/project/AI%20based%20Doctor-Appointment-booking/ai_service/main.py).

## 4. React Performance & Resilience (`frontend/`, `admin/`)
- Added `React.lazy` + `Suspense` route code splitting, `ErrorBoundary` components, `vite.config.js` `manualChunks` (`react-vendor`, `ui-vendor`), and `AbortController` + `useMemo` cleanup (`frontend/src/context/AppContext.jsx`).
- Fixed time-of-day dependency in [frontend/src/tests/phase2.test.jsx](file:///c:/project/AI%20based%20Doctor-Appointment-booking/frontend/src/tests/phase2.test.jsx) by selecting tomorrow's date pill deterministically before booking `10:00 am`.

## 5. Benchmarks, Load Testing, Containers & Regression Tests
- Created RTX 5070 hardware benchmark harness ([ai_service/benchmarks/run_gpu_benchmark.py](file:///c:/project/AI%20based%20Doctor-Appointment-booking/ai_service/benchmarks/run_gpu_benchmark.py)).
- Installed open-source Locust `2.47.0` (`MIT`) in `conda env ai` and created staged isolated synthetic load suite ([backend/load_server.mjs](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/load_server.mjs), [load_testing/locustfile.py](file:///c:/project/AI%20based%20Doctor-Appointment-booking/load_testing/locustfile.py), [load_testing/run_staged_load.py](file:///c:/project/AI%20based%20Doctor-Appointment-booking/load_testing/run_staged_load.py)).
- Created `docker-compose.yml`, 4 Dockerfiles, `.dockerignore`, `monitoring/prometheus.yml`, and `.env.example` templates.
- Added automated Phase 6 reliability tests ([backend/tests/phase6.reliability.test.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/tests/phase6.reliability.test.js), [ai_service/tests/test_phase6_reliability.py](file:///c:/project/AI%20based%20Doctor-Appointment-booking/ai_service/tests/test_phase6_reliability.py)) and generated all **21** `PHASE6_*.md` deliverables.
