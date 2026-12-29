# PHASE 6 — LOCAL DEPLOYMENT & OPERATIONS GUIDE (STAGE 6.9)

**Deployment Target:** Local Windows 11 workstation (2027 public hosting deferred; zero VPS or cloud AI dependencies required).

---

## 1. Prerequisites
- **Node.js:** `v20+` / `v22+` (`npm` for `backend/`, `frontend/`, `admin/`)
- **Conda Environment:** Miniconda/Anaconda environment `ai` (Python `3.11.3`, `fastapi`, `uvicorn`, `faiss-cpu`, `rapidocr-onnxruntime`, `prometheus_client`)
- **Local GPU Runtime (RTX 5070):** NVIDIA Driver `621.40+`, CUDA UMD `13.5`, `C:\AI_Runtime\llama-cpp\llama-server.exe`
- **Local Models (`C:\AI_Models\`):**
  - `qwen2.5-vl-7b-instruct\Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf`
  - `qwen2.5-vl-7b-instruct\mmproj-Qwen2.5-VL-7B-Instruct-Q8_0.gguf`
  - `bge-small-en-v1.5\`
- **Database:** Local MongoDB (`127.0.0.1:27017`) or Docker `mongo:8.0` container.

---

## 2. Option A — Recommended Hybrid Local Execution (Windows 11 + Native RTX 5070)

### Step 1: Configure `.env` Files from Templates
Copy each `.env.example` template to `.env` inside `backend/`, `ai_service/`, `frontend/`, and `admin/`, generating strong local random secrets for `JWT_SECRET`, `INTERNAL_AI_SERVICE_TOKEN`, `DOCUMENT_ENCRYPTION_KEY` (64 hex chars), and `BACKUP_ENCRYPTION_KEY`.

### Step 2: Start Local AI Service (`conda activate ai`)
```powershell
conda activate ai
cd ai_service
uvicorn main:app --host 127.0.0.1 --port 8000
```
- Startup automatically launches `llama-server.exe` on `127.0.0.1:18080`, initializes CPU FAISS RAG, and exposes `/health/live`, `/health/ready`, and `/metrics`.

### Step 3: Start MongoDB & Express Backend
```powershell
cd backend
npm start
```
- Exposes REST API on `http://localhost:4000`, `/health/ready`, and `/metrics`.

### Step 4: Start Patient & Admin/Doctor React Portals
```powershell
cd frontend; npm run dev   # http://localhost:5173
cd admin; npm run dev      # http://localhost:5174
```

---

## 3. Option B — Containerized Core Stack + Optional Monitoring Profile
```powershell
docker compose config --quiet
docker compose up -d mongodb backend frontend admin
# Optional monitoring stack (Prometheus :9090 + Grafana :3001):
docker compose --profile monitoring up -d prometheus grafana
```
- When `ai_service` runs natively on Windows GPU host `:8000`, `backend` container reaches it via `host.docker.internal:8000`.
- Appointment booking remains `200/201` functional even when `ai_service` is stopped (`/health/ready` reports `coreAppointmentsOperational: true`).
