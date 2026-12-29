# PHASE 6 — AI INFERENCE BENCHMARK REPORT (STAGE 6.6)

**Source Telemetry File:** [ai_service/benchmarks/gpu_benchmark_results.json](file:///c:/project/AI%20based%20Doctor-Appointment-booking/ai_service/benchmarks/gpu_benchmark_results.json)  
**Hardware:** NVIDIA GeForce RTX 5070 (`12,227 MiB` VRAM), Ryzen 7 7800X3D, local `llama-server.exe` (`Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf` + `mmproj-Q8_0.gguf`).

---

## 1. Independent Workload Benchmark Results (100% Genuine Measured Data)

| # | Workload | First-Token Latency (TTFT) | Total Latency | Token Speed | Peak VRAM | Peak GPU Util | System RAM Used | Result |
|---|---|---:|---:|---:|---:|---:|---:|---|
| 1 | **General LLM Chat** (SSE stream + non-stream check) | **`139.7 ms`** | **`630.7 ms`** (stream) / `914.9 ms` (`105` tok) | **`122.32 tok/s`** | `6,353 MiB` | `90%` | `21,613.5 MiB` | Passed |
| 2 | **Medical RAG** (`bge-small-en-v1.5` FAISS `43.4 ms` retrieval + LLM) | N/A (sync) | **`422.4 ms`** | **`117.08 tok/s`** | `6,353 MiB` | `96%` | `21,753.2 MiB` | Passed |
| 3 | **Medical Document Summarization** (Synthetic PDF, `pymupdf-native`, 3 findings) | N/A (sync) | **`1,830.2 ms`** | Structured JSON | `6,365 MiB` | `96%` | `21,776.3 MiB` | Passed |
| 4 | **OCR-Assisted Document Processing** (Synthetic image, `rapidocr-onnxruntime`, `0.978` conf) | N/A (sync) | **`3,764.5 ms`** | Structured JSON (`324` chars) | `6,481 MiB` | `96%` | `22,022.7 MiB` | Passed |
| 5 | **Multimodal Image Understanding** (Synthetic image + `mmproj-Q8_0` VLM + OCR) | N/A (sync) | **`1,719.2 ms`** (`1,208.88 ms` VLM) | Vision-Language | `6,481 MiB` | `96%` | `22,006.1 MiB` | Passed |
| 6 | **Concurrent AI Requests (`N = 6` queued tasks via `InferenceQueue`)** | Serialized GPU queue | **`1,149.4 ms` avg** / **`1,771.7 ms` P95** (`2,250.0 ms` wall) | **`121.06 tok/s` avg** | `6,481 MiB` | `96%` | `22,074.8 MiB` | **6/6 Passed (`0` failed)** |

---

## 2. Concurrency & Queue Wait Metrics (Workload #6, `N = 6` Simultaneous Submissions)
- **Successful Requests:** `6 / 6` (`0` failed, `0` timeouts)
- **Peak Queue Depth Recorded:** `6`
- **Estimated Average Queue Wait Time:** **`774.4 ms`** (reflecting deterministic FIFO/priority serialization across `max_concurrent_gpu = 1`)
- **CPU Utilization During Concurrency Burst:** **`26.6%`**
- **Python FastAPI Worker RSS Memory:** `1,048.1 MiB`

---

## 3. Sustainable Local GPU Throughput Conclusion
- At ~`630–915 ms` per typical clinical chat turn (`~120 tok/s`) and `~1.7–3.8 s` per multimodal/OCR report scan, a **single RTX 5070** sustains approximately **`1.0–1.5` chat turns/sec** (`~60–90` queued interactive turns/min) or **`0.3–0.6` heavy multimodal/OCR scans/sec**.
- With `ai_max_queue_depth = 24` and `ai_request_timeout_sec = 60`, burst queues up to `~20` concurrent patient AI requests can drain in ~`15–20 s` without VRAM overflow (`6,481 MiB` peak vs `12,227 MiB` total). Beyond queue depth `24`, FastAPI immediately rejects excess requests cleanly so Express returns retryable `503` while non-AI clinic booking remains unaffected.
