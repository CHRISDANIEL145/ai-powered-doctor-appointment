# Phase 3 Patient Privacy, Consent & Retention Report

---

## 1. Granular Consent Architecture

Implemented in `backend/models/consentModel.js`, `backend/services/consentService.js`, `backend/controllers/consentController.js`, and `frontend/src/pages/PrivacyConsents.jsx`.

### Supported Purposes (All Default to `withdrawn` / Opt-In)
1. `medical_report_storage` — Encrypted vault storage of uploaded medical documents.
2. `medical_document_processing` — Automated OCR/text extraction of uploaded reports.
3. `ai_report_summary` — AI-assisted summarization of extracted report text.
4. `ai_conversation_storage` — Storing AI health assistant conversations and symptom triage sessions.
5. `share_reports_with_doctor` — Allowing consulting doctors (with active/non-cancelled appointments) to view/download stored reports.
6. `share_health_info_for_appointment` — Allowing consulting doctors to view pre-visit health profile summaries.
7. `optional_research_model_improvement` — Opt-in research/RLHF training flag (`usedForTraining` in `feedbackModel` remains `false` unless explicitly granted).

Every grant or withdrawal updates the `(userId, purpose)` document and appends an immutable entry to `history` (`status`, `policyVersion`, `timestamp`, `reason`, `actorId`, `actorRole`, `ip`, `correlationId`) plus writes an `auditlogs` event.

---

## 2. Backend Enforcement Points

- **Appointment booking never implies AI consent.**
- `POST /api/ai/chat` & `POST /api/ai/symptoms`: Blocked (`403 CONSENT_REQUIRED`) unless `ai_conversation_storage` is `granted`.
- `POST /api/ai/scan-report`: Blocked (`403 CONSENT_REQUIRED`) unless both `medical_document_processing` and `ai_report_summary` are `granted`; only stores encrypted copy if `medical_report_storage` is also `granted`.
- `POST /api/documents/upload`: Blocked (`403 CONSENT_REQUIRED`) unless `medical_report_storage` is `granted`.
- `GET /api/documents/patient/:patientId` & `GET /api/documents/:documentId/download` (doctor): Blocked (`403`) unless **both** a non-cancelled appointment exists AND `share_reports_with_doctor` is `granted`.
- `GET /api/doctor/patients/:patientId/health-info`: Blocked (`403`) unless **both** a non-cancelled appointment exists AND `share_health_info_for_appointment` is `granted`.

### Withdrawal Behavior
- Withdrawing `ai_conversation_storage` immediately archives active `conversationModel` records and blocks future AI chat/symptom calls.
- Withdrawing `share_reports_with_doctor` immediately clears `sharedWithDoctors` and blocks doctor document downloads.
- Withdrawing `medical_report_storage` soft-deletes unlinked reports not subject to `retentionLockUntil` while preserving legally retained clinical records (unshared).

---

## 3. Data Lifecycle, Retention & Patient Rights

| Data Category | Retention & Deletion Policy | Implemented Mechanism |
|---|---|---|
| Patient Profile & Account | Active until user requests erasure or suspension | `GET /api/user/export-data` (Access); `POST /api/user/request-deletion` (Controlled Erasure) |
| Medical Reports (Unlinked) | Deleted upon patient request or `medical_report_storage` withdrawal | `DELETE /api/documents/:id` unlinks encrypted vault file and sets `deletedAt` |
| Medical Reports (Clinical Retention Hold) | Minimum **3 years** from consultation (`retentionLockUntil`), or **10+ years** for medico-legal holds | Deletion blocked with `409` while `retentionLockUntil > now`; doctor sharing still revocable |
| AI Conversations | Archived on consent withdrawal; deleted upon patient erasure request | `conversationModel.deleteMany({ userId })` on `/request-deletion` |
| Appointments & Razorpay Records | Retained minimum **3–7 years** for clinical continuity, tax, and audit obligations | Preserved during `/request-deletion` while non-mandated profile PII (`phone`, `address`) is redacted |
| Consent History & Audit Logs | Retained as immutable accountability proof | Mongoose `pre` hooks block application updates/deletions on `auditlogs` |
| Backups & Derived Data | Time-bounded backup rotation; derived training flag opt-in only | Encrypted backups stored outside primary DB; deletion requests do not silently mutate historical immutable backups |
