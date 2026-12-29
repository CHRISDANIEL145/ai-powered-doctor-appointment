# PHASE 6 — MONITORING & OBSERVABILITY REPORT (STAGE 6.10)

**Selected Stack (100% Free & Open Source):**
- `prometheus_client 0.26.0` (Apache-2.0) in FastAPI `ai_service/` ([ai_service/observability.py](file:///c:/project/AI%20based%20Doctor-Appointment-booking/ai_service/observability.py))
- Zero-dependency OpenMetrics/Prometheus text emitter in Node.js `backend/` ([backend/services/observabilityService.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/services/observabilityService.js))
- Prometheus (`prom/prometheus:v2.55.1`, Apache-2.0) & Grafana (`grafana/grafana:11.3.1`, AGPL-3.0) under [monitoring/prometheus.yml](file:///c:/project/AI%20based%20Doctor-Appointment-booking/monitoring/prometheus.yml) and `docker-compose.yml` `monitoring` profile.

---

## 1. Exposed Health, Readiness, Liveness & Metrics Endpoints

| Service | Liveness Probe | Readiness Probe | Prometheus Metrics |
|---|---|---|---|
| **Node.js Backend (`:4000`)** | `GET /health/live` (`200`, PID & uptime) | `GET /health/ready` (`200` if `mongoose.connection.readyState === 1`, `503` if Mongo down; includes non-blocking `aiService` state) | `GET /metrics` (optional `Bearer METRICS_TOKEN` guard) |
| **FastAPI AI (`:8000`)** | `GET /health/live` (`200`) | `GET /health/ready` (`rag_ready`, `llm_ready`, live queue stats) | `GET /metrics` (`prometheus_client.generate_latest(AI_REGISTRY)`) |

---

## 2. Exported Operational Metrics (Strict Zero-PHI)

### Node.js Backend (`prescripto-backend`)
- `prescripto_backend_uptime_seconds`, `prescripto_mongodb_connected`, `prescripto_http_in_flight_requests`
- `prescripto_nodejs_rss_bytes`, `prescripto_nodejs_heap_used_bytes`, `prescripto_nodejs_eventloop_lag_p95_seconds`
- `prescripto_http_requests_total{method,route,status}` (ObjectIds normalized to `:id`, numbers to `:num`)
- `prescripto_http_request_duration_seconds` histogram buckets (`5ms` – `30s`)
- `prescripto_error_categories_total{category}` (`auth_or_consent_denied`, `client_validation_or_conflict`, `rate_limited`, `ai_service_unavailable`, `request_timeout`, `server_error`)
- `prescripto_ai_proxy_requests_total{operation,outcome}` and `prescripto_booking_outcomes_total{outcome}`

### FastAPI AI Service (`prescripto-ai`)
- `prescripto_ai_http_requests_total{method,path,status}` & `prescripto_ai_http_request_duration_seconds`
- `prescripto_ai_queue_depth` & `prescripto_ai_queue_in_flight`
- `prescripto_ai_gpu_vram_used_mb`, `prescripto_ai_gpu_vram_free_mb`, `prescripto_ai_gpu_util_percent`, `prescripto_ai_ram_used_percent`

**Verification:** Verified live HTTP `200` Prometheus exposition output and `X-Correlation-Id` headers inside [backend/tests/phase6.reliability.test.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/tests/phase6.reliability.test.js) and [ai_service/tests/test_phase6_reliability.py](file:///c:/project/AI%20based%20Doctor-Appointment-booking/ai_service/tests/test_phase6_reliability.py).
