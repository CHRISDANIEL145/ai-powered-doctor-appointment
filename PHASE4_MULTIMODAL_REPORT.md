# PHASE 4 — MULTIMODAL AI REPORT

**Components:** `ai_service/multimodal/{vision_provider,image_analyzer}.py`, `/api/multimodal/analyze`, `/api/report/scan`  
**Local Vision Weights:** `Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf` + `mmproj-Qwen2.5-VL-7B-Instruct-Q8_0.gguf` via `llama-server`

---

## 1. Multimodal Pipeline Architecture

Uploaded images (`.jpg`, `.jpeg`, `.png`, `.webp`, up to `10 MB`) flow through two complementary local stages:

1. **Deterministic CPU Vision & OCR (`ImageProcessor` + `OCREngine`):**
   - Validates image integrity (`Image.verify()`), normalizes EXIF orientation (`exif_transpose`), caps OCR dimensions at `1600 px` with CLAHE contrast enhancement, and caps VLM vision inputs at `1024 px` JPEG (`quality=88`) to keep KV cache predictable.
   - Runs `rapidocr-onnxruntime` on CPU (measured `0.957–0.974` confidence, `0 MB` GPU VRAM) and `ReportExtractor` to capture numeric lab markers deterministically.
2. **Local Vision-Language Model Inspection (`VisionProvider` -> `LlamaCppProvider.analyze_image`):**
   - Submits the normalized JPEG data URI + OCR excerpt (if legible) + patient question cleanly to localhost `llama-server` `/v1/chat/completions`.
   - Enforces a conservative system prompt prohibiting definitive skin/imaging diagnosis or medication prescribing.
   - Outputs pass through `ClinicalSafetyGuard.guard_output()` before returning to callers.

---

## 2. Empirical Observation: Why Hybrid Deterministic Extraction + VLM Matters

During live RTX 5070 benchmarking (`tests/benchmark_local.py`), when given a raw synthetic lab JPEG (`Hemoglobin: 10.6 g/dL Ref: 12.0 - 16.0`, `Fasting Glucose: 138 mg/dL Ref: 70 - 99`) *without* deterministic marker extraction, `Qwen2.5-VL-7B` fluently read the digits (`10.6 g/dL`, `138 mg/dL`) in `1,366.67 ms` (`121.51 tok/s`) but mislabeled both abnormal values as "within reference range" in free-form prose.

Our `/api/report/scan` and `ImageAnalyzer` pipeline mitigates this model failure mode directly by executing **RapidOCR + deterministic numeric range comparison (`ReportExtractor`) first**, injecting verified out-of-range flags into structured `findings` and `abnormalities`, and treating VLM prose as non-diagnostic visual/patient-communication assistance alongside `MEDICAL_DISCLAIMER`.
