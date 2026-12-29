# Phase 7 — FastAPI AI & PostgreSQL Integration Report

**Architecture Boundary:** Patient React / Admin React Portals -> Express Backend (`:4000`, owns PostgreSQL 19) -> FastAPI AI Service (`:8000`, `ai_service/`, internal service token protected)

## 1. Boundary & Data Ownership Verification

- The Python FastAPI microservice (`ai_service/`) does **not** hold direct PostgreSQL patient credentials or execute raw SQL against PHI tables.
- Express (`backend/controllers/aiController.js` & `backend/controllers/documentController.js`) remains the sole authoritative owner of authentication, RBAC, DPDP consent checks (`ai_conversation_storage`, `medical_document_processing`, `ai_report_summary`), AES-256-GCM vault decryption, and PostgreSQL persistence (`conversations`, `messages`, `medical_documents`, `feedback`, `knowledge_sources`).
- Whenever approved clinical knowledge sources are updated in PostgreSQL by an admin (`backend/controllers/adminController.js`), Express queries `knowledgeSourceRepo.listSources({ status: 'approved' })` and posts the moderated corpus to `POST /api/knowledge/rebuild` on FastAPI.

## 2. FastAPI Refactor & Compatibility Updates Applied

1. **`ai_service/config.py`**: Removed unused `mongodb_uri` and `mongodb_db` configuration settings.
2. **`ai_service/services/doctor_matcher.py`**:
   - Updated module docstrings and comments to align explicitly with the 6 canonical PostgreSQL `specialties` values (`General physician`, `Gynecologist`, `Dermatologist`, `Pediatricians`, `Neurologist`, `Gastroenterologist`).
   - Verified compatibility with PostgreSQL DTOs: `mapDoctorRow` in `backend/database/repositories/mappers.js` provides both `id` and `_id` alongside `speciality`, `verificationStatus`, `available`, `status`, `fees`, and `experience`, requiring zero breaking changes to doctor recommendation filtering.
3. **`ai_service/rag/graph_rag.py` & `ai_service/main.py`**: Updated docstrings (`recommend_doctors` & clinical ontology comments) to reference the PostgreSQL-backed Express backend.

## 3. Verification Results

Executed offline FastAPI test suite after edits using local conda environment `ai`:

```powershell
cd ai_service
$env:HF_HUB_OFFLINE='1'
conda run -n ai pytest tests/ -v
```

- **Result:** `24 passed in 20.91s` (`0 failed`, `0 skipped`), verifying document parsing/OCR, `DoctorMatcher` filtering (`test_doctor_matcher_filters_unverified_and_suspended`), FAISS RAG persistence, knowledge rebuild endpoint, Graph RAG canonical specialty alignment, clinical red-flag screening, and internal service token authentication.
