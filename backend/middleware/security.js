import crypto from 'crypto';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { recordAuditEvent } from '../services/auditService.js';

/**
 * Attach unique correlation ID to every request and response header for tracing & audit logs.
 */
export const correlationIdMiddleware = (req, res, next) => {
    const incoming = req.headers['x-correlation-id'];
    const correlationId =
        typeof incoming === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(incoming)
            ? incoming
            : crypto.randomUUID();
    req.correlationId = correlationId;
    res.setHeader('X-Correlation-Id', correlationId);
    next();
};

/**
 * Strict CORS allowlist configurable via CORS_ALLOWED_ORIGINS.
 */
export const buildCorsMiddleware = () => {
    const defaultOrigins = ['http://localhost:5173', 'http://localhost:5174'];
    const raw = process.env.CORS_ALLOWED_ORIGINS;
    const allowlist = raw
        ? raw.split(',').map((s) => s.trim()).filter(Boolean)
        : defaultOrigins;

    return cors({
        origin: (origin, callback) => {
            // Allow non-browser / same-origin / server-to-server calls with no Origin header
            if (!origin) return callback(null, true);
            if (allowlist.includes(origin)) return callback(null, true);
            const err = new Error('Origin not allowed by CORS policy');
            err.statusCode = 403;
            return callback(err, false);
        },
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: [
            'Content-Type',
            'Authorization',
            'token',
            'dtoken',
            'atoken',
            'Idempotency-Key',
            'X-Correlation-Id'
        ],
        credentials: true,
        maxAge: 600
    });
};

const hasUnsafeMongoKeys = (val, depth = 0) => {
    if (depth > 8 || val === null || val === undefined) return false;
    if (Array.isArray(val)) {
        return val.some((item) => hasUnsafeMongoKeys(item, depth + 1));
    }
    if (typeof val === 'object') {
        for (const [key, nested] of Object.entries(val)) {
            if (key.startsWith('$') || key.includes('.') || /\[\$/.test(key)) {
                return true;
            }
            if (hasUnsafeMongoKeys(nested, depth + 1)) {
                return true;
            }
        }
    }
    return false;
};

/**
 * Express-5-compatible structured operator-key & prototype-pollution injection guard.
 * Inspects req.body, req.params, and req.query for unsafe "$" operator keys or dot-notation keys.
 */
export const sanitizeNoSqlInjection = async (req, res, next) => {
    try {
        if (
            hasUnsafeMongoKeys(req.body) ||
            hasUnsafeMongoKeys(req.params) ||
            hasUnsafeMongoKeys(req.query)
        ) {
            await recordAuditEvent({
                eventType: 'SECURITY_NOSQL_INJECTION_BLOCKED',
                actorId: req.auth?.id || null,
                actorRole: req.auth?.role || 'anonymous',
                targetType: 'route',
                targetId: req.originalUrl,
                result: 'denied',
                correlationId: req.correlationId,
                ip: req.ip,
                userAgent: req.headers['user-agent'],
                metadata: { method: req.method }
            });
            return res.status(400).json({
                success: false,
                message: 'Invalid characters or operator keys in request'
            });
        }
        return next();
    } catch (err) {
        return next(err);
    }
};

/**
 * Request timeout middleware.
 */
export const requestTimeout = (ms = 30000) => (req, res, next) => {
    const timer = setTimeout(() => {
        if (!res.headersSent) {
            res.status(504).json({
                success: false,
                message: 'Request timed out'
            });
        }
    }, ms);
    res.on('finish', () => clearTimeout(timer));
    res.on('close', () => clearTimeout(timer));
    next();
};

const createLimiter = ({ windowMs, maxEnvKey, defaultMax, name }) =>
    rateLimit({
        windowMs,
        limit: () => {
            const override = Number(process.env[maxEnvKey]);
            return Number.isFinite(override) && override > 0 ? override : defaultMax;
        },
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        handler: async (req, res) => {
            await recordAuditEvent({
                eventType: 'RATE_LIMIT_EXCEEDED',
                actorId: req.auth?.id || null,
                actorRole: req.auth?.role || 'anonymous',
                targetType: 'rate_limiter',
                targetId: `${name}:${req.originalUrl}`,
                result: 'denied',
                correlationId: req.correlationId,
                ip: req.ip,
                userAgent: req.headers['user-agent']
            });
            res.status(429).json({
                success: false,
                message: 'Too many requests. Please try again later.'
            });
        }
    });

export const loginLimiter = createLimiter({
    windowMs: 15 * 60 * 1000,
    maxEnvKey: 'RATE_LIMIT_LOGIN_MAX',
    defaultMax: 15,
    name: 'login'
});

export const registerLimiter = createLimiter({
    windowMs: 60 * 60 * 1000,
    maxEnvKey: 'RATE_LIMIT_REGISTER_MAX',
    defaultMax: 10,
    name: 'register'
});

export const passwordResetLimiter = createLimiter({
    windowMs: 15 * 60 * 1000,
    maxEnvKey: 'RATE_LIMIT_RESET_MAX',
    defaultMax: 10,
    name: 'password_reset'
});

export const uploadLimiter = createLimiter({
    windowMs: 15 * 60 * 1000,
    maxEnvKey: 'RATE_LIMIT_UPLOAD_MAX',
    defaultMax: 20,
    name: 'upload'
});

export const aiLimiter = createLimiter({
    windowMs: 60 * 1000,
    maxEnvKey: 'RATE_LIMIT_AI_MAX',
    defaultMax: 12,
    name: 'ai'
});

export const bookingLimiter = createLimiter({
    windowMs: 15 * 60 * 1000,
    maxEnvKey: 'RATE_LIMIT_BOOKING_MAX',
    defaultMax: 30,
    name: 'booking'
});

export const paymentLimiter = createLimiter({
    windowMs: 15 * 60 * 1000,
    maxEnvKey: 'RATE_LIMIT_PAYMENT_MAX',
    defaultMax: 20,
    name: 'payment'
});

export const adminLimiter = createLimiter({
    windowMs: 15 * 60 * 1000,
    maxEnvKey: 'RATE_LIMIT_ADMIN_MAX',
    defaultMax: 120,
    name: 'admin'
});
