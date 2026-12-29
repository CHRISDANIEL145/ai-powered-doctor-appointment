/**
 * Ephemeral isolated synthetic load-test target server (never touches dev DB or real data).
 * Connects strictly to isolated PostgreSQL test database (`TEST_DATABASE_URL`) + seeds synthetic users, doctors, and consents.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import bcrypt from 'bcrypt';
import 'dotenv/config';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'stage7_loadtest_jwt_secret_key_0123456789';
process.env.JWT_ISSUER = 'prescripto-api';
process.env.JWT_AUDIENCE = 'prescripto-clients';
process.env.DOCUMENT_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.INTERNAL_AI_SERVICE_TOKEN = 'stage7_load_internal_ai_token';
process.env.RATE_LIMIT_LOGIN_MAX = '50000';
process.env.RATE_LIMIT_BOOKING_MAX = '50000';
process.env.RATE_LIMIT_UPLOAD_MAX = '50000';
process.env.RATE_LIMIT_ADMIN_MAX = '50000';
process.env.RATE_LIMIT_AI_MAX = '5000';
process.env.REQUEST_TIMEOUT_MS = '30000';
process.env.NODE_ENV = 'test';
process.env.ENABLE_TEST_LOGS = 'false';
process.env.AI_SERVICE_URL = process.env.AI_SERVICE_URL || 'http://127.0.0.1:8010';
if (process.env.TEST_DATABASE_URL) {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

const tempVault = fs.mkdtempSync(path.join(os.tmpdir(), 'prescripto-load-vault-'));
process.env.DOCUMENT_VAULT_DIR = tempVault;

import createApp from './app.js';
import { closeDatabase, getDatabaseHealth, getDb, initDatabase } from './database/connection.js';
import * as adminRepo from './database/repositories/adminRepository.js';
import * as consentRepo from './database/repositories/consentRepository.js';
import * as doctorRepo from './database/repositories/doctorRepository.js';
import * as userRepo from './database/repositories/userRepository.js';
import { issueSessionTokens } from './services/tokenService.js';

const PORT = Number(process.env.LOAD_PORT) || 4100;
const SEED_USERS = Number(process.env.SEED_USERS) || 120;
const SEED_DOCTORS = Number(process.env.SEED_DOCTORS) || 24;

const SPECIALTIES = [
    'General physician',
    'Gynecologist',
    'Dermatologist',
    'Pediatricians',
    'Neurologist',
    'Gastroenterologist'
];

await initDatabase();
const db = getDb();

// Reset only test database tables before load seed (respects append-only audit_logs in test run)
await db('account_sessions').del();
await db('feedback').del();
await db('messages').del();
await db('conversations').del();
await db('medical_documents').del();
await db('health_profile_medications').del();
await db('health_profile_allergies').del();
await db('health_profile_conditions').del();
await db('health_profiles').del();
await db('consent_history').del();
await db('consent_records').del();
await db('consultation_notes').del();
await db('payments').del();
await db('doctor_blocked_slots').del();
await db('appointments').del();
await db('doctor_verifications').del();
await db('doctor_profiles').del();
await db('users').del();
await db('admins').del();

const app = createApp();
const pwHash = await bcrypt.hash('LoadTestPass123!', 8);

const fakeReq = { headers: { 'user-agent': 'load-seeder' }, ip: '127.0.0.1' };
const seededDoctors = [];
for (let i = 0; i < SEED_DOCTORS; i++) {
    const doc = await doctorRepo.createDoctor({
        name: `Dr. Synthetic Load ${i + 1}`,
        email: `load.doc.${i + 1}@synthetic.local`,
        passwordHash: pwHash,
        image: 'https://example.com/doc.png',
        speciality: SPECIALTIES[i % SPECIALTIES.length],
        degree: 'MBBS, MD',
        experience: `${3 + (i % 12)} Years`,
        about: 'Synthetic load benchmark doctor profile',
        fees: 400 + (i % 6) * 100,
        available: true,
        verificationStatus: 'verified',
        registrationNumber: `SYN-${1000 + i}`,
        issuingAuthority: 'Synthetic Medical Registry',
        address: { line1: 'Load Test Wing', line2: 'Localhost' },
        date: Date.now()
    });
    seededDoctors.push(String(doc._id));
}

const seededUsers = [];
const purposes = [
    'ai_conversation_storage',
    'medical_report_storage',
    'medical_document_processing',
    'ai_report_summary'
];
for (let i = 0; i < SEED_USERS; i++) {
    const email = `load.patient.${i + 1}@synthetic.local`;
    const user = await userRepo.createUser({
        name: `Synthetic Patient ${i + 1}`,
        email,
        passwordHash: pwHash
    });
    for (const p of purposes) {
        await consentRepo.upsertConsentWithHistory({
            userId: String(user._id),
            purpose: p,
            status: 'granted',
            policyVersion: '2026-12-v1',
            actorId: String(user._id),
            actorRole: 'patient',
            ip: '127.0.0.1'
        });
    }
    const sess = await issueSessionTokens({
        userId: String(user._id),
        role: 'patient',
        email,
        req: fakeReq
    });
    seededUsers.push({
        id: String(user._id),
        email,
        token: sess.token
    });
}

const admin = await adminRepo.createAdmin({
    name: 'Synthetic Load Admin',
    email: 'load.admin@synthetic.local',
    passwordHash: pwHash
});
const adminSess = await issueSessionTokens({
    userId: String(admin._id),
    role: 'admin',
    email: admin.email,
    req: fakeReq
});

// Expose runtime DB metrics endpoint exclusively inside isolated load-test server
app.get('/__load_metrics', async (_req, res) => {
    try {
        const health = await getDatabaseHealth();
        res.json({
            engine: 'postgresql',
            health
        });
    } catch (err) {
        res.json({ engine: 'postgresql', error: err.message });
    }
});

const __filename = fileURLToPath(import.meta.url);
const outFile = path.join(path.dirname(__filename), '..', 'load_testing', 'seed_manifest.json');
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(
    outFile,
    JSON.stringify(
        {
            baseUrl: `http://127.0.0.1:${PORT}`,
            adminToken: adminSess.token,
            doctorIds: seededDoctors,
            users: seededUsers
        },
        null,
        2
    )
);

const server = app.listen(PORT, '127.0.0.1', () => {
    console.log(`LOAD_SERVER_READY port=${PORT} doctors=${seededDoctors.length} users=${seededUsers.length}`);
});

const cleanup = async () => {
    server.close();
    await closeDatabase();
    fs.rmSync(tempVault, { recursive: true, force: true });
    process.exit(0);
};
process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);
