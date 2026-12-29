# PHASE 6 — NODE.JS & FASTAPI BACKEND PERFORMANCE REPORT (STAGE 6.4)

**Services Audited & Optimized:**
- Express API (`backend/`: `app.js`, `server.js`, `config/mongodb.js`, `controllers/{aiController,userController,doctorController}.js`, `services/observabilityService.js`)
- Local FastAPI AI Service (`ai_service/`: `main.py`, `inference/{inference_queue,runtime_client}.py`, `rag/embeddings.py`, `observability.py`)

---

## 1. Node.js Backend Optimizations Implemented
1. **MongoDB Connection Pool & Fail-Fast Tuning (`backend/config/mongodb.js`):**
   - Configured `maxPoolSize: 50`, `minPoolSize: 5`, `maxIdleTimeMS: 30000`, `serverSelectionTimeoutMS: 5000`, `socketTimeoutMS: 30000`, and `retryWrites: true`.
   - Exposed `getDatabaseHealth()` for instant non-blocking readiness checks.
2. **HTTP Socket Reuse (`backend/server.js`, `backend/controllers/aiController.js`):**
   - Set Express HTTP server `keepAliveTimeout = 65000` and `headersTimeout = 66000` to avoid premature TCP resets under reverse proxies / high load.
   - Attached shared `http.Agent` / `https.Agent` (`keepAlive: true, maxSockets: 64`) in `aiController.js` for backend-to-FastAPI proxy pooling.
   - Added graceful `SIGTERM` / `SIGINT` shutdown closing HTTP listener + Mongoose connections cleanly (`server.js`).
3. **Request Timeouts & Correlation Tracing (`backend/app.js`, `backend/middleware/security.js`):**
   - Global request timeout (`REQUEST_TIMEOUT_MS`, default `30000ms`), `100kb` JSON body limit, and `X-Correlation-Id` attached and forwarded across Node -> FastAPI calls.
4. **Backward-Compatible Pagination & Lean Queries:**
   - Verified `.lean()` read paths and added optional `?page=&limit=` (`1..100`) pagination to `userController.listAppointment` and `doctorController.appointmentsDoctor` alongside existing paginated `/api/admin/*` and `/api/ai/conversations` routes.
5. **Event Loop Lag & Latency Telemetry (`backend/services/observabilityService.js`):**
   - Enabled `perf_hooks.monitorEventLoopDelay` and Prometheus histograms on `/metrics` without storing or logging any PHI.

---

## 2. FastAPI AI Service Optimizations Implemented
1. **Closed GPU Concurrency Gap in Streaming (`ai_service/inference/inference_queue.py`, `runtime_client.py`):**
   - Added `acquire_stream_slot()` async context manager sharing `InferenceQueue._gpu_semaphore` (`max_concurrent_gpu = 1`) with non-streaming queued jobs. SSE streams now obey queue capacity (`max_depth = 24`), mutual exclusion on the single RTX 5070 `llama-server -np 1` instance, and immediate slot release on client disconnect.
2. **Model Reuse & Offline Embedding Fast-Path (`ai_service/rag/embeddings.py`, `runtime_client.py`):**
   - `RuntimeClient` and `EmbeddingEngine` reuse singleton warm model instances without per-request reloads; `EmbeddingEngine` now checks local cached `C:\AI_Models\bge-small-en-v1.5` first to eliminate slow failed online Hub lookups.
3. **Isolation Between AI & Core Appointments:**
   - `/api/user/book-appointment` and clinic workflows have zero dependency on FastAPI; AI unavailability produces retryable `503` responses while appointments continue returning `200`/`201`.
