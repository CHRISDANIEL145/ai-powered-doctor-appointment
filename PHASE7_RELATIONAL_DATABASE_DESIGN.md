# PHASE 7 — RELATIONAL DATABASE DESIGN (STAGE 7.3)

**Target RDBMS:** PostgreSQL `19.0`  
**Driver & Query/Migration Framework:** `pg` + `knex`  
**Primary Key Strategy:** `UUID` (`gen_random_uuid()` built-in PostgreSQL core function — no external extension required)  
**Timestamp Standard:** All temporal columns use `TIMESTAMPTZ` stored in UTC.  
**Monetary Standard:** All financial values (`fees`, `amount`) use `NUMERIC(12, 2)` (never floating-point).

---

## 1. Normalized Entity-Relationship Architecture

### Group A — Identity, Auth & Security (`5` tables)
1. **`users`** (Patient Accounts)
   - `id UUID PK`, `legacy_mongo_id TEXT UNIQUE`, `name TEXT NOT NULL`, `email TEXT NOT NULL UNIQUE`, `password_hash TEXT NOT NULL`, `image TEXT`, `address JSONB`, `gender TEXT DEFAULT 'Not Selected'`, `dob TEXT DEFAULT 'Not Selected'`, `phone TEXT DEFAULT '000000000'`, `status TEXT NOT NULL CHECK (status IN ('active','suspended'))`, `is_email_verified BOOLEAN`, verification/reset hashes & expiry `TIMESTAMPTZ`, `failed_login_attempts INTEGER`, `lock_until TIMESTAMPTZ`, `password_changed_at TIMESTAMPTZ`, `deletion_requested_at TIMESTAMPTZ`, `deleted_at TIMESTAMPTZ`, `created_at TIMESTAMPTZ`, `updated_at TIMESTAMPTZ`.
2. **`admins`** (Administrator Accounts)
   - `id UUID PK`, `legacy_mongo_id TEXT UNIQUE`, `name TEXT`, `email TEXT UNIQUE`, `password_hash TEXT`, `role TEXT DEFAULT 'admin' CHECK (role = 'admin')`, `permissions TEXT[]`, `status TEXT CHECK (status IN ('active','suspended'))`, `mfa_enabled BOOLEAN`, `mfa_secret_encrypted TEXT`, `failed_login_attempts INTEGER`, `lock_until TIMESTAMPTZ`, `last_login_at TIMESTAMPTZ`, `password_changed_at TIMESTAMPTZ`, `created_at`, `updated_at`.
3. **`specialties`** (Canonical Clinic Specialties)
   - `id UUID PK`, `name TEXT NOT NULL UNIQUE` (`General physician`, `Gynecologist`, `Dermatologist`, `Pediatricians`, `Neurologist`, `Gastroenterologist`), `description TEXT`, `created_at TIMESTAMPTZ`.
4. **`doctor_profiles`** (Clinician Profiles — replaces `doctorModel` except normalized verification history)
   - `id UUID PK`, `legacy_mongo_id TEXT UNIQUE`, `specialty_id UUID FK -> specialties(id)`, `speciality TEXT NOT NULL` (canonical check), `name TEXT`, `email TEXT UNIQUE`, `password_hash TEXT`, `image TEXT`, `degree TEXT`, `experience TEXT`, `about TEXT`, `available BOOLEAN DEFAULT TRUE`, `fees NUMERIC(12,2) NOT NULL CHECK (fees >= 0)`, `address JSONB NOT NULL`, `slots_booked JSONB NOT NULL DEFAULT '{}'::jsonb`, `status TEXT CHECK (status IN ('active','suspended'))`, `verification_status TEXT CHECK (verification_status IN ('pending','verified','rejected','suspended','expired'))`, `registration_number TEXT`, `issuing_authority TEXT`, `verification_date TIMESTAMPTZ`, `license_expiry_date TIMESTAMPTZ`, `verification_notes TEXT`, `verified_by_admin_id UUID FK -> admins(id)`, `is_email_verified BOOLEAN`, password reset/lockout columns, `listed_at TIMESTAMPTZ`, `created_at`, `updated_at`.
5. **`doctor_verifications`** (Normalized Credential Review Audit Trail)
   - `id UUID PK`, `doctor_id UUID NOT NULL FK -> doctor_profiles(id) ON DELETE CASCADE`, `reviewed_by_admin_id UUID FK -> admins(id)`, `previous_status TEXT`, `new_status TEXT NOT NULL`, `registration_number TEXT`, `issuing_authority TEXT`, `license_expiry_date TIMESTAMPTZ`, `notes TEXT`, `verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
6. **`account_sessions`** (JWT Refresh Families & Immediate Revocation)
   - `id UUID PK`, `sid UUID NOT NULL UNIQUE`, `subject_id UUID NOT NULL`, `role TEXT CHECK (role IN ('patient','doctor','admin'))`, `refresh_token_hash TEXT NOT NULL`, `family_id UUID NOT NULL`, `expires_at TIMESTAMPTZ NOT NULL`, `revoked_at TIMESTAMPTZ`, `revoke_reason TEXT`, `replaced_by_sid UUID`, `user_agent TEXT`, `ip TEXT`, `created_at`, `updated_at`.

### Group B — Appointments & Payments (`4` tables)
7. **`appointments`** (Transactional Scheduling Core)
   - `id UUID PK`, `legacy_mongo_id TEXT UNIQUE`, `user_id UUID NOT NULL FK -> users(id)`, `doctor_id UUID NOT NULL FK -> doctor_profiles(id)`, `slot_date TEXT NOT NULL`, `slot_time TEXT NOT NULL`, `slot_at TIMESTAMPTZ`, `user_snapshot JSONB NOT NULL`, `doctor_snapshot JSONB NOT NULL`, `amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0)`, `booked_timestamp_ms BIGINT NOT NULL`, `cancelled BOOLEAN NOT NULL DEFAULT FALSE`, `cancelled_by TEXT CHECK (cancelled_by IN ('patient','doctor','admin'))`, `cancelled_at TIMESTAMPTZ`, `payment_completed BOOLEAN NOT NULL DEFAULT FALSE`, `is_completed BOOLEAN NOT NULL DEFAULT FALSE`, `idempotency_key TEXT`, `created_at`, `updated_at`.
   - **Critical Double-Booking Constraint (Partial Unique Index):**
     `CREATE UNIQUE INDEX unique_active_doctor_slot ON appointments (doctor_id, slot_date, slot_time) WHERE cancelled = FALSE;`
   - **Idempotency Constraint:**
     `CREATE UNIQUE INDEX unique_user_idempotency_key ON appointments (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;`
8. **`doctor_blocked_slots`** (Normalized Explicit Active Slot Reservations / Blocks Joined Transactionally)
   - `id UUID PK`, `doctor_id UUID NOT NULL FK -> doctor_profiles(id) ON DELETE CASCADE`, `appointment_id UUID UNIQUE FK -> appointments(id) ON DELETE CASCADE`, `slot_date TEXT NOT NULL`, `slot_time TEXT NOT NULL`, `reason TEXT DEFAULT 'booked'`, `created_at TIMESTAMPTZ`.
   - `UNIQUE (doctor_id, slot_date, slot_time)`.
9. **`payments`** (Normalized Payment Orders & Razorpay Cryptographic Settlement)
   - `id UUID PK`, `appointment_id UUID NOT NULL UNIQUE FK -> appointments(id) ON DELETE CASCADE`, `user_id UUID NOT NULL FK -> users(id)`, `provider TEXT NOT NULL DEFAULT 'razorpay'`, `razorpay_order_id TEXT UNIQUE`, `razorpay_payment_id TEXT UNIQUE`, `amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0)`, `currency TEXT NOT NULL DEFAULT 'INR'`, `status TEXT NOT NULL CHECK (status IN ('created','paid','failed','refunded'))`, `verified_at TIMESTAMPTZ`, `created_at`, `updated_at`.
10. **`consultation_notes`** (Doctor Manual Clinical Records — `source = 'doctor_manual'`)
    - `id UUID PK`, `legacy_mongo_id TEXT UNIQUE`, `appointment_id UUID NOT NULL FK -> appointments(id) ON DELETE CASCADE`, `doctor_id UUID NOT NULL FK -> doctor_profiles(id)`, `user_id UUID NOT NULL FK -> users(id)`, `chief_complaint TEXT`, `clinical_observations TEXT`, `assessment_note TEXT NOT NULL`, `follow_up_plan TEXT`, `visible_to_patient BOOLEAN NOT NULL DEFAULT TRUE`, `source TEXT NOT NULL DEFAULT 'doctor_manual' CHECK (source = 'doctor_manual')`, `last_edited_by_doctor_id UUID NOT NULL FK -> doctor_profiles(id)`, `created_at`, `updated_at`.

### Group C — Patient Health & Encrypted Vault (`5` tables)
11. **`health_profiles`** (1:1 Core Intake Demographics)
    - `id UUID PK`, `legacy_mongo_id TEXT UNIQUE`, `user_id UUID NOT NULL UNIQUE FK -> users(id) ON DELETE CASCADE`, `blood_group TEXT`, `height_cm NUMERIC(6,2)`, `weight_kg NUMERIC(6,2)`, `emergency_contact JSONB`, `preferences JSONB`, `created_at`, `updated_at`.
12. **`health_profile_conditions`**, **`health_profile_allergies`**, **`health_profile_medications`** (Normalized Clinical Intake Child Tables — no large single-document bloat!)
13. **`medical_documents`** (Encrypted Vault Metadata — binaries remain exclusively on encrypted AES-256-GCM disk vault!)
    - `id UUID PK`, `legacy_mongo_id TEXT UNIQUE`, `user_id UUID NOT NULL FK -> users(id)`, `storage_key TEXT NOT NULL UNIQUE`, `original_name TEXT NOT NULL`, `mime_type TEXT NOT NULL`, `size_bytes BIGINT NOT NULL`, `sha256_checksum TEXT NOT NULL`, `encryption_meta JSONB NOT NULL`, `malware_scan_status TEXT CHECK (malware_scan_status IN ('clean','quarantined','pending'))`, `report_type TEXT DEFAULT 'general'`, `processing_status TEXT CHECK (processing_status IN ('uploaded','queued','processing','completed','failed','requires_review'))`, `processing_error TEXT`, `ai_summary JSONB`, `doctor_review_status TEXT DEFAULT 'pending' CHECK (doctor_review_status IN ('pending','reviewed','needs_attention'))`, `reviewed_by_doctor_id UUID FK -> doctor_profiles(id)`, `reviewed_at TIMESTAMPTZ`, `review_note TEXT`, `shared_with_doctor_ids UUID[]`, `linked_appointment_ids UUID[]`, `retention_lock_until TIMESTAMPTZ`, `deleted_at TIMESTAMPTZ`, `deletion_reason TEXT`, `created_at`, `updated_at`.

### Group D — AI Conversations, Messages, Feedback & Knowledge (`4` tables)
14. **`conversations`** (`id UUID PK`, `legacy_mongo_id TEXT UNIQUE`, `user_id UUID NOT NULL FK -> users(id) ON DELETE CASCADE`, `title TEXT`, `status TEXT CHECK (status IN ('active','archived'))`, `metadata JSONB`, `deleted_at TIMESTAMPTZ`, `created_at`, `updated_at`)
15. **`messages`** (Normalized Child Messages — replaces unbounded Mongoose embedded array!)
    - `id UUID PK`, `conversation_id UUID NOT NULL FK -> conversations(id) ON DELETE CASCADE`, `role TEXT NOT NULL CHECK (role IN ('user','assistant','system'))`, `content TEXT NOT NULL`, `metadata JSONB`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
16. **`feedback`** (`id UUID PK`, `legacy_mongo_id TEXT UNIQUE`, `user_id UUID NOT NULL FK -> users(id)`, `conversation_id UUID NOT NULL FK -> conversations(id) ON DELETE CASCADE`, `message_id TEXT NOT NULL`, `rating SMALLINT CHECK (rating BETWEEN 1 AND 5)`, `feedback_text TEXT`, `helpful BOOLEAN NOT NULL`, `categories TEXT[]`, `used_for_training BOOLEAN DEFAULT FALSE`, `created_at`, `updated_at`)
17. **`knowledge_sources`** (`id UUID PK`, `legacy_mongo_id TEXT UNIQUE`, `title TEXT NOT NULL`, `doc_type TEXT`, `specialty TEXT`, `source TEXT`, `source_url TEXT`, `content TEXT NOT NULL`, `keywords TEXT[]`, `status TEXT CHECK (status IN ('pending_review','approved','inactive'))`, `version INTEGER`, `submitted_by_admin_id UUID FK -> admins(id)`, `reviewed_by_admin_id UUID FK -> admins(id)`, `reviewed_at TIMESTAMPTZ`, `last_indexed_at TIMESTAMPTZ`, `indexing_error TEXT`, `created_at`, `updated_at`)

### Group E — Consent, Immutable Audit Logs & Migration Tracking (`4` tables)
18. **`consent_records`** (`id UUID PK`, `user_id UUID NOT NULL FK -> users(id) ON DELETE CASCADE`, `purpose TEXT NOT NULL`, `status TEXT CHECK (status IN ('granted','withdrawn'))`, `policy_version TEXT`, `granted_at TIMESTAMPTZ`, `withdrawn_at TIMESTAMPTZ`, `UNIQUE (user_id, purpose)`)
19. **`consent_history`** (Append-only child rows replacing embedded consent history array: `id UUID PK`, `consent_id UUID FK -> consent_records(id) ON DELETE CASCADE`, `status`, `policy_version`, `reason`, `actor_id`, `actor_role`, `ip`, `correlation_id`, `created_at TIMESTAMPTZ`)
20. **`audit_logs`** (Protected Append-Only Table + PostgreSQL Trigger Blocking `UPDATE` & `DELETE`!)
    - `id UUID PK`, `event_type TEXT NOT NULL`, `actor_id TEXT`, `actor_role TEXT CHECK (actor_role IN ('patient','doctor','admin','system','anonymous'))`, `target_type TEXT`, `target_id TEXT`, `result TEXT CHECK (result IN ('success','failure','denied'))`, `correlation_id TEXT NOT NULL`, `ip TEXT`, `user_agent TEXT`, `metadata JSONB`, `timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW()`
    - **DB Trigger:** `BEFORE UPDATE OR DELETE ON audit_logs` raises PostgreSQL exception `'Audit logs are immutable and cannot be modified or deleted'` — enforcing immutability directly at RDBMS engine level!
21. **`legacy_id_mapping` & `migration_runs`** (`source_collection TEXT`, `legacy_mongo_id TEXT`, `pg_uuid UUID NOT NULL`, `PRIMARY KEY (source_collection, legacy_mongo_id)` + batch run checkpoint/error tracking).
