# PHASE 4 — MODEL BENCHMARK REPORT

All measurements below were captured directly on the target workstation:  
**CPU:** AMD Ryzen 7 7800X3D · **GPU:** NVIDIA GeForce RTX 5070 (12,227 MiB VRAM) · **RAM:** 32 GB DDR5 (31,861 MiB detected) · **OS:** Windows 11.

---

## 1. Selected Primary Multimodal Model

- **Model:** `ggml-org/Qwen2.5-VL-7B-Instruct-GGUF` (`Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf`, `4,466.1 MB` / `4,683,072,032 bytes`, Apache-2.0)
- **Vision Projector:** `mmproj-Qwen2.5-VL-7B-Instruct-Q8_0.gguf` (`813.6 MB` / `853,119,712 bytes`)
- **Context / Offload Config:** `-c 4096 -ngl 99 -t 8 -b 512 -np 1 --jinja`

### Alternatives Considered
- `Qwen2.5-VL-3B-Instruct-Q4_K_M` (`1,840.5 MB` + `805.6 MB` mmproj) and `gemma-3-4b-it-Q4_K_M` (`2,374.5 MB` + `811.8 MB` mmproj): lighter footprint (~3.2 GB), evaluated during selection, not needed as primary because `Qwen2.5-VL-7B-Q4_K_M` achieved 120+ tok/s decode with **5,480 MiB free VRAM headroom** on the RTX 5070.

---

## 2. Live RTX 5070 Benchmarks (`tests/benchmark_local.py`)

| Benchmark Workload | Measured Value | Notes |
|---|---|---|
| Cold server launch + model & `mmproj` load (`5.28 GB`) | **`5.16 s`** | Owned `llama-server.exe` PID `24880` ready on `127.0.0.1:18080` |
| Idle baseline VRAM (`nvidia-smi`) | **`259 MiB`** used / `11,685 MiB` free | Windows desktop baseline |
| Loaded steady VRAM (`Qwen2.5-VL-7B-Q4_K_M + mmproj-Q8_0`) | **`6,344 MiB`** used / `5,600 MiB` free | `6,085 MiB` incremental delta (`+0.9%` RAM to `65.9%`) |
| Peak VRAM during Multimodal Image Inference | **`6,464 MiB`** used / `5,480 MiB` free | Safe `4,036 MiB` below `10,500 MiB` hard ceiling; GPU `75°C` |
| Clinical Chat Prompt Eval (`70` tokens) | **`43.63 ms`** (**`1,604.5 tok/s`**) | Prompt processing / TTFT baseline |
| Clinical Chat Decode (`63` tokens) | **`512.81 ms`** (**`120.90 tok/s`**, `8.27 ms/tok`) | Total 1-turn response latency: **`559.01 ms`** |
| Structured JSON Generation (`response_format`) | **`649.34 ms`** (**`121.52 tok/s`**) | Valid JSON output (`specialty`, `urgency`, `questions`) |
| Multimodal Image + Text VLM Inference (`332` prompt -> `140` completion tokens) | **`1,366.67 ms`** (**`121.51 tok/s`** decode) | Native image understanding alongside RapidOCR text |

---

## 3. CPU Embedding Model Benchmark (`rag/eval_rag.py`)

Evaluated strictly on host CPU (`0 MB GPU VRAM`) over the 15-query clinical evaluation suite (`EVAL_CASES`, `16` curated corpus chunks):

| Embedding Model | Dim | Load Time (s) | Index Build (s) | Mean Query Latency (ms) | Recall@1 | Recall@3 | Recall@5 | MRR | Selection Status |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| **`sentence-transformers/all-MiniLM-L6-v2`** | 384 | `8.163` (cold) | `0.190` | **`5.32 ms`** | `0.9333` | `0.9333` | `0.9333` | `0.9333` | **Primary Default** (2.56x faster query) |
| **`C:\AI_Models\bge-small-en-v1.5`** | 384 | `0.115` (warm) | `0.305` | `13.64 ms` | `0.9333` | `0.9333` | `0.9333` | `0.9333` | Verified Secondary Fallback |
