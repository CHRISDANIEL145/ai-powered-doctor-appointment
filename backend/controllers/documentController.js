import axios from 'axios';
import { isValidUuid } from '../database/connection.js';
import * as medicalDocumentRepo from '../database/repositories/medicalDocumentRepository.js';
import { checkRequiredConsents, hasActiveConsent } from '../services/consentService.js';
import { recordAuditEvent } from '../services/auditService.js';
import {
    ALLOWED_DOCUMENT_MIMES,
    canDoctorAccessPatientDocuments,
    encryptAndStoreDocument,
    readDecryptedDocument,
    scanDocumentForMalware,
    unlinkVaultBlob,
    validateDocumentSignature
} from '../services/documentService.js';

const AI_SERVICE_URL = process.env.AI_SERVICE_URL || 'http://localhost:8000';
const AI_REQUEST_TIMEOUT_MS = Number(process.env.AI_REQUEST_TIMEOUT_MS) || 45000;
const getInternalToken = () => process.env.INTERNAL_AI_SERVICE_TOKEN || 'prescripto_local_internal_ai_token';

const sanitizeDocumentMetadata = (doc) => ({
    _id: doc._id,
    userId: doc.userId,
    originalName: doc.originalName,
    mimeType: doc.mimeType,
    sizeBytes: doc.sizeBytes,
    reportType: doc.reportType,
    processingStatus: doc.processingStatus || (doc.aiSummary?.summary ? 'completed' : 'uploaded'),
    processingError: doc.processingError || null,
    aiSummary: doc.aiSummary || null,
    doctorReview: doc.doctorReview || { status: 'pending' },
    sharedWithDoctors: doc.sharedWithDoctors || [],
    linkedAppointmentIds: doc.linkedAppointmentIds || [],
    retentionLockUntil: doc.retentionLockUntil || null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt
});

const runAiAnalysisForVaultDoc = async ({ docRecord, fileBuffer, req, additionalContext = '' }) => {
    await medicalDocumentRepo.updateProcessing(docRecord._id, {
        processingStatus: 'processing',
        processingError: null
    });
    try {
        const FormData = (await import('form-data')).default;
        const formData = new FormData();
        formData.append('file', fileBuffer, {
            filename: docRecord.originalName || 'report_upload',
            contentType: docRecord.mimeType
        });
        if (docRecord.reportType) {
            formData.append('report_type', String(docRecord.reportType).slice(0, 64));
        }
        if (additionalContext) {
            formData.append('additional_context', String(additionalContext).slice(0, 500));
        }

        const response = await axios.post(`${AI_SERVICE_URL}/api/report/scan`, formData, {
            headers: {
                'X-Internal-Service-Token': getInternalToken(),
                'X-Correlation-Id': req.correlationId || '',
                ...formData.getHeaders()
            },
            timeout: AI_REQUEST_TIMEOUT_MS
        });

        const aiData = response.data || {};
        const safetyFlags = Array.isArray(aiData.safety_flags) ? aiData.safety_flags : [];
        const needsReview =
            aiData.urgency_level === 'emergency' ||
            aiData.urgency_level === 'high' ||
            safetyFlags.includes('unreadable_document') ||
            safetyFlags.includes('low_ocr_confidence');

        const updated = await medicalDocumentRepo.updateProcessing(docRecord._id, {
            processingStatus: needsReview ? 'requires_review' : 'completed',
            processingError: null,
            aiSummary: {
                summary: aiData.summary || null,
                findings: Array.isArray(aiData.findings) ? aiData.findings : [],
                abnormalities: Array.isArray(aiData.abnormalities) ? aiData.abnormalities : [],
                followUpRecommendations: Array.isArray(aiData.follow_up_recommendations)
                    ? aiData.follow_up_recommendations
                    : [],
                documentType: aiData.document_type || docRecord.reportType,
                recommendedSpecialty: aiData.recommended_specialty || null,
                urgencyLevel: aiData.urgency_level || null,
                ocrEngine: aiData.ocr_engine || null,
                ocrConfidence:
                    typeof aiData.ocr_confidence === 'number' ? aiData.ocr_confidence : null,
                safetyFlags,
                disclaimer: aiData.disclaimer || null,
                unverified: true,
                generatedAt: new Date()
            }
        });
        return { ok: true, document: updated };
    } catch (error) {
        const failed = await medicalDocumentRepo.updateProcessing(docRecord._id, {
            processingStatus: 'failed',
            processingError: error.message || 'AI analysis unavailable'
        });
        return { ok: false, document: failed, error: error.message };
    }
};

export const uploadMedicalDocument = async (req, res) => {
    try {
        const userId = req.user.id;

        const hasStorageConsent = await hasActiveConsent(userId, 'medical_report_storage');
        if (!hasStorageConsent) {
            await recordAuditEvent({
                eventType: 'DOCUMENT_UPLOAD',
                actorId: userId,
                actorRole: 'patient',
                targetType: 'medical_document',
                result: 'denied',
                correlationId: req.correlationId,
                ip: req.ip,
                metadata: { reason: 'missing_medical_report_storage_consent' }
            });
            return res.status(403).json({
                success: false,
                code: 'CONSENT_REQUIRED',
                message: 'Explicit consent for medical_report_storage is required before uploading reports.'
            });
        }

        if (!req.file) {
            return res.status(400).json({ success: false, message: 'No file uploaded' });
        }

        const { mimetype, buffer, originalname } = req.file;
        if (!ALLOWED_DOCUMENT_MIMES.includes(mimetype)) {
            return res.status(400).json({
                success: false,
                message: 'Unsupported file format. Only PDF, JPEG, PNG, and WebP are allowed.'
            });
        }

        if (!validateDocumentSignature(buffer, mimetype)) {
            await recordAuditEvent({
                eventType: 'DOCUMENT_UPLOAD',
                actorId: userId,
                actorRole: 'patient',
                targetType: 'medical_document',
                result: 'denied',
                correlationId: req.correlationId,
                ip: req.ip,
                metadata: { reason: 'file_signature_mismatch', mimeType: mimetype }
            });
            return res.status(400).json({
                success: false,
                message: 'File signature does not match declared MIME type'
            });
        }

        const scanResult = await scanDocumentForMalware(buffer, mimetype);
        if (!scanResult.clean) {
            await recordAuditEvent({
                eventType: 'DOCUMENT_MALWARE_DETECTED',
                actorId: userId,
                actorRole: 'patient',
                targetType: 'medical_document',
                result: 'denied',
                correlationId: req.correlationId,
                ip: req.ip,
                metadata: { threatName: scanResult.threatName }
            });
            return res.status(400).json({
                success: false,
                message: 'Uploaded file failed security scan'
            });
        }

        const { reportType, appointmentId } = req.body || {};
        if (appointmentId && !isValidUuid(appointmentId)) {
            return res.status(400).json({ success: false, message: 'Invalid appointment ID' });
        }

        let storedDoc = await encryptAndStoreDocument({
            userId,
            fileBuffer: buffer,
            originalName: originalname,
            mimeType: mimetype,
            reportType,
            linkedAppointmentId: appointmentId || null,
            processingStatus: req.body?.analyze === 'true' ? 'queued' : 'uploaded'
        });

        await recordAuditEvent({
            eventType: 'DOCUMENT_UPLOAD',
            actorId: userId,
            actorRole: 'patient',
            targetType: 'medical_document',
            targetId: storedDoc._id,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip,
            metadata: { mimeType: mimetype, sizeBytes: buffer.length, reportType: storedDoc.reportType }
        });

        if (req.body?.analyze === 'true') {
            const aiConsent = await checkRequiredConsents(userId, [
                'medical_document_processing',
                'ai_report_summary'
            ]);
            if (aiConsent.ok) {
                const aiOutcome = await runAiAnalysisForVaultDoc({
                    docRecord: storedDoc,
                    fileBuffer: buffer,
                    req,
                    additionalContext: req.body?.additionalContext || ''
                });
                storedDoc = aiOutcome.document || storedDoc;
            }
        }

        return res.status(201).json({
            success: true,
            message: 'Medical document stored securely',
            document: sanitizeDocumentMetadata(storedDoc)
        });
    } catch (error) {
        console.error('Upload medical document error:', error.message);
        return res.status(500).json({ success: false, message: 'Failed to store medical document' });
    }
};

export const listMyDocuments = async (req, res) => {
    try {
        const docs = await medicalDocumentRepo.listByUser(req.user.id);

        return res.status(200).json({
            success: true,
            documents: docs.map(sanitizeDocumentMetadata)
        });
    } catch (error) {
        console.error('List documents error:', error.message);
        return res.status(500).json({ success: false, message: 'Failed to list medical documents' });
    }
};

export const listPatientDocumentsForDoctor = async (req, res) => {
    try {
        const doctorId = req.doctor.docId;
        const { patientId } = req.params;

        if (!isValidUuid(patientId)) {
            return res.status(400).json({ success: false, message: 'Invalid patient ID' });
        }

        const access = await canDoctorAccessPatientDocuments({ doctorId, patientId });
        if (!access.allowed) {
            await recordAuditEvent({
                eventType: 'PATIENT_RECORD_ACCESS',
                actorId: doctorId,
                actorRole: 'doctor',
                targetType: 'patient_documents',
                targetId: patientId,
                result: 'denied',
                correlationId: req.correlationId,
                ip: req.ip,
                metadata: { reason: access.reason }
            });
            return res.status(403).json({ success: false, message: access.reason });
        }

        const docs = await medicalDocumentRepo.listByUser(patientId);

        await recordAuditEvent({
            eventType: 'PATIENT_RECORD_ACCESS',
            actorId: doctorId,
            actorRole: 'doctor',
            targetType: 'patient_documents',
            targetId: patientId,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip,
            metadata: { count: docs.length }
        });

        return res.status(200).json({
            success: true,
            documents: docs.map(sanitizeDocumentMetadata)
        });
    } catch (error) {
        console.error('List patient documents for doctor error:', error.message);
        return res.status(500).json({ success: false, message: 'Failed to retrieve patient documents' });
    }
};

export const downloadMedicalDocument = async (req, res) => {
    try {
        const { documentId } = req.params;
        if (!isValidUuid(documentId)) {
            return res.status(400).json({ success: false, message: 'Invalid document ID' });
        }

        const docRecord = await medicalDocumentRepo.findActiveById(documentId);
        if (!docRecord) {
            return res.status(404).json({ success: false, message: 'Document not found' });
        }

        const { id: actorId, role: actorRole } = req.auth;
        let authorized = false;
        let denyReason = 'Unauthorized document access';

        if (actorRole === 'patient') {
            authorized = String(docRecord.userId) === String(actorId);
        } else if (actorRole === 'doctor') {
            const access = await canDoctorAccessPatientDocuments({
                doctorId: actorId,
                patientId: docRecord.userId
            });
            authorized = access.allowed;
            denyReason = access.reason || denyReason;
        }

        if (!authorized) {
            await recordAuditEvent({
                eventType: 'DOCUMENT_DOWNLOAD',
                actorId,
                actorRole,
                targetType: 'medical_document',
                targetId: documentId,
                result: 'denied',
                correlationId: req.correlationId,
                ip: req.ip,
                metadata: { reason: denyReason }
            });
            return res.status(403).json({ success: false, message: denyReason });
        }

        const buffer = await readDecryptedDocument(docRecord);

        await recordAuditEvent({
            eventType: 'DOCUMENT_DOWNLOAD',
            actorId,
            actorRole,
            targetType: 'medical_document',
            targetId: documentId,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip
        });

        res.setHeader('Content-Type', docRecord.mimeType);
        res.setHeader('Content-Disposition', `attachment; filename="${docRecord.originalName}"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'no-store');
        return res.status(200).send(buffer);
    } catch (error) {
        console.error('Download medical document error:', error.message);
        return res.status(500).json({ success: false, message: 'Failed to download document' });
    }
};

export const deleteMedicalDocument = async (req, res) => {
    try {
        const { documentId } = req.params;
        const userId = req.user.id;

        if (!isValidUuid(documentId)) {
            return res.status(400).json({ success: false, message: 'Invalid document ID' });
        }

        const docRecord = await medicalDocumentRepo.findActiveById(documentId);
        if (!docRecord) {
            return res.status(404).json({ success: false, message: 'Document not found' });
        }

        if (String(docRecord.userId) !== String(userId)) {
            await recordAuditEvent({
                eventType: 'DOCUMENT_DELETE',
                actorId: userId,
                actorRole: 'patient',
                targetType: 'medical_document',
                targetId: documentId,
                result: 'denied',
                correlationId: req.correlationId,
                ip: req.ip,
                metadata: { reason: 'not_owner' }
            });
            return res.status(403).json({ success: false, message: 'Unauthorized action' });
        }

        if (docRecord.retentionLockUntil && docRecord.retentionLockUntil > new Date()) {
            return res.status(409).json({
                success: false,
                message: 'Document cannot be deleted while under mandatory clinical retention period'
            });
        }

        await medicalDocumentRepo.softDeleteById(documentId, 'patient_requested');
        await unlinkVaultBlob(docRecord.storageKey);

        await recordAuditEvent({
            eventType: 'DOCUMENT_DELETE',
            actorId: userId,
            actorRole: 'patient',
            targetType: 'medical_document',
            targetId: documentId,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip
        });

        return res.status(200).json({ success: true, message: 'Medical document deleted' });
    } catch (error) {
        console.error('Delete medical document error:', error.message);
        return res.status(500).json({ success: false, message: 'Failed to delete document' });
    }
};

export const analyzeStoredMedicalDocument = async (req, res) => {
    try {
        const { documentId } = req.params;
        const userId = req.user.id;
        if (!isValidUuid(documentId)) {
            return res.status(400).json({ success: false, message: 'Invalid document ID' });
        }

        const consentCheck = await checkRequiredConsents(userId, [
            'medical_document_processing',
            'ai_report_summary'
        ]);
        if (!consentCheck.ok) {
            return res.status(403).json({
                success: false,
                code: 'CONSENT_REQUIRED',
                missingConsents: consentCheck.missing,
                message: 'Explicit consent for medical_document_processing and ai_report_summary is required.'
            });
        }

        const docRecord = await medicalDocumentRepo.findActiveById(documentId);
        if (!docRecord || String(docRecord.userId) !== String(userId)) {
            return res.status(404).json({ success: false, message: 'Document not found' });
        }

        const fileBuffer = await readDecryptedDocument(docRecord);
        const outcome = await runAiAnalysisForVaultDoc({
            docRecord,
            fileBuffer,
            req,
            additionalContext: req.body?.additionalContext || ''
        });

        await recordAuditEvent({
            eventType: 'AI_REQUEST',
            actorId: userId,
            actorRole: 'patient',
            targetType: 'medical_document',
            targetId: documentId,
            result: outcome.ok ? 'success' : 'failure',
            correlationId: req.correlationId,
            ip: req.ip
        });

        return res.status(outcome.ok ? 200 : 503).json({
            success: outcome.ok,
            message: outcome.ok ? 'Document analysis completed' : 'AI service temporarily unavailable; document remains safely stored',
            document: sanitizeDocumentMetadata(outcome.document || docRecord)
        });
    } catch (error) {
        console.error('Analyze stored document error:', error.message);
        return res.status(500).json({ success: false, message: 'Failed to analyze stored document' });
    }
};

export const reviewDocumentByDoctor = async (req, res) => {
    try {
        const doctorId = req.doctor.docId;
        const { documentId } = req.params;
        const { status = 'reviewed', reviewNote = '' } = req.body || {};

        if (!isValidUuid(documentId)) {
            return res.status(400).json({ success: false, message: 'Invalid document ID' });
        }
        if (!['pending', 'reviewed', 'needs_attention'].includes(status)) {
            return res.status(400).json({ success: false, message: 'Invalid review status' });
        }

        const docRecord = await medicalDocumentRepo.findActiveById(documentId);
        if (!docRecord) {
            return res.status(404).json({ success: false, message: 'Document not found' });
        }

        const access = await canDoctorAccessPatientDocuments({
            doctorId,
            patientId: docRecord.userId
        });
        if (!access.allowed) {
            await recordAuditEvent({
                eventType: 'PATIENT_RECORD_ACCESS',
                actorId: doctorId,
                actorRole: 'doctor',
                targetType: 'medical_document',
                targetId: documentId,
                result: 'denied',
                correlationId: req.correlationId,
                ip: req.ip,
                metadata: { reason: access.reason }
            });
            return res.status(403).json({ success: false, message: access.reason });
        }

        const updated = await medicalDocumentRepo.updateDoctorReview(documentId, {
            status,
            reviewedByDoctorId: String(doctorId),
            reviewNote: String(reviewNote || '').trim().slice(0, 1000)
        });

        await recordAuditEvent({
            eventType: 'DOCTOR_DOCUMENT_REVIEW',
            actorId: doctorId,
            actorRole: 'doctor',
            targetType: 'medical_document',
            targetId: documentId,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip,
            metadata: { status }
        });

        return res.status(200).json({
            success: true,
            message: `Document marked as ${status}`,
            document: sanitizeDocumentMetadata(updated)
        });
    } catch (error) {
        console.error('Review document error:', error.message);
        return res.status(500).json({ success: false, message: 'Failed to update review status' });
    }
};
