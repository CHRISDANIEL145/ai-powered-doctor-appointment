import { getDb, isValidUuid } from '../connection.js';

export const createSession = async ({
    sid,
    userId,
    role,
    refreshTokenHash,
    familyId,
    expiresAt,
    userAgent = '',
    ip = ''
}) => {
    const [row] = await getDb()('account_sessions')
        .insert({
            sid,
            subject_id: userId,
            role,
            refresh_token_hash: refreshTokenHash,
            family_id: familyId,
            expires_at: expiresAt,
            user_agent: userAgent,
            ip
        })
        .returning('*');
    return row;
};

export const findBySid = async (sid) => {
    if (!isValidUuid(sid)) return null;
    const r = await getDb()('account_sessions').where({ sid }).first();
    if (!r) return null;
    return {
        sid: r.sid,
        userId: r.subject_id,
        role: r.role,
        refreshTokenHash: r.refresh_token_hash,
        familyId: r.family_id,
        expiresAt: r.expires_at,
        revokedAt: r.revoked_at,
        revokeReason: r.revoke_reason,
        replacedBySid: r.replaced_by_sid
    };
};

export const findByRefreshHash = async (refreshTokenHash) => {
    const r = await getDb()('account_sessions').where({ refresh_token_hash: refreshTokenHash }).first();
    if (!r) return null;
    return {
        id: r.id,
        sid: r.sid,
        userId: r.subject_id,
        role: r.role,
        refreshTokenHash: r.refresh_token_hash,
        familyId: r.family_id,
        expiresAt: r.expires_at,
        revokedAt: r.revoked_at,
        revokeReason: r.revoke_reason,
        replacedBySid: r.replaced_by_sid
    };
};

export const revokeBySid = async (sid, reason = 'logout', replacedBySid = null) => {
    if (!isValidUuid(sid)) return;
    await getDb()('account_sessions')
        .where({ sid })
        .whereNull('revoked_at')
        .update({
            revoked_at: new Date(),
            revoke_reason: reason,
            replaced_by_sid: replacedBySid,
            updated_at: new Date()
        });
};

export const revokeFamily = async (familyId, reason = 'refresh_token_reuse_detected') => {
    if (!isValidUuid(familyId)) return;
    await getDb()('account_sessions')
        .where({ family_id: familyId })
        .whereNull('revoked_at')
        .update({
            revoked_at: new Date(),
            revoke_reason: reason,
            updated_at: new Date()
        });
};

export const revokeAllForSubject = async (subjectId, role, reason = 'security_event') => {
    if (!isValidUuid(subjectId)) return;
    await getDb()('account_sessions')
        .where({ subject_id: subjectId, role })
        .whereNull('revoked_at')
        .update({
            revoked_at: new Date(),
            revoke_reason: reason,
            updated_at: new Date()
        });
};

export const purgeExpired = async () => {
    return getDb()('account_sessions').where('expires_at', '<=', new Date()).del();
};
