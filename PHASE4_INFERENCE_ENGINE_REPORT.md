# PHASE 4 — LOCAL INFERENCE ENGINE REPORT

**Primary Runtime:** `llama.cpp` (`llama-server.exe` `1.1.0-dev`, release `b12904`, commit `b7a59f3f5`, Windows x64 CUDA 13.5 prebuilt binary + `cudart`)  
**Fallback Runtime:** Hugging Face `transformers (5.15.0)` + `torch (2.11.0+cu128)` (`CUDA available: True`, compute capability `12.0` Blackwell `sm_120`)  
**Prohibited Runtimes Removed:** Zero Ollama, zero vLLM, zero paid external APIs.

---

## 1. Runtime Selection Rationale

1. **Tooling & Blackwell `sm_120` Constraints:** On the target Windows 11 host, C++ build toolchains (`cmake`, `cl`, `nvcc`) are absent, ruling out compiling `llama-cpp-python` or `ExLlamaV3` CUDA kernels from source.
2. **Prebuilt Official CUDA 13.5 Binary (`llama.cpp b12904`):** Detected `CUDA0: NVIDIA GeForce RTX 5070 (12199 MiB, 11035 MiB free)` immediately via `llama-server.exe --list-devices` without compiler toolchains.
3. **Multimodal Projector (`mmproj`) + JSON Schema Support:** `llama-server` exposes OpenAI-compatible localhost `/v1/chat/completions` supporting text, `response_format: {"type": "json_object"}` structured JSON output, and vision-language `image_url` data URIs on a single loaded process (`-np 1 --jinja`).
4. **Comparison With Evaluated Alternatives:**

| Runtime Candidate | Windows Blackwell (`sm_120`) Status | Vision (`mmproj`) | Build Overhead | Role in Architecture |
|---|---|---|---|---|
| **`llama.cpp` (`b12904` CUDA 13.5 `llama-server`)** | Native `CUDA0` verified (`120.9–121.5 tok/s`) | Yes (`mmproj-Q8_0.gguf`) | Prebuilt ZIP (zero compile) | **Primary Production Runtime** |
| **Hugging Face `transformers` (`2.11.0+cu128`)** | Native PyTorch CUDA `sm_120` verified | Separate VLM class needed | Pure Python wheel | **Secondary Fallback Provider** |
| **`ExLlamaV3 + TabbyAPI`** | Experimental rolling-release `sm_120` | Text-first / separate | Requires CUDA compile / EXL3 weights | Evaluated & deferred |
| **Ollama / vLLM / Paid APIs** | Prohibited | Prohibited | Prohibited | **Completely Removed & Blocked** |

---

## 2. Architecture & Fault Tolerance Built

- **`ai_service/models/providers/`:**
  - `base_provider.py`: Abstract `BaseLLMProvider` contract (`chat`, `chat_structured`, `analyze_image`, `health`, `model_info`, `unload`, `close`).
  - `llamacpp_provider.py`: Asynchronous `httpx` client calling only `127.0.0.1:<port>/v1/chat/completions`, tracking `prompt_tokens`, `completion_tokens`, `tokens_per_sec`, latency, and resilient JSON extraction.
  - `transformers_provider.py`: Local Hugging Face PyTorch provider with lazy single-GPU load and explicit `unload()` + `torch.cuda.empty_cache()`.
  - `provider_factory.py`: Strictly permits `{"llamacpp", "transformers"}` and raises `ValueError` for `"ollama"`, `"vllm"`, `"openai"`, or any prohibited external provider.
- **`ai_service/inference/`:**
  - `lifecycle.py`: Auto-starts `llama-server.exe` on localhost port `18080` (`-c 4096 -ngl 99 -t 8 -b 512 -np 1 --jinja --mmproj ...`), monitors `/health`, supports restart on crash/OOM, and terminates owned child processes cleanly on FastAPI shutdown.
  - `inference_queue.py`: `asyncio.PriorityQueue` prioritizing `APPOINTMENT (1) > CHAT (2) > DOCUMENT (3) > INDEXING (4)`, bounded depth (`AI_MAX_QUEUE_DEPTH=24`), `max_concurrent_gpu=1` residency lock, task cancellation (`cancel(request_id)`), timeout enforcement (`QueueTimeoutError`), and OOM callback trigger (`recover_from_oom()`).
  - `runtime_client.py`: Central gateway enforcing `GPUMonitor.can_admit()` pre-flight admission and graceful fallback execution.

---

## 3. Port Conflict Discovery & Hardening

Initial localhost validation detected existing unrelated processes listening on `127.0.0.1:8000` (PID `25340`) and `127.0.0.1:8080` (PID `32420`). Configuring default `LLAMACPP_PORT=18080` and documenting `ai_service` alternative binding (`--port 8001` when `8000` is occupied) eliminated port collisions during startup.
