# PHASE 6 — FAILURE RECOVERY TEST MATRIX (STAGE 6.11)

**Verified Using:** Automated Node.js (`backend/tests/*.test.js`), FastAPI (`ai_service/tests/*.py`), and controlled fault injection tests.

---

## 1. Tested Failure Conditions & Verified Outcomes

| # | Failure Condition Tested | Observed System Behavior | Verification Evidence |
|---|---|---|---|
| 1 | **MongoDB Unavailable** | `backend/config/mongodb.js` uses `5s` serverSelectionTimeoutMS + `5s` retry loop; `/health/ready` & `/health` accurately report HTTP `503` (`not_ready` / `disconnected`). | `backend/config/mongodb.js`, `backend/app.js` |
| 2 | **Node.js Backend Shutdown (`SIGTERM`/`SIGINT`)** | HTTP server stops accepting new connections (`server.close`) and closes MongoDB connection cleanly within `10s` failsafe. | `backend/server.js` |
| 3 | **FastAPI Service Unavailable (`ECONNREFUSED`)** | `/api/ai/chat` returns HTTP `503` with `retryable: true`; patient appointment booking (`/api/user/book-appointment`) continues returning `201` uninterrupted. | `backend/tests/phase5.integration.test.js` |
| 4 | **GPU Memory Exhausted / Above Ceiling (`>10,500 MiB`)** | `GPUMonitor.can_admit()` rejects admission cleanly (`VRAM pressure high`), preventing CUDA crash; `InferenceQueue` invokes `recover_from_oom()` on CUDA OOM errors. | `ai_service/tests/test_phase6_reliability.py`, `test_inference.py` |
| 5 | **Model Loading Failure / Missing Artifacts** | `LlamaServerLifecycle.artifacts_ready()` / health check reports explicit status (`missing_artifacts` / `crashed`); `ai_service/main.py` degrades cleanly to grounded deterministic RAG citations (`local_rag_fallback`). | `test_phase5_stream_kb.py`, `runtime_client.py` |
| 6 | **Inference Timeout (`QueueTimeoutError` / `ECONNABORTED`)** | `InferenceQueue` aborts timed-out tasks cleanly and increments `timed_out`; Express returns graceful error (`503`/`504`) and marks uploaded document `processingStatus: 'failed'`. | `test_inference.py`, `phase6.reliability.test.js` |
| 7 | **OCR / Corrupted Image Processing Failure** | Invalid/corrupted uploads rejected (`400`); EICAR & magic-byte spoofs blocked; failed AI scan on valid PDF preserves encrypted vault blob for retry via `POST /api/documents/:id/analyze`. | `test_multimodal.py`, `phase3.security.test.js`, `phase6.reliability.test.js` |
| 8 | **Interrupted Document Upload / Client Disconnect** | Express `requestTimeout` & Multer size/type caps clean up temp uploads; SSE proxy aborts upstream FastAPI generation via `AbortController` + `raw_request.is_disconnected()`. | `aiController.js`, `ai_service/main.py` |
| 9 | **Network Disconnection During AI Chat** | FastAPI `event_generator()` checks `await raw_request.is_disconnected()` and exits cleanly, releasing `_gpu_semaphore` slot immediately. | `ai_service/main.py`, `inference_queue.py` |
| 10 | **Duplicate Appointment Booking Request (`Idempotency-Key`)** | Returns existing single appointment document without creating duplicates (`totalForSlot === 1`). | `phase6.reliability.test.js`, `phase2.test.js` |
| 11 | **Concurrent Appointment Slot Race (`15` simultaneous buyers)** | `bookAppointmentAtomic` + `unique_active_doctor_slot` guarantees strictly `1` winner and `0` double-bookings. | `phase2.test.js` |
| 12 | **Single-GPU Queue Overflow (`depth > max_depth`)** | `InferenceQueue` & `acquire_stream_slot()` raise `QueueCapacityError` cleanly without crashing or overcommitting RTX 5070 VRAM. | `test_phase6_reliability.py` |
