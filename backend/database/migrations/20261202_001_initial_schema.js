export async function up(knex) {
  await knex.raw(`
    CREATE TABLE IF NOT EXISTS users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      legacy_mongo_id TEXT UNIQUE,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      image TEXT,
      address JSONB NOT NULL DEFAULT '{"line1":"","line2":""}'::jsonb,
      gender TEXT NOT NULL DEFAULT 'Not Selected',
      dob TEXT NOT NULL DEFAULT 'Not Selected',
      phone TEXT NOT NULL DEFAULT '000000000',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
      is_email_verified BOOLEAN NOT NULL DEFAULT FALSE,
      email_verification_token_hash TEXT,
      email_verification_expires TIMESTAMPTZ,
      password_reset_token_hash TEXT,
      password_reset_expires TIMESTAMPTZ,
      failed_login_attempts INTEGER NOT NULL DEFAULT 0,
      lock_until TIMESTAMPTZ,
      password_changed_at TIMESTAMPTZ,
      deletion_requested_at TIMESTAMPTZ,
      deleted_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_users_status_deleted ON users (deleted_at, status, created_at DESC);

    CREATE TABLE IF NOT EXISTS admins (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      legacy_mongo_id TEXT UNIQUE,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'admin' CHECK (role = 'admin'),
      permissions TEXT[] NOT NULL DEFAULT ARRAY[
        'doctors:manage','doctors:verify','appointments:manage','users:manage','audit:read','security:manage'
      ],
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
      mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
      mfa_secret_encrypted TEXT,
      failed_login_attempts INTEGER NOT NULL DEFAULT 0,
      lock_until TIMESTAMPTZ,
      last_login_at TIMESTAMPTZ,
      password_changed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_admins_status ON admins (status);

    CREATE TABLE IF NOT EXISTS specialties (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS doctor_profiles (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      legacy_mongo_id TEXT UNIQUE,
      specialty_id UUID REFERENCES specialties(id) ON UPDATE CASCADE,
      speciality TEXT NOT NULL,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      image TEXT NOT NULL,
      degree TEXT NOT NULL,
      experience TEXT NOT NULL,
      about TEXT NOT NULL,
      available BOOLEAN NOT NULL DEFAULT TRUE,
      fees NUMERIC(12, 2) NOT NULL CHECK (fees >= 0),
      address JSONB NOT NULL,
      slots_booked JSONB NOT NULL DEFAULT '{}'::jsonb,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
      verification_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (verification_status IN ('pending', 'verified', 'rejected', 'suspended', 'expired')),
      registration_number TEXT NOT NULL DEFAULT '',
      issuing_authority TEXT NOT NULL DEFAULT '',
      verification_date TIMESTAMPTZ,
      license_expiry_date TIMESTAMPTZ,
      verification_notes TEXT NOT NULL DEFAULT '',
      verified_by_admin_id UUID REFERENCES admins(id) ON DELETE SET NULL,
      is_email_verified BOOLEAN NOT NULL DEFAULT FALSE,
      password_reset_token_hash TEXT,
      password_reset_expires TIMESTAMPTZ,
      failed_login_attempts INTEGER NOT NULL DEFAULT 0,
      lock_until TIMESTAMPTZ,
      password_changed_at TIMESTAMPTZ,
      listed_at BIGINT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_doctors_spec_avail ON doctor_profiles (speciality, available);
    CREATE INDEX IF NOT EXISTS idx_doctors_verified_filter ON doctor_profiles (verification_status, status, available, speciality);
    CREATE INDEX IF NOT EXISTS idx_doctors_verified_listed ON doctor_profiles (verification_status, listed_at DESC);

    CREATE TABLE IF NOT EXISTS doctor_verifications (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      doctor_id UUID NOT NULL REFERENCES doctor_profiles(id) ON DELETE CASCADE,
      reviewed_by_admin_id UUID REFERENCES admins(id) ON DELETE SET NULL,
      previous_status TEXT,
      new_status TEXT NOT NULL,
      registration_number TEXT NOT NULL DEFAULT '',
      issuing_authority TEXT NOT NULL DEFAULT '',
      license_expiry_date TIMESTAMPTZ,
      notes TEXT NOT NULL DEFAULT '',
      verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_doc_verif_doctor ON doctor_verifications (doctor_id, verified_at DESC);

    CREATE TABLE IF NOT EXISTS account_sessions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      sid UUID NOT NULL UNIQUE,
      subject_id UUID NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('patient', 'doctor', 'admin')),
      refresh_token_hash TEXT NOT NULL,
      family_id UUID NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      revoked_at TIMESTAMPTZ,
      revoke_reason TEXT,
      replaced_by_sid UUID,
      user_agent TEXT NOT NULL DEFAULT '',
      ip TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_refresh_hash ON account_sessions (refresh_token_hash);
    CREATE INDEX IF NOT EXISTS idx_sessions_family ON account_sessions (family_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_subject_role ON account_sessions (subject_id, role, revoked_at);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON account_sessions (expires_at);

    CREATE TABLE IF NOT EXISTS appointments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      legacy_mongo_id TEXT UNIQUE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      doctor_id UUID NOT NULL REFERENCES doctor_profiles(id) ON DELETE RESTRICT,
      slot_date TEXT NOT NULL,
      slot_time TEXT NOT NULL,
      slot_at TIMESTAMPTZ,
      user_snapshot JSONB NOT NULL,
      doctor_snapshot JSONB NOT NULL,
      amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
      booked_timestamp_ms BIGINT NOT NULL,
      cancelled BOOLEAN NOT NULL DEFAULT FALSE,
      cancelled_by TEXT CHECK (cancelled_by IN ('patient', 'doctor', 'admin')),
      cancelled_at TIMESTAMPTZ,
      payment_completed BOOLEAN NOT NULL DEFAULT FALSE,
      razorpay_order_id TEXT,
      razorpay_payment_id TEXT,
      paid_at TIMESTAMPTZ,
      is_completed BOOLEAN NOT NULL DEFAULT FALSE,
      idempotency_key TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS unique_active_doctor_slot
      ON appointments (doctor_id, slot_date, slot_time) WHERE cancelled = FALSE;
    CREATE UNIQUE INDEX IF NOT EXISTS unique_user_idempotency_key
      ON appointments (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_appt_user_date ON appointments (user_id, booked_timestamp_ms DESC);
    CREATE INDEX IF NOT EXISTS idx_appt_doc_date ON appointments (doctor_id, booked_timestamp_ms DESC);
    CREATE INDEX IF NOT EXISTS idx_appt_payment_rev ON appointments (payment_completed, cancelled, booked_timestamp_ms DESC);

    CREATE TABLE IF NOT EXISTS doctor_blocked_slots (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      doctor_id UUID NOT NULL REFERENCES doctor_profiles(id) ON DELETE CASCADE,
      appointment_id UUID UNIQUE REFERENCES appointments(id) ON DELETE CASCADE,
      slot_date TEXT NOT NULL,
      slot_time TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT 'booked',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (doctor_id, slot_date, slot_time)
    );

    CREATE TABLE IF NOT EXISTS payments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      appointment_id UUID NOT NULL UNIQUE REFERENCES appointments(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      provider TEXT NOT NULL DEFAULT 'razorpay',
      razorpay_order_id TEXT UNIQUE,
      razorpay_payment_id TEXT UNIQUE,
      amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
      currency TEXT NOT NULL DEFAULT 'INR',
      status TEXT NOT NULL DEFAULT 'created' CHECK (status IN ('created', 'paid', 'failed', 'refunded')),
      verified_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_payments_user ON payments (user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS consultation_notes (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      legacy_mongo_id TEXT UNIQUE,
      appointment_id UUID NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
      doctor_id UUID NOT NULL REFERENCES doctor_profiles(id) ON DELETE RESTRICT,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      chief_complaint TEXT NOT NULL DEFAULT '',
      clinical_observations TEXT NOT NULL DEFAULT '',
      assessment_note TEXT NOT NULL,
      follow_up_plan TEXT NOT NULL DEFAULT '',
      visible_to_patient BOOLEAN NOT NULL DEFAULT TRUE,
      source TEXT NOT NULL DEFAULT 'doctor_manual' CHECK (source = 'doctor_manual'),
      last_edited_by_doctor_id UUID NOT NULL REFERENCES doctor_profiles(id) ON DELETE RESTRICT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_notes_appt_doc ON consultation_notes (appointment_id, doctor_id);
    CREATE INDEX IF NOT EXISTS idx_notes_user_visible ON consultation_notes (user_id, visible_to_patient, updated_at DESC);

    CREATE TABLE IF NOT EXISTS health_profiles (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      legacy_mongo_id TEXT UNIQUE,
      user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      blood_group TEXT,
      height_cm NUMERIC(6, 2),
      weight_kg NUMERIC(6, 2),
      emergency_contact JSONB DEFAULT '{}'::jsonb,
      preferences JSONB DEFAULT '{"preferredLanguage":"en","reminderEnabled":true,"notificationSettings":{"email":true,"sms":false,"push":true}}'::jsonb,
      legacy_reports JSONB DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS health_profile_conditions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      health_profile_id UUID NOT NULL REFERENCES health_profiles(id) ON DELETE CASCADE,
      condition_name TEXT NOT NULL,
      diagnosed_date TIMESTAMPTZ,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'resolved', 'managed')),
      notes TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS health_profile_allergies (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      health_profile_id UUID NOT NULL REFERENCES health_profiles(id) ON DELETE CASCADE,
      allergen TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'moderate' CHECK (severity IN ('mild', 'moderate', 'severe')),
      reactions TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]
    );

    CREATE TABLE IF NOT EXISTS health_profile_medications (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      health_profile_id UUID NOT NULL REFERENCES health_profiles(id) ON DELETE CASCADE,
      medication_name TEXT NOT NULL,
      dosage TEXT DEFAULT '',
      frequency TEXT DEFAULT '',
      start_date TIMESTAMPTZ
    );

    CREATE TABLE IF NOT EXISTS medical_documents (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      legacy_mongo_id TEXT UNIQUE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      storage_key TEXT NOT NULL UNIQUE,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes BIGINT NOT NULL,
      sha256_checksum TEXT NOT NULL,
      encryption_meta JSONB NOT NULL,
      malware_scan_status TEXT NOT NULL DEFAULT 'clean' CHECK (malware_scan_status IN ('clean', 'quarantined', 'pending')),
      report_type TEXT NOT NULL DEFAULT 'general',
      processing_status TEXT NOT NULL DEFAULT 'uploaded'
        CHECK (processing_status IN ('uploaded', 'queued', 'processing', 'completed', 'failed', 'requires_review')),
      processing_error TEXT,
      ai_summary JSONB DEFAULT '{"unverified":true}'::jsonb,
      doctor_review_status TEXT NOT NULL DEFAULT 'pending' CHECK (doctor_review_status IN ('pending', 'reviewed', 'needs_attention')),
      reviewed_by_doctor_id UUID REFERENCES doctor_profiles(id) ON DELETE SET NULL,
      reviewed_at TIMESTAMPTZ,
      review_note TEXT,
      shared_with_doctor_ids TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
      linked_appointment_ids TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
      retention_lock_until TIMESTAMPTZ,
      deleted_at TIMESTAMPTZ,
      deletion_reason TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_meddocs_user_deleted_created ON medical_documents (user_id, deleted_at, created_at DESC);

    CREATE TABLE IF NOT EXISTS conversations (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      legacy_mongo_id TEXT UNIQUE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT 'Health Consultation',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
      deleted_at TIMESTAMPTZ,
      metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_conv_user_deleted_updated ON conversations (user_id, deleted_at, updated_at DESC);

    CREATE TABLE IF NOT EXISTS messages (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      legacy_mongo_id TEXT,
      conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
      content TEXT NOT NULL,
      metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_messages_conv_created ON messages (conversation_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS feedback (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      legacy_mongo_id TEXT UNIQUE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      message_id TEXT NOT NULL,
      rating SMALLINT NOT NULL CHECK (rating >= 1 AND rating <= 5),
      feedback_text TEXT,
      helpful BOOLEAN NOT NULL,
      categories TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
      used_for_training BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_feedback_user ON feedback (user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_feedback_conv ON feedback (conversation_id);

    CREATE TABLE IF NOT EXISTS knowledge_sources (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      legacy_mongo_id TEXT UNIQUE,
      title TEXT NOT NULL,
      doc_type TEXT NOT NULL DEFAULT 'clinical_guideline'
        CHECK (doc_type IN ('clinical_guideline', 'symptom', 'disease', 'lab_reference', 'medical_info')),
      specialty TEXT NOT NULL DEFAULT 'General physician',
      source TEXT NOT NULL,
      source_url TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      keywords TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
      status TEXT NOT NULL DEFAULT 'pending_review' CHECK (status IN ('pending_review', 'approved', 'inactive')),
      version INTEGER NOT NULL DEFAULT 1,
      submitted_by_admin_id UUID REFERENCES admins(id) ON DELETE SET NULL,
      reviewed_by_admin_id UUID REFERENCES admins(id) ON DELETE SET NULL,
      reviewed_at TIMESTAMPTZ,
      last_indexed_at TIMESTAMPTZ,
      indexing_error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_kb_status_updated ON knowledge_sources (status, updated_at DESC);

    CREATE TABLE IF NOT EXISTS consent_records (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      legacy_mongo_id TEXT UNIQUE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      purpose TEXT NOT NULL CHECK (purpose IN (
        'medical_report_storage',
        'medical_document_processing',
        'ai_report_summary',
        'ai_conversation_storage',
        'share_reports_with_doctor',
        'share_health_info_for_appointment',
        'optional_research_model_improvement'
      )),
      status TEXT NOT NULL DEFAULT 'withdrawn' CHECK (status IN ('granted', 'withdrawn')),
      policy_version TEXT NOT NULL DEFAULT '1.0',
      granted_at TIMESTAMPTZ,
      withdrawn_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (user_id, purpose)
    );
    CREATE INDEX IF NOT EXISTS idx_consent_user ON consent_records (user_id);

    CREATE TABLE IF NOT EXISTS consent_history (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      consent_id UUID NOT NULL REFERENCES consent_records(id) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK (status IN ('granted', 'withdrawn')),
      policy_version TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      actor_id TEXT NOT NULL,
      actor_role TEXT NOT NULL DEFAULT 'patient' CHECK (actor_role IN ('patient', 'admin', 'system')),
      ip TEXT NOT NULL DEFAULT '',
      correlation_id TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_consent_hist_cid ON consent_history (consent_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      legacy_mongo_id TEXT UNIQUE,
      event_type TEXT NOT NULL,
      actor_id TEXT,
      actor_role TEXT NOT NULL CHECK (actor_role IN ('patient', 'doctor', 'admin', 'system', 'anonymous')),
      target_type TEXT,
      target_id TEXT,
      result TEXT NOT NULL CHECK (result IN ('success', 'failure', 'denied')),
      correlation_id TEXT NOT NULL,
      ip TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_audit_ts_event ON audit_logs (timestamp DESC, event_type);
    CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_logs (actor_id, timestamp DESC);

    CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
    RETURNS TRIGGER AS $$
    BEGIN
      RAISE EXCEPTION 'Audit logs are immutable and cannot be modified or deleted';
    END;
    $$ LANGUAGE plpgsql;

    DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
    CREATE TRIGGER trg_audit_logs_immutable
      BEFORE UPDATE OR DELETE ON audit_logs
      FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();

    CREATE TABLE IF NOT EXISTS legacy_id_mapping (
      source_collection TEXT NOT NULL,
      legacy_mongo_id TEXT NOT NULL,
      pg_uuid UUID NOT NULL,
      migrated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (source_collection, legacy_mongo_id)
    );

    CREATE TABLE IF NOT EXISTS migration_runs (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      mode TEXT NOT NULL,
      status TEXT NOT NULL,
      summary JSONB NOT NULL DEFAULT '{}'::jsonb,
      started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      completed_at TIMESTAMPTZ
    );
  `);
}

export async function down(knex) {
  await knex.raw(`
    DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
    DROP FUNCTION IF EXISTS prevent_audit_log_mutation();
    DROP TABLE IF EXISTS
      migration_runs,
      legacy_id_mapping,
      audit_logs,
      consent_history,
      consent_records,
      knowledge_sources,
      feedback,
      messages,
      conversations,
      medical_documents,
      health_profile_medications,
      health_profile_allergies,
      health_profile_conditions,
      health_profiles,
      consultation_notes,
      payments,
      doctor_blocked_slots,
      appointments,
      account_sessions,
      doctor_verifications,
      doctor_profiles,
      specialties,
      admins,
      users
    CASCADE;
  `);
}
