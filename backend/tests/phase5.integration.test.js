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
import * as adminRepo from '../database/repositories/adminRepository.js';
import * as doctorRepo from '../database/repositories/doctorRepository.js';
import * as userRepo from '../database/repositories/userRepository.js';
import { initTestPg, closeTestPg, resetTestDatabase } from './pgTestSetup.js';

const VALID_PDF_BUFFER = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF');

const getFutureSlotDate = (daysAhead = 3) => {
    const d = new Date();
    d.setDate(d.getDate() + daysAhead);
    return `${d.getDate()}_${d.getMonth() + 1}_${d.getFullYear()}`;
};

describe('Phase 5 Full-Stack Feature, RBAC, Privacy & Reliability Suite', () => {
    let app;
    let tempVaultDir;
    const originalAxiosPost = axios.post;
    const originalAxiosGet = axios.get;

    let patient1, patient2, doctor1, doctor2, unverifiedDoctor, adminUser;
    let p1Token, p2Token, d1Token, d2Token, aToken;

    before(async () => {
        tempVaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prescripto-p5-vault-'));
        process.env.JWT_SECRET = 'phase5_strong_test_jwt_secret_key_012345';
        process.env.JWT_ISSUER = 'prescripto-api';
        process.env.JWT_AUDIENCE = 'prescripto-clients';
        process.env.DOCUMENT_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
        process.env.DOCUMENT_VAULT_DIR = tempVaultDir;
        process.env.INTERNAL_AI_SERVICE_TOKEN = 'phase5_test_internal_token';
        process.env.BCRYPT_ROUNDS = '8';
        process.env.RATE_LIMIT_LOGIN_MAX = '200';
        process.env.RATE_LIMIT_AI_MAX = '200';
        process.env.RATE_LIMIT_ADMIN_MAX = '200';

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
        await resetTestDatabase();

        const pwHash = await bcrypt.hash('Password123!', 8);
        patient1 = await userRepo.createUser({ name: 'Patient One', email: 'p1@test.com', passwordHash: pwHash });
        patient2 = await userRepo.createUser({ name: 'Patient Two', email: 'p2@test.com', passwordHash: pwHash });

        doctor1 = await doctorRepo.createDoctor({
            name: 'Dr. Verified One',
            email: 'd1@test.com',
            passwordHash: pwHash,
            image: 'https://example.com/d1.png',
            speciality: 'General physician',
            degree: 'MBBS, MD',
            experience: '8 Years',
            about: 'Internal medicine specialist',
            fees: 500,
            available: true,
            verificationStatus: 'verified',
            registrationNumber: 'NMC-1001',
            issuingAuthority: 'NMC',
            address: { line1: 'Clinic 1', line2: 'City' },
            date: Date.now()
        });

        doctor2 = await doctorRepo.createDoctor({
            name: 'Dr. Verified Two',
            email: 'd2@test.com',
            passwordHash: pwHash,
            image: 'https://example.com/d2.png',
            speciality: 'Neurologist',
            degree: 'MBBS, DM',
            experience: '10 Years',
            about: 'Neuro specialist',
            fees: 900,
            available: true,
            verificationStatus: 'verified',
            registrationNumber: 'NMC-1002',
            issuingAuthority: 'NMC',
            address: { line1: 'Clinic 2', line2: 'City' },
            date: Date.now()
        });

        unverifiedDoctor = await doctorRepo.createDoctor({
            name: 'Dr. Unverified Pending',
            email: 'du@test.com',
            passwordHash: pwHash,
            image: 'https://example.com/du.png',
            speciality: 'General physician',
            degree: 'MBBS',
            experience: '2 Years',
            about: 'Pending credential verification',
            fees: 300,
            available: true,
            verificationStatus: 'pending',
            address: { line1: 'Pending', line2: 'City' },
            date: Date.now()
        });

        adminUser = await adminRepo.createAdmin({
            name: 'Clinic Admin',
            email: 'admin@test.com',
            passwordHash: pwHash
        });

        p1Token = (await request(app).post('/api/user/login').send({ email: 'p1@test.com', password: 'Password123!' })).body.token;
        p2Token = (await request(app).post('/api/user/login').send({ email: 'p2@test.com', password: 'Password123!' })).body.token;
        d1Token = (await request(app).post('/api/doctor/login').send({ email: 'd1@test.com', password: 'Password123!' })).body.token;
        d2Token = (await request(app).post('/api/doctor/login').send({ email: 'd2@test.com', password: 'Password123!' })).body.token;
        aToken = (await request(app).post('/api/admin/login').send({ email: 'admin@test.com', password: 'Password123!' })).body.token;
    });

    it('saves patient-provided health profile, enforces ownership, and powers HealthDashboard metrics', async () => {
        const upRes = await request(app)
            .put('/api/user/health-profile')
            .set('token', p1Token)
            .send({
                bloodGroup: 'O+',
                height: 175,
                weight: 72,
                medicalHistory: [{ condition: 'Seasonal Asthma', status: 'managed' }],
                allergies: [{ allergen: 'Penicillin', severity: 'severe' }]
            });
        assert.equal(upRes.status, 200);
        assert.equal(upRes.body.healthProfile.bloodGroup, 'O+');

        // Book appointment for patient1 -> check dashboard real counts
        const bookRes = await request(app)
            .post('/api/user/book-appointment')
            .set('token', p1Token)
            .send({ docId: String(doctor1._id), slotDate: getFutureSlotDate(), slotTime: '10:00' });
        assert.equal(bookRes.status, 201);

        const dashRes = await request(app).get('/api/user/health-dashboard').set('token', p1Token);
        assert.equal(dashRes.status, 200);
        assert.equal(dashRes.body.overview.upcomingCount, 1);
        assert.equal(dashRes.body.healthProfile.bloodGroup, 'O+');

        // Patient 2 dashboard cannot see Patient 1 records
        const p2Dash = await request(app).get('/api/user/health-dashboard').set('token', p2Token);
        assert.equal(p2Dash.body.overview.upcomingCount, 0);
        assert.equal(p2Dash.body.healthProfile, null);
    });

    it('persists AI conversations strictly per patient, supports archive/delete & feedback, and blocks cross-patient access', async () => {
        await request(app).post('/api/consents').set('token', p1Token).send({ purpose: 'ai_conversation_storage', status: 'granted' });

        axios.post = async (url) => {
            if (url.includes('/api/chat')) {
                return {
                    data: {
                        response: 'General reflux overview. Recommended Specialist: Gastroenterologist.',
                        recommended_specialty: 'Gastroenterologist',
                        predicted_diseases: ['Gastritis'],
                        urgency: 'medium',
                        sources: ['MedlinePlus GERD']
                    }
                };
            }
            return originalAxiosPost.apply(axios, arguments);
        };

        const chatRes = await request(app)
            .post('/api/ai/chat')
            .set('token', p1Token)
            .send({ message: 'Burning acidity after meals' });
        assert.equal(chatRes.status, 200);
        const convId = chatRes.body.conversation_id;

        const listRes = await request(app).get('/api/ai/conversations').set('token', p1Token);
        assert.equal(listRes.status, 200);
        assert.equal(listRes.body.conversations.length, 1);

        // Cross-patient access rejected (404)
        const crossGet = await request(app).get(`/api/ai/conversations/${convId}`).set('token', p2Token);
        assert.equal(crossGet.status, 404);

        // Feedback submission with category
        const fbRes = await request(app)
            .post('/api/ai/feedback')
            .set('token', p1Token)
            .send({ conversationId: convId, messageId: 'msg_1', rating: 5, helpful: true, categories: ['helpful'] });
        assert.equal(fbRes.status, 201);
        assert.equal(fbRes.body.eligibleForModelImprovement, false);

        // Archive & delete by owner
        const archRes = await request(app)
            .patch(`/api/ai/conversations/${convId}`)
            .set('token', p1Token)
            .send({ status: 'archived' });
        assert.equal(archRes.body.conversation.status, 'archived');

        const delRes = await request(app).delete(`/api/ai/conversations/${convId}`).set('token', p1Token);
        assert.equal(delRes.status, 200);
    });

    it('recommends only verified and available doctors in /api/ai/recommendations', async () => {
        const recRes = await request(app)
            .post('/api/ai/recommendations')
            .set('token', p1Token)
            .send({ specialty: 'General physician' });
        assert.equal(recRes.status, 200);
        const ids = recRes.body.doctors.map((d) => d.id);
        assert.ok(ids.includes(String(doctor1._id)));
        assert.ok(!ids.includes(String(unverifiedDoctor._id)));
        assert.ok(recRes.body.doctors.every((d) => d.verified === true));
    });

    it('enforces doctor pre-visit consent isolation, report review status, and clinician-authored consultation notes', async () => {
        // Patient 1 grants consents, saves health profile, uploads & analyzes report, books Doctor 1
        for (const p of [
            'medical_report_storage',
            'medical_document_processing',
            'ai_report_summary',
            'share_health_info_for_appointment',
            'share_reports_with_doctor'
        ]) {
            await request(app).post('/api/consents').set('token', p1Token).send({ purpose: p, status: 'granted' });
        }

        await request(app)
            .put('/api/user/health-profile')
            .set('token', p1Token)
            .send({ bloodGroup: 'A+', medicalHistory: [{ condition: 'Migraine', status: 'active' }] });

        axios.post = async (url) => {
            if (url.includes('/api/report/scan')) {
                return {
                    data: {
                        summary: 'Hemoglobin 10.5 g/dL low.',
                        findings: [{ parameter: 'Hemoglobin', value: '10.5 g/dL', status: 'abnormal' }],
                        abnormalities: ['Hemoglobin low'],
                        recommended_specialty: 'General physician',
                        urgency_level: 'medium',
                        follow_up_recommendations: ['Consult physician'],
                        document_type: 'lab_report',
                        ocr_engine: 'pymupdf-native',
                        ocr_confidence: 0.98
                    }
                };
            }
            return originalAxiosPost.apply(axios, arguments);
        };

        const upDoc = await request(app)
            .post('/api/documents/upload')
            .set('token', p1Token)
            .field('reportType', 'lab_report')
            .field('analyze', 'true')
            .attach('file', VALID_PDF_BUFFER, 'cbc.pdf');
        assert.equal(upDoc.status, 201);
        assert.equal(upDoc.body.document.processingStatus, 'completed');
        const docId = upDoc.body.document._id;

        const bookRes = await request(app)
            .post('/api/user/book-appointment')
            .set('token', p1Token)
            .send({ docId: String(doctor1._id), slotDate: getFutureSlotDate(), slotTime: '11:00' });
        assert.equal(bookRes.status, 201);
        const apptId = bookRes.body.appointment._id;

        // Authorized Doctor 1 loads Pre-Visit Briefing (contains unverified AI banner + consented profile/report)
        const preVisitRes = await request(app).get(`/api/doctor/appointments/${apptId}/previsit`).set('dToken', d1Token);
        assert.equal(preVisitRes.status, 200);
        assert.equal(preVisitRes.body.preVisitAiSummary.unverified, true);
        assert.equal(preVisitRes.body.healthProfile.bloodGroup, 'A+');
        assert.equal(preVisitRes.body.documents.length, 1);

        // Unrelated Doctor 2 is blocked (403)
        const d2Blocked = await request(app).get(`/api/doctor/appointments/${apptId}/previsit`).set('dToken', d2Token);
        assert.equal(d2Blocked.status, 403);

        // Doctor 1 marks report as reviewed & records manual consultation note
        const revRes = await request(app)
            .patch(`/api/documents/${docId}/review`)
            .set('dToken', d1Token)
            .send({ status: 'reviewed', reviewNote: 'Confirmed mild anemia' });
        assert.equal(revRes.status, 200);
        assert.equal(revRes.body.document.doctorReview.status, 'reviewed');

        const noteRes = await request(app)
            .post(`/api/doctor/appointments/${apptId}/consultation-note`)
            .set('dToken', d1Token)
            .send({
                chiefComplaint: 'Fatigue',
                clinicalObservations: 'BP 118/76',
                assessmentNote: 'Mild iron deficiency anemia suspected; repeat ferritin ordered.',
                followUpPlan: 'Follow up in 4 weeks',
                visibleToPatient: true
            });
        assert.equal(noteRes.status, 200);
        assert.equal(noteRes.body.note.source, 'doctor_manual');

        // Consent withdrawal blocks report visibility immediately
        await request(app).post('/api/consents/withdraw').set('token', p1Token).send({ purpose: 'share_reports_with_doctor' });
        const afterWithdraw = await request(app).get(`/api/doctor/appointments/${apptId}/previsit`).set('dToken', d1Token);
        assert.equal(afterWithdraw.status, 200);
        assert.equal(afterWithdraw.body.documents.length, 0);
        assert.equal(afterWithdraw.body.consents.share_reports_with_doctor, false);
    });

    it('supports admin patient directory (no PHI leak), real paid-only analytics, KB moderation, and offline AI resilience', async () => {
        // Paid vs Unpaid appointment analytics test
        await getDb()('appointments').insert([
            {
                user_id: String(patient1._id),
                doctor_id: String(doctor1._id),
                slot_date: getFutureSlotDate(2),
                slot_time: '12:00',
                slot_at: new Date(Date.now() + 2 * 86400000),
                user_snapshot: JSON.stringify({ name: patient1.name, email: patient1.email }),
                doctor_snapshot: JSON.stringify({ name: doctor1.name, speciality: doctor1.speciality, image: doctor1.image }),
                amount: 500,
                booked_timestamp_ms: Date.now(),
                payment_completed: true,
                is_completed: true,
                cancelled: false
            },
            {
                user_id: String(patient2._id),
                doctor_id: String(doctor2._id),
                slot_date: getFutureSlotDate(4),
                slot_time: '14:00',
                slot_at: new Date(Date.now() + 4 * 86400000),
                user_snapshot: JSON.stringify({ name: patient2.name, email: patient2.email }),
                doctor_snapshot: JSON.stringify({ name: doctor2.name, speciality: doctor2.speciality, image: doctor2.image }),
                amount: 900,
                booked_timestamp_ms: Date.now(),
                payment_completed: false,
                is_completed: false,
                cancelled: false
            }
        ]);

        const dashRes = await request(app).get('/api/admin/dashboard').set('aToken', aToken);
        assert.equal(dashRes.status, 200);
        assert.equal(dashRes.body.dashData.verifiedRevenue, 500); // Strictly paid-only revenue!
        assert.equal(dashRes.body.dashData.verifiedDoctors, 2);
        assert.equal(dashRes.body.dashData.pendingDoctors, 1);

        // Patient directory omits sensitive reports/medicalHistory
        const pList = await request(app).get('/api/admin/patients?search=Patient').set('aToken', aToken);
        assert.equal(pList.status, 200);
        assert.equal(pList.body.patients.length, 2);
        assert.equal(pList.body.patients[0].password, undefined);

        // KB moderation workflow (starts pending_review -> approved triggers rebuild call)
        axios.post = async (url, payload) => {
            if (url.includes('/api/knowledge/rebuild')) {
                return { data: { status: 'rebuilt', approved_added: payload.approved_sources.length, stats: { total: 17 } } };
            }
            return originalAxiosPost.apply(axios, arguments);
        };
        const kbCreate = await request(app)
            .post('/api/admin/knowledge')
            .set('aToken', aToken)
            .send({
                title: 'Verified Clinic Triage Update',
                source: 'WHO',
                content: 'Patients with acute chest pain require immediate emergency services.'
            });
        assert.equal(kbCreate.status, 201);
        assert.equal(kbCreate.body.source.status, 'pending_review');

        const kbApprove = await request(app)
            .patch(`/api/admin/knowledge/${kbCreate.body.source._id}/status`)
            .set('aToken', aToken)
            .send({ status: 'approved' });
        assert.equal(kbApprove.status, 200);
        assert.equal(kbApprove.body.source.status, 'approved');
        assert.equal(kbApprove.body.syncOutcome.indexed, true);

        // Reliability: simulate FastAPI connection refused -> /api/ai/chat fails gracefully 503 AND appointment booking still works!
        await request(app).post('/api/consents').set('token', p1Token).send({ purpose: 'ai_conversation_storage', status: 'granted' });
        axios.post = async () => {
            const err = new Error('connect ECONNREFUSED 127.0.0.1:8000');
            err.code = 'ECONNREFUSED';
            throw err;
        };
        const aiDownRes = await request(app).post('/api/ai/chat').set('token', p1Token).send({ message: 'Hello?' });
        assert.equal(aiDownRes.status, 503);
        assert.equal(aiDownRes.body.retryable, true);

        const bookingWhileAiDown = await request(app)
            .post('/api/user/book-appointment')
            .set('token', p1Token)
            .send({ docId: String(doctor1._id), slotDate: getFutureSlotDate(5), slotTime: '15:00' });
        assert.equal(bookingWhileAiDown.status, 201);
    });
});
