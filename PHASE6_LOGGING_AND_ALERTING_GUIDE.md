# PHASE 6 — LOGGING, CORRELATION TRACING & ALERTING GUIDE (STAGE 6.10)

**Structured Loggers:** [backend/services/observabilityService.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/services/observabilityService.js), [ai_service/observability.py](file:///c:/project/AI%20based%20Doctor-Appointment-booking/ai_service/observability.py), [backend/services/auditService.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/services/auditService.js)

---

## 1. End-to-End Request Correlation IDs
1. Client / Node.js attaches or generates UUID `X-Correlation-Id` in `correlationIdMiddleware` (`backend/middleware/security.js`).
2. `backend/controllers/aiController.js` forwards `X-Correlation-Id` on all internal requests to FastAPI.
3. FastAPI `observability_middleware` (`ai_service/observability.py`) echoes `X-Correlation-Id` on every response and attaches it to warning/error JSON logs.
4. `auditService.js` stores `correlationId` in immutable `auditLogModel` entries for security investigations without exposing raw clinical payloads.

---

## 2. Sensitive Data Redaction Guarantees
- Structured logs redact keys matching `/password|token|secret|authorization|cookie|mfasecret|rawreport|extractedtext|signature/i`.
- Request bodies, medical report text, health histories, and AI chat messages are **never** emitted to Prometheus labels or stdout HTTP logs.

---

## 3. Recommended Local Alert Thresholds (Prometheus / Grafana)

| Alert Condition | PromQL / Signal | Severity | Action |
|---|---|---|---|
| **MongoDB Disconnected** | `prescripto_mongodb_connected == 0` for `30s` | Critical | Inspect MongoDB container/service; `/health/ready` returns `503`. |
| **Backend Event Loop Stall** | `prescripto_nodejs_eventloop_lag_p95_seconds > 0.25` for `1m` | Warning | Check CPU / hot query / concurrency load. |
| **RTX 5070 VRAM Pressure** | `prescripto_ai_gpu_vram_used_mb > 10500` | Warning | Admission guard activates; verify no rogue GPU processes. |
| **AI Queue Saturation** | `prescripto_ai_queue_depth >= 20` for `30s` | Warning | Queue nearing `max_depth=24`; excess requests receive retryable `503`. |
| **AI Outage While Appointments Up** | `rate(prescripto_error_categories_total{category="ai_service_unavailable"}[5m]) > 0` | Info/Warn | Verify `uvicorn` / `llama-server`; core appointment booking remains online. |
