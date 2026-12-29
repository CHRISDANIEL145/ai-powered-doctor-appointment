# Phase 7 — Model-to-PostgreSQL Migration Matrix

All 13 legacy Mongoose models (`backend/models/*Model.js`) have been replaced with normalized PostgreSQL 19 tables (`backend/database/migrations/20261202_001_initial_schema.js` & `20261202_002_seed_specialties.js`) and modular Knex repositories (`backend/database/repositories/*`).

| Legacy Mongoose Model | PostgreSQL Table(s) | Knex Repository & Mapper | Key Structural Normalization |
|---|---|---|---|
| `userModel.js` | `users` | `userRepository.js`, `mapUserRow` | Snake_case columns (`password_hash`, `is_email_verified`, `deleted_at`, JSONB `address`), unique email constraint |
| `adminModel.js` | `admins` | `adminRepository.js`, `mapAdminRow` | Dedicated `admins` table with `TEXT[] permissions`, `mfa_enabled`, `mfa_secret_encrypted` |
| `doctorModel.js` | `doctor_profiles`, `specialties`, `doctor_verifications`, `doctor_blocked_slots` | `doctorRepository.js`, `mapDoctorRow` | Normalized `specialty_id` FK -> `specialties(id)`, audit history table `doctor_verifications`, slot lock table `doctor_blocked_slots` |
| `sessionModel.js` | `account_sessions` | `sessionRepository.js` | `session_id` unique key, `refresh_token_hash`, `reuse_detected`, `revoked_at` |
| `appointmentModel.js` | `appointments`, `payments`, `doctor_blocked_slots` | `appointmentRepository.js`, `paymentRepository.js`, `mapAppointmentRow` | UUID FKs to `users` & `doctor_profiles`, partial unique `unique_active_doctor_slot` & `unique_user_idempotency_key`, separate transactional `payments` table |
| `consultationNoteModel.js` | `consultation_notes` | `consultationNoteRepository.js`, `mapConsultationNoteRow` | FKs to `appointments`, `doctor_profiles`, and `users`; `visible_to_patient` flag |
| `healthProfileModel.js` | `health_profiles`, `health_profile_conditions`, `health_profile_allergies`, `health_profile_medications` | `healthProfileRepository.js` | Normalized child tables for medical conditions, allergies (`TEXT[] reactions`), and medications with `ON DELETE CASCADE` |
| `medicalDocumentModel.js` | `medical_documents` | `medicalDocumentRepository.js`, `mapDocumentRow` | UUID `user_id` FK, `sha256_checksum`, JSONB `encryption_meta` & `ai_summary`, `TEXT[] shared_with_doctor_ids` & `linked_appointment_ids`, flat `doctor_review_*` columns mapped back into nested `doctorReview` DTO |
| `conversationModel.js` | `conversations`, `messages` | `conversationRepository.js`, `mapConversationRow` | Normalized 1-to-many `messages` table referencing `conversations(id)` (`ON DELETE CASCADE`) instead of embedded subdocument array |
| `feedbackModel.js` | `feedback` | `feedbackRepository.js`, `mapFeedbackRow` | FKs to `users` and `conversations`; numeric `rating`, boolean `helpful`, `TEXT[] categories` |
| `knowledgeSourceModel.js` | `knowledge_sources` | `knowledgeSourceRepository.js`, `mapKnowledgeSourceRow` | Moderation workflow (`pending_review`/`approved`/`inactive`), `version` integer, `submitted_by_admin_id` & `reviewed_by_admin_id` FKs |
| `consentModel.js` | `consent_records`, `consent_history` | `consentRepository.js` | Unique `(user_id, purpose)` record + normalized append-only `consent_history` audit table |
| `auditLogModel.js` | `audit_logs` | `auditLogRepository.js`, `mapAuditLogRow` | Protected at PostgreSQL engine level by `BEFORE UPDATE OR DELETE` trigger `trg_audit_logs_immutable` (`prevent_audit_log_mutation()`) |
