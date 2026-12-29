/**
 * Shared PostgreSQL row -> API DTO mappers keeping REST contracts consistent for React & FastAPI clients.
 */

export const mapUserRow = (r) => {
    if (!r) return null;
    return {
        _id: r.id,
        id: r.id,
        name: r.name,
        email: r.email,
        password: r.password_hash,
        image: r.image,
        address: r.address || { line1: '', line2: '' },
        gender: r.gender || 'Not Selected',
        dob: r.dob || 'Not Selected',
        phone: r.phone || '000000000',
        status: r.status,
        isEmailVerified: Boolean(r.is_email_verified),
        emailVerificationTokenHash: r.email_verification_token_hash,
        emailVerificationExpires: r.email_verification_expires,
        passwordResetTokenHash: r.password_reset_token_hash,
        passwordResetExpires: r.password_reset_expires,
        failedLoginAttempts: r.failed_login_attempts || 0,
        lockUntil: r.lock_until,
        passwordChangedAt: r.password_changed_at,
        deletionRequestedAt: r.deletion_requested_at,
        deletedAt: r.deleted_at,
        createdAt: r.created_at,
        updatedAt: r.updated_at
    };
};

export const mapAdminRow = (r) => {
    if (!r) return null;
    return {
        _id: r.id,
        id: r.id,
        name: r.name,
        email: r.email,
        passwordHash: r.password_hash,
        role: r.role,
        permissions: r.permissions || [],
        status: r.status,
        mfaEnabled: Boolean(r.mfa_enabled),
        mfaSecretEncrypted: r.mfa_secret_encrypted,
        failedLoginAttempts: r.failed_login_attempts || 0,
        lockUntil: r.lock_until,
        lastLoginAt: r.last_login_at,
        passwordChangedAt: r.password_changed_at,
        createdAt: r.created_at,
        updatedAt: r.updated_at
    };
};

export const mapDoctorRow = (r) => {
    if (!r) return null;
    return {
        _id: r.id,
        id: r.id,
        specialtyId: r.specialty_id,
        name: r.name,
        email: r.email,
        password: r.password_hash,
        image: r.image,
        speciality: r.speciality,
        degree: r.degree,
        experience: r.experience,
        about: r.about,
        available: Boolean(r.available),
        fees: Number(r.fees),
        address: r.address || {},
        slots_booked: r.slots_booked || {},
        status: r.status,
        verificationStatus: r.verification_status,
        registrationNumber: r.registration_number || '',
        issuingAuthority: r.issuing_authority || '',
        verificationDate: r.verification_date,
        licenseExpiryDate: r.license_expiry_date,
        verificationNotes: r.verification_notes || '',
        verifiedBy: r.verified_by_admin_id,
        isEmailVerified: Boolean(r.is_email_verified),
        passwordResetTokenHash: r.password_reset_token_hash,
        passwordResetExpires: r.password_reset_expires,
        failedLoginAttempts: r.failed_login_attempts || 0,
        lockUntil: r.lock_until,
        passwordChangedAt: r.password_changed_at,
        date: Number(r.listed_at),
        createdAt: r.created_at,
        updatedAt: r.updated_at
    };
};

export const mapAppointmentRow = (r) => {
    if (!r) return null;
    return {
        _id: r.id,
        id: r.id,
        userId: r.user_id,
        docId: r.doctor_id,
        slotDate: r.slot_date,
        slotTime: r.slot_time,
        slotAt: r.slot_at,
        userData: r.user_snapshot || {},
        docData: r.doctor_snapshot || {},
        amount: Number(r.amount),
        date: Number(r.booked_timestamp_ms),
        cancelled: Boolean(r.cancelled),
        cancelledBy: r.cancelled_by || null,
        cancelledAt: r.cancelled_at,
        payment: Boolean(r.payment_completed),
        razorpayOrderId: r.razorpay_order_id || null,
        razorpayPaymentId: r.razorpay_payment_id || null,
        paidAt: r.paid_at,
        isCompleted: Boolean(r.is_completed),
        idempotencyKey: r.idempotency_key || null,
        createdAt: r.created_at,
        updatedAt: r.updated_at
    };
};

export const mapDocumentRow = (r) => {
    if (!r) return null;
    return {
        _id: r.id,
        id: r.id,
        userId: r.user_id,
        storageKey: r.storage_key,
        originalName: r.original_name,
        mimeType: r.mime_type,
        sizeBytes: Number(r.size_bytes),
        sha256Checksum: r.sha256_checksum,
        encryption: r.encryption_meta || {},
        malwareScanStatus: r.malware_scan_status,
        reportType: r.report_type,
        processingStatus: r.processing_status,
        processingError: r.processing_error,
        aiSummary: r.ai_summary || { unverified: true },
        doctorReview: {
            status: r.doctor_review_status || 'pending',
            reviewedByDoctorId: r.reviewed_by_doctor_id || null,
            reviewedAt: r.reviewed_at || null,
            reviewNote: r.review_note || null
        },
        sharedWithDoctors: r.shared_with_doctor_ids || [],
        linkedAppointmentIds: r.linked_appointment_ids || [],
        retentionLockUntil: r.retention_lock_until,
        deletedAt: r.deleted_at,
        deletionReason: r.deletion_reason,
        createdAt: r.created_at,
        updatedAt: r.updated_at
    };
};

export const mapConsultationNoteRow = (r) => {
    if (!r) return null;
    return {
        _id: r.id,
        id: r.id,
        appointmentId: r.appointment_id,
        docId: r.doctor_id,
        userId: r.user_id,
        chiefComplaint: r.chief_complaint || '',
        clinicalObservations: r.clinical_observations || '',
        assessmentNote: r.assessment_note,
        followUpPlan: r.follow_up_plan || '',
        visibleToPatient: Boolean(r.visible_to_patient),
        source: r.source,
        lastEditedByDoctorId: r.last_edited_by_doctor_id,
        createdAt: r.created_at,
        updatedAt: r.updated_at
    };
};

export const mapConversationRow = (r, messageRows = []) => {
    if (!r) return null;
    return {
        _id: r.id,
        id: r.id,
        userId: r.user_id,
        title: r.title,
        status: r.status,
        deletedAt: r.deleted_at,
        metadata: r.metadata || {},
        messages: messageRows.map((m) => ({
            _id: m.id,
            id: m.id,
            role: m.role,
            content: m.content,
            timestamp: m.created_at,
            metadata: m.metadata || {}
        })),
        createdAt: r.created_at,
        updatedAt: r.updated_at
    };
};

export const mapFeedbackRow = (r) => {
    if (!r) return null;
    return {
        _id: r.id,
        id: r.id,
        userId: r.user_id,
        conversationId: r.conversation_id,
        messageId: r.message_id,
        rating: Number(r.rating),
        feedback: r.feedback_text,
        helpful: Boolean(r.helpful),
        categories: r.categories || [],
        usedForTraining: Boolean(r.used_for_training),
        createdAt: r.created_at,
        updatedAt: r.updated_at
    };
};

export const mapKnowledgeSourceRow = (r) => {
    if (!r) return null;
    return {
        _id: r.id,
        id: r.id,
        title: r.title,
        docType: r.doc_type,
        specialty: r.specialty,
        source: r.source,
        sourceUrl: r.source_url,
        content: r.content,
        keywords: r.keywords || [],
        status: r.status,
        version: Number(r.version),
        submittedByAdminId: r.submitted_by_admin_id,
        reviewedByAdminId: r.reviewed_by_admin_id,
        reviewedAt: r.reviewed_at,
        lastIndexedAt: r.last_indexed_at,
        indexingError: r.indexing_error,
        createdAt: r.created_at,
        updatedAt: r.updated_at
    };
};

export const mapAuditLogRow = (r) => {
    if (!r) return null;
    return {
        _id: r.id,
        id: r.id,
        eventType: r.event_type,
        actorId: r.actor_id,
        actorRole: r.actor_role,
        targetType: r.target_type,
        targetId: r.target_id,
        result: r.result,
        correlationId: r.correlation_id,
        ip: r.ip,
        userAgent: r.user_agent,
        metadata: r.metadata || {},
        timestamp: r.timestamp
    };
};
