# PHASE 4 — GPU & RESOURCE GOVERNANCE REPORT

**Target GPU:** NVIDIA GeForce RTX 5070 (`12,227 MiB` total VRAM, CUDA Driver `621.40` / UMD `13.5`)  
**Target Host Memory:** `31,861 MiB` (32 GB DDR5) · **CPU:** AMD Ryzen 7 7800X3D

---

## 1. Memory Budget & Single-Model Residency Design

To guarantee stable local execution alongside Windows 11 desktop composition, MongoDB, Node.js, and Vite dev servers:

- **Hard VRAM Ceiling:** `AI_VRAM_HARD_CEILING_MB = 10500` MiB (~85.9% of 12,227 MiB).
- **Display & Transient Reserve:** `AI_VRAM_RESERVE_MB = 1500` MiB.
- **Single-Model Residency (`AI_SINGLE_MODEL_RESIDENCY = true`):** `InferenceQueue` fixes `max_concurrent_gpu = 1`, serializing concurrent requests across GPU-bound slots (`llama-server -np 1`) and prioritizing interactive appointment triage (`Priority.APPOINTMENT = 1`) ahead of chat (`2`), document synthesis (`3`), and indexing (`4`).
- **CPU Offload Separation:** `EmbeddingEngine`, `FaissVectorStore` (`faiss-cpu`), `GraphRAG` (`networkx`), `PDFParser` (`PyMuPDF`), and `OCREngine` (`rapidocr-onnxruntime`) run solely on host CPU + DDR5 RAM (`0 MiB` VRAM).

---

## 2. Observed Telemetry Across Workloads

| State | VRAM Used (`MiB`) | VRAM Free (`MiB`) | Within `10,500 MiB` Budget | Host RAM Used |
|---|---:|---:|---|---|
| Desktop Idle Baseline | `259` | `11,685` | Yes | `51.4%` (`15,469 MiB` free) |
| `Qwen2.5-VL-7B-Q4_K_M` + `mmproj-Q8_0` Loaded (`-c 4096`) | `6,344` | `5,600` | Yes | `65.9%` (`10,876 MiB` free) |
| Post Text Generation | `6,346` | `5,598` | Yes | — |
| Peak Multimodal Image VLM Generation | **`6,464`** | **`5,480`** | **Yes (`4,036 MiB` margin)** | GPU Temp `75°C` |

---

## 3. Guardrails & Recovery Mechanisms Verified

1. **Admission Control:** `GPUMonitor.can_admit()` polls `nvidia-smi` (with `torch.cuda.mem_get_info()` fallback) and denies heavy GPU dispatch cleanly if external desktop workloads push VRAM above `10,500 MiB`.
2. **Bounded Queue & Timeouts:** Queue rejects overload past `AI_MAX_QUEUE_DEPTH = 24` (`QueueCapacityError`) and cancels runaway tasks at `AI_REQUEST_TIMEOUT_SEC = 60` (`QueueTimeoutError`). Verified in `tests/test_inference.py::test_priority_queue_ordering_and_timeout`.
3. **OOM Recovery:** On CUDA OOM detection (`OutOfMemoryError`, `"out of memory"`, `"cudamalloc"`), `InferenceQueue` invokes `RuntimeClient.recover_from_oom()` to unload any Transformers fallback weights, trigger `gc.collect()` + `torch.cuda.empty_cache()`, and restart owned `llama-server.exe`. Verified in `tests/test_inference.py::test_queue_oom_recovery_callback_and_capacity`.
