import { isValidUuid } from '../database/connection.js';
import * as sessionRepo from '../database/repositories/sessionRepository.js';
import * as userRepo from '../database/repositories/userRepository.js';
import * as doctorRepo from '../database/repositories/doctorRepository.js';
import * as adminRepo from '../database/repositories/adminRepository.js';
import { verifyAccessToken } from '../services/tokenService.js';
import { recordAuditEvent } from '../services/auditService.js';

const extractRoleHeaderToken = (req, allowedRoles) => {
    const bearerHeader = req.headers.authorization;
    const bearer =
        bearerHeader && bearerHeader.startsWith('Bearer ') ? bearerHeader.slice(7).trim() : null;

    if (allowedRoles.length === 1) {
        const role = allowedRoles[0];
        if (role === 'patient') return req.headers.token || bearer;
        if (role === 'doctor') return req.headers.dtoken || bearer;
        if (role === 'admin') return req.headers.atoken || bearer;
    }

    return req.headers.token || req.headers.dtoken || req.headers.atoken || bearer;
};

/**
 * Centralized RBAC & session validation middleware factory.
 * Verifies JWT signature/issuer/audience/algorithm, active unrevoked session,
 * active (non-suspended) account state, and authorized role.
 */
export const authorize = (...allowedRoles) => {
    return async (req, res, next) => {
        const rawToken = extractRoleHeaderToken(req, allowedRoles);
        const correlationId = req.correlationId || 'unknown';

        if (!rawToken) {
            await recordAuditEvent({
                eventType: 'PERMISSION_DENIED',
                actorRole: 'anonymous',
                targetType: 'route',
                targetId: req.originalUrl,
                result: 'denied',
                correlationId,
                ip: req.ip,
                userAgent: req.headers['user-agent'],
                metadata: { reason: 'missing_token', method: req.method }
            });
            return res.status(401).json({
                success: false,
                message: 'Not Authorized. Please login again'
            });
        }

        let decoded;
        try {
            decoded = verifyAccessToken(rawToken);
        } catch (err) {
            await recordAuditEvent({
                eventType: 'PERMISSION_DENIED',
                actorRole: 'anonymous',
                targetType: 'route',
                targetId: req.originalUrl,
                result: 'denied',
                correlationId,
                ip: req.ip,
                userAgent: req.headers['user-agent'],
                metadata: { reason: 'invalid_or_expired_token', error: err.message }
            });
            return res.status(401).json({
                success: false,
                message: 'Token expired or invalid'
            });
        }

        if (!decoded?.role || !allowedRoles.includes(decoded.role)) {
            await recordAuditEvent({
                eventType: 'PERMISSION_DENIED',
                actorId: decoded?.id || null,
                actorRole: ['patient', 'doctor', 'admin'].includes(decoded?.role) ? decoded.role : 'anonymous',
                targetType: 'route',
                targetId: req.originalUrl,
                result: 'denied',
                correlationId,
                ip: req.ip,
                userAgent: req.headers['user-agent'],
                metadata: { reason: 'role_forbidden', requiredRoles: allowedRoles }
            });
            return res.status(403).json({
                success: false,
                message: 'Forbidden - Insufficient permissions'
            });
        }

        if (!isValidUuid(decoded.id) || !isValidUuid(decoded.sid)) {
            return res.status(401).json({
                success: false,
                message: 'Invalid token claims'
            });
        }

        // Check active session (enables immediate revocation on logout/password reset/suspension)
        const session = await sessionRepo.findBySid(decoded.sid);
        if (!session || session.revokedAt || session.expiresAt <= new Date() || String(session.userId) !== String(decoded.id)) {
            await recordAuditEvent({
                eventType: 'PERMISSION_DENIED',
                actorId: decoded.id,
                actorRole: decoded.role,
                targetType: 'session',
                targetId: decoded.sid,
                result: 'denied',
                correlationId,
                ip: req.ip,
                userAgent: req.headers['user-agent'],
                metadata: { reason: 'session_revoked_or_expired' }
            });
            return res.status(401).json({
                success: false,
                message: 'Session expired or revoked. Please login again'
            });
        }

        // Verify account exists and is active (not suspended or password-changed after token issue)
        let account = null;
        if (decoded.role === 'patient') {
            account = await userRepo.findAuthById(decoded.id);
        } else if (decoded.role === 'doctor') {
            account = await doctorRepo.findAuthById(decoded.id);
        } else if (decoded.role === 'admin') {
            if (decoded.isAdmin !== true) {
                return res.status(403).json({ success: false, message: 'Forbidden - Admin claim missing' });
            }
            account = await adminRepo.findAuthById(decoded.id);
        }

        if (!account || account.deletedAt) {
            return res.status(401).json({ success: false, message: 'Account not found' });
        }

        if (account.status === 'suspended') {
            await recordAuditEvent({
                eventType: 'PERMISSION_DENIED',
                actorId: decoded.id,
                actorRole: decoded.role,
                targetType: 'account',
                targetId: decoded.id,
                result: 'denied',
                correlationId,
                ip: req.ip,
                userAgent: req.headers['user-agent'],
                metadata: { reason: 'account_suspended' }
            });
            return res.status(403).json({ success: false, message: 'Account is suspended' });
        }

        if (account.passwordChangedAt && decoded.iat) {
            const changedSec = Math.floor(new Date(account.passwordChangedAt).getTime() / 1000);
            if (changedSec > decoded.iat + 1) {
                return res.status(401).json({
                    success: false,
                    message: 'Password recently changed. Please login again'
                });
            }
        }

        req.auth = {
            id: String(decoded.id),
            role: decoded.role,
            sid: decoded.sid,
            email: account.email || decoded.email || null,
            permissions: account.permissions || []
        };

        if (decoded.role === 'patient') {
            req.user = { id: String(decoded.id), role: 'patient', sid: decoded.sid };
        } else if (decoded.role === 'doctor') {
            req.doctor = { docId: String(decoded.id), role: 'doctor', sid: decoded.sid };
        } else if (decoded.role === 'admin') {
            req.admin = {
                id: String(decoded.id),
                email: account.email,
                role: 'admin',
                sid: decoded.sid,
                permissions: account.permissions || []
            };
        }

        return next();
    };
};

/**
 * Optional permission guard for granular admin permissions.
 */
export const requirePermission = (permission) => (req, res, next) => {
    if (!req.auth || req.auth.role !== 'admin') {
        return res.status(403).json({ success: false, message: 'Forbidden' });
    }
    if (!Array.isArray(req.auth.permissions) || !req.auth.permissions.includes(permission)) {
        return res.status(403).json({ success: false, message: `Forbidden - Missing permission: ${permission}` });
    }
    return next();
};
