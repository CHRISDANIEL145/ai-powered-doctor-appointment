import http from 'http';
import https from 'https';
import axios from 'axios';
import { isValidUuid } from '../database/connection.js';
import * as conversationRepo from '../database/repositories/conversationRepository.js';
import * as doctorRepo from '../database/repositories/doctorRepository.js';
import * as feedbackRepo from '../database/repositories/feedbackRepository.js';
import { checkRequiredConsents, hasActiveConsent } from '../services/consentService.js';
import { recordAuditEvent } from '../services/auditService.js';
import { recordAiProxyMetric } from '../services/observabilityService.js';
import {
    ALLOWED_DOCUMENT_MIMES,
    encryptAndStoreDocument,
    scanDocumentForMalware,
    validateDocumentSignature
} from '../services/documentService.js';

const AI_SERVICE_URL = process.env.AI_SERVICE_URL || 'http://localhost:8000';
const AI_REQUEST_TIMEOUT_MS = Number(process.env.AI_REQUEST_TIMEOUT_MS) || 45000;
const aiHttpAgent = new http.Agent({ keepAlive: true, maxSockets: 64 });
const aiHttpsAgent = new https.Agent({ keepAlive: true, maxSockets: 64 });

const ALLOWED_FEEDBACK_CATEGORIES = new Set([
    'accurate',
    'helpful',
    'clear',
    'relevant',
    'inaccurate',
    'confusing',
    'irrelevant',
    'missing_info',
    'unsafe'
]);

const SPECIALTY_ALIAS = {
    'general physician': 'General physician',
    gp: 'General physician',
    dermatologist: 'Dermatologist',
    gynecologist: 'Gynecologist',
    pediatrician: 'Pediatricians',
    pediatricians: 'Pediatricians',
    neurologist: 'Neurologist',
    gastroenterologist: 'Gastroenterologist'
};

export const getInternalAiServiceToken = () => {
    if (process.env.INTERNAL_AI_SERVICE_TOKEN) {
        return process.env.INTERNAL_AI_SERVICE_TOKEN;
    }
    if (process.env.NODE_ENV === 'production') {
        throw new Error('INTERNAL_AI_SERVICE_TOKEN must be configured in production');
    }
    return 'prescripto_local_internal_ai_token';
};

const getInternalHeaders = (req, extra = {}) => ({
    'X-Internal-Service-Token': getInternalAiServiceToken(),
    'X-Correlation-Id': req.correlationId || '',
    ...extra
});

const getAiAxiosOptions = (req, extraHeaders = {}, timeout = AI_REQUEST_TIMEOUT_MS) => ({
    headers: getInternalHeaders(req, extraHeaders),
    timeout,
    httpAgent: aiHttpAgent,
    httpsAgent: aiHttpsAgent
});

const sanitizeMinimalContext = (context) => {
    if (!context || typeof context !== 'object') return undefined;
    return {
        ...(context.age !== undefined ? { age: Number(context.age) || undefined } : {}),
        ...(typeof context.gender === 'string' ? { gender: context.gender.slice(0, 32) } : {}),
        ...(Array.isArray(context.medicalHistory) ? { medicalHistory: context.medicalHistory.slice(0, 10) } : {}),
        ...(Array.isArray(context.allergies) ? { allergies: context.allergies.slice(0, 10) } : {})
    };
};

// Chat with AI assistant (requires ai_conversation_storage consent; minimizes PII sent to AI service)
export const chatWithAI = async (req, res) => {
    try {
        const userId = req.user.id;
        const { message, conversationId, context } = req.body || {};

        if (!message || typeof message !== 'string' || !message.trim()) {
            return res.status(400).json({ success: false, message: 'Message is required' });
        }
        if (message.length > 2000) {
            return res.status(400).json({ success: false, message: 'Message exceeds maximum length (2000 chars)' });
        }

        const consentCheck = await checkRequiredConsents(userId, ['ai_conversation_storage']);
        if (!consentCheck.ok) {
            await recordAuditEvent({
                eventType: 'AI_REQUEST',
                actorId: userId,
                actorRole: 'patient',
                targetType: 'ai_chat',
                result: 'denied',
                correlationId: req.correlationId,
                ip: req.ip,
                metadata: { missingConsents: consentCheck.missing }
            });
            return res.status(403).json({
                success: false,
                code: 'CONSENT_REQUIRED',
                missingConsents: consentCheck.missing,
                message: 'Patient consent for ai_conversation_storage is required to use AI chat.'
            });
        }

        const response = await axios.post(
            `${AI_SERVICE_URL}/api/chat`,
            {
                message: message.trim(),
                conversation_id: conversationId ? String(conversationId) : undefined,
                context: sanitizeMinimalContext(context)
            },
            getAiAxiosOptions(req)
        );
        recordAiProxyMetric('chat', 'success');

        const aiData = response.data || {};
        if (typeof aiData.response !== 'string') {
            return res.status(502).json({ success: false, message: 'Invalid response from AI service' });
        }

        const convDoc = await conversationRepo.createOrAppendMessages({
            userId,
            conversationId: conversationId && isValidUuid(conversationId) ? conversationId : null,
            title: message.trim().slice(0, 60),
            metadataPatch: aiData.recommended_specialty
                ? {
                    recommendedSpecialty: aiData.recommended_specialty,
                    urgencyLevel: aiData.urgency || 'low'
                }
                : {},
            messages: [
                { role: 'user', content: message.trim() },
                {
                    role: 'assistant',
                    content: aiData.response,
                    metadata: {
                        specialty: aiData.recommended_specialty || null,
                        urgency: aiData.urgency || 'low',
                        predictedDiseases: Array.isArray(aiData.predicted_diseases) ? aiData.predicted_diseases : [],
                        sources: Array.isArray(aiData.sources) ? aiData.sources : [],
                        safetyFlags: Array.isArray(aiData.safety_flags) ? aiData.safety_flags : []
                    }
                }
            ]
        });

        await recordAuditEvent({
            eventType: 'AI_REQUEST',
            actorId: userId,
            actorRole: 'patient',
            targetType: 'conversation',
            targetId: convDoc._id,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip
        });

        return res.status(200).json({
            success: true,
            ...aiData,
            conversation_id: String(convDoc._id)
        });
    } catch (error) {
        console.error('AI Chat Error:', error.message);
        const statusCode = error.response?.status;
        if (statusCode === 503 || statusCode === 504 || error.code === 'ECONNABORTED' || error.code === 'ECONNREFUSED') {
            return res.status(503).json({
                success: false,
                retryable: true,
                message: 'Local AI runtime is unavailable, busy, or timed out. Core booking workflows remain operational.'
            });
        }
        return res.status(500).json({
            success: false,
            message: 'Failed to get AI response'
        });
    }
};

// Server-Sent Events streaming chat proxy (supports abort on disconnect & persistent PostgreSQL history)
export const chatWithAIStream = async (req, res) => {
    const userId = req.user.id;
    const { message, conversationId, context } = req.body || {};

    if (!message || typeof message !== 'string' || !message.trim()) {
        return res.status(400).json({ success: false, message: 'Message is required' });
    }
    if (message.length > 2000) {
        return res.status(400).json({ success: false, message: 'Message exceeds maximum length (2000 chars)' });
    }

    const consentCheck = await checkRequiredConsents(userId, ['ai_conversation_storage']);
    if (!consentCheck.ok) {
        return res.status(403).json({
            success: false,
            code: 'CONSENT_REQUIRED',
            missingConsents: consentCheck.missing,
            message: 'Patient consent for ai_conversation_storage is required to use AI chat.'
        });
    }

    const convDoc = await conversationRepo.createOrAppendMessages({
        userId,
        conversationId: conversationId && isValidUuid(conversationId) ? conversationId : null,
        title: message.trim().slice(0, 60),
        messages: []
    });

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const controller = new AbortController();
    let clientClosed = false;
    req.on('close', () => {
        clientClosed = true;
        controller.abort();
    });

    const writeEvent = (payload) => {
        if (!clientClosed && !res.writableEnded) {
            res.write(`data: ${JSON.stringify(payload)}\n\n`);
        }
    };

    try {
        const upstream = await axios.post(
            `${AI_SERVICE_URL}/api/chat/stream`,
            {
                message: message.trim(),
                conversation_id: convDoc._id.toString(),
                context: sanitizeMinimalContext(context)
            },
            {
                headers: getInternalHeaders(req),
                timeout: AI_REQUEST_TIMEOUT_MS,
                responseType: 'stream',
                signal: controller.signal
            }
        );

        let buffer = '';
        let finalPayload = null;
        let streamedText = '';

        upstream.data.on('data', (chunk) => {
            buffer += chunk.toString('utf8');
            const parts = buffer.split('\n\n');
            buffer = parts.pop() || '';
            for (const part of parts) {
                const line = part
                    .split('\n')
                    .find((l) => l.startsWith('data:'));
                if (!line) continue;
                try {
                    const evt = JSON.parse(line.slice(5).trim());
                    if (evt.type === 'delta' && evt.text) {
                        streamedText += evt.text;
                    }
                    if (evt.type === 'done') {
                        finalPayload = evt;
                    }
                    writeEvent({
                        ...evt,
                        conversation_id: convDoc._id.toString()
                    });
                } catch {
                    // Ignore malformed frame
                }
            }
        });

        upstream.data.on('end', async () => {
            const assistantText = (finalPayload?.response || streamedText || '').trim();
            if (assistantText) {
                await conversationRepo.createOrAppendMessages({
                    userId,
                    conversationId: String(convDoc._id),
                    metadataPatch: finalPayload?.recommended_specialty
                        ? {
                            recommendedSpecialty: finalPayload.recommended_specialty,
                            urgencyLevel: finalPayload.urgency || 'low'
                        }
                        : {},
                    messages: [
                        { role: 'user', content: message.trim() },
                        {
                            role: 'assistant',
                            content: assistantText,
                            metadata: {
                                specialty: finalPayload?.recommended_specialty || null,
                                urgency: finalPayload?.urgency || 'low',
                                predictedDiseases: Array.isArray(finalPayload?.predicted_diseases)
                                    ? finalPayload.predicted_diseases
                                    : [],
                                sources: Array.isArray(finalPayload?.sources) ? finalPayload.sources : [],
                                safetyFlags: Array.isArray(finalPayload?.safety_flags)
                                    ? finalPayload.safety_flags
                                    : ['streamed']
                            }
                        }
                    ]
                }).catch(() => {});
                await recordAuditEvent({
                    eventType: 'AI_REQUEST',
                    actorId: userId,
                    actorRole: 'patient',
                    targetType: 'conversation',
                    targetId: convDoc._id,
                    result: 'success',
                    correlationId: req.correlationId,
                    ip: req.ip
                }).catch(() => {});
            }
            if (!res.writableEnded) res.end();
        });

        upstream.data.on('error', (err) => {
            if (!clientClosed) {
                writeEvent({
                    type: 'error',
                    message: err.message || 'Stream interrupted',
                    conversation_id: convDoc._id.toString()
                });
                if (!res.writableEnded) res.end();
            }
        });
    } catch (error) {
        if (!clientClosed) {
            writeEvent({
                type: 'error',
                retryable: true,
                message: 'Local AI streaming runtime unavailable or timed out.',
                conversation_id: convDoc._id.toString()
            });
            if (!res.writableEnded) res.end();
        }
    }
};

// List authenticated patient's AI conversations (paginated, strict ownership)
export const listConversations = async (req, res) => {
    try {
        const userId = req.user.id;
        const page = Math.max(1, Number(req.query?.page) || 1);
        const limit = Math.min(50, Math.max(1, Number(req.query?.limit) || 15));
        const status = req.query?.status === 'archived' ? 'archived' : 'active';

        const { conversations: items, total } = await conversationRepo.listByUser(userId, { status, page, limit });

        const conversations = items.map((c) => ({
            _id: c._id,
            title: c.title,
            status: c.status,
            metadata: c.metadata || {},
            messageCount: Array.isArray(c.messages) ? c.messages.length : 0,
            lastMessagePreview:
                Array.isArray(c.messages) && c.messages.length > 0
                    ? String(c.messages[c.messages.length - 1].content || '').slice(0, 120)
                    : '',
            createdAt: c.createdAt,
            updatedAt: c.updatedAt
        }));

        return res.status(200).json({
            success: true,
            conversations,
            pagination: {
                page,
                limit,
                total,
                pages: Math.ceil(total / limit)
            }
        });
    } catch (error) {
        console.error('List conversations error:', error.message);
        return res.status(500).json({ success: false, message: 'Failed to load conversations' });
    }
};

// Retrieve single patient conversation (prevents cross-patient access)
export const getConversationById = async (req, res) => {
    try {
        const userId = req.user.id;
        const { conversationId } = req.params;
        if (!isValidUuid(conversationId)) {
            return res.status(400).json({ success: false, message: 'Invalid conversation ID' });
        }

        const conv = await conversationRepo.findOwnedById(conversationId, userId);
        if (!conv) {
            return res.status(404).json({ success: false, message: 'Conversation not found' });
        }

        return res.status(200).json({ success: true, conversation: conv });
    } catch (error) {
        return res.status(500).json({ success: false, message: 'Failed to load conversation' });
    }
};

// Update/archive patient conversation
export const updateConversation = async (req, res) => {
    try {
        const userId = req.user.id;
        const { conversationId } = req.params;
        const { title, status } = req.body || {};
        if (!isValidUuid(conversationId)) {
            return res.status(400).json({ success: false, message: 'Invalid conversation ID' });
        }

        const updates = {};
        if (typeof title === 'string' && title.trim()) {
            updates.title = title.trim().slice(0, 120);
        }
        if (status && ['active', 'archived'].includes(status)) {
            updates.status = status;
        }
        if (Object.keys(updates).length === 0) {
            return res.status(400).json({ success: false, message: 'No valid updates provided' });
        }

        const updated = await conversationRepo.updateOwnedById(conversationId, userId, updates);
        if (!updated) {
            return res.status(404).json({ success: false, message: 'Conversation not found' });
        }

        return res.status(200).json({ success: true, conversation: updated });
    } catch (error) {
        return res.status(500).json({ success: false, message: 'Failed to update conversation' });
    }
};

// Soft-delete patient conversation strictly by owner
export const deleteConversation = async (req, res) => {
    try {
        const userId = req.user.id;
        const { conversationId } = req.params;
        if (!isValidUuid(conversationId)) {
            return res.status(400).json({ success: false, message: 'Invalid conversation ID' });
        }

        const deleted = await conversationRepo.softDeleteOwnedById(conversationId, userId);
        if (!deleted) {
            return res.status(404).json({ success: false, message: 'Conversation not found' });
        }

        await recordAuditEvent({
            eventType: 'CONVERSATION_DELETE',
            actorId: userId,
            actorRole: 'patient',
            targetType: 'conversation',
            targetId: conversationId,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip
        });

        return res.status(200).json({ success: true, message: 'Conversation removed' });
    } catch (error) {
        return res.status(500).json({ success: false, message: 'Failed to delete conversation' });
    }
};

// Analyze symptoms (requires ai_conversation_storage consent)
export const analyzeSymptoms = async (req, res) => {
    try {
        const userId = req.user.id;
        const { symptoms, age, gender, medicalHistory } = req.body || {};

        if (!Array.isArray(symptoms) || symptoms.length === 0 || symptoms.length > 20) {
            return res.status(400).json({ success: false, message: 'Provide between 1 and 20 symptoms' });
        }

        const consentCheck = await checkRequiredConsents(userId, ['ai_conversation_storage']);
        if (!consentCheck.ok) {
            return res.status(403).json({
                success: false,
                code: 'CONSENT_REQUIRED',
                missingConsents: consentCheck.missing,
                message: 'Patient consent is required before AI symptom analysis.'
            });
        }

        const response = await axios.post(
            `${AI_SERVICE_URL}/api/symptoms/analyze`,
            {
                symptoms,
                age: age !== undefined ? Number(age) : undefined,
                gender: typeof gender === 'string' ? gender.slice(0, 32) : undefined,
                medical_history: Array.isArray(medicalHistory) ? medicalHistory.slice(0, 20) : undefined
            },
            {
                headers: getInternalHeaders(req),
                timeout: AI_REQUEST_TIMEOUT_MS
            }
        );

        await recordAuditEvent({
            eventType: 'AI_REQUEST',
            actorId: userId,
            actorRole: 'patient',
            targetType: 'symptom_analysis',
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip
        });

        return res.status(200).json({
            success: true,
            ...response.data
        });
    } catch (error) {
        console.error('Symptom Analysis Error:', error.message);
        const statusCode = error.response?.status;
        if (statusCode === 503 || error.code === 'ECONNREFUSED' || error.code === 'ECONNABORTED') {
            return res.status(503).json({
                success: false,
                retryable: true,
                message: 'Symptom analysis service is temporarily unavailable.'
            });
        }
        return res.status(500).json({
            success: false,
            message: 'Failed to analyze symptoms'
        });
    }
};

// Scan medical report (requires medical_document_processing + ai_report_summary consents)
export const scanReport = async (req, res) => {
    try {
        const userId = req.user.id;

        const consentCheck = await checkRequiredConsents(userId, [
            'medical_document_processing',
            'ai_report_summary'
        ]);
        if (!consentCheck.ok) {
            await recordAuditEvent({
                eventType: 'AI_REQUEST',
                actorId: userId,
                actorRole: 'patient',
                targetType: 'ai_report_scan',
                result: 'denied',
                correlationId: req.correlationId,
                ip: req.ip,
                metadata: { missingConsents: consentCheck.missing }
            });
            return res.status(403).json({
                success: false,
                code: 'CONSENT_REQUIRED',
                missingConsents: consentCheck.missing,
                message: 'Explicit consent for medical_document_processing and ai_report_summary is required.'
            });
        }

        if (!req.file) {
            return res.status(400).json({ success: false, message: 'No file uploaded' });
        }

        const { mimetype, buffer, originalname } = req.file;
        if (!ALLOWED_DOCUMENT_MIMES.includes(mimetype) || !validateDocumentSignature(buffer, mimetype)) {
            return res.status(400).json({ success: false, message: 'Invalid or mismatched file signature' });
        }

        const scan = await scanDocumentForMalware(buffer, mimetype);
        if (!scan.clean) {
            return res.status(400).json({ success: false, message: 'Uploaded file failed security scan' });
        }

        const FormData = (await import('form-data')).default;
        const formData = new FormData();
        formData.append('file', buffer, {
            filename: originalname || 'report_upload',
            contentType: mimetype
        });

        if (req.body.reportType) {
            formData.append('report_type', String(req.body.reportType).slice(0, 64));
        }
        if (req.body.additionalContext) {
            formData.append('additional_context', String(req.body.additionalContext).slice(0, 500));
        }

        const response = await axios.post(`${AI_SERVICE_URL}/api/report/scan`, formData, {
            headers: getInternalHeaders(req, formData.getHeaders()),
            timeout: AI_REQUEST_TIMEOUT_MS
        });

        const aiData = response.data || {};
        if (typeof aiData.summary !== 'string') {
            return res.status(502).json({ success: false, message: 'Invalid response from AI service' });
        }

        const safetyFlags = Array.isArray(aiData.safety_flags) ? aiData.safety_flags : [];
        const processingStatus =
            aiData.urgency_level === 'emergency' ||
            aiData.urgency_level === 'high' ||
            safetyFlags.includes('low_ocr_confidence') ||
            safetyFlags.includes('unreadable_document')
                ? 'requires_review'
                : 'completed';

        let storedDocumentId = null;
        if (await hasActiveConsent(userId, 'medical_report_storage')) {
            const stored = await encryptAndStoreDocument({
                userId,
                fileBuffer: buffer,
                originalName: originalname,
                mimeType: mimetype,
                reportType: req.body.reportType || aiData.document_type || 'general',
                processingStatus,
                aiSummary: {
                    summary: aiData.summary,
                    findings: Array.isArray(aiData.findings) ? aiData.findings : [],
                    abnormalities: Array.isArray(aiData.abnormalities) ? aiData.abnormalities : [],
                    followUpRecommendations: Array.isArray(aiData.follow_up_recommendations)
                        ? aiData.follow_up_recommendations
                        : [],
                    documentType: aiData.document_type || req.body.reportType || 'general',
                    recommendedSpecialty: aiData.recommended_specialty || null,
                    urgencyLevel: aiData.urgency_level || null,
                    ocrEngine: aiData.ocr_engine || null,
                    ocrConfidence: typeof aiData.ocr_confidence === 'number' ? aiData.ocr_confidence : null,
                    safetyFlags,
                    disclaimer: aiData.disclaimer || null,
                    unverified: true,
                    generatedAt: new Date()
                }
            });
            storedDocumentId = stored._id;
        }

        await recordAuditEvent({
            eventType: 'AI_REQUEST',
            actorId: userId,
            actorRole: 'patient',
            targetType: 'ai_report_scan',
            targetId: storedDocumentId,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip
        });

        return res.status(200).json({
            success: true,
            processingStatus,
            ...aiData,
            ...(storedDocumentId ? { documentId: storedDocumentId } : {})
        });
    } catch (error) {
        console.error('Report Scan Error:', error.message);
        if (error.code === 'ECONNREFUSED' || error.code === 'ECONNABORTED' || error.response?.status === 503) {
            return res.status(503).json({
                success: false,
                retryable: true,
                message: 'Document intelligence AI service is temporarily unavailable.'
            });
        }
        return res.status(500).json({
            success: false,
            message: 'Failed to scan report'
        });
    }
};

// Analyze multimodal medical image with optional patient question + encrypted vault storage
export const analyzeMedicalImage = async (req, res) => {
    try {
        const userId = req.user.id;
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

        if (!req.file) {
            return res.status(400).json({ success: false, message: 'Image file is required' });
        }

        const { mimetype, buffer, originalname } = req.file;
        if (
            !['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(mimetype) ||
            !validateDocumentSignature(buffer, mimetype)
        ) {
            return res.status(400).json({ success: false, message: 'Invalid or unsupported image file' });
        }

        const scan = await scanDocumentForMalware(buffer, mimetype);
        if (!scan.clean) {
            return res.status(400).json({ success: false, message: 'Image failed security scan' });
        }

        const FormData = (await import('form-data')).default;
        const formData = new FormData();
        formData.append('file', buffer, {
            filename: originalname || 'image_upload.jpg',
            contentType: mimetype
        });
        if (req.body?.question) {
            formData.append('question', String(req.body.question).slice(0, 600));
        }
        if (req.body?.reportType) {
            formData.append('report_type', String(req.body.reportType).slice(0, 64));
        }

        const response = await axios.post(`${AI_SERVICE_URL}/api/multimodal/analyze`, formData, {
            headers: getInternalHeaders(req, formData.getHeaders()),
            timeout: AI_REQUEST_TIMEOUT_MS
        });

        const aiData = response.data || {};
        let storedDocumentId = null;
        if (await hasActiveConsent(userId, 'medical_report_storage')) {
            const stored = await encryptAndStoreDocument({
                userId,
                fileBuffer: buffer,
                originalName: originalname || 'medical_image.jpg',
                mimeType: mimetype,
                reportType: aiData.document_type || req.body?.reportType || 'medical_image',
                processingStatus: aiData.ocr?.low_confidence ? 'requires_review' : 'completed',
                aiSummary: {
                    summary: aiData.safe_summary || aiData.vision_analysis?.response || 'Image analysis completed.',
                    findings: Array.isArray(aiData.structured_extraction?.findings)
                        ? aiData.structured_extraction.findings
                        : [],
                    abnormalities: Array.isArray(aiData.structured_extraction?.abnormalities)
                        ? aiData.structured_extraction.abnormalities
                        : [],
                    recommendedSpecialty: aiData.recommended_specialty || 'General physician',
                    urgencyLevel: 'low',
                    ocrEngine: aiData.ocr?.engine || null,
                    ocrConfidence: typeof aiData.ocr?.confidence === 'number' ? aiData.ocr.confidence : null,
                    disclaimer: aiData.disclaimer || null,
                    unverified: true,
                    generatedAt: new Date()
                }
            });
            storedDocumentId = stored._id;
        }

        await recordAuditEvent({
            eventType: 'AI_REQUEST',
            actorId: userId,
            actorRole: 'patient',
            targetType: 'ai_multimodal_image',
            targetId: storedDocumentId,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip
        });

        return res.status(200).json({
            success: true,
            ...aiData,
            ...(storedDocumentId ? { documentId: storedDocumentId } : {})
        });
    } catch (error) {
        console.error('Multimodal Image Analysis Error:', error.message);
        if (error.code === 'ECONNREFUSED' || error.code === 'ECONNABORTED' || error.response?.status === 503) {
            return res.status(503).json({
                success: false,
                retryable: true,
                message: 'Multimodal AI vision service is temporarily unavailable.'
            });
        }
        return res.status(500).json({ success: false, message: 'Failed to analyze image' });
    }
};

// Get deterministic, backend-validated verified & available doctor recommendations
export const getDoctorRecommendations = async (req, res) => {
    try {
        const { specialty, symptoms, urgency, minExperience, maxFees } = req.body || {};
        const canonicalSpec =
            SPECIALTY_ALIAS[String(specialty || '').trim().toLowerCase()] ||
            String(specialty || 'General physician').trim();

        let candidates = await doctorRepo.listVerifiedAvailableBySpecialty({
            specialty: canonicalSpec,
            minExperience: minExperience !== undefined && Number(minExperience) > 0 ? Number(minExperience) : null,
            maxFees: maxFees !== undefined && Number(maxFees) > 0 ? Number(maxFees) : null
        });

        if (candidates.length === 0 && canonicalSpec !== 'General physician') {
            candidates = await doctorRepo.listVerifiedAvailableBySpecialty({
                specialty: 'General physician',
                minExperience: minExperience !== undefined && Number(minExperience) > 0 ? Number(minExperience) : null,
                maxFees: maxFees !== undefined && Number(maxFees) > 0 ? Number(maxFees) : null
            });
        }

        let doctors = candidates.map((d) => {
            const yrs = parseInt(String(d.experience || '0'), 10) || 0;
            const matchScore = Math.min(1, 0.75 + Math.min(yrs * 0.02, 0.25));
            return {
                id: String(d._id),
                name: d.name,
                specialty: d.speciality,
                degree: d.degree,
                experience: d.experience,
                fees: d.fees,
                image: d.image,
                verified: d.verificationStatus === 'verified',
                availability: 'Available',
                match_score: Number(matchScore.toFixed(3))
            };
        });

        // Optional enrichment from FastAPI ranking when online, strictly constrained to backend verified IDs
        const verifiedIds = new Set(doctors.map((d) => d.id));
        if (doctors.length > 1) {
            try {
                const aiRes = await axios.post(
                    `${AI_SERVICE_URL}/api/doctors/recommend`,
                    {
                        specialty: canonicalSpec,
                        symptoms: Array.isArray(symptoms) ? symptoms.slice(0, 20) : undefined,
                        urgency,
                        min_experience: minExperience !== undefined ? Number(minExperience) : undefined,
                        max_fees: maxFees !== undefined ? Number(maxFees) : undefined
                    },
                    { headers: getInternalHeaders(req), timeout: 5000 }
                );
                if (Array.isArray(aiRes.data?.doctors)) {
                    const aiScores = new Map(
                        aiRes.data.doctors
                            .filter((d) => verifiedIds.has(String(d.id)))
                            .map((d) => [String(d.id), d.match_score])
                    );
                    doctors = doctors.map((d) => ({
                        ...d,
                        match_score: aiScores.has(d.id) ? aiScores.get(d.id) : d.match_score
                    }));
                }
            } catch {
                // Keep deterministic backend ranking silently when FastAPI is unavailable
            }
        }

        doctors.sort((a, b) => b.match_score - a.match_score);

        return res.status(200).json({
            success: true,
            doctors: doctors.slice(0, 10),
            total_count: doctors.length
        });
    } catch (error) {
        console.error('Doctor Recommendation Error:', error.message);
        return res.status(500).json({
            success: false,
            message: 'Failed to get recommendations'
        });
    }
};

// Web search for health information
export const searchHealth = async (req, res) => {
    try {
        const { query, maxResults } = req.body || {};
        if (!query || typeof query !== 'string' || query.length > 300) {
            return res.status(400).json({ success: false, message: 'Valid query (max 300 chars) is required' });
        }

        const response = await axios.post(
            `${AI_SERVICE_URL}/api/search`,
            {
                query: query.trim(),
                max_results: Math.min(10, Math.max(1, Number(maxResults) || 5))
            },
            {
                headers: getInternalHeaders(req),
                timeout: AI_REQUEST_TIMEOUT_MS
            }
        );

        return res.status(200).json({
            success: true,
            ...response.data
        });
    } catch (error) {
        console.error('Health Search Error:', error.message);
        return res.status(500).json({
            success: false,
            message: 'Failed to search'
        });
    }
};

// Submit feedback (optional_research_model_improvement defaults to false)
export const submitFeedback = async (req, res) => {
    try {
        const userId = req.user.id;
        const { conversationId, messageId, rating, feedback, helpful, categories } = req.body || {};

        if (!conversationId || !isValidUuid(conversationId)) {
            return res.status(400).json({ success: false, message: 'Valid conversationId is required' });
        }

        const conv = await conversationRepo.findOwnedById(conversationId, userId);
        if (!conv) {
            return res.status(404).json({ success: false, message: 'Conversation not found' });
        }

        const allowTraining = await hasActiveConsent(userId, 'optional_research_model_improvement');
        const cleanCategories = Array.isArray(categories)
            ? categories.filter((c) => ALLOWED_FEEDBACK_CATEGORIES.has(String(c)))
            : [];

        const saved = await feedbackRepo.createFeedback({
            userId,
            conversationId,
            messageId: String(messageId || 'msg_0'),
            rating: Math.min(5, Math.max(1, Number(rating) || (helpful ? 5 : 2))),
            feedbackText: typeof feedback === 'string' ? feedback.slice(0, 1000) : '',
            helpful: Boolean(helpful),
            categories: cleanCategories,
            usedForTraining: allowTraining
        });

        await recordAuditEvent({
            eventType: 'AI_FEEDBACK',
            actorId: userId,
            actorRole: 'patient',
            targetType: 'conversation',
            targetId: conversationId,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip,
            metadata: { helpful: Boolean(helpful), categories: cleanCategories }
        });

        return res.status(201).json({
            success: true,
            message: 'Thank you for your feedback!',
            feedbackId: saved._id,
            eligibleForModelImprovement: allowTraining
        });
    } catch (error) {
        console.error('Feedback Error:', error.message);
        return res.status(500).json({
            success: false,
            message: 'Failed to submit feedback'
        });
    }
};

// Get AI service health status
export const getAIHealth = async (req, res) => {
    try {
        const response = await axios.get(`${AI_SERVICE_URL}/health`, {
            headers: getInternalHeaders(req),
            timeout: 5000
        });
        return res.status(200).json({
            success: true,
            ...response.data
        });
    } catch (error) {
        return res.status(503).json({
            success: false,
            message: 'AI service unavailable'
        });
    }
};
