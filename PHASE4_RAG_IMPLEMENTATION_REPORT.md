# PHASE 4 — MEDICAL RAG IMPLEMENTATION REPORT

**Vector Store:** Persistent `faiss-cpu` (`IndexFlatIP` on L2-normalized dense vectors + SHA256 `manifest.json`)  
**Knowledge Graph:** Curated `NetworkX` Clinical Symptom -> Condition -> Canonical Specialty Ontology (with optional Neo4j via `NEO4J_ENABLED=true`)  
**Knowledge Base:** `ai_service/data/knowledge_base/medical_corpus.json` (`16` curated clinical entries synthesized from MedlinePlus/NIH, WHO, CDC, NHS public patient guidance)

---

## 1. Key Upgrades Over Phase 1 Baseline

- **Removed Brute-Force Linear Scan:** Replaced Phase 1's `rag/vector_rag.py` JSON linear loop (misnamed under `./data/chroma_db`) with persistent `FaissVectorStore` saving `medical_rag.faiss`, `medical_records.json`, and SHA256 `manifest.json` atomically (`tmp` + `os.replace`).
- **SHA256 Corruption Detection & Auto-Rebuild:** Corrupted or truncated FAISS files trigger checksum mismatch detection and automatic re-ingestion from `medical_corpus.json` (`tests/test_rag.py::test_faiss_persistence_dedup_and_corruption_rebuild`).
- **Deduplication & Hybrid Reranking:** Normalized content hashing prevents duplicate document insertions; `HybridReranker` scores candidates using weighted dense similarity (`0.65`) + query-keyword overlap weighted toward clinical titles (`0.25`) + source trust tier (`0.10`).
- **Prompt-Injection Defense & Source Attribution:** `sanitize_retrieved_text()` neutralizes injection payloads embedded in indexed documents before constructing LLM system context, and every chat/symptom response carries explicit `sources` + `citations`.
- **Canonical Specialty & Graph Fixes:** Replaced brittle hard Neo4j boot dependency with an always-ready `NetworkX` graph (`92` symptoms, `12` conditions, `6` canonical specialties, `105` edges), fixing Phase 1 dental misrouting (`Dental -> General physician`) and pediatric casing (`Pediatricians`).

---

## 2. Retrieval Evaluation Metrics (`rag/eval_rag.py`)

- **Evaluation Set:** 15 representative patient triage, emergency red-flag, lab-interpretation, and medication-safety queries mapped to ground-truth `medical_corpus.json` document IDs.
- **Measured Results (`all-MiniLM-L6-v2` on Ryzen 7 7800X3D CPU, `faiss-cpu`):**
  - **Recall@1:** `0.9333` (14 / 15 top-1 exact match)
  - **Recall@3:** `0.9333`
  - **Recall@5:** `0.9333`
  - **MRR:** `0.9333`
  - **Mean Query Latency:** **`5.32 ms`** (`6.73 ms` inside full runtime benchmark)
  - **Index Build Time:** `0.190 s`
