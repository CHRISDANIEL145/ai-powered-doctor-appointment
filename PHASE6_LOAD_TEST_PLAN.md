# PHASE 6 — OPEN-SOURCE LOAD TEST PLAN (STAGE 6.7)

**Selected Framework:** **Locust `2.47.0`** (`License: MIT` — verified via `pip show locust`)  
**Selection Rationale vs. k6:**
- `k6` was not pre-installed on Windows PATH; Locust installed cleanly into the existing isolated `conda env ai` with an audited **MIT License**.
- Locust's Python `FastHttpUser` (`geventhttpclient`) sustains up to `1,000` concurrent virtual users efficiently on Windows without spawning external binaries, integrates directly with our Python `psutil` / `nvidia-smi` / MongoDB telemetry sampler, and cleanly distinguishes HTTP workload from controlled RTX 5070 GPU inference requests.

---

## 1. Synthetic Test Environment & Resource Protection
- **Strict Zero-PHI Policy:** Zero production or real patient records used. [backend/load_server.mjs](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/load_server.mjs) initializes an isolated `MongoMemoryServer` database, temporary vault directory, `24` synthetic verified doctors across all 6 specialties, `120` synthetic patient accounts + JWTs + active consents, and `1` synthetic admin account.
- **Controlled GPU Admission Protection:** As required, unthrottled bursts of `100–1,000` VUs are **not** allowed to flood the single local RTX 5070 GPU simultaneously. In [load_testing/locustfile.py](file:///c:/project/AI%20based%20Doctor-Appointment-booking/load_testing/locustfile.py), `/api/ai/chat` and `/api/documents/:id/analyze` are gated with a client submission pacing lock while FastAPI's `InferenceQueue` (`max_concurrent_gpu = 1`, `max_depth = 24`) governs actual GPU admission.

---

## 2. Staged Execution Schedule

| Stage | Virtual Users | Spawn Rate | Duration | Primary Measurements |
|---|---:|---:|---:|---|
| Stage 1 | `100` | `50 / s` | `15 s` | RPS, Avg/Median/P95/P99 latency, error %, CPU %, RAM, GPU util/VRAM, Mongo connections, AI queue depth |
| Stage 2 | `250` | `100 / s` | `15 s` | Scaling throughput & P95/P99 inflection check |
| Stage 3 | `500` | `150 / s` | `15 s` | Connection pool & event loop pressure evaluation |
| Stage 4 | `1,000` | `250 / s` | `20 s` | Max local concurrency stress & failure rate characterization |

---

## 3. Workflows Exercised (`A` through `L`)
- **A.** Authentication (`POST /api/user/login`)
- **B.** Patient Dashboard (`GET /api/user/health-dashboard`)
- **C & D.** Doctor Search & Appointment Availability (`GET /api/doctor/list`)
- **E.** Atomic Appointment Booking (`POST /api/user/book-appointment`)
- **F.** Appointment Cancellation (`POST /api/user/cancel-appointment`)
- **G.** Paginated Appointment History (`GET /api/user/appointments?page=1&limit=10`)
- **H.** Admin Analytics (`GET /api/admin/dashboard`)
- **I.** Controlled AI Chat (`POST /api/ai/chat`)
- **J.** Encrypted Medical Document Upload (`POST /api/documents/upload`, `analyze=false`)
- **K.** Controlled Background/Triggered Document Analysis (`POST /api/documents/:id/analyze`)
- **L.** FastAPI Queue Depth Probe (`GET /health/ready`)
