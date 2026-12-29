# PHASE 4 — CHANGELOG

All changes preserve Phase 2 & Phase 3 backend authentication, RBAC, patient consent checks, encrypted document vault, and audit logging.

## Added Modules
- `ai_service/models/providers/__init__.py`
- `ai_service/models/providers/base_provider.py`
- `ai_service/models/providers/llamacpp_provider.py`
- `ai_service/models/providers/transformers_provider.py`
- `ai_service/models/providers/provider_factory.py`
- `ai_service/models/model_manager.py`
- `ai_service/inference/__init__.py`
- `ai_service/inference/gpu_monitor.py`
- `ai_service/inference/lifecycle.py`
- `ai_service/inference/inference_queue.py`
- `ai_service/inference/runtime_client.py`
- `ai_service/rag/embeddings.py`
- `ai_service/rag/vector_store.py`
- `ai_service/rag/reranker.py`
- `ai_service/rag/retrieval.py`
- `ai_service/rag/ingestion.py`
- `ai_service/rag/eval_rag.py`
- `ai_service/data/knowledge_base/medical_corpus.json`
- `ai_service/document_intelligence/__init__.py`
- `ai_service/document_intelligence/image_processor.py`
- `ai_service/document_intelligence/ocr_engine.py`
- `ai_service/document_intelligence/pdf_parser.py`
- `ai_service/document_intelligence/document_classifier.py`
- `ai_service/document_intelligence/report_extractor.py`
- `ai_service/multimodal/__init__.py`
- `ai_service/multimodal/vision_provider.py`
- `ai_service/multimodal/image_analyzer.py`
- `ai_service/services/safety_guard.py`
- `ai_service/.env.example`
- `ai_service/tests/{test_inference,test_rag,test_documents,test_multimodal,test_safety}.py`

## Modified Files
- `ai_service/config.py`: Replaced Ollama settings with local `llama.cpp`, `Transformers` fallback, GPU ceiling/reserve governance, CPU FAISS/embedding settings, RapidOCR configuration, and Pydantic V2 `ConfigDict`.
- `ai_service/requirements.txt`: Updated dependencies (`faiss-cpu`, `transformers`, `accelerate`, `rapidocr-onnxruntime`, `onnxruntime`, `pyclipper`, `networkx`, `psutil`).
- `ai_service/models/__init__.py`: Removed deprecated `llama_client` export.
- `ai_service/rag/vector_rag.py`: Replaced brute-force JSON linear scan with persistent CPU FAISS + HybridReranker + corpus auto-ingestion/rebuild facade.
- `ai_service/rag/graph_rag.py`: Built deterministic NetworkX clinical ontology strictly mapped to Prescripto's 6 DB specialties; gated Neo4j connection behind `NEO4J_ENABLED`.
- `ai_service/services/symptom_analyzer.py`: Integrated `ClinicalSafetyGuard`, fixed async bugs (`vector_rag`, `graph_rag`), aligned canonical specialties, switched inference to `RuntimeClient`.
- `ai_service/services/report_scanner.py`: Integrated PyMuPDF, RapidOCR ONNX, deterministic biomarker extraction, multimodal VLM visual inspection, `RuntimeClient`, and `ClinicalSafetyGuard`.
- `ai_service/services/doctor_matcher.py`: Fixed `fetch_doctors_by_specialty`, `BACKEND_API_URL`, and canonical specialty normalization (`Pediatricians`, `General physician` referrals).
- `ai_service/services/web_search.py`: Offloaded blocking `DDGS` network I/O to worker threads via `asyncio.to_thread`.
- `ai_service/main.py`: Rewrote lifespan, `/health` telemetry, `/api/chat` safety + RAG grounding, added `/api/multimodal/analyze`, fixed dental misrouting (`Dental -> General physician`), bounded in-memory conversation LRU, and fixed `/api/knowledge/index` async call.
- `ai_service/models/schemas.py`: Added optional citation, safety flag, OCR telemetry, and non-diagnostic disclaimer fields while keeping existing fields intact.
- `backend/controllers/aiController.js`: Persisted `safetyFlags` in conversation metadata and added structured `503` retryable handling for busy local GPU queues.
- `frontend/src/context/AIContext.jsx` & `frontend/src/components/AIAssistant.jsx`: Surfaced RAG source citations, emergency urgency alerts, structured lab findings, OCR engine badge, and optional question passing on file uploads.
- `frontend/src/pages/Appointment.jsx`: Fixed pre-10:00 AM slot start-time boundary edge case when local minutes > 30 (`setHours(10, 0, 0, 0)`).
- `.gitignore`: Added exclusions for `*.gguf`, `*.safetensors`, `*.onnx`, `models_cache/`, `ai_service/.env`, and generated FAISS/Chroma index artifacts.

## Removed Files
- `ai_service/models/llama_client.py` (legacy Ollama client completely removed).
