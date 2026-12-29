import {
    CONSENT_PURPOSES,
    getConsentRecordsForUser,
    hasActiveConsentRecord,
    upsertConsentWithHistory
} from '../database/repositories/consentRepository.js';
import * as conversationRepo from '../database/repositories/conversationRepository.js';
import * as medicalDocumentRepo from '../database/repositories/medicalDocumentRepository.js';
import { recordAuditEvent } from './auditService.js';

export { CONSENT_PURPOSES };
export const CURRENT_POLICY_VERSION = '2026-12-v1';

/**
 * Return current consent records for all defined purposes (ungranted purposes default to withdrawn).
 * Optional research/model-improvement consent is always opt-in (false by default).
 */
export const getPatientConsents = async (userId) => {
    const records = await getConsentRecordsForUser(userId);
    const byPurpose = new Map(records.map((r) => [r.purpose, r]));

    return CONSENT_PURPOSES.map((purpose) => {
        const rec = byPurpose.get(purpose);
        return {
            purpose,
            status: rec ? rec.status : 'withdrawn',
            policyVersion: rec ? rec.policyVersion : CURRENT_POLICY_VERSION,
            grantedAt: rec?.grantedAt || null,
            withdrawnAt: rec?.withdrawnAt || null,
            historyCount: rec?.history?.length || 0,
            history: rec?.history || []
        };
    });
};

export const hasActiveConsent = async (userId, purpose) => {
    return hasActiveConsentRecord(userId, purpose);
};

export const checkRequiredConsents = async (userId, requiredPurposes = []) => {
    const missing = [];
    for (const purpose of requiredPurposes) {
        const ok = await hasActiveConsent(userId, purpose);
        if (!ok) missing.push(purpose);
    }
    return { ok: missing.length === 0, missing };
};

/**
 * Grant or withdraw consent with an immutable audit history entry and immediate downstream enforcement.
 */
export const setConsentStatus = async ({
    userId,
    purpose,
    status,
    policyVersion = CURRENT_POLICY_VERSION,
    reason = '',
    actorId,
    actorRole = 'patient',
    ip = '',
    correlationId = ''
}) => {
    if (!CONSENT_PURPOSES.includes(purpose)) {
        return { ok: false, status: 400, message: `Invalid consent purpose: ${purpose}` };
    }
    if (!['granted', 'withdrawn'].includes(status)) {
        return { ok: false, status: 400, message: 'Consent status must be granted or withdrawn' };
    }

    const record = await upsertConsentWithHistory({
        userId,
        purpose,
        status,
        policyVersion,
        reason,
        actorId,
        actorRole,
        ip,
        correlationId
    });

    if (status === 'withdrawn') {
        if (purpose === 'ai_conversation_storage') {
            await conversationRepo.archiveActiveForUser(userId);
        }
        if (purpose === 'share_reports_with_doctor') {
            await medicalDocumentRepo.clearSharedDoctorsForUser(userId);
        }
        if (purpose === 'medical_report_storage') {
            await medicalDocumentRepo.softDeleteUnlockedForUser(userId, new Date());
        }
    }

    await recordAuditEvent({
        eventType: status === 'granted' ? 'CONSENT_GRANTED' : 'CONSENT_WITHDRAWN',
        actorId: actorId || userId,
        actorRole,
        targetType: 'consent',
        targetId: `${userId}:${purpose}`,
        result: 'success',
        correlationId,
        ip,
        metadata: { purpose, policyVersion, status }
    });

    return { ok: true, status: 200, consent: record };
};
