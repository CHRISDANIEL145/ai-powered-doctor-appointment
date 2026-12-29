import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import * as sessionRepo from '../database/repositories/sessionRepository.js';

export const JWT_ALGORITHM = 'HS256';
export const getJwtIssuer = () => process.env.JWT_ISSUER || 'prescripto-api';
export const getJwtAudience = () => process.env.JWT_AUDIENCE || 'prescripto-clients';
export const getBcryptRounds = () => {
    const parsed = Number(process.env.BCRYPT_ROUNDS);
    return Number.isInteger(parsed) && parsed >= 10 && parsed <= 14 ? parsed : 12;
};

// Pluggable outbound notification handler (email/SMS gateway in production; captured in test mode)
let notificationHandler = null;
export const setNotificationHandler = (fn) => {
    notificationHandler = fn;
};

export const dispatchSecurityNotification = async (payload) => {
    if (notificationHandler) {
        await notificationHandler(payload);
    }
};

export const hashToken = (rawToken) =>
    crypto.createHash('sha256').update(String(rawToken)).digest('hex');

export const generateSingleUseToken = () => {
    const rawToken = crypto.randomBytes(32).toString('hex');
    return { rawToken, tokenHash: hashToken(rawToken) };
};

export const validatePasswordStrength = (password, role = 'patient') => {
    if (typeof password !== 'string') {
        return { valid: false, message: 'Password must be a string' };
    }
    if (role === 'admin') {
        if (password.length < 12) {
            return { valid: false, message: 'Admin password must be at least 12 characters long' };
        }
        if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
            return {
                valid: false,
                message: 'Admin password must include uppercase, lowercase, number, and special character'
            };
        }
        return { valid: true };
    }

    if (password.length < 8) {
        return { valid: false, message: 'Password must be at least 8 characters long' };
    }
    if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password)) {
        return {
            valid: false,
            message: 'Password must include uppercase, lowercase, and at least one number'
        };
    }
    return { valid: true };
};

/**
 * Issue short-lived access JWT + rotatable refresh token persisted in sessionModel.
 */
export const issueSessionTokens = async ({
    userId,
    role,
    email = null,
    permissions = [],
    req = null,
    familyId = null,
    accessExpiresIn = null
}) => {
    const sid = crypto.randomUUID();
    const tokenFamily = familyId || crypto.randomUUID();
    const rawRefreshToken = crypto.randomBytes(48).toString('hex');
    const refreshTtlDays = Number(process.env.REFRESH_TOKEN_TTL_DAYS) || 7;
    const expiresAt = new Date(Date.now() + refreshTtlDays * 24 * 60 * 60 * 1000);

    await sessionRepo.createSession({
        sid,
        userId: String(userId),
        role,
        refreshTokenHash: hashToken(rawRefreshToken),
        familyId: tokenFamily,
        expiresAt,
        userAgent: String(req?.headers?.['user-agent'] || '').slice(0, 256),
        ip: String(req?.ip || '').slice(0, 64)
    });

    const jwtPayload = {
        id: String(userId),
        role,
        sid,
        ...(role === 'admin' ? { isAdmin: true, email, permissions } : {})
    };

    const defaultExpiry = role === 'admin'
        ? (process.env.JWT_ADMIN_EXPIRES_IN || '30m')
        : (process.env.JWT_EXPIRES_IN || '1h');

    const token = jwt.sign(jwtPayload, process.env.JWT_SECRET, {
        algorithm: JWT_ALGORITHM,
        issuer: getJwtIssuer(),
        audience: getJwtAudience(),
        expiresIn: accessExpiresIn || defaultExpiry
    });

    return { token, refreshToken: rawRefreshToken, sid, expiresAt };
};

export const verifyAccessToken = (token) => {
    return jwt.verify(token, process.env.JWT_SECRET, {
        algorithms: [JWT_ALGORITHM],
        issuer: getJwtIssuer(),
        audience: getJwtAudience()
    });
};

export const rotateRefreshSession = async ({ refreshToken, expectedRole, req = null }) => {
    if (!refreshToken || typeof refreshToken !== 'string') {
        return { ok: false, status: 400, message: 'Refresh token is required' };
    }

    const tokenHash = hashToken(refreshToken);
    const existing = await sessionRepo.findByRefreshHash(tokenHash);

    if (!existing) {
        return { ok: false, status: 401, message: 'Invalid refresh token' };
    }

    if (existing.role !== expectedRole) {
        return { ok: false, status: 403, message: 'Forbidden - Role mismatch' };
    }

    // Reuse detection: if a rotated/revoked refresh token is replayed, revoke entire token family
    if (existing.revokedAt) {
        await sessionRepo.revokeFamily(existing.familyId, 'refresh_token_reuse_detected');
        return { ok: false, status: 401, message: 'Refresh token reuse detected. Session family revoked.' };
    }

    if (existing.expiresAt <= new Date()) {
        return { ok: false, status: 401, message: 'Refresh token expired' };
    }

    const rotated = await issueSessionTokens({
        userId: existing.userId,
        role: existing.role,
        req,
        familyId: existing.familyId
    });

    await sessionRepo.revokeBySid(existing.sid, 'rotated', rotated.sid);

    return { ok: true, ...rotated, userId: existing.userId, role: existing.role };
};

export const revokeSession = async (sid, reason = 'logout') => {
    if (!sid) return;
    await sessionRepo.revokeBySid(sid, reason);
};

export const revokeAllUserSessions = async (userId, role, reason = 'security_invalidation') => {
    if (!userId) return;
    await sessionRepo.revokeAllForSubject(userId, role, reason);
};
