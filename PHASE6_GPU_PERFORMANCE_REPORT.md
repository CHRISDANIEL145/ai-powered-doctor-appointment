# PHASE 6 — RTX 5070 GPU PERFORMANCE REPORT (STAGE 6.6)

**Benchmark Harness:** `ai_service/benchmarks/run_gpu_benchmark.py` (executed directly against native local `llama-server.exe` + RTX 5070)  
**Zero Paid Cloud APIs / Zero Ollama:** Verified all models loaded exclusively from local disk (`C:\AI_Models\` & `C:\AI_Runtime\llama-cpp\`).

---

## 1. Verified Hardware & Runtime Environment

| Property | Measured Value |
|---|---|
| **GPU Model** | NVIDIA GeForce RTX 5070 |
| **Total GPU VRAM** | `12,227 MiB` |
| **Baseline Free VRAM (Idle)** | `11,678 MiB` (`266 MiB` baseline desktop display used) |
| **Driver / CUDA Version** | NVIDIA Driver `621.40` / CUDA UMD `13.5` |
| **Inference Binary** | `llama-server.exe` (`ggml-cuda.dll`, `cublas64_13.dll`, `cublasLt64_13.dll`, `cudart64_13.dll`) |
| **Primary LLM + Vision Model** | `Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf` (`4,683,072,032` bytes) + `mmproj-Qwen2.5-VL-7B-Instruct-Q8_0.gguf` (`853,119,712` bytes) |
| **Context & Offload Config** | `ctx_size = 4096`, `n_gpu_layers = 99`, `batch_size = 512`, `threads = 8`, `-np 1` |
| **RAG Embeddings (CPU-Isolated)** | `C:\AI_Models\bge-small-en-v1.5` (`384`-dim, `cpu`, **0 MiB GPU VRAM**) + `faiss-cpu 1.16.0` |
| **OCR Engine (CPU-Isolated)** | `rapidocr-onnxruntime 1.4.4` + PyMuPDF (`fitz`) |

---

## 2. Cold Model Loading & Steady Memory Footprint

| Metric | Measured Result |
|---|---|
| `llama-server.exe` Cold Start + CUDA Weight Load Time | **`4.599 s`** (`pid: 20052`) |
| CPU FAISS + `bge-small-en-v1.5` Vector Corpus Init | **`8.254 s`** (`0 MiB` GPU VRAM used) |
| Post-Load RTX 5070 VRAM Usage | **`6,351 MiB`** used / **`5,593 MiB`** free (`51.9%` of 12,227 MiB) |
| Peak VRAM Under Multimodal / OCR+VLM Load | **`6,481 MiB`** (`53.0%` of 12,227 MiB) — ~`5.46 GiB` headroom below `10,500 MiB` hard ceiling |
| Baseline Host System RAM -> Peak Benchmark RAM | `16,061.5 MiB` -> **`22,074.8 MiB`** (AI worker RSS: `1,048.1 MiB`) |

---

## 3. RTX 5070 Optimization Controls Verified
- **Single-Model Residency & Mutual Exclusion:** Fixed `RuntimeClient.chat_stream` (`ai_service/inference/runtime_client.py`) so SSE streaming now acquires `InferenceQueue.acquire_stream_slot()` sharing `_gpu_semaphore` (`max_concurrent_gpu=1`) with `chat`, `chat_structured`, and `analyze_image`. Streaming and vision requests can no longer collide unguarded on `llama-server -np 1`.
- **Offline Local Embedding Fast-Path (`ai_service/rag/embeddings.py`):** Prefers cached local directory `C:\AI_Models\bge-small-en-v1.5` immediately before network Hub attempts.
- **VRAM Admission Guard (`ai_service/inference/gpu_monitor.py`):** Rejects new GPU work above `10,500 MiB` (`ai_vram_hard_ceiling_mb`) and triggers `recover_from_oom()` (`gc.collect()`, `torch.cuda.empty_cache()`, child server restart) on CUDA OOM.
- **Bounded Queue Depth (`max_depth = 24`) & Timeouts (`60s`):** Fails fast with `QueueCapacityError` / `QueueTimeoutError`, enabling `ai_service/main.py` to degrade gracefully to deterministic RAG citations without stalling clinic appointments.
