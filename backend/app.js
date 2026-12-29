import express from 'express';
import helmet from 'helmet';
import multer from 'multer';
import axios from 'axios';
import adminRouter from './routes/adminRoute.js';
import doctorRouter from './routes/doctorRoute.js';
import userRouter from './routes/userRoute.js';
import aiRouter from './routes/aiRoute.js';
import consentRouter from './routes/consentRoute.js';
import documentRouter from './routes/documentRoute.js';
import {
    buildCorsMiddleware,
    correlationIdMiddleware,
    requestTimeout,
    sanitizeNoSqlInjection
} from './middleware/security.js';
import { getDatabaseHealth } from './database/connection.js';
import { metricsMiddleware, renderPrometheusMetrics } from './services/observabilityService.js';

const AI_SERVICE_URL = process.env.AI_SERVICE_URL || 'http://localhost:8000';

const noStoreApiHeaders = (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    next();
};

const createApp = () => {
    const app = express();

    app.disable('x-powered-by');
    app.use(correlationIdMiddleware);
    app.use(metricsMiddleware);
    app.use(helmet({
        crossOriginResourcePolicy: { policy: 'cross-origin' },
        referrerPolicy: { policy: 'no-referrer' },
        contentSecurityPolicy: {
            directives: {
                defaultSrc: ["'none'"],
                frameAncestors: ["'none'"]
            }
        }
    }));
    app.use(buildCorsMiddleware());
    app.use(requestTimeout(Number(process.env.REQUEST_TIMEOUT_MS) || 30000));
    app.use(express.json({ limit: '100kb' }));
    app.use(express.urlencoded({ extended: true, limit: '100kb' }));
    app.use(sanitizeNoSqlInjection);

    app.use('/api', noStoreApiHeaders);
    app.use('/api/admin', adminRouter);
    app.use('/api/doctor', doctorRouter);
    app.use('/api/user', userRouter);
    app.use('/api/ai', aiRouter);
    app.use('/api/consents', consentRouter);
    app.use('/api/documents', documentRouter);

    app.get('/health/live', (_req, res) => {
        res.status(200).json({
            status: 'live',
            service: 'prescripto-backend',
            uptimeSec: Math.round(process.uptime()),
            pid: process.pid
        });
    });

    app.get('/health/ready', async (_req, res) => {
        const db = await getDatabaseHealth();
        let aiStatus = 'unknown';
        try {
            const aiResp = await axios.get(`${AI_SERVICE_URL}/health`, { timeout: 1500 });
            aiStatus = aiResp.data?.status || 'healthy';
        } catch {
            aiStatus = 'unavailable';
        }

        const isReady = db.readyState === 1;
        return res.status(isReady ? 200 : 503).json({
            status: isReady ? 'ready' : 'not_ready',
            database: db,
            aiService: { status: aiStatus, coreAppointmentsOperational: isReady }
        });
    });

    app.get('/health', async (_req, res) => {
        const db = await getDatabaseHealth();
        return res.status(db.readyState === 1 ? 200 : 503).json({
            status: db.readyState === 1 ? 'healthy' : 'degraded',
            database: db,
            uptimeSec: Math.round(process.uptime())
        });
    });

    app.get('/metrics', async (req, res) => {
        const metricsToken = process.env.METRICS_TOKEN;
        if (metricsToken && req.headers.authorization !== `Bearer ${metricsToken}`) {
            return res.status(401).json({ success: false, message: 'Unauthorized metrics scrape' });
        }
        const db = await getDatabaseHealth();
        res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
        return res.status(200).send(renderPrometheusMetrics({ dbReadyState: db.readyState }));
    });

    app.get("/", (_req, res) => {
        res.send('API WORKING great');
    });

    // Global error handler (sanitized responses, no stack traces or secrets leaked)
    app.use((err, _req, res, _next) => {
        if (err instanceof multer.MulterError) {
            const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
            return res.status(status).json({
                success: false,
                message: err.code === 'LIMIT_FILE_SIZE' ? 'File too large' : err.message
            });
        }
        if (err) {
            if (err.type === 'entity.too.large') {
                return res.status(413).json({
                    success: false,
                    message: 'Request payload too large'
                });
            }
            const status = err.statusCode || err.status || 400;
            return res.status(status).json({
                success: false,
                message: status >= 500 && process.env.NODE_ENV === 'production'
                    ? 'Internal server error'
                    : (err.message || 'Request failed')
            });
        }
        return res.status(404).json({ success: false, error: 'Not Found' });
    });

    app.use((_req, res) => {
        res.status(404).send({ error: 'Not Found' });
    });

    return app;
};

export default createApp;
