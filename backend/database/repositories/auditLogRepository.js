import { getDb } from '../connection.js';
import { mapAuditLogRow } from './mappers.js';

export const createAuditLog = async ({
    eventType,
    actorId = null,
    actorRole = 'anonymous',
    targetType = null,
    targetId = null,
    result = 'success',
    correlationId = 'unknown',
    ip = '',
    userAgent = '',
    metadata = {},
    timestamp = new Date()
}) => {
    const [row] = await getDb()('audit_logs')
        .insert({
            event_type: eventType,
            actor_id: actorId ? String(actorId) : null,
            actor_role: actorRole,
            target_type: targetType,
            target_id: targetId ? String(targetId) : null,
            result,
            correlation_id: String(correlationId || 'unknown'),
            ip: String(ip || '').slice(0, 64),
            user_agent: String(userAgent || '').slice(0, 256),
            metadata: JSON.stringify(metadata || {}),
            timestamp
        })
        .returning('*');
    return mapAuditLogRow(row);
};

export const queryAuditLogs = async ({ eventType = '', actorRole = '', result = '', from = null, to = null, page = 1, limit = 50 }) => {
    const db = getDb();
    const q = db('audit_logs');
    if (eventType) q.where({ event_type: eventType });
    if (actorRole) q.where({ actor_role: actorRole });
    if (result) q.where({ result });
    if (from) q.where('timestamp', '>=', new Date(from));
    if (to) q.where('timestamp', '<=', new Date(to));

    const [{ cnt }] = await q.clone().count('* as cnt');
    const total = Number(cnt || 0);
    const rows = await q
        .clone()
        .orderBy('timestamp', 'desc')
        .limit(limit)
        .offset((page - 1) * limit);

    return { logs: rows.map(mapAuditLogRow), total };
};
