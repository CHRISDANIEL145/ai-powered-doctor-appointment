import * as auditLogRepo from '../database/repositories/auditLogRepository.js';

const SENSITIVE_KEY_PATTERN = /password|token|secret|authorization|cookie|buffer|rawreport|extractedtext|mfasecret|signature/i;

/**
 * Recursively strip sensitive fields before writing audit metadata.
 */
export const sanitizeAuditMetadata = (value, depth = 0) => {
    if (depth > 4 || value === null || value === undefined) return value;
    if (Array.isArray(value)) {
        return value.slice(0, 20).map((item) => sanitizeAuditMetadata(item, depth + 1));
    }
    if (typeof value === 'object') {
        const cleaned = {};
        for (const [k, v] of Object.entries(value)) {
            if (SENSITIVE_KEY_PATTERN.test(k)) {
                cleaned[k] = '[REDACTED]';
            } else {
                cleaned[k] = sanitizeAuditMetadata(v, depth + 1);
            }
        }
        return cleaned;
    }
    if (typeof value === 'string' && value.length > 500) {
        return `${value.slice(0, 500)}...[truncated]`;
    }
    return value;
};

/**
 * Append an immutable audit event in PostgreSQL. Never throws so business error responses remain intact.
 */
export const recordAuditEvent = async ({
    eventType,
    actorId = null,
    actorRole = 'anonymous',
    targetType = null,
    targetId = null,
    result = 'success',
    correlationId = 'unknown',
    ip = '',
    userAgent = '',
    metadata = {}
}) => {
    try {
        await auditLogRepo.createAuditLog({
            eventType,
            actorId: actorId ? String(actorId) : null,
            actorRole,
            targetType,
            targetId: targetId ? String(targetId) : null,
            result,
            correlationId: String(correlationId || 'unknown'),
            ip: String(ip || '').slice(0, 64),
            userAgent: String(userAgent || '').slice(0, 256),
            metadata: sanitizeAuditMetadata(metadata),
            timestamp: new Date()
        });
    } catch (err) {
        console.error('Audit log write error:', err.message);
    }
};
