# PHASE 5 — DOCUMENT VAULT & MEDICAL REPORT MANAGEMENT REPORT

**Backend:** `backend/models/medicalDocumentModel.js`, `backend/services/documentService.js`, `backend/controllers/documentController.js`, `backend/routes/documentRoute.js`  
**AI Analysis:** `ai_service/main.py` (`POST /api/report/scan`, `POST /api/multimodal/analyze`), `rapidocr-onnxruntime`, PyMuPDF  
**Frontend:** `frontend/src/pages/HealthDashboard.jsx`, `frontend/src/components/AIAssistant.jsx`, `admin/src/pages/doctor/DoctorAppointments.jsx`

---

## 1. End-to-End Encrypted Document Lifecycle

### A. Upload, Security Validation & Encrypted Vault Storage
- **Endpoint:** `POST /api/documents/upload` (`authUser`, `uploadLimiter`, `documentUpload.single('file')` limited to `MAX_DOCUMENT_SIZE_BYTES` and `ALLOWED_DOCUMENT_MIMES`: `application/pdf`, `image/jpeg`, `image/png`, `image/jpg`, `image/webp`).
- **Pre-Storage Checks (`documentService.js`):**
  - Verifies MIME header matches actual binary magic bytes.
  - Scans payload against malware signatures (EICAR verified in Phase 3 tests).
  - Neutralizes filename path traversal before writing AES-256-GCM encrypted blobs inside `DOCUMENT_VAULT_DIR` (`private_vault/`), never serving files from a public static directory.
- **Consent Gate:** Requires active `medical_report_storage` consent on upload.

### B. Processing Status & Automated AI Analysis (`analyze=true` / `POST /api/documents/:documentId/analyze`)
- `medicalDocumentModel.js` tracks explicit pipeline states via `processingStatus`:
  - `uploaded`, `queued`, `processing`, `completed`, `failed`, `requires_review`.
- When `analyze=true` on upload or via `POST /api/documents/:documentId/analyze`:
  - Backend requires active `medical_document_processing` and `ai_report_summary` consents.
  - Decrypts buffer transiently in memory, submits to FastAPI `POST /api/report/scan` with `INTERNAL_AI_SERVICE_TOKEN`, and stores structured findings cleanly in `aiSummary`:
    - `summary`, `findings` (`parameter`, `value`, `status`), `abnormalities`, `recommendedSpecialty`, `urgencyLevel`, `followUpRecommendations`, `documentType`, `ocrEngine`, `ocrConfidence`, `safetyFlags`, `disclaimer`, and `unverified: true`.
  - If FastAPI is offline or fails, marks `processingStatus: 'failed'` and preserves the encrypted file safely in `medicalDocumentModel` (`processingError` stored) so upload reliability never fails just because AI analysis is unavailable.

### C. Patient Management & Re-Analysis (`frontend/src/pages/HealthDashboard.jsx`)
- **List (`GET /api/documents/my`):** Displays upload date, report type, `processingStatus` badge, doctor review status badge (`pending_review` / `reviewed` / `followup_required`), OCR engine/confidence, extracted findings, and medical safety disclaimer.
- **Actions:**
  - Upload encrypted report (with optional immediate AI summary toggle when consented).
  - Trigger/retry AI analysis (`POST /api/documents/:documentId/analyze`).
  - Authenticated binary download (`GET /api/documents/:documentId/download`, `authorize('patient', 'doctor')`).
  - Owner deletion (`DELETE /api/documents/:documentId`), removing vault blob + DB record.

### D. Clinician Access, Consent Enforcement & Clinical Review Sign-Off
- **Authorized Listing (`GET /api/documents/patient/:patientId`):** Protected by `authDoctor`; requires active/past appointment relationship with that patient AND active `share_reports_with_doctor` consent. Withdrawing `share_reports_with_doctor` revokes doctor access immediately (verified in `phase5.integration.test.js`).
- **Clinician Review (`PATCH /api/documents/:documentId/review`):**
  - Protected by `authDoctor` + appointment relationship + consent check.
  - Records `doctorReview`: `status`, `reviewedByDoctorId`, `reviewedAt`, and `reviewNote`, and logs audit events.
  - Exposed directly in `admin/src/pages/doctor/DoctorAppointments.jsx` Pre-Visit Briefing modal.

---

## 2. Verification Evidence
- `backend/tests/phase3.security.test.js`: Magic-byte spoofing, EICAR rejection, path traversal neutralization, AES-256-GCM encryption, and consent withdrawal.
- `backend/tests/phase5.integration.test.js`: Upload with `analyze=true` transitioning `processingStatus` to `completed`, authorized doctor review marking `doctorReview.status === 'reviewed'`, and immediate report removal from pre-visit payload after `share_reports_with_doctor` withdrawal.
- `ai_service/tests/test_documents.py`: Digital PDF extraction + `rapidocr-onnxruntime` scanned image OCR extraction.
