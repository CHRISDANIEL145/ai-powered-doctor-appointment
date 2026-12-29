import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import knexLib from 'knex';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import axios from 'axios';
import request from 'supertest';

import createApp from '../app.js';
import { getDb } from '../database/connection.js';
import * as adminRepo from '../database/repositories/adminRepository.js';
import * as consentRepo from '../database/repositories/consentRepository.js';
import * as conversationRepo from '../database/repositories/conversationRepository.js';
import * as doctorRepo from '../database/repositories/doctorRepository.js';
import * as medicalDocumentRepo from '../database/repositories/medicalDocumentRepository.js';
import * as userRepo from '../database/repositories/userRepository.js';
import { initTestPg, closeTestPg, resetTestDatabase, buildAdminDbHandle, getTestConnectionString } from './pgTestSetup.js';
import { setNotificationHandler } from '../services/tokenService.js';
import { generateTotpCode } from '../services/totpService.js';
import { createBackup, restoreBackup, verifyBackupIntegrity } from '../services/backupService.js';
import { readDecryptedDocument } from '../services/documentService.js';

const VALID_PDF_BUFFER = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF');
const VALID_PNG_BUFFER = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex'
);

const getFutureSlotDate = (daysAhead = 2) => {
    const d = new Date();
    d.setDate(d.getDate() + daysAhead);
    return `${d.getDate()}_${d.getMonth() + 1}_${d.getFullYear()}`;
};

describe('Phase 3 Security, Privacy, RBAC, Audit & Backup Suite', () => {
    let app;
    let tempVaultDir;
    let tempBackupDir;
    let tempRestoreVaultDir;
    const originalAxiosPost = axios.post;
    const originalAxiosGet = axios.get;

    before(async () => {
        tempVaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prescripto-test-vault-'));
        tempBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prescripto-test-backups-'));
        tempRestoreVaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prescripto-test-restore-vault-'));

        process.env.JWT_SECRET = 'phase3_test_jwt_secret_key_very_strong';
        process.env.JWT_ISSUER = 'prescripto-api';
        process.env.JWT_AUDIENCE = 'prescripto-clients';
        process.env.DOCUMENT_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
        process.env.BACKUP_ENCRYPTION_KEY = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
        process.env.DOCUMENT_VAULT_DIR = tempVaultDir;
        process.env.BACKUP_DIR = tempBackupDir;
        process.env.INTERNAL_AI_SERVICE_TOKEN = 'test_internal_ai_token_xyz';
        process.env.BCRYPT_ROUNDS = '10';
        process.env.RATE_LIMIT_LOGIN_MAX = '100';
        process.env.RATE_LIMIT_AI_MAX = '100';

        await initTestPg();
        app = createApp();
    });

    after(async () => {
        axios.post = originalAxiosPost;
        axios.get = originalAxiosGet;
        setNotificationHandler(null);
        await closeTestPg();
        fs.rmSync(tempVaultDir, { recursive: true, force: true });
        fs.rmSync(tempBackupDir, { recursive: true, force: true });
        fs.rmSync(tempRestoreVaultDir, { recursive: true, force: true });
    });

    beforeEach(async () => {
        axios.post = originalAxiosPost;
        axios.get = originalAxiosGet;
        setNotificationHandler(null);
        await resetTestDatabase();
    });

    async function seedPatient(email = 'patient@sec.test', password = 'Password123!') {
        const hash = await bcrypt.hash(password, 10);
        const user = await userRepo.createUser({
            name: 'Dummy Patient',
            email,
            passwordHash: hash,
            phone: '9876500001',
            dob: '1992-04-12',
            gender: 'Female'
        });
        const res = await request(app).post('/api/user/login').send({ email, password });
        return { user, token: res.body.token, refreshToken: res.body.refreshToken };
    }

    async function seedDoctor(email = 'doctor@sec.test', password = 'Password123!') {
        const hash = await bcrypt.hash(password, 10);
        const doctor = await doctorRepo.createDoctor({
            name: 'Dr. Dummy',
            email,
            passwordHash: hash,
            image: 'https://example.com/doc.png',
            speciality: 'General physician',
            degree: 'MBBS, MD',
            experience: '6 Years',
            about: 'General practice.',
            available: true,
            fees: 500,
            address: { line1: 'Clinic 1', line2: 'City' },
            date: Date.now()
        });
        const res = await request(app).post('/api/doctor/login').send({ email, password });
        return { doctor, dtoken: res.body.token, refreshToken: res.body.refreshToken };
    }

    async function seedAdmin(email = 'admin@sec.test', password = 'AdminStrongPassword!123') {
        const passwordHash = await bcrypt.hash(password, 10);
        const admin = await adminRepo.createAdmin({
            name: 'Security Admin',
            email,
            passwordHash,
            status: 'active'
        });
        const res = await request(app).post('/api/admin/login').send({ email, password });
        return { admin, atoken: res.body.token, refreshToken: res.body.refreshToken };
    }

    describe('1. Authentication, Session Revocation, Password Reset & Admin MFA', () => {
        it('rejects missing, invalid, expired, and wrong-role tokens', async () => {
            const { token } = await seedPatient();
            const { dtoken } = await seedDoctor();
            const { atoken } = await seedAdmin();

            assert.equal((await request(app).get('/api/user/get-profile')).status, 401);
            assert.equal((await request(app).get('/api/user/get-profile').set('token', 'bad.jwt.token')).status, 401);

            const expired = jwt.sign(
                { id: crypto.randomUUID(), role: 'patient', sid: 's1' },
                process.env.JWT_SECRET,
                { algorithm: 'HS256', issuer: 'prescripto-api', audience: 'prescripto-clients', expiresIn: -5 }
            );
            assert.equal((await request(app).get('/api/user/get-profile').set('token', expired)).status, 401);

            assert.equal((await request(app).get('/api/doctor/profile').set('dtoken', token)).status, 403);
            assert.equal((await request(app).get('/api/admin/audit-logs').set('atoken', dtoken)).status, 403);
            assert.equal((await request(app).get('/api/user/get-profile').set('token', atoken)).status, 403);
        });

        it('invalidates access token immediately on logout and detects refresh token reuse', async () => {
            const { token, refreshToken } = await seedPatient();

            // Valid before logout
            assert.equal((await request(app).get('/api/user/get-profile').set('token', token)).status, 200);

            // Refresh rotates tokens
            const refreshRes = await request(app).post('/api/user/refresh-token').send({ refreshToken });
            assert.equal(refreshRes.status, 200);
            const newToken = refreshRes.body.token;
            const newRefresh = refreshRes.body.refreshToken;
            assert.notEqual(newRefresh, refreshToken);

            // Reusing old refresh token triggers session family revocation
            const reuseRes = await request(app).post('/api/user/refresh-token').send({ refreshToken });
            assert.equal(reuseRes.status, 401);

            // The rotated token in that family is now also revoked
            const afterReuse = await request(app).get('/api/user/get-profile').set('token', newToken);
            assert.equal(afterReuse.status, 401);

            // Fresh login + explicit logout revokes access token immediately
            const login2 = await request(app).post('/api/user/login').send({
                email: 'patient@sec.test',
                password: 'Password123!'
            });
            const tok2 = login2.body.token;
            assert.equal((await request(app).post('/api/user/logout').set('token', tok2)).status, 200);
            assert.equal((await request(app).get('/api/user/get-profile').set('token', tok2)).status, 401);
        });

        it('enforces single-use password reset tokens and enumeration-safe forgot-password', async () => {
            const captured = [];
            setNotificationHandler((payload) => captured.push(payload));

            const { user, token } = await seedPatient('resetme@sec.test');

            // Non-existent email still returns generic 200 (enumeration protection)
            const unknownRes = await request(app)
                .post('/api/user/forgot-password')
                .send({ email: 'doesnotexist@sec.test' });
            assert.equal(unknownRes.status, 200);
            assert.equal(captured.length, 0);

            const knownRes = await request(app)
                .post('/api/user/forgot-password')
                .send({ email: user.email });
            assert.equal(knownRes.status, 200);
            assert.equal(captured.length, 1);
            const resetToken = captured[0].resetToken;

            // Consume reset token once
            const resetOk = await request(app)
                .post('/api/user/reset-password')
                .send({ token: resetToken, newPassword: 'NewPassword456!' });
            assert.equal(resetOk.status, 200);

            // Existing session invalidated after password reset
            assert.equal((await request(app).get('/api/user/get-profile').set('token', token)).status, 401);

            // Reusing same reset token fails
            const resetReuse = await request(app)
                .post('/api/user/reset-password')
                .send({ token: resetToken, newPassword: 'AnotherPassword789!' });
            assert.equal(resetReuse.status, 400);
        });

        it('supports admin TOTP MFA enrollment and enforces MFA code at login', async () => {
            const { atoken } = await seedAdmin('mfaadmin@sec.test', 'AdminStrongPassword!123');

            const setupRes = await request(app).post('/api/admin/mfa/setup').set('atoken', atoken);
            assert.equal(setupRes.status, 200);
            const secret = setupRes.body.secret;
            const code = generateTotpCode(secret);

            const verifyRes = await request(app)
                .post('/api/admin/mfa/verify')
                .set('atoken', atoken)
                .send({ code });
            assert.equal(verifyRes.status, 200);

            // Login without MFA code fails with mfaRequired: true
            const noCodeLogin = await request(app)
                .post('/api/admin/login')
                .send({ email: 'mfaadmin@sec.test', password: 'AdminStrongPassword!123' });
            assert.equal(noCodeLogin.status, 401);
            assert.equal(noCodeLogin.body.mfaRequired, true);

            // Login with valid TOTP code succeeds
            const validCodeLogin = await request(app)
                .post('/api/admin/login')
                .send({
                    email: 'mfaadmin@sec.test',
                    password: 'AdminStrongPassword!123',
                    mfaCode: generateTotpCode(secret)
                });
            assert.equal(validCodeLogin.status, 200);
            assert.ok(validCodeLogin.body.token);
        });
    });

    describe('2. Authorization, Isolation & Doctor Verification', () => {
        it('prevents cross-patient, cross-doctor, and suspended-account access', async () => {
            const { user: p1, token: t1 } = await seedPatient('p1@sec.test');
            const { token: t2 } = await seedPatient('p2@sec.test');
            const { doctor: d1, dtoken: dt1 } = await seedDoctor('d1@sec.test');
            const { doctor: d2, dtoken: dt2 } = await seedDoctor('d2@sec.test');
            const { atoken } = await seedAdmin();

            // Patient 1 grants storage consent & uploads report
            await request(app)
                .post('/api/consents')
                .set('token', t1)
                .send({ purpose: 'medical_report_storage', status: 'granted' });

            const upRes = await request(app)
                .post('/api/documents/upload')
                .set('token', t1)
                .field('reportType', 'blood_test')
                .attach('file', VALID_PDF_BUFFER, { filename: 'lab.pdf', contentType: 'application/pdf' });
            assert.equal(upRes.status, 201);
            const docRecordId = upRes.body.document._id;

            // Patient 2 cannot download or delete Patient 1's document
            assert.equal((await request(app).get(`/api/documents/${docRecordId}/download`).set('token', t2)).status, 403);
            assert.equal((await request(app).delete(`/api/documents/${docRecordId}`).set('token', t2)).status, 403);

            // Doctor 1 without appointment relationship cannot view or download Patient 1's documents
            assert.equal((await request(app).get(`/api/documents/patient/${p1._id}`).set('dtoken', dt1)).status, 403);
            assert.equal((await request(app).get(`/api/documents/${docRecordId}/download`).set('dtoken', dt1)).status, 403);

            // Doctor 1 books appointment with Patient 1, STILL blocked without share_reports_with_doctor consent
            const slotDate = getFutureSlotDate(2);
            await request(app)
                .post('/api/user/book-appointment')
                .set('token', t1)
                .send({ docId: d1._id.toString(), slotDate, slotTime: '10:00' });

            assert.equal((await request(app).get(`/api/documents/${docRecordId}/download`).set('dtoken', dt1)).status, 403);

            // Patient 1 grants share_reports_with_doctor -> Doctor 1 can download, Doctor 2 (unrelated) still denied
            await request(app)
                .post('/api/consents')
                .set('token', t1)
                .send({ purpose: 'share_reports_with_doctor', status: 'granted' });

            const dlDoc1 = await request(app).get(`/api/documents/${docRecordId}/download`).set('dtoken', dt1);
            assert.equal(dlDoc1.status, 200);
            assert.equal(Buffer.compare(dlDoc1.body, VALID_PDF_BUFFER), 0);
            assert.equal((await request(app).get(`/api/documents/${docRecordId}/download`).set('dtoken', dt2)).status, 403);

            // Doctor 2 cannot modify Doctor 1 availability
            assert.equal(
                (await request(app).post('/api/doctor/change-availability').set('dtoken', dt2).send({ docId: d1._id.toString() })).status,
                403
            );

            // Admin suspends Patient 1 -> Patient 1 token immediately blocked (403/401)
            const suspendRes = await request(app)
                .patch(`/api/admin/accounts/patient/${p1._id}/status`)
                .set('atoken', atoken)
                .send({ status: 'suspended', reason: 'test_suspension' });
            assert.equal(suspendRes.status, 200);
            assert.equal((await request(app).get('/api/user/get-profile').set('token', t1)).status, 401);
        });

        it('enforces manual admin-only doctor verification workflow', async () => {
            const { doctor, dtoken } = await seedDoctor('verifydoc@sec.test');
            const { atoken } = await seedAdmin();

            assert.equal(doctor.verificationStatus, 'pending');

            // Doctor cannot verify self via admin route
            assert.equal(
                (await request(app)
                    .patch(`/api/admin/doctors/${doctor._id}/verification`)
                    .set('atoken', dtoken)
                    .send({ verificationStatus: 'verified' })).status,
                403
            );

            // Cannot mark verified without registrationNumber & issuingAuthority
            assert.equal(
                (await request(app)
                    .patch(`/api/admin/doctors/${doctor._id}/verification`)
                    .set('atoken', atoken)
                    .send({ verificationStatus: 'verified' })).status,
                400
            );

            // Admin verifies with credentials
            const okVerify = await request(app)
                .patch(`/api/admin/doctors/${doctor._id}/verification`)
                .set('atoken', atoken)
                .send({
                    verificationStatus: 'verified',
                    registrationNumber: 'NMC-998877',
                    issuingAuthority: 'National Medical Commission',
                    verificationNotes: 'Verified against registry'
                });
            assert.equal(okVerify.status, 200);
            assert.equal(okVerify.body.doctor.verificationStatus, 'verified');
        });
    });

    describe('3. File Security, Malware Check, Path Traversal & Vault Encryption', () => {
        it('rejects invalid types, signature mismatches, EICAR malware, oversized files, and neutralizes path traversal', async () => {
            const { token } = await seedPatient();
            await request(app)
                .post('/api/consents')
                .set('token', token)
                .send({ purpose: 'medical_report_storage', status: 'granted' });

            // Invalid file format
            assert.equal(
                (await request(app)
                    .post('/api/documents/upload')
                    .set('token', token)
                    .attach('file', Buffer.from('plain text'), { filename: 'note.txt', contentType: 'text/plain' })).status,
                400
            );

            // MIME/signature mismatch
            assert.equal(
                (await request(app)
                    .post('/api/documents/upload')
                    .set('token', token)
                    .attach('file', Buffer.from('NOT_A_REAL_PDF'), { filename: 'fake.pdf', contentType: 'application/pdf' })).status,
                400
            );

            // EICAR signature inside PDF header
            const eicarPdf = Buffer.concat([
                Buffer.from('%PDF-1.4\n'),
                Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*')
            ]);
            assert.equal(
                (await request(app)
                    .post('/api/documents/upload')
                    .set('token', token)
                    .attach('file', eicarPdf, { filename: 'eicar.pdf', contentType: 'application/pdf' })).status,
                400
            );

            // Oversized > 10 MB
            const bigPdf = Buffer.concat([VALID_PDF_BUFFER, Buffer.alloc(10.5 * 1024 * 1024)]);
            assert.equal(
                (await request(app)
                    .post('/api/documents/upload')
                    .set('token', token)
                    .attach('file', bigPdf, { filename: 'huge.pdf', contentType: 'application/pdf' })).status,
                413
            );

            // Path traversal filename neutralized and stored encrypted on disk
            const traversalRes = await request(app)
                .post('/api/documents/upload')
                .set('token', token)
                .attach('file', VALID_PNG_BUFFER, { filename: '../../windows/system32/cmd.png', contentType: 'image/png' });
            assert.equal(traversalRes.status, 201);
            assert.ok(!traversalRes.body.document.originalName.includes('..'));
            assert.ok(!traversalRes.body.document.storageKey);

            // Verify raw file on disk is encrypted (does not start with PNG magic bytes)
            const storedRecord = await medicalDocumentRepo.findById(traversalRes.body.document._id);
            const diskBytes = fs.readFileSync(path.join(tempVaultDir, storedRecord.storageKey));
            assert.notEqual(diskBytes.subarray(0, 4).toString('hex'), '89504e47');
            const decrypted = await readDecryptedDocument(storedRecord);
            assert.equal(Buffer.compare(decrypted, VALID_PNG_BUFFER), 0);
        });
    });

    describe('4. API Protection: Rate Limits, NoSQL Injection, Payload Size, CORS & Data Minimization', () => {
        it('blocks NoSQL injection, oversized JSON, unauthorized CORS, and enforces rate limits', async () => {
            // NoSQL injection in JSON body and query
            const injBody = await request(app)
                .post('/api/user/login')
                .send({ email: { $ne: '' }, password: 'Password123!' });
            assert.equal(injBody.status, 400);

            const injQuery = await request(app)
                .get('/api/doctor/list')
                .query({ 'speciality[$ne]': 'test' });
            assert.equal(injQuery.status, 400);

            // Oversized JSON (> 100kb)
            const largePayload = { message: 'a'.repeat(150 * 1024) };
            const { token } = await seedPatient();
            const bigJson = await request(app)
                .post('/api/ai/chat')
                .set('token', token)
                .send(largePayload);
            assert.equal(bigJson.status, 413);

            // Disallowed CORS origin
            const badCors = await request(app)
                .get('/api/doctor/list')
                .set('Origin', 'https://malicious.attacker.example');
            assert.equal(badCors.status, 403);

            // Rate-limit enforcement on a dedicated app instance with low threshold
            const prevLimit = process.env.RATE_LIMIT_LOGIN_MAX;
            process.env.RATE_LIMIT_LOGIN_MAX = '2';
            const limitedApp = createApp();
            await request(limitedApp).post('/api/user/login').send({ email: 'a@b.com', password: 'x' });
            await request(limitedApp).post('/api/user/login').send({ email: 'a@b.com', password: 'x' });
            const r3 = await request(limitedApp).post('/api/user/login').send({ email: 'a@b.com', password: 'x' });
            assert.equal(r3.status, 429);
            process.env.RATE_LIMIT_LOGIN_MAX = prevLimit;
        });

        it('never leaks password hashes, reset tokens, or MFA secrets in API responses or audit logs', async () => {
            const { user, token } = await seedPatient('leakcheck@sec.test');
            const { admin, atoken } = await seedAdmin('adminleak@sec.test', 'AdminStrongPassword!123');
            await seedDoctor('docleak@sec.test');

            const prof = await request(app).get('/api/user/get-profile').set('token', token);
            const docList = await request(app).get('/api/doctor/list');
            const exportRes = await request(app).get('/api/user/export-data').set('token', token);
            const logsRes = await request(app).get('/api/admin/audit-logs').set('atoken', atoken);

            const serialized = JSON.stringify({
                prof: prof.body,
                docList: docList.body,
                exportBody: exportRes.body,
                logs: logsRes.body
            });

            assert.ok(!serialized.includes(user.password));
            assert.ok(!serialized.includes(admin.passwordHash));
            assert.ok(!serialized.includes('passwordResetTokenHash'));
            assert.ok(!serialized.includes('mfaSecretEncrypted'));
        });
    });

    describe('5. Consent Enforcement, Withdrawal, AI Internal Auth & Audit Immutability', () => {
        it('blocks AI processing without consent, honors withdrawal, and protects audit log immutability', async () => {
            const { user, token } = await seedPatient('consent@sec.test');

            // AI chat blocked without consent
            const deniedChat = await request(app)
                .post('/api/ai/chat')
                .set('token', token)
                .send({ message: 'I have a fever' });
            assert.equal(deniedChat.status, 403);
            assert.equal(deniedChat.body.code, 'CONSENT_REQUIRED');

            // Grant ai_conversation_storage consent
            const grantRes = await request(app)
                .post('/api/consents')
                .set('token', token)
                .send({ purpose: 'ai_conversation_storage', status: 'granted' });
            assert.equal(grantRes.status, 200);

            // Mock AI service call and verify X-Internal-Service-Token + minimal payload
            let capturedInternalHeaders = null;
            let capturedAiBody = null;
            axios.post = async (_url, body, config) => {
                capturedAiBody = body;
                capturedInternalHeaders = config.headers;
                return {
                    data: {
                        response: 'Please consult a General physician.',
                        conversation_id: 'ignored',
                        recommended_specialty: 'General physician',
                        predicted_diseases: ['Viral Fever'],
                        urgency: 'normal',
                        sources: []
                    }
                };
            };

            const okChat = await request(app)
                .post('/api/ai/chat')
                .set('token', token)
                .send({ message: 'I have a fever', userId: 'spoofed_other_user' });
            assert.equal(okChat.status, 200);
            assert.equal(capturedInternalHeaders['X-Internal-Service-Token'], 'test_internal_ai_token_xyz');
            assert.equal(capturedAiBody.user_id, undefined); // Minimized PII

            // Withdraw consent -> conversation archived and subsequent AI call blocked
            const withdrawRes = await request(app)
                .post('/api/consents/withdraw')
                .set('token', token)
                .send({ purpose: 'ai_conversation_storage', reason: 'User opted out' });
            assert.equal(withdrawRes.status, 200);

            const { conversations } = await conversationRepo.listByUser(user._id.toString(), { page: 1, limit: 5 });
            const conv = conversations[0];
            assert.equal(conv.status, 'archived');

            const blockedAfterWithdraw = await request(app)
                .post('/api/ai/chat')
                .set('token', token)
                .send({ message: 'Hello again' });
            assert.equal(blockedAfterWithdraw.status, 403);

            // Verify immutable consent history contains both granted & withdrawn entries
            const allConsents = await consentRepo.getConsentRecordsForUser(user._id.toString());
            const consentRec = allConsents.find((c) => c.purpose === 'ai_conversation_storage');
            assert.equal(consentRec.history.length, 2);
            assert.equal(consentRec.history[0].status, 'granted');
            assert.equal(consentRec.history[1].status, 'withdrawn');

            // Verify audit logs cannot be modified or deleted in PostgreSQL (trigger enforcement)
            const db = getDb();
            await assert.rejects(
                () => db('audit_logs').update({ result: 'success' }),
                /immutable/
            );
            await assert.rejects(
                () => db('audit_logs').del(),
                /immutable/
            );
        });
    });

    describe('6. Backup, Integrity Check & Isolated Test Restoration', () => {
        it('creates encrypted backup, verifies checksums, detects tampering, and restores to separate DB without touching source DB', async () => {
            const { user, token } = await seedPatient('backupuser@sec.test');
            await request(app)
                .post('/api/consents')
                .set('token', token)
                .send({ purpose: 'medical_report_storage', status: 'granted' });

            await request(app)
                .post('/api/documents/upload')
                .set('token', token)
                .field('reportType', 'xray')
                .attach('file', VALID_PDF_BUFFER, { filename: 'chest_xray.pdf', contentType: 'application/pdf' });

            // 1. Create backup of primary test PostgreSQL database + vault
            const sourceDb = getDb();
            const { backupDir, manifest } = await createBackup({
                db: sourceDb,
                vaultDir: tempVaultDir,
                backupRootDir: tempBackupDir
            });

            // Config backup must never contain secret values
            const configInventory = fs.readFileSync(path.join(backupDir, 'config', 'env-inventory.json'), 'utf8');
            assert.ok(!configInventory.includes(process.env.JWT_SECRET));
            assert.ok(!configInventory.includes(process.env.DOCUMENT_ENCRYPTION_KEY));

            // 2. Verify backup integrity passes
            const integrityOk = await verifyBackupIntegrity(backupDir);
            assert.equal(integrityOk.valid, true);
            assert.ok(manifest.files.length >= 3);

            // 3. Restore to a SEPARATE test PostgreSQL database (prescripto_restore_test)
            const adminDb = buildAdminDbHandle('postgres');
            await adminDb.raw('DROP DATABASE IF EXISTS prescripto_restore_test WITH (FORCE)');
            await adminDb.raw('CREATE DATABASE prescripto_restore_test');
            const parsedRestoreUrl = new URL(getTestConnectionString());
            parsedRestoreUrl.pathname = '/prescripto_restore_test';
            const restoreKnex = knexLib({ client: 'pg', connection: parsedRestoreUrl.toString() });

            try {
                await restoreKnex.migrate.latest({
                    directory: path.resolve(process.cwd(), 'database/migrations')
                });

                const restoreResult = await restoreBackup({
                    backupDir,
                    targetDb: restoreKnex,
                    targetVaultDir: tempRestoreVaultDir
                });
                assert.equal(restoreResult.success, true);
                assert.equal(restoreResult.targetDatabase, 'prescripto_restore_test');
                assert.equal(restoreResult.restoredCounts.users, 1);
                assert.equal(restoreResult.restoredCounts.medical_documents, 1);

                // Verify restored patient matches
                const restoredUser = await restoreKnex('users').where({ email: 'backupuser@sec.test' }).first();
                assert.equal(restoredUser.name, user.name);

                // Verify original database remains completely untouched
                const existingSourceUser = await userRepo.findByEmail('backupuser@sec.test');
                assert.ok(existingSourceUser);

                // 4. Verify restore refuses to overwrite live primary database name
                const fakeLiveDb = { raw: async () => ({ rows: [{ db_name: 'doctor_appointment_dev' }] }) };
                await assert.rejects(
                    () => restoreBackup({ backupDir, targetDb: fakeLiveDb }),
                    /Refusing to restore directly over primary database/
                );

                // 5. Tamper detection: corrupt one backup file and confirm integrity check fails
                const tblEntry = manifest.files.find((f) => f.type === 'table');
                const targetFile = path.join(backupDir, tblEntry.relativePath);
                const originalBytes = fs.readFileSync(targetFile);
                originalBytes[0] = originalBytes[0] ^ 0xff;
                fs.writeFileSync(targetFile, originalBytes);

                const integrityTampered = await verifyBackupIntegrity(backupDir);
                assert.equal(integrityTampered.valid, false);
                assert.ok(integrityTampered.errors[0].includes('Checksum mismatch'));
            } finally {
                await restoreKnex.destroy();
                await adminDb.raw('DROP DATABASE IF EXISTS prescripto_restore_test WITH (FORCE)');
                await adminDb.destroy();
            }
        });
    });
});
