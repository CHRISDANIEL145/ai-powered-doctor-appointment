# PHASE 4 — LOCAL AI INFRASTRUCTURE ARCHITECTURE

**Project:** AI-Powered Doctor Appointment Booking System (Prescripto)  
**Environment:** Windows 11 · AMD Ryzen 7 7800X3D · NVIDIA GeForce RTX 5070 (12,227 MiB VRAM) · 32 GB DDR5 RAM · Conda `ai` (Python 3.11.3)  
**Status:** Local-Only Execution (Zero Ollama · Zero vLLM · Zero Paid Cloud AI APIs)

---

## 1. Architectural Principles

Phase 4 replaces the legacy Ollama coupling in `ai_service/` with a privacy-preserving, locally hosted AI infrastructure while keeping the existing Node.js/Express API (`backend/`), MongoDB/Mongoose persistence, and React applications (`frontend/`, `admin/`) intact:

1. **Strict Local Execution:** All text generation, structured clinical JSON synthesis, vision-language image inspection, CPU dense retrieval, and OCR execute on localhost hardware (`127.0.0.1`).
2. **VRAM Isolation & Single-Model Residency:** Only one GPU LLM/VLM occupies the 12 GB RTX 5070 at a time, enforced by `InferenceQueue` (`max_concurrent_gpu=1`), `GPUMonitor` (`AI_VRAM_HARD_CEILING_MB=10500`, `AI_VRAM_RESERVE_MB=1500`), and `ModelManager`.
3. **CPU Offloading for Retrieval & OCR:** Sentence embeddings (`BAAI/bge-small-en-v1.5` / `all-MiniLM-L6-v2` on `cpu`), `faiss-cpu` (`IndexFlatIP`), and `rapidocr-onnxruntime` execute entirely on host CPU and 32 GB DDR5 RAM, consuming **0 MB GPU VRAM**.
4. **Canonical Specialty Alignment:** Triage routing across `GraphRAG`, `DoctorMatcher`, `SymptomAnalyzer`, `ReportScanner`, and `/api/chat` normalizes all recommendations strictly to the 6 specialties stored in MongoDB:
   - `General physician`
   - `Gynecologist`
   - `Dermatologist`
   - `Pediatricians`
   - `Neurologist`
   - `Gastroenterologist`
5. **Phase 2 & Phase 3 Preservation:** Node.js still enforces JWT role authorization, consent gates (`checkRequiredConsents`), PII minimization, `X-Internal-Service-Token` validation, encrypted vault document storage, and audit logging.

---

## 2. System Topology

```text
+-----------------------+        JWT + Consent + Upload       +----------------------------------+
| React Patient UI      | ----------------------------------> | Node.js / Express Backend :4000  |
| AIAssistant.jsx       | <---------------------------------- | aiController.js (proxy + audit)  |
+-----------------------+                                     +-----------------+----------------+
                                                                                |
                                                X-Internal-Service-Token        |
                                                X-Correlation-Id                v
                                                              +----------------------------------+
                                                              | Python FastAPI AI Service :8000  |
                                                              | main.py (verify_internal_service)|
                                                              +---+-------------+-------------+--+
                                                                  |             |             |
               +--------------------------------------------------+             |             +------------------------------+
               |                                                                |                                            |
               v                                                                v                                            v
+------------------------------+                                 +------------------------------+             +------------------------------+
| ClinicalSafetyGuard          |                                 | Retrieval & Document Intel.  |             | Inference Gateway            |
| services/safety_guard.py     |                                 | (CPU Only - 0 MB VRAM)       |             | inference/runtime_client.py  |
| - Pre-LLM red-flag triage    |                                 | - FaissVectorStore (faiss-cpu)|             | - PriorityQueue (1 GPU slot) |
| - Prompt-injection defense   |                                 | - EmbeddingEngine (CPU)      |             | - GPUMonitor (nvidia-smi)    |
| - No-diagnosis / no-Rx guard |                                 | - GraphRAG (NetworkX / Neo4j)|             | - LlamaCppProvider (:8080)   |
+------------------------------+                                 | - PDFParser (PyMuPDF)        |             | - TransformersProvider (fb)  |
                                                                 | - OCREngine (RapidOCR ONNX)  |             | - LlamaServerLifecycle       |
                                                                 +------------------------------+             +------------------------------+
                                                                                                                             |
                                                                                                                             v
                                                                                                              +------------------------------+
                                                                                                              | C:\AI_Runtime\llama-cpp      |
                                                                                                              | llama-server.exe (CUDA 13.5) |
                                                                                                              | C:\AI_Models\...GGUF + mmproj|
                                                                                                              +------------------------------+
```

---

## 3. Module Inventory

| Subsystem | Files | Core Responsibilities |
|---|---|---|
| **Configuration** | `ai_service/config.py`, `ai_service/.env.example`, `.gitignore` | Local model paths (`AI_MODELS_DIR`), `llama.cpp` runtime flags, GPU VRAM ceilings, FAISS/KB paths, zero Ollama config |
| **Provider Layer** | `ai_service/models/providers/{base_provider,llamacpp_provider,transformers_provider,provider_factory}.py` | Uniform async `chat`, `chat_structured`, `analyze_image`, `health`, `model_info`; blocks Ollama/vLLM/cloud providers |
| **Inference Engine** | `ai_service/inference/{runtime_client,inference_queue,gpu_monitor,lifecycle}.py`, `ai_service/models/model_manager.py` | Priority queuing (`APPOINTMENT > CHAT > DOCUMENT > INDEXING`), timeouts, task cancellation, OOM recovery, child process health |
| **Medical RAG** | `ai_service/rag/{embeddings,vector_store,reranker,retrieval,ingestion,graph_rag,vector_rag,eval_rag}.py`, `ai_service/data/knowledge_base/medical_corpus.json` | Persistent CPU FAISS `IndexFlatIP` + SHA256 integrity manifest, hybrid dense+lexical+trust reranker, sanitized excerpts, NetworkX clinical ontology + optional Neo4j |
| **Document Intelligence** | `ai_service/document_intelligence/{pdf_parser,ocr_engine,image_processor,document_classifier,report_extractor}.py` | Native PDF text/table extraction via PyMuPDF, selective scanned-page rasterization, RapidOCR ONNX CPU OCR, deterministic lab marker & BP extraction |
| **Multimodal AI** | `ai_service/multimodal/{vision_provider,image_analyzer}.py` | Bounded image preprocessing + OCR + local VLM (`llama-server` mmproj) image+text Q&A |
| **Clinical Safety & Services** | `ai_service/services/{safety_guard,symptom_analyzer,report_scanner,doctor_matcher,web_search}.py` | Pre-LLM emergency escalation, injection filtering, non-diagnostic / non-prescribing checks, async-safe DuckDuckGo fallback, bug-fixed `DoctorMatcher` |

---

## 4. Storage & Git Hygiene

- Weights reside externally in `C:\AI_Models\` and runtime binaries in `C:\AI_Runtime\llama-cpp\` (outside Git tracking).
- `.gitignore` explicitly excludes `*.gguf`, `*.safetensors`, `*.onnx`, `models_cache/`, `ai_service/.env`, and generated binary/JSON FAISS indexes under `ai_service/data/vector_indexes/` and `ai_service/data/chroma_db/`.
