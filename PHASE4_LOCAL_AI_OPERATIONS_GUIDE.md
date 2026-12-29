# PHASE 4 — LOCAL AI OPERATIONS GUIDE

## 1. Prerequisites & Environment

- **OS:** Windows 11
- **Hardware Target:** NVIDIA RTX 5070 (12 GB VRAM) · AMD Ryzen 7 7800X3D · 32 GB DDR5 RAM
- **Python Environment:** Conda `ai` (Python 3.11.3, PyTorch 2.11.0+cu128, `faiss-cpu`, `rapidocr-onnxruntime`, `sentence-transformers`, `transformers`)
- **Local Runtime Binaries:** `C:\AI_Runtime\llama-cpp\llama-server.exe` (`ggml-org/llama.cpp` CUDA 13.5 Windows build)
- **Local Model Weights Directory (`AI_MODELS_DIR`):** `C:\AI_Models\` (excluded from Git)

Configure `ai_service/.env` from `ai_service/.env.example`:
```ini
AI_PROVIDER=llamacpp
AI_FALLBACK_PROVIDER=transformers
AI_MODELS_DIR=C:\AI_Models
LLAMACPP_BIN_DIR=C:\AI_Runtime\llama-cpp
LLAMACPP_HOST=127.0.0.1
LLAMACPP_PORT=18080
LLAMACPP_MODEL_PATH=C:\AI_Models\qwen2.5-vl-7b-instruct\Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf
LLAMACPP_MMPROJ_PATH=C:\AI_Models\qwen2.5-vl-7b-instruct\mmproj-Qwen2.5-VL-7B-Instruct-Q8_0.gguf
AI_VRAM_HARD_CEILING_MB=10500
AI_VRAM_RESERVE_MB=1500
EMBEDDING_MODEL_NAME=sentence-transformers/all-MiniLM-L6-v2
EMBEDDING_DEVICE=cpu
```

---

## 2. Starting & Stopping Services

### A. Automatic Lifecycle (Recommended)
When `LLAMACPP_AUTO_START=true`, starting the FastAPI AI service automatically launches `llama-server.exe` on `127.0.0.1:8080`, waits for `/health`, and shuts it down cleanly on exit:

```powershell
conda activate ai
cd "c:\project\AI based Doctor-Appointment-booking\ai_service"
uvicorn main:app --host 127.0.0.1 --port 8001
```
*(Note: If port `8000` is occupied on the host by another service, bind `ai_service` to `8001` and set `AI_SERVICE_URL=http://127.0.0.1:8001` in `backend/.env`.)*

### B. Manual `llama-server` Launch (Diagnostics / Standalone Benchmark)
```powershell
& "C:\AI_Runtime\llama-cpp\llama-server.exe" `
  -m "C:\AI_Models\qwen2.5-vl-7b-instruct\Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf" `
  --mmproj "C:\AI_Models\qwen2.5-vl-7b-instruct\mmproj-Qwen2.5-VL-7B-Instruct-Q8_0.gguf" `
  --host 127.0.0.1 --port 8080 -c 4096 -ngl 99 -t 8 -np 1 --jinja
```

### C. Node Backend + React Frontends
```powershell
cd "c:\project\AI based Doctor-Appointment-booking\backend" ; npm run server
cd "c:\project\AI based Doctor-Appointment-booking\frontend" ; npm run dev
cd "c:\project\AI based Doctor-Appointment-booking\admin" ; npm run dev
```

---

## 3. Health Checks, Index Rebuild & Troubleshooting

- **Service & GPU Telemetry:** `GET http://127.0.0.1:<port>/health` returns `inference_runtime` (`primary_provider`, `queue`, `gpu` VRAM/RAM snapshot, `lifecycle` PID) alongside `vector_rag` and `graph_rag` stats.
- **Knowledge Base & FAISS Recovery:** If `medical_rag.faiss` or `medical_records.json` is deleted or fails its `manifest.json` SHA256 checksum on read, `FaissVectorStore` automatically clears the corrupt index and rebuilds from `ai_service/data/knowledge_base/medical_corpus.json`.
- **OOM / VRAM Pressure Recovery:** If another desktop GPU workload pushes `vram_used_mb > 10500`, `GPUMonitor.can_admit()` rejects new heavy GPU queue jobs cleanly rather than crashing Windows display composition, and `RuntimeClient.recover_from_oom()` unloads fallback PyTorch models / restarts `llama-server.exe`.
- **Offline Fallback Provider:** Setting `AI_PROVIDER=transformers` runs Hugging Face PyTorch weights cleanly if `llama-server.exe` is disabled; if both GPU runtimes are off during maintenance, safety screening, RapidOCR, FAISS retrieval, and deterministic triage continue serving safe non-diagnostic responses.
