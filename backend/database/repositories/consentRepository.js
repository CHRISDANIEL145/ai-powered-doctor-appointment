import { getDb, isValidUuid } from '../connection.js';

export const CONSENT_PURPOSES = [
    'medical_report_storage',
    'medical_document_processing',
    'ai_report_summary',
    'ai_conversation_storage',
    'share_reports_with_doctor',
    'share_health_info_for_appointment',
    'optional_research_model_improvement'
];

export const getConsentRecordsForUser = async (userId) => {
    if (!isValidUuid(userId)) return [];
    const db = getDb();
    const records = await db('consent_records').where({ user_id: userId });
    if (!records.length) return [];

    const recordIds = records.map((r) => r.id);
    const histories = await db('consent_history')
        .whereIn('consent_id', recordIds)
        .orderBy('created_at', 'asc');

    const histMap = new Map();
    for (const h of histories) {
        if (!histMap.has(h.consent_id)) histMap.set(h.consent_id, []);
        histMap.get(h.consent_id).push({
            status: h.status,
            policyVersion: h.policy_version,
            timestamp: h.created_at,
            reason: h.reason,
            actorId: h.actor_id,
            actorRole: h.actor_role,
            ip: h.ip,
            correlationId: h.correlation_id
        });
    }

    return records.map((r) => ({
        _id: r.id,
        id: r.id,
        userId: r.user_id,
        purpose: r.purpose,
        status: r.status,
        policyVersion: r.policy_version,
        grantedAt: r.granted_at,
        withdrawnAt: r.withdrawn_at,
        history: histMap.get(r.id) || []
    }));
};

export const hasActiveConsentRecord = async (userId, purpose) => {
    if (!isValidUuid(userId) || !CONSENT_PURPOSES.includes(purpose)) return false;
    const row = await getDb()('consent_records')
        .select('id')
        .where({ user_id: userId, purpose, status: 'granted' })
        .first();
    return Boolean(row);
};

export const upsertConsentWithHistory = async ({
    userId,
    purpose,
    status,
    policyVersion,
    reason = '',
    actorId,
    actorRole = 'patient',
    ip = '',
    correlationId = ''
}) => {
    const now = new Date();
    return getDb().transaction(async (trx) => {
        const existing = await trx('consent_records')
            .where({ user_id: userId, purpose })
            .first();

        let rec;
        if (!existing) {
            [rec] = await trx('consent_records')
                .insert({
                    user_id: userId,
                    purpose,
                    status,
                    policy_version: policyVersion,
                    granted_at: status === 'granted' ? now : null,
                    withdrawn_at: status === 'withdrawn' ? now : null,
                    created_at: now,
                    updated_at: now
                })
                .returning('*');
        } else {
            [rec] = await trx('consent_records')
                .where({ id: existing.id })
                .update({
                    status,
                    policy_version: policyVersion,
                    ...(status === 'granted' ? { granted_at: now } : { withdrawn_at: now }),
                    updated_at: now
                })
                .returning('*');
        }

        await trx('consent_history').insert({
            consent_id: rec.id,
            status,
            policy_version: policyVersion,
            reason: String(reason || '').slice(0, 300),
            actor_id: String(actorId || userId),
            actor_role: actorRole,
            ip: String(ip || '').slice(0, 64),
            correlation_id: String(correlationId || ''),
            created_at: now
        });

        const histories = await trx('consent_history')
            .where({ consent_id: rec.id })
            .orderBy('created_at', 'asc');

        return {
            _id: rec.id,
            id: rec.id,
            userId: rec.user_id,
            purpose: rec.purpose,
            status: rec.status,
            policyVersion: rec.policy_version,
            grantedAt: rec.granted_at,
            withdrawnAt: rec.withdrawn_at,
            history: histories.map((h) => ({
                status: h.status,
                policyVersion: h.policy_version,
                timestamp: h.created_at,
                reason: h.reason,
                actorId: h.actor_id,
                actorRole: h.actor_role,
                ip: h.ip,
                correlationId: h.correlation_id
            }))
        };
    });
};

export const withdrawAllForUser = async (userId, now = new Date()) => {
    if (!isValidUuid(userId)) return;
    await getDb()('consent_records')
        .where({ user_id: userId })
        .update({ status: 'withdrawn', withdrawn_at: now, updated_at: now });
};
