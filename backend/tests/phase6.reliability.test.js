import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import bcrypt from 'bcrypt';
import axios from 'axios';
import request from 'supertest';

import createApp from '../app.js';
import { getDb } from '../database/connection.js';
import * as doctorRepo from '../database/repositories/doctorRepository.js';
import * as userRepo from '../database/repositories/userRepository.js';
import { initTestPg, closeTestPg, resetTestDatabase } from './pgTestSetup.js';
import { resetMetricsForTest } from '../services/observabilityService.js';

const VALID_PDF_BUFFER = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF');

const getFutureSlotDate = (daysAhead = 4) => {
    const d = new Date();
    d.setDate(d.getDate() + daysAhead);
    return `${d.getDate()}_${d.getMonth() + 1}_${d.getFullYear()}`;
};

describe('Phase 6 Production Readiness: Health, Metrics, Headers, Pagination & Failure Recovery', () => {
    let app;
    let tempVaultDir;
    const originalAxiosPost = axios.post;
    const originalAxiosGet = axios.get;
    let patient, doctor, pToken;

    before(async () => {
        tempVaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prescripto-p6-vault-'));
        process.env.JWT_SECRET = 'phase6_strong_test_jwt_secret_key_012345';
        process.env.JWT_ISSUER = 'prescripto-api';
        process.env.JWT_AUDIENCE = 'prescripto-clients';
        process.env.DOCUMENT_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
        process.env.DOCUMENT_VAULT_DIR = tempVaultDir;
        process.env.INTERNAL_AI_SERVICE_TOKEN = 'phase6_test_internal_token';
        process.env.BCRYPT_ROUNDS = '8';
        process.env.RATE_LIMIT_LOGIN_MAX = '200';
        process.env.RATE_LIMIT_AI_MAX = '200';
        process.env.RATE_LIMIT_BOOKING_MAX = '200';

        await initTestPg();
        app = createApp();
    });

    after(async () => {
        axios.post = originalAxiosPost;
        axios.get = originalAxiosGet;
        await closeTestPg();
        fs.rmSync(tempVaultDir, { recursive: true, force: true });
    });

    beforeEach(async () => {
        axios.post = originalAxiosPost;
        axios.get = originalAxiosGet;
        resetMetricsForTest();
        await resetTestDatabase();

        const pwHash = await bcrypt.hash('Password123!', 8);
        patient = await userRepo.createUser({ name: 'P6 Patient', email: 'p6@test.com', passwordHash: pwHash });
        doctor = await doctorRepo.createDoctor({
            name: 'Dr. P6 Verified',
            email: 'd6@test.com',
            passwordHash: pwHash,
            image: 'https://example.com/d6.png',
            speciality: 'General physician',
            degree: 'MBBS, MD',
            experience: '7 Years',
            about: 'Internal medicine',
            fees: 600,
            available: true,
            verificationStatus: 'verified',
            address: { line1: 'Line1', line2: 'City' },
            date: Date.now()
        });
        pToken = (await request(app).post('/api/user/login').send({ email: 'p6@test.com', password: 'Password123!' })).body.token;
    });

    it('exposes /health/live, /health/ready, Prometheus /metrics, strict security CSP, and no-store cache headers', async () => {
        axios.get = async () => ({ data: { status: 'healthy' } });
        const live = await request(app).get('/health/live');
        assert.equal(live.status, 200);
        assert.equal(live.body.status, 'live');

        const ready = await request(app).get('/health/ready');
        assert.equal(ready.status, 200);
        assert.equal(ready.body.status, 'ready');
        assert.equal(ready.body.database.status, 'connected');
        assert.equal(ready.body.aiService.coreAppointmentsOperational, true);

        const apiRes = await request(app).get('/api/doctor/list');
        assert.equal(apiRes.status, 200);
        assert.match(apiRes.headers['cache-control'] || '', /no-store/);
        assert.match(apiRes.headers['content-security-policy'] || '', /default-src 'none'/);
        assert.ok(apiRes.headers['x-correlation-id']);

        const metrics = await request(app).get('/metrics');
        assert.equal(metrics.status, 200);
        assert.match(metrics.headers['content-type'] || '', /text\/plain/);
        assert.match(metrics.text, /prescripto_backend_uptime_seconds/);
        assert.match(metrics.text, /prescripto_postgresql_connected 1/);
        assert.match(metrics.text, /prescripto_http_requests_total/);
    });

    it('supports paginated /api/user/appointments while preserving backward-compatible array format', async () => {
        for (let i = 0; i < 3; i++) {
            await request(app)
                .post('/api/user/book-appointment')
                .set('token', pToken)
                .send({ docId: String(doctor._id), slotDate: getFutureSlotDate(5 + i), slotTime: '10:00' });
        }

        const unpaged = await request(app).get('/api/user/appointments').set('token', pToken);
        assert.equal(unpaged.status, 200);
        assert.equal(unpaged.body.appointments.length, 3);
        assert.equal(unpaged.body.pagination, undefined);

        const paged = await request(app).get('/api/user/appointments?page=1&limit=2').set('token', pToken);
        assert.equal(paged.status, 200);
        assert.equal(paged.body.appointments.length, 2);
        assert.equal(paged.body.pagination.total, 3);
        assert.equal(paged.body.pagination.pages, 2);
    });

    it('recovers gracefully across FastAPI timeout, OCR/AI failure on uploaded vault doc, and idempotent booking retries', async () => {
        // 1. Simulated AI timeout while uploading document -> blob stays encrypted in vault with status='failed'
        await request(app).post('/api/consents').set('token', pToken).send({ purpose: 'medical_report_storage', status: 'granted' });
        await request(app).post('/api/consents').set('token', pToken).send({ purpose: 'medical_document_processing', status: 'granted' });
        await request(app).post('/api/consents').set('token', pToken).send({ purpose: 'ai_report_summary', status: 'granted' });

        axios.post = async () => {
            const err = new Error('timeout of 45000ms exceeded');
            err.code = 'ECONNABORTED';
            throw err;
        };

        const upRes = await request(app)
            .post('/api/documents/upload')
            .set('token', pToken)
            .field('reportType', 'lab_report')
            .field('analyze', 'true')
            .attach('file', VALID_PDF_BUFFER, 'timeout_test.pdf');
        assert.equal(upRes.status, 201);
        assert.equal(upRes.body.document.processingStatus, 'failed');
        assert.ok(upRes.body.document.processingError);

        // Retry analysis once FastAPI recovers -> status transitions to completed!
        axios.post = async () => ({
            data: {
                summary: 'Normal lab panel.',
                findings: [],
                abnormalities: [],
                recommended_specialty: 'General physician',
                urgency_level: 'low',
                follow_up_recommendations: [],
                ocr_engine: 'pymupdf-native',
                ocr_confidence: 0.99
            }
        });
        const reRes = await request(app)
            .post(`/api/documents/${upRes.body.document._id}/analyze`)
            .set('token', pToken);
        assert.equal(reRes.status, 200);
        assert.equal(reRes.body.document.processingStatus, 'completed');

        // 2. Duplicate idempotent booking retry returns exact single appointment without duplicate creation
        const slotDate = getFutureSlotDate(6);
        const idemKey = 'idem-p6-retry-001';
        const firstBook = await request(app)
            .post('/api/user/book-appointment')
            .set('token', pToken)
            .set('Idempotency-Key', idemKey)
            .send({ docId: String(doctor._id), slotDate, slotTime: '11:30' });
        assert.equal(firstBook.status, 201);

        const retryBook = await request(app)
            .post('/api/user/book-appointment')
            .set('token', pToken)
            .set('Idempotency-Key', idemKey)
            .send({ docId: String(doctor._id), slotDate, slotTime: '11:30' });
        assert.ok([200, 201].includes(retryBook.status));
        assert.equal(String(retryBook.body.appointment._id), String(firstBook.body.appointment._id));
        const [{ cnt: totalForSlot }] = await getDb()('appointments')
            .where({ doctor_id: String(doctor._id), slot_date: slotDate, slot_time: '11:30' })
            .count('* as cnt');
        assert.equal(Number(totalForSlot), 1);
    });
});
