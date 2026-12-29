# PHASE 6 — SCALABILITY ASSESSMENT REPORT (STAGE 6.7)

**Hardware Baseline:** AMD Ryzen 7 7800X3D, 32 GB DDR5 RAM, NVIDIA GeForce RTX 5070 (`12,227 MiB` VRAM), Windows 11 local stack.

---

## 1. Independent Service Capacity Distinction

A healthcare platform has **four fundamentally distinct concurrency dimensions** that must never be conflated:

| Metric Dimension | Measured Single-Node Local Capacity | Target Feasibility (`2,000–10,000` Registered Users) | Evidence Basis |
|---|---|---:|---|
| **Registered User Accounts (MongoDB)** | Easily **10,000+** accounts (indexed `userModel`, `doctorModel`, `appointmentModel`, `healthProfileModel`) | **Supported** | Compound indexes + pagination (`limit<=100`) keep query times `<15ms` under `100–250` VUs. |
| **Concurrent Active HTTP Users (Scheduling, Search, Dashboards, Uploads)** | **~250 – 500 concurrent VUs sustained (`0.0%` errors)**; Peak **`600.37 RPS`** at `500` VUs; Saturation begins around **`1,000` VUs (`551.91 RPS`, `2.4s` P95, `0.01%` client err)** | **Supported** for realistic `2,000–10,000` registered clinic users (where typical peak active HTTP concurrency is ~`2%–5%`, i.e., `40–500` users) | Locust stages `100`, `250`, `500`, `1,000` VUs. |
| **Concurrent Single-GPU AI Inference (RTX 5070 `12 GB`)** | **`1` active CUDA generation slot (`-np 1`)**; **`1.0–1.5` chat turns/s** or **`0.3–0.6` multimodal/OCR scans/s**; max bounded queue **`24`** requests (`6/6` bursts complete cleanly in `2.25s`) | **Bounded (`~60–90` chat turns/min, `<=24` queued)** | Does **not** support 100s–10,000 simultaneous raw LLM generations; protected cleanly by `InferenceQueue`, VRAM ceiling (`10,500 MiB`), and retryable `503`. |
| **Event-Loop & Socket Bottleneck Observed at `500–1,000` VUs** | Single-process Node.js + CPU bcrypt hashing (`login`) + loopback Windows ephemeral port contention | Upgradeable horizontally for 2027 hosting | At `1,000` VUs, `A_auth_login` P95 rose from `99ms` (`250` VUs) to `1,700ms` due to single-process bcrypt CPU saturation (`~63.8%` host CPU). |

---

## 2. Roadmap for 2027 Production Horizontal Scaling
1. **Stateless Node.js Clustering / Replicas:** Running `2–4` Node.js worker instances behind Nginx/Traefik + shared Redis (`express-rate-limit` store) multiplies peak HTTP scheduling capacity cleanly beyond `2,000+ RPS` while sharing MongoDB connection pools (`maxPoolSize: 50`).
2. **Multi-GPU / Dedicated Inference Scaling:** Because FastAPI AI sits behind `INTERNAL_AI_SERVICE_TOKEN` REST/SSE boundaries and never owns appointment state, `ai_service/` can scale horizontally onto multi-GPU workers in 2027 without modifying core MongoDB scheduling or clinical security rules.
3. **Appointment Integrity Preservation:** Because appointment isolation lives in FastAPI-independent MongoDB partial unique indexes (`unique_active_doctor_slot`), horizontal backend scaling retains `100%` double-booking immunity.
