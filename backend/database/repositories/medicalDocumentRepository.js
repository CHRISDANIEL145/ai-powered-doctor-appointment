import { getDb, isValidUuid } from '../connection.js';
import { mapDocumentRow } from './mappers.js';

export const createDocument = async (docData) => {
    const [row] = await getDb()('medical_documents')
        .insert({
            user_id: docData.userId,
            storage_key: docData.storageKey,
            original_name: docData.originalName,
            mime_type: docData.mimeType,
            size_bytes: Number(docData.sizeBytes),
            sha256_checksum: docData.sha256Checksum,
            encryption_meta: JSON.stringify(docData.encryption || {}),
            malware_scan_status: docData.malwareScanStatus || 'clean',
            report_type: docData.reportType || 'general',
            processing_status: docData.processingStatus || 'uploaded',
            processing_error: docData.processingError || null,
            ai_summary: JSON.stringify(docData.aiSummary || { unverified: true }),
            shared_with_doctor_ids: docData.sharedWithDoctors || [],
            linked_appointment_ids: docData.linkedAppointmentIds || []
        })
        .returning('*');
    return mapDocumentRow(row);
};

export const findById = async (id) => {
    if (!isValidUuid(id)) return null;
    const row = await getDb()('medical_documents').where({ id }).first();
    return mapDocumentRow(row);
};

export const findActiveById = async (id) => {
    if (!isValidUuid(id)) return null;
    const row = await getDb()('medical_documents').where({ id }).whereNull('deleted_at').first();
    return mapDocumentRow(row);
};

export const listByUser = async (userId, { limit = 50 } = {}) => {
    if (!isValidUuid(userId)) return [];
    const rows = await getDb()('medical_documents')
        .where({ user_id: userId })
        .whereNull('deleted_at')
        .orderBy('created_at', 'desc')
        .limit(limit);
    return rows.map(mapDocumentRow);
};

export const listSharedWithDoctor = async (patientId, doctorId, { limit = 50 } = {}) => {
    if (!isValidUuid(patientId)) return [];
    const rows = await getDb()('medical_documents')
        .where({ user_id: patientId })
        .whereNull('deleted_at')
        .andWhere(function () {
            this.whereRaw('cardinality(shared_with_doctor_ids) = 0')
                .orWhereRaw('? = ANY(shared_with_doctor_ids)', [String(doctorId)]);
        })
        .orderBy('created_at', 'desc')
        .limit(limit);
    return rows.map(mapDocumentRow);
};

export const updateProcessing = async (id, patch) => {
    if (!isValidUuid(id)) return null;
    const upd = { updated_at: new Date() };
    if (patch.processingStatus !== undefined) upd.processing_status = patch.processingStatus;
    if (patch.processingError !== undefined) upd.processing_error = patch.processingError;
    if (patch.aiSummary !== undefined) upd.ai_summary = JSON.stringify(patch.aiSummary);
    const [row] = await getDb()('medical_documents').where({ id }).update(upd).returning('*');
    return mapDocumentRow(row);
};

export const updateDoctorReview = async (id, { status, reviewedByDoctorId, reviewNote = null }) => {
    if (!isValidUuid(id)) return null;
    const [row] = await getDb()('medical_documents')
        .where({ id })
        .update({
            doctor_review_status: status,
            reviewed_by_doctor_id: isValidUuid(reviewedByDoctorId) ? reviewedByDoctorId : null,
            reviewed_at: new Date(),
            review_note: reviewNote,
            updated_at: new Date()
        })
        .returning('*');
    return mapDocumentRow(row);
};

export const softDeleteById = async (id, reason = 'patient_deleted') => {
    if (!isValidUuid(id)) return null;
    const [row] = await getDb()('medical_documents')
        .where({ id })
        .update({
            deleted_at: new Date(),
            deletion_reason: reason,
            updated_at: new Date()
        })
        .returning('*');
    return mapDocumentRow(row);
};

export const clearSharedDoctorsForUser = async (userId) => {
    if (!isValidUuid(userId)) return;
    await getDb()('medical_documents')
        .where({ user_id: userId })
        .whereNull('deleted_at')
        .update({ shared_with_doctor_ids: [], updated_at: new Date() });
};

export const softDeleteUnlockedForUser = async (userId, now = new Date()) => {
    if (!isValidUuid(userId)) return;
    await getDb()('medical_documents')
        .where({ user_id: userId })
        .whereNull('deleted_at')
        .andWhere(function () {
            this.whereNull('retention_lock_until').orWhere('retention_lock_until', '<=', now);
        })
        .update({
            deleted_at: now,
            deletion_reason: 'consent_withdrawn',
            updated_at: now
        });
};

export const countDocuments = async ({ userId = null, reviewed = null, start = null, end = null } = {}) => {
    const q = getDb()('medical_documents').whereNull('deleted_at');
    if (userId && isValidUuid(userId)) q.andWhere({ user_id: userId });
    if (reviewed === true) q.whereIn('doctor_review_status', ['reviewed', 'needs_attention']);
    if (start) q.andWhere('created_at', '>=', start);
    if (end) q.andWhere('created_at', '<=', end);
    const [{ cnt }] = await q.count('* as cnt');
    return Number(cnt || 0);
};

export const countDocumentsByStatus = async ({ start = null, end = null } = {}) => {
    const db = getDb();
    const q = db('medical_documents').whereNull('deleted_at');
    if (start) q.andWhere('created_at', '>=', start);
    if (end) q.andWhere('created_at', '<=', end);
    const rows = await q.select('processing_status').count('* as cnt').groupBy('processing_status');
    return rows.map((r) => ({ status: r.processing_status || 'uploaded', count: Number(r.cnt || 0) }));
};

export const listUnlockedForUser = async (userId, now = new Date()) => {
    if (!isValidUuid(userId)) return [];
    const rows = await getDb()('medical_documents')
        .where({ user_id: userId })
        .whereNull('deleted_at')
        .andWhere(function () {
            this.whereNull('retention_lock_until').orWhere('retention_lock_until', '<=', now);
        });
    return rows.map(mapDocumentRow);
};

export const markErasedByIds = async (ids, now = new Date()) => {
    const validIds = (ids || []).filter(isValidUuid);
    if (!validIds.length) return;
    await getDb()('medical_documents')
        .whereIn('id', validIds)
        .update({
            deleted_at: now,
            deletion_reason: 'patient_erasure_request',
            shared_with_doctor_ids: [],
            updated_at: now
        });
};
