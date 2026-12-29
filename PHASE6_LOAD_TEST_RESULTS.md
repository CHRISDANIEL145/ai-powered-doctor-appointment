# PHASE 6 — LOAD TEST RESULTS REPORT (STAGE 6.7)

**Framework Used:** Open-source **Locust `2.47.0`** (`MIT License`, `FastHttpUser`) orchestrating staged runs via [load_testing/run_staged_load.py](file:///c:/project/AI%20based%20Doctor-Appointment-booking/load_testing/run_staged_load.py) against isolated synthetic target [backend/load_server.mjs](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/load_server.mjs) + FastAPI AI (`:8010`) + RTX 5070 `llama-server.exe`.  
**Source Data:** [load_testing/staged_load_results.json](file:///c:/project/AI%20based%20Doctor-Appointment-booking/load_testing/staged_load_results.json) (synthetic data only; zero real patient data).

---

## 1. Staged Concurrency Progression Summary (`29,197` Total Requests)

| Concurrent Virtual Users | Duration | Total Requests | Failures | Error Rate | Throughput (RPS) | Avg (ms) | Median (ms) | P95 (ms) | P99 (ms) | Peak CPU % | Peak Host RAM | Peak GPU Util / VRAM | Peak AI Queue / In-Flight |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|
| **100 VUs** | `15s` | `3,177` | `0` | **`0.0%`** | **`225.87`** | `14.1` | `4.0` | **`50.0`** | `140.0` | `61.5%` | `21,943.6 MiB` | `96%` / `6,363 MiB` | `0` queued / `1` active |
| **250 VUs** | `15s` | `7,083` | `0` | **`0.0%`** | **`505.15`** | `47.0` | `8.0` | **`130.0`** | `1,100.0` | `49.7%` | `22,228.0 MiB` | `96%` / `6,363 MiB` | `3` queued / `1` active |
| **500 VUs** | `15s` | `8,415` | `0` | **`0.0%`** | **`600.37`** | `319.8` | `270.0` | **`580.0`** | `2,100.0` | `52.6%` | `22,269.5 MiB` | `96%` / `6,363 MiB` | `1` queued / `1` active |
| **1,000 VUs** | `20s` | `10,522` | `1` (`upload 0`) | **`0.01%`** | **`551.91`** | `1,171.9` | `1,100.0` | **`2,400.0`** | `3,000.0` | `63.8%` | `22,492.1 MiB` | `96%` / `6,363 MiB` | `4` queued / `1` active |

*(Note: `peak_mongo_connections` telemetry via `admin().serverStatus()` inside the ephemeral in-memory `MongoMemoryServer` driver returned `0` because ephemeral single-process storage does not track multi-client mongod socket metrics identically to standalone `mongod`; Mongoose pool ceiling was fixed at `maxPoolSize: 50`.)*

---

## 2. Per-Endpoint Latency Breakdown at Peak Healthy Concurrency (`500 VUs`) vs `1,000 VUs`

| Workflow (`locustfile.py`) | `100 VUs` Avg / P95 | `250 VUs` Avg / P95 | `500 VUs` Avg / P95 | `1,000 VUs` Avg / P95 |
|---|---:|---:|---:|---:|
| **A. Auth Login** (`/api/user/login`) | `20.9 / 24 ms` | `29.7 / 99 ms` | `340.7 / 450 ms` | `1,387.5 / 1,700 ms` |
| **B. Patient Dashboard** (`/api/user/health-dashboard`) | `7.2 / 12 ms` | `12.3 / 26 ms` | `250.2 / 330 ms` | `1,036.5 / 1,300 ms` |
| **C/D. Doctor List & Slots** (`/api/doctor/list`) | `3.4 / 5 ms` | `6.5 / 22 ms` | `98.2 / 130 ms` | `360.9 / 470 ms` |
| **E. Atomic Booking** (`/api/user/book-appointment`) | `13.0 / 87 ms` | `18.8 / 84 ms` | `471.5 / 610 ms` | `2,038.5 / 2,400 ms` |
| **F. Cancel Appointment** (`/api/user/cancel-appointment`) | `6.0 / 20 ms` | `12.3 / 30 ms` | `458.8 / 590 ms` | `2,078.1 / 2,400 ms` |
| **G. Paginated History** (`/api/user/appointments?page=1&limit=10`) | `9.4 / 80 ms` | `12.9 / 53 ms` | `247.2 / 320 ms` | `1,019.9 / 1,300 ms` |
| **H. Admin Analytics** (`/api/admin/dashboard`) | `8.4 / 13 ms` | `14.3 / 29 ms` | `254.1 / 340 ms` | `1,025.7 / 1,300 ms` |
| **I. Controlled AI Chat** (`/api/ai/chat`) | `1,301.7 / 1,800 ms` | `3,766.9 / 5,700 ms` | `4,549.7 / 8,000 ms` | `15,435.9 / 17,000 ms` |
| **J. Document Upload** (`/api/documents/upload`) | `8.5 / 16 ms` | `17.1 / 38 ms` | `424.9 / 560 ms` | `1,785.1 / 2,100 ms` (`1` err) |
| **K. Controlled Doc Scan** (`/api/documents/:id/analyze`) | `21.5 / 52 ms` | `462.0 / 520 ms` | `1,514.5 / 1,600 ms` | Not hit during 20s tail (`0` fail) |
| **L. AI Queue Probe** (`FastAPI /health/ready`) | `68.0 / 160 ms` | `808.6 / 1,600 ms` | `1,633.8 / 3,700 ms` | `2,494.8 / 4,700 ms` |

---

## 3. Initial Validation Lesson Observed Prior to Slot Fix
During an initial uncalibrated load pass, bookings past `day_offset > 30` returned HTTP `400` (`Cannot book more than 30 days in advance` in `appointmentService.js`), confirming strict clinic horizon validation under high load. Aligning `locustfile.py` slot generation cleanly within the 28-day horizon produced **`0.0%` errors at `100`, `250`, and `500` VUs** and **`0.01%` (`1` / `10,522`)** at **`1,000` VUs**.
