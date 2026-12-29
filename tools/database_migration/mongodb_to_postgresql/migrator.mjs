/**
 * Standalone Resumable MongoDB -> PostgreSQL 19 Migration & Reconciliation Toolkit (Stage 7.5)
 *
 * Modes:
 *   --mode=inventory | dry-run | full | validate | rollback
 *
 * Privacy guarantee: never logs patient names, emails, report text, passwords, or tokens.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import knexLib from 'knex';

const CANONICAL_SPECIALTIES = new Set([
    'General physician',
    'Gynecologist',
    'Dermatologist',
    'Pediatricians',
    'Neurologist',
    'Gastroenterologist'
]);

export const safeDate = (val, fallback = null) => {
    if (val === null || val === undefined || val === '') return fallback;
    const d = val instanceof Date ? val : new Date(val);
    return Number.isNaN(d.getTime()) ? fallback : d;
};

export const safeMoney = (val, fallback = 0) => {
    const n = Number(val);
    if (!Number.isFinite(n) || n < 0) return Number(fallback).toFixed(2);
    return n.toFixed(2);
};

export class IdMapper {
    constructor(pg) {
        this.pg = pg;
        this.cache = new Map();
    }

    async loadExisting() {
        const rows = await this.pg('legacy_id_mapping').select('source_collection', 'legacy_mongo_id', 'pg_uuid');
        for (const r of rows) {
            this.cache.set(`${r.source_collection}:${r.legacy_mongo_id}`, r.pg_uuid);
        }
    }

    async getOrCreate(collection, legacyId, dryRun = false, trx = null) {
        if (!legacyId) return null;
        const keyStr = String(legacyId);
        const cacheKey = `${collection}:${keyStr}`;
        if (this.cache.has(cacheKey)) return this.cache.get(cacheKey);
        const uuid = crypto.randomUUID();
        this.cache.set(cacheKey, uuid);
        if (!dryRun) {
            await (trx || this.pg)('legacy_id_mapping')
                .insert({ source_collection: collection, legacy_mongo_id: keyStr, pg_uuid: uuid })
                .onConflict(['source_collection', 'legacy_mongo_id'])
                .ignore();
        }
        return uuid;
    }

    lookup(collection, legacyId) {
        if (!legacyId) return null;
        return this.cache.get(`${collection}:${String(legacyId)}`) || null;
    }
}

export async function runMigrationTool({
    mongoDb,
    pgUrl,
    mode = 'inventory',
    batchSize = 200,
    reportDir = null
}) {
    const pg = knexLib({ client: 'pg', connection: pgUrl, pool: { min: 1, max: 10 } });
    const dryRun = mode === 'dry-run';
    const failures = [];
    const summary = { mode, collections: {}, inserted: {}, skippedOrExisting: {} };

    try {
        const colInfos = await mongoDb.listCollections().toArray();
        const colNames = colInfos.map((c) => c.name).filter((n) => !n.startsWith('system.'));
        for (const name of colNames) {
            summary.collections[name] = await mongoDb.collection(name).countDocuments();
        }

        if (mode === 'inventory') {
            return { ok: true, summary, failures };
        }

        if (mode === 'rollback') {
            await pg('migration_runs').where({ status: 'completed' }).update({ status: 'rolled_back' });
            return { ok: true, summary: { ...summary, message: 'Marked completed migration run state rolled_back; target tables preserved unless truncated.' }, failures };
        }

        const mapper = new IdMapper(pg);
        await mapper.loadExisting();

        if (mode === 'validate') {
            const counts = {
                users: Number((await pg('users').count('* as c'))[0].c),
                admins: Number((await pg('admins').count('* as c'))[0].c),
                doctor_profiles: Number((await pg('doctor_profiles').count('* as c'))[0].c),
                appointments: Number((await pg('appointments').count('* as c'))[0].c),
                payments: Number((await pg('payments').count('* as c'))[0].c),
                health_profiles: Number((await pg('health_profiles').count('* as c'))[0].c),
                medical_documents: Number((await pg('medical_documents').count('* as c'))[0].c),
                conversations: Number((await pg('conversations').count('* as c'))[0].c),
                messages: Number((await pg('messages').count('* as c'))[0].c),
                feedback: Number((await pg('feedback').count('* as c'))[0].c),
                consent_records: Number((await pg('consent_records').count('* as c'))[0].c),
                consultation_notes: Number((await pg('consultation_notes').count('* as c'))[0].c),
                knowledge_sources: Number((await pg('knowledge_sources').count('* as c'))[0].c),
                audit_logs: Number((await pg('audit_logs').count('* as c'))[0].c)
            };
            const [{ c: orphanAppts }] = await pg('appointments as a')
                .leftJoin('users as u', 'a.user_id', 'u.id')
                .leftJoin('doctor_profiles as d', 'a.doctor_id', 'd.id')
                .whereNull('u.id')
                .orWhereNull('d.id')
                .count('* as c');
            const [{ c: orphanMsgs }] = await pg('messages as m')
                .leftJoin('conversations as c', 'm.conversation_id', 'c.id')
                .whereNull('c.id')
                .count('* as c');
            const [{ c: badMoney }] = await pg('appointments').where('amount', '<', 0).count('* as c');

            return {
                ok: Number(orphanAppts) === 0 && Number(orphanMsgs) === 0 && Number(badMoney) === 0,
                summary: { ...summary, pgCounts: counts, orphanAppointments: Number(orphanAppts), orphanMessages: Number(orphanMsgs), invalidMoneyRows: Number(badMoney) },
                failures
            };
        }

        const specRows = await pg('specialties').select('id', 'name');
        const specByName = new Map(specRows.map((s) => [s.name, s.id]));

        let runId = null;
        if (!dryRun) {
            const [runRow] = await pg('migration_runs').insert({ mode, status: 'running', summary: JSON.stringify(summary.collections) }).returning('id');
            runId = runRow.id;
        }

        const processBatches = async (colName, handler) => {
            if (!colNames.includes(colName)) return;
            let count = 0;
            const cursor = mongoDb.collection(colName).find({}).batchSize(batchSize);
            for await (const doc of cursor) {
                try {
                    await handler(doc);
                    count += 1;
                } catch (err) {
                    failures.push({ collection: colName, legacyId: String(doc._id || 'unknown'), error: err.message });
                }
            }
            summary.inserted[colName] = count;
        };

        // 1. Admins
        await processBatches('admins', async (doc) => {
            const id = await mapper.getOrCreate('admins', doc._id, dryRun);
            if (dryRun) return;
            await pg('admins').insert({
                id,
                legacy_mongo_id: String(doc._id),
                name: doc.name || 'Admin',
                email: String(doc.email).toLowerCase(),
                password_hash: doc.passwordHash || '',
                role: 'admin',
                permissions: Array.isArray(doc.permissions) ? doc.permissions : ['doctors:manage'],
                status: doc.status === 'suspended' ? 'suspended' : 'active',
                mfa_enabled: Boolean(doc.mfaEnabled),
                mfa_secret_encrypted: doc.mfaSecretEncrypted || null,
                failed_login_attempts: Number(doc.failedLoginAttempts || 0),
                lock_until: safeDate(doc.lockUntil),
                last_login_at: safeDate(doc.lastLoginAt),
                password_changed_at: safeDate(doc.passwordChangedAt),
                created_at: safeDate(doc.createdAt, new Date()),
                updated_at: safeDate(doc.updatedAt, new Date())
            }).onConflict('legacy_mongo_id').ignore();
        });

        // 2. Users (Patients)
        await processBatches('users', async (doc) => {
            const id = await mapper.getOrCreate('users', doc._id, dryRun);
            if (dryRun) return;
            await pg('users').insert({
                id,
                legacy_mongo_id: String(doc._id),
                name: doc.name || 'Patient',
                email: String(doc.email).toLowerCase(),
                password_hash: doc.password || '',
                image: doc.image || null,
                address: JSON.stringify(doc.address || { line1: '', line2: '' }),
                gender: doc.gender || 'Not Selected',
                dob: doc.dob || 'Not Selected',
                phone: doc.phone || '000000000',
                status: doc.status === 'suspended' ? 'suspended' : 'active',
                is_email_verified: Boolean(doc.isEmailVerified),
                email_verification_token_hash: doc.emailVerificationTokenHash || null,
                email_verification_expires: safeDate(doc.emailVerificationExpires),
                password_reset_token_hash: doc.passwordResetTokenHash || null,
                password_reset_expires: safeDate(doc.passwordResetExpires),
                failed_login_attempts: Number(doc.failedLoginAttempts || 0),
                lock_until: safeDate(doc.lockUntil),
                password_changed_at: safeDate(doc.passwordChangedAt),
                deletion_requested_at: safeDate(doc.deletionRequestedAt),
                deleted_at: safeDate(doc.deletedAt),
                created_at: safeDate(doc.createdAt, new Date()),
                updated_at: safeDate(doc.updatedAt, new Date())
            }).onConflict('legacy_mongo_id').ignore();
        });

        // 3. Doctors + doctor_verifications
        await processBatches('doctors', async (doc) => {
            const id = await mapper.getOrCreate('doctors', doc._id, dryRun);
            const spec = CANONICAL_SPECIALTIES.has(doc.speciality) ? doc.speciality : 'General physician';
            if (dryRun) return;
            const insertedDocRows = await pg('doctor_profiles').insert({
                id,
                legacy_mongo_id: String(doc._id),
                specialty_id: specByName.get(spec) || null,
                speciality: spec,
                name: doc.name || 'Doctor',
                email: String(doc.email).toLowerCase(),
                password_hash: doc.password || '',
                image: doc.image || '',
                degree: doc.degree || '',
                experience: doc.experience || '',
                about: doc.about || '',
                available: doc.available !== false,
                fees: safeMoney(doc.fees, 0),
                address: JSON.stringify(doc.address || {}),
                slots_booked: JSON.stringify(doc.slots_booked || {}),
                status: doc.status === 'suspended' ? 'suspended' : 'active',
                verification_status: doc.verificationStatus || 'pending',
                registration_number: doc.registrationNumber || '',
                issuing_authority: doc.issuingAuthority || '',
                verification_date: safeDate(doc.verificationDate),
                license_expiry_date: safeDate(doc.licenseExpiryDate),
                verification_notes: doc.verificationNotes || '',
                verified_by_admin_id: mapper.lookup('admins', doc.verifiedBy),
                is_email_verified: Boolean(doc.isEmailVerified),
                failed_login_attempts: Number(doc.failedLoginAttempts || 0),
                lock_until: safeDate(doc.lockUntil),
                password_changed_at: safeDate(doc.passwordChangedAt),
                listed_at: Number(doc.date || Date.now()),
                created_at: safeDate(doc.createdAt, new Date()),
                updated_at: safeDate(doc.updatedAt, new Date())
            }).onConflict('legacy_mongo_id').ignore().returning('id');

            if (insertedDocRows.length && doc.verificationStatus && doc.verificationStatus !== 'pending') {
                await pg('doctor_verifications').insert({
                    doctor_id: id,
                    reviewed_by_admin_id: mapper.lookup('admins', doc.verifiedBy),
                    previous_status: 'pending',
                    new_status: doc.verificationStatus,
                    registration_number: doc.registrationNumber || '',
                    issuing_authority: doc.issuingAuthority || '',
                    license_expiry_date: safeDate(doc.licenseExpiryDate),
                    notes: doc.verificationNotes || 'Migrated from MongoDB verification state',
                    verified_at: safeDate(doc.verificationDate, safeDate(doc.updatedAt, new Date()))
                });
            }
        });

        // 4. Appointments + payments + doctor_blocked_slots
        await processBatches('appointments', async (doc) => {
            const id = await mapper.getOrCreate('appointments', doc._id, dryRun);
            const userId = mapper.lookup('users', doc.userId);
            const doctorId = mapper.lookup('doctors', doc.docId);
            if (!userId || !doctorId) {
                throw new Error('Missing userId or docId mapping for appointment');
            }
            if (dryRun) return;
            await pg('appointments').insert({
                id,
                legacy_mongo_id: String(doc._id),
                user_id: userId,
                doctor_id: doctorId,
                slot_date: String(doc.slotDate),
                slot_time: String(doc.slotTime),
                user_snapshot: JSON.stringify(doc.userData || {}),
                doctor_snapshot: JSON.stringify(doc.docData || {}),
                amount: safeMoney(doc.amount, 0),
                booked_timestamp_ms: Number(doc.date || Date.now()),
                cancelled: Boolean(doc.cancelled),
                cancelled_by: doc.cancelledBy || null,
                cancelled_at: safeDate(doc.cancelledAt),
                payment_completed: Boolean(doc.payment),
                razorpay_order_id: doc.razorpayOrderId || null,
                razorpay_payment_id: doc.razorpayPaymentId || null,
                paid_at: safeDate(doc.paidAt),
                is_completed: Boolean(doc.isCompleted),
                idempotency_key: doc.idempotencyKey || null,
                created_at: safeDate(doc.createdAt, new Date()),
                updated_at: safeDate(doc.updatedAt, new Date())
            }).onConflict('legacy_mongo_id').ignore();

            if (!doc.cancelled) {
                await pg('doctor_blocked_slots').insert({
                    doctor_id: doctorId,
                    appointment_id: id,
                    slot_date: String(doc.slotDate),
                    slot_time: String(doc.slotTime),
                    reason: 'booked'
                }).onConflict(['doctor_id', 'slot_date', 'slot_time']).ignore();
            }

            if (doc.payment || doc.razorpayOrderId || doc.razorpayPaymentId) {
                await pg('payments').insert({
                    appointment_id: id,
                    user_id: userId,
                    provider: 'razorpay',
                    razorpay_order_id: doc.razorpayOrderId || null,
                    razorpay_payment_id: doc.razorpayPaymentId || null,
                    amount: safeMoney(doc.amount, 0),
                    currency: 'INR',
                    status: doc.payment ? 'paid' : 'created',
                    verified_at: safeDate(doc.paidAt),
                    created_at: safeDate(doc.createdAt, new Date()),
                    updated_at: safeDate(doc.updatedAt, new Date())
                }).onConflict('appointment_id').ignore();
            }
        });

        // 5. Health Profiles + normalized children
        await processBatches('healthprofiles', async (doc) => {
            const id = await mapper.getOrCreate('healthprofiles', doc._id, dryRun);
            const userId = mapper.lookup('users', doc.userId);
            if (!userId) throw new Error('Missing user mapping for healthProfile');
            if (dryRun) return;
            const insertedHp = await pg('health_profiles').insert({
                id,
                legacy_mongo_id: String(doc._id),
                user_id: userId,
                blood_group: doc.bloodGroup || null,
                height_cm: doc.height ?? null,
                weight_kg: doc.weight ?? null,
                emergency_contact: JSON.stringify(doc.emergencyContact || {}),
                preferences: JSON.stringify(doc.preferences || {}),
                legacy_reports: JSON.stringify(doc.reports || []),
                created_at: safeDate(doc.createdAt, new Date()),
                updated_at: safeDate(doc.updatedAt, new Date())
            }).onConflict('legacy_mongo_id').ignore().returning('id');

            if (!insertedHp.length) return;

            if (Array.isArray(doc.medicalHistory) && doc.medicalHistory.length) {
                await pg('health_profile_conditions').insert(
                    doc.medicalHistory.map((h) => ({
                        health_profile_id: id,
                        condition_name: String(h.condition || ''),
                        diagnosed_date: safeDate(h.diagnosedDate),
                        status: ['active', 'resolved', 'managed'].includes(h.status) ? h.status : 'active',
                        notes: h.notes || ''
                    }))
                );
            }
            if (Array.isArray(doc.allergies) && doc.allergies.length) {
                await pg('health_profile_allergies').insert(
                    doc.allergies.map((a) => ({
                        health_profile_id: id,
                        allergen: String(a.allergen || ''),
                        severity: ['mild', 'moderate', 'severe'].includes(a.severity) ? a.severity : 'moderate',
                        reactions: Array.isArray(a.reactions) ? a.reactions : []
                    }))
                );
            }
            if (Array.isArray(doc.currentMedications) && doc.currentMedications.length) {
                await pg('health_profile_medications').insert(
                    doc.currentMedications.map((m) => ({
                        health_profile_id: id,
                        medication_name: String(m.name || ''),
                        dosage: m.dosage || '',
                        frequency: m.frequency || '',
                        start_date: safeDate(m.startDate)
                    }))
                );
            }
        });

        // 6. Medical Documents
        await processBatches('medicaldocuments', async (doc) => {
            const id = await mapper.getOrCreate('medicaldocuments', doc._id, dryRun);
            const userId = mapper.lookup('users', doc.userId);
            if (!userId) throw new Error('Missing user mapping for medicalDocument');
            if (dryRun) return;
            await pg('medical_documents').insert({
                id,
                legacy_mongo_id: String(doc._id),
                user_id: userId,
                storage_key: doc.storageKey,
                original_name: doc.originalName || 'document',
                mime_type: doc.mimeType || 'application/pdf',
                size_bytes: Number(doc.sizeBytes || 0),
                sha256_checksum: doc.sha256Checksum || '',
                encryption_meta: JSON.stringify(doc.encryption || {}),
                malware_scan_status: doc.malwareScanStatus || 'clean',
                report_type: doc.reportType || 'general',
                processing_status: doc.processingStatus || 'uploaded',
                processing_error: doc.processingError || null,
                ai_summary: JSON.stringify(doc.aiSummary || { unverified: true }),
                doctor_review_status: doc.doctorReview?.status || 'pending',
                reviewed_by_doctor_id: mapper.lookup('doctors', doc.doctorReview?.reviewedByDoctorId),
                reviewed_at: safeDate(doc.doctorReview?.reviewedAt),
                review_note: doc.doctorReview?.reviewNote || null,
                shared_with_doctor_ids: (doc.sharedWithDoctors || []).map((d) => mapper.lookup('doctors', d) || String(d)),
                linked_appointment_ids: (doc.linkedAppointmentIds || []).map((a) => mapper.lookup('appointments', a) || String(a)),
                retention_lock_until: safeDate(doc.retentionLockUntil),
                deleted_at: safeDate(doc.deletedAt),
                deletion_reason: doc.deletionReason || null,
                created_at: safeDate(doc.createdAt, new Date()),
                updated_at: safeDate(doc.updatedAt, new Date())
            }).onConflict('legacy_mongo_id').ignore();
        });

        // 7. Conversations + normalized Messages
        await processBatches('conversations', async (doc) => {
            const id = await mapper.getOrCreate('conversations', doc._id, dryRun);
            const userId = mapper.lookup('users', doc.userId);
            if (!userId) throw new Error('Missing user mapping for conversation');
            if (dryRun) return;
            const insertedConv = await pg('conversations').insert({
                id,
                legacy_mongo_id: String(doc._id),
                user_id: userId,
                title: doc.title || 'Health Consultation',
                status: doc.status === 'archived' ? 'archived' : 'active',
                deleted_at: safeDate(doc.deletedAt),
                metadata: JSON.stringify(doc.metadata || {}),
                created_at: safeDate(doc.createdAt, new Date()),
                updated_at: safeDate(doc.updatedAt, new Date())
            }).onConflict('legacy_mongo_id').ignore().returning('id');

            if (insertedConv.length && Array.isArray(doc.messages) && doc.messages.length) {
                await pg('messages').insert(
                    doc.messages.map((m) => ({
                        legacy_mongo_id: m._id ? String(m._id) : null,
                        conversation_id: id,
                        role: ['user', 'assistant', 'system'].includes(m.role) ? m.role : 'user',
                        content: String(m.content || ''),
                        metadata: JSON.stringify(m.metadata || {}),
                        created_at: safeDate(m.timestamp, safeDate(doc.createdAt, new Date()))
                    }))
                );
            }
        });

        // 8. Feedback
        await processBatches('feedbacks', async (doc) => {
            const id = await mapper.getOrCreate('feedbacks', doc._id, dryRun);
            const userId = mapper.lookup('users', doc.userId);
            const convId = mapper.lookup('conversations', doc.conversationId);
            if (!userId || !convId) throw new Error('Missing user or conversation mapping for feedback');
            if (dryRun) return;
            await pg('feedback').insert({
                id,
                legacy_mongo_id: String(doc._id),
                user_id: userId,
                conversation_id: convId,
                message_id: String(doc.messageId || 'msg'),
                rating: Number(doc.rating || 5),
                feedback_text: doc.feedback || null,
                helpful: Boolean(doc.helpful),
                categories: Array.isArray(doc.categories) ? doc.categories : [],
                used_for_training: Boolean(doc.usedForTraining),
                created_at: safeDate(doc.createdAt, new Date()),
                updated_at: safeDate(doc.updatedAt, new Date())
            }).onConflict('legacy_mongo_id').ignore();
        });

        // 9. Consultation Notes
        await processBatches('consultationnotes', async (doc) => {
            const id = await mapper.getOrCreate('consultationnotes', doc._id, dryRun);
            const apptId = mapper.lookup('appointments', doc.appointmentId);
            const doctorId = mapper.lookup('doctors', doc.docId);
            const userId = mapper.lookup('users', doc.userId);
            if (!apptId || !doctorId || !userId) throw new Error('Missing FK mapping for consultationNote');
            if (dryRun) return;
            await pg('consultation_notes').insert({
                id,
                legacy_mongo_id: String(doc._id),
                appointment_id: apptId,
                doctor_id: doctorId,
                user_id: userId,
                chief_complaint: doc.chiefComplaint || '',
                clinical_observations: doc.clinicalObservations || '',
                assessment_note: doc.assessmentNote || '',
                follow_up_plan: doc.followUpPlan || '',
                visible_to_patient: doc.visibleToPatient !== false,
                source: 'doctor_manual',
                last_edited_by_doctor_id: mapper.lookup('doctors', doc.lastEditedByDoctorId) || doctorId,
                created_at: safeDate(doc.createdAt, new Date()),
                updated_at: safeDate(doc.updatedAt, new Date())
            }).onConflict('legacy_mongo_id').ignore();
        });

        // 10. Knowledge Sources
        await processBatches('knowledgesources', async (doc) => {
            const id = await mapper.getOrCreate('knowledgesources', doc._id, dryRun);
            if (dryRun) return;
            await pg('knowledge_sources').insert({
                id,
                legacy_mongo_id: String(doc._id),
                title: doc.title || 'Guideline',
                doc_type: doc.docType || 'clinical_guideline',
                specialty: CANONICAL_SPECIALTIES.has(doc.specialty) ? doc.specialty : 'General physician',
                source: doc.source || 'Clinical Authority',
                source_url: doc.sourceUrl || '',
                content: doc.content || '',
                keywords: Array.isArray(doc.keywords) ? doc.keywords : [],
                status: doc.status || 'pending_review',
                version: Number(doc.version || 1),
                submitted_by_admin_id: mapper.lookup('admins', doc.submittedByAdminId),
                reviewed_by_admin_id: mapper.lookup('admins', doc.reviewedByAdminId),
                reviewed_at: safeDate(doc.reviewedAt),
                last_indexed_at: safeDate(doc.lastIndexedAt),
                indexing_error: doc.indexingError || null,
                created_at: safeDate(doc.createdAt, new Date()),
                updated_at: safeDate(doc.updatedAt, new Date())
            }).onConflict('legacy_mongo_id').ignore();
        });

        // 11. Consent Records + Consent History
        await processBatches('consents', async (doc) => {
            const id = await mapper.getOrCreate('consents', doc._id, dryRun);
            const userId = mapper.lookup('users', doc.userId);
            if (!userId) throw new Error('Missing user mapping for consent');
            if (dryRun) return;
            const insertedConsent = await pg('consent_records').insert({
                id,
                legacy_mongo_id: String(doc._id),
                user_id: userId,
                purpose: doc.purpose,
                status: doc.status === 'granted' ? 'granted' : 'withdrawn',
                policy_version: doc.policyVersion || '1.0',
                granted_at: safeDate(doc.grantedAt),
                withdrawn_at: safeDate(doc.withdrawnAt),
                created_at: safeDate(doc.createdAt, new Date()),
                updated_at: safeDate(doc.updatedAt, new Date())
            }).onConflict('legacy_mongo_id').ignore().returning('id');

            if (insertedConsent.length && Array.isArray(doc.history) && doc.history.length) {
                await pg('consent_history').insert(
                    doc.history.map((h) => ({
                        consent_id: id,
                        status: h.status === 'granted' ? 'granted' : 'withdrawn',
                        policy_version: h.policyVersion || '1.0',
                        reason: h.reason || '',
                        actor_id: String(h.actorId || userId),
                        actor_role: ['patient', 'admin', 'system'].includes(h.actorRole) ? h.actorRole : 'patient',
                        ip: h.ip || '',
                        correlation_id: h.correlationId || '',
                        created_at: safeDate(h.timestamp, new Date())
                    }))
                );
            }
        });

        // 12. Audit Logs
        await processBatches('auditlogs', async (doc) => {
            const id = await mapper.getOrCreate('auditlogs', doc._id, dryRun);
            if (dryRun) return;
            await pg('audit_logs').insert({
                id,
                legacy_mongo_id: String(doc._id),
                event_type: doc.eventType || 'UNKNOWN_EVENT',
                actor_id: doc.actorId ? String(doc.actorId) : null,
                actor_role: doc.actorRole || 'anonymous',
                target_type: doc.targetType || null,
                target_id: doc.targetId ? String(doc.targetId) : null,
                result: doc.result || 'success',
                correlation_id: doc.correlationId || 'migrated',
                ip: doc.ip || '',
                user_agent: doc.userAgent || '',
                metadata: JSON.stringify(doc.metadata || {}),
                timestamp: safeDate(doc.timestamp, new Date())
            }).onConflict('legacy_mongo_id').ignore();
        });

        if (!dryRun && runId) {
            await pg('migration_runs').where({ id: runId }).update({
                status: failures.length ? 'completed_with_errors' : 'completed',
                summary: JSON.stringify({ ...summary, failureCount: failures.length }),
                completed_at: new Date()
            });
        }

        if (reportDir && failures.length) {
            fs.mkdirSync(reportDir, { recursive: true });
            fs.writeFileSync(path.join(reportDir, `migration-failures-${Date.now()}.json`), JSON.stringify(failures, null, 2));
        }

        return { ok: failures.length === 0, summary, failures };
    } finally {
        await pg.destroy();
    }
}

// CLI execution when invoked directly
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    const { MongoClient } = await import('mongodb');
    const dotenv = (await import('dotenv')).default;
    dotenv.config({ path: path.resolve(process.cwd(), '../../../backend/.env') });

    const modeArg = process.argv.find((a) => a.startsWith('--mode='))?.split('=')[1] || 'inventory';
    const mongoUri = process.env.MONGODB_URI;
    const mongoDbName = process.env.MONGODB_DB || 'prescripto';
    const pgUrl = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
    if (!mongoUri || !pgUrl) {
        console.error('Both MONGODB_URI and MIGRATION_DATABASE_URL/DATABASE_URL are required.');
        process.exit(1);
    }
    const client = new MongoClient(mongoUri, { serverSelectionTimeoutMS: 5000 });
    await client.connect();
    try {
        const res = await runMigrationTool({ mongoDb: client.db(mongoDbName), pgUrl, mode: modeArg });
        console.log(JSON.stringify(res, null, 2));
        process.exit(res.ok ? 0 : 1);
    } finally {
        await client.close();
    }
}
