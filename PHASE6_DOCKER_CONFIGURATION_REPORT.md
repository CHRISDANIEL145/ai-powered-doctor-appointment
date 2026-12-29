# PHASE 6 — DOCKER CONFIGURATION REPORT (STAGE 6.9)

**Created Assets:**
- [docker-compose.yml](file:///c:/project/AI%20based%20Doctor-Appointment-booking/docker-compose.yml) (validated cleanly via `docker compose config --quiet`, exit code `0`)
- [backend/Dockerfile](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/Dockerfile) (`node:22-alpine`, non-root `node` user, `npm ci --omit=dev`, healthcheck on `/health/live`)
- [frontend/Dockerfile](file:///c:/project/AI%20based%20Doctor-Appointment-booking/frontend/Dockerfile) (multi-stage build -> `nginx:1.27-alpine`)
- [admin/Dockerfile](file:///c:/project/AI%20based%20Doctor-Appointment-booking/admin/Dockerfile) (multi-stage build -> `nginx:1.27-alpine`)
- [ai_service/Dockerfile](file:///c:/project/AI%20based%20Doctor-Appointment-booking/ai_service/Dockerfile) (`python:3.11-slim`, `HF_HUB_OFFLINE=1`, healthcheck on `/health/live`)
- [.dockerignore](file:///c:/project/AI%20based%20Doctor-Appointment-booking/.dockerignore)
- [backend/.env.example](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/.env.example), [ai_service/.env.example](file:///c:/project/AI%20based%20Doctor-Appointment-booking/ai_service/.env.example), [frontend/.env.example](file:///c:/project/AI%20based%20Doctor-Appointment-booking/frontend/.env.example), [admin/.env.example](file:///c:/project/AI%20based%20Doctor-Appointment-booking/admin/.env.example)

---

## 1. Architecture & Hybrid Windows GPU Design Decision
- **Core Stack (`mongodb`, `backend`, `frontend`, `admin`):** Containerized cleanly on shared bridge network `prescripto-net` with persistent Docker volumes (`mongodb_data`, `vault_data`, `backup_data`).
- **Local AI Service Execution Rationale:** On Windows 11 with an NVIDIA RTX 5070 and native CUDA `llama-server.exe` (`C:\AI_Runtime\llama-cpp\llama-server.exe`), running `ai_service/` natively in `conda activate ai` delivers direct WDDM CUDA access without WSL2 passthrough overhead. Accordingly:
  - `backend` connects to native `ai_service` over `http://host.docker.internal:8000` (`extra_hosts: ["host.docker.internal:host-gateway"]`).
  - An optional Compose profile `ai-container` is also provided for Linux/WSL2 NVIDIA Container Toolkit hosts.
  - Optional Prometheus (`prom/prometheus:v2.55.1`) and Grafana (`grafana/grafana:11.3.1`) observability containers sit under the `monitoring` Compose profile.

---

## 2. Security & Secret Hygiene
- `.env*` files, `node_modules`, `private_vault`, and `backups` are excluded via `.dockerignore` and `.gitignore`.
- No live secrets, passwords, API keys, or tokens exist inside Dockerfiles, `.env.example`, or `docker-compose.yml`.
- Non-root execution (`USER node`) enforced inside `backend/Dockerfile`.
