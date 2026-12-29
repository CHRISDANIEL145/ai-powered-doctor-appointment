# PHASE 6 — RELIABILITY ARCHITECTURE REPORT (STAGE 6.11)

**Verification Suites:** [backend/tests/phase6.reliability.test.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/tests/phase6.reliability.test.js), [ai_service/tests/test_phase6_reliability.py](file:///c:/project/AI%20based%20Doctor-Appointment-booking/ai_service/tests/test_phase6_reliability.py), plus Phase 2/3/5 concurrency and outage suites.

---

## 1. Core Architectural Reliability Guarantees

1. **Decoupled AI Failure Domain:**
   - Core clinical scheduling (`/api/doctor/list`, `/api/user/book-appointment`, `/api/user/cancel-appointment`, Razorpay verification, doctor/admin portals) executes purely against Node.js + MongoDB with zero runtime dependency on FastAPI or `llama-server.exe`.
   - `/health/ready` separates MongoDB readiness (`503` if Mongo is down) from AI service availability (`coreAppointmentsOperational: true` whenever MongoDB is connected even if FastAPI is `unavailable`).
2. **Database Atomic Slot Reservation & Idempotency:**
   - Enforced at the schema layer via `unique_active_doctor_slot` (`cancelled: false`) and `unique_user_idempotency_key`.
   - Under `15` simultaneous concurrent booking requests for one slot, exactly `1` succeeds (`phase2.test.js`).
   - Duplicate retries supplying identical `Idempotency-Key` return the existing booking record without creating duplicates (`phase6.reliability.test.js`).
3. **Single-GPU Admission Control & Stream Mutual Exclusion:**
   - Fixed SSE `RuntimeClient.chat_stream` to share `_gpu_semaphore` (`max_concurrent_gpu = 1`) via `InferenceQueue.acquire_stream_slot()` alongside `chat`, `chat_structured`, and `analyze_image`.
   - Enforces `ai_max_queue_depth = 24`, `ai_vram_hard_ceiling_mb = 10500`, and `ai_request_timeout_sec = 60`, automatically triggering `recover_from_oom()` (`gc.collect()`, CUDA cache clear, child `llama-server` restart) on CUDA OOM.
4. **Encrypted Document Durability Across AI Failure:**
   - Uploading a medical document with `analyze=true` persists the AES-256-GCM encrypted blob to `private_vault/` first; if FastAPI or OCR fails/times out, the document record is safely preserved with `processingStatus: 'failed'` and `processingError` so the patient can retry `POST /api/documents/:documentId/analyze` once AI recovers.
5. **Graceful Server Lifecycle (`backend/server.js`, `ai_service/main.py`):**
   - Node.js handles `SIGTERM` / `SIGINT` cleanly (closing HTTP server & Mongoose pool with `10s` safety deadline); FastAPI lifespan stops queue workers, closes `httpx` pools, and terminates owned `llama-server.exe`.
