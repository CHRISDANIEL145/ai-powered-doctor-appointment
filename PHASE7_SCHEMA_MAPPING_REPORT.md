# PHASE 7 — SCHEMA MAPPING REPORT (STAGE 7.3)

Mapping all **13 existing Mongoose collections** -> normalized **PostgreSQL 19.0 relational tables** (`UUID` PKs, `TIMESTAMPTZ`, `NUMERIC(12,2)`, foreign keys, and check constraints).

---

## 1. Collection-to-Table Mapping Summary

| Source Mongoose Model | Target PostgreSQL Table(s) | Primary Relational Normalization |
|---|---|---|
| `userModel.js` (`users`) | `users` | `ObjectId` -> `UUID` (`legacy_mongo_id` preserved), explicit `deleted_at`, `status` check |
| `adminModel.js` (`admins`) | `admins` | `role = 'admin'` CHECK, `permissions TEXT[]`, `mfa_secret_encrypted` |
| `doctorModel.js` (`doctors`) | `specialties`, `doctor_profiles`, `doctor_verifications` | Normalized canonical specialties lookup; `fees` -> `NUMERIC(12,2)`; credential verification log extracted to `doctor_verifications` |
| `sessionModel.js` (`sessions`) | `account_sessions` | `expires_at TIMESTAMPTZ`, `family_id UUID` index, immediate revocation lookups |
| `appointmentModel.js` (`appointments`) | `appointments`, `doctor_blocked_slots`, `payments` | `amount` -> `NUMERIC(12,2)`; partial unique active slot index + `doctor_blocked_slots`; Razorpay fields normalized to `payments` with `UNIQUE(razorpay_order_id)` & `UNIQUE(razorpay_payment_id)` |
| `consultationNoteModel.js` (`consultationnotes`) | `consultation_notes` | Foreign keys to `appointments`, `doctor_profiles`, `users`; `source = 'doctor_manual'` CHECK |
| `healthProfileModel.js` (`healthprofiles`) | `health_profiles`, `health_profile_conditions`, `health_profile_allergies`, `health_profile_medications` | Child clinical arrays normalized cleanly into FK-enforced child tables |
| `medicalDocumentModel.js` (`medicaldocuments`) | `medical_documents` | Metadata + AES-256-GCM envelope stored cleanly; encrypted file bytes stay strictly in `private_vault/` |
| `conversationModel.js` (`conversations`) | `conversations`, `messages` | Embedded `messages` subdocuments normalized into `messages` table (`FK -> conversations.id`) ordered chronologically |
| `feedbackModel.js` (`feedbacks`) | `feedback` | `FK -> users.id`, `FK -> conversations.id`, `rating CHECK (1..5)`, `categories TEXT[]` |
| `knowledgeSourceModel.js` (`knowledgesources`) | `knowledge_sources` | Admin FKs + status CHECK (`pending_review`, `approved`, `inactive`) |
| `consentModel.js` (`consents`) | `consent_records`, `consent_history` | Immutable consent grant/withdraw events extracted into append-only `consent_history` rows |
| `auditLogModel.js` (`auditlogs`) | `audit_logs` | Database-level `BEFORE UPDATE OR DELETE` PostgreSQL trigger enforcing append-only immutability |

---

## 2. Type Conversions & API Compatibility Adapter Strategy
- Every UUID primary key maps deterministically from Mongo `ObjectId` via `legacy_id_mapping(source_collection, legacy_mongo_id, pg_uuid)`.
- Express repositories map normalized SQL rows cleanly back to existing REST DTO property names (`_id: row.id`, `payment: row.payment_completed`, `userData: row.user_snapshot`, `docData: row.doctor_snapshot`, etc.) so all existing React Patient and Admin/Doctor UI contracts continue operating without breaking changes.
