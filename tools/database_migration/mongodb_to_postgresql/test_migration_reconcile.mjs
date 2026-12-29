/**
 * End-to-End Stage 7.5 Migration & Reconciliation Verification Harness (Synthetic Data Only).
 * Creates an isolated synthetic MongoDB database (with ObjectIds, nested objects, arrays, money,
 * payments, health profiles, medical docs, conversations/messages, feedback, consents, notes, audits),
 * runs dry-run -> full -> resumable repeat -> validate against PostgreSQL 19 TEST_DATABASE_URL.
 */
import path from 'path';
import dotenv from 'dotenv';
import { MongoMemoryServer } from '../../../backend/node_modules/mongodb-memory-server/index.js';
import { MongoClient, ObjectId } from 'mongodb';
import knexLib from 'knex';
import { runMigrationTool } from './migrator.mjs';
import { runMigrations } from '../../../backend/database/connection.js';

dotenv.config({ path: path.resolve(process.cwd(), '../../../backend/.env') });

const testPgUrl = process.env.TEST_DATABASE_URL || process.env.MIGRATION_DATABASE_URL;
if (!testPgUrl) throw new Error('TEST_DATABASE_URL is required');

await runMigrations(testPgUrl);
const pg = knexLib({ client: 'pg', connection: testPgUrl });
await pg.raw(`
  ALTER TABLE audit_logs DISABLE TRIGGER trg_audit_logs_immutable;
  TRUNCATE TABLE migration_runs, legacy_id_mapping, audit_logs, consent_history, consent_records,
    knowledge_sources, feedback, messages, conversations, medical_documents, health_profile_medications,
    health_profile_allergies, health_profile_conditions, health_profiles, consultation_notes, payments,
    doctor_blocked_slots, appointments, account_sessions, doctor_verifications, doctor_profiles, admins, users CASCADE;
  ALTER TABLE audit_logs ENABLE TRIGGER trg_audit_logs_immutable;
`);

const mongoServer = await MongoMemoryServer.create();
const client = new MongoClient(mongoServer.getUri());
await client.connect();
const db = client.db('prescripto_stage75_test');

const adminId = new ObjectId();
const userId = new ObjectId();
const docId = new ObjectId();
const apptId = new ObjectId();
const paidApptId = new ObjectId();
const convId = new ObjectId();

await db.collection('admins').insertOne({
    _id: adminId,
    name: 'Test Admin',
    email: 'mig.admin@test.local',
    passwordHash: 'hash',
    role: 'admin',
    permissions: ['doctors:manage', 'doctors:verify'],
    status: 'active',
    createdAt: new Date()
});

await db.collection('users').insertOne({
    _id: userId,
    name: 'Mig Patient',
    email: 'mig.patient@test.local',
    password: 'hash',
    status: 'active',
    address: { line1: 'Road 1', line2: 'City' },
    createdAt: new Date()
});

await db.collection('doctors').insertOne({
    _id: docId,
    name: 'Dr. Mig',
    email: 'mig.doc@test.local',
    password: 'hash',
    image: 'img.png',
    speciality: 'Neurologist',
    degree: 'MBBS, DM',
    experience: '9 Years',
    about: 'Neuro specialist',
    fees: 1250.50,
    address: { line1: 'Clinic 1', line2: 'City' },
    available: true,
    verificationStatus: 'verified',
    verifiedBy: String(adminId),
    date: Date.now(),
    slots_booked: { '10_12_2026': ['10:00'] }
});

await db.collection('appointments').insertMany([
    {
        _id: apptId,
        userId: String(userId),
        docId: String(docId),
        slotDate: '10_12_2026',
        slotTime: '10:00',
        userData: { name: 'Mig Patient' },
        docData: { name: 'Dr. Mig', speciality: 'Neurologist' },
        amount: 1250.50,
        date: Date.now(),
        cancelled: false,
        payment: false,
        isCompleted: false,
        idempotencyKey: 'mig-idem-1'
    },
    {
        _id: paidApptId,
        userId: String(userId),
        docId: String(docId),
        slotDate: '11_12_2026',
        slotTime: '11:00',
        userData: { name: 'Mig Patient' },
        docData: { name: 'Dr. Mig', speciality: 'Neurologist' },
        amount: 1250.50,
        date: Date.now(),
        cancelled: false,
        payment: true,
        razorpayOrderId: 'order_mig_1',
        razorpayPaymentId: 'pay_mig_1',
        paidAt: new Date(),
        isCompleted: true
    }
]);

await db.collection('healthprofiles').insertOne({
    _id: new ObjectId(),
    userId,
    bloodGroup: 'B+',
    height: 172,
    weight: 68,
    medicalHistory: [{ condition: 'Migraine', status: 'managed' }],
    allergies: [{ allergen: 'Sulfa', severity: 'severe', reactions: ['rash'] }],
    currentMedications: [{ name: 'Sumatriptan', dosage: '50mg', frequency: 'PRN' }]
});

await db.collection('medicaldocuments').insertOne({
    _id: new ObjectId(),
    userId: String(userId),
    storageKey: 'mig_vault_blob_001.enc',
    originalName: 'mri.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 2048,
    sha256Checksum: 'abc123',
    encryption: { algorithm: 'aes-256-gcm', iv: 'ivhex', authTag: 'taghex' },
    processingStatus: 'completed',
    aiSummary: { summary: 'No acute abnormality', unverified: true },
    doctorReview: { status: 'reviewed', reviewedByDoctorId: String(docId), reviewNote: 'Checked' }
});

await db.collection('conversations').insertOne({
    _id: convId,
    userId,
    title: 'Headache Triage',
    status: 'active',
    messages: [
        { role: 'user', content: 'Recurring migraine', timestamp: new Date() },
        { role: 'assistant', content: 'Please consult Neurologist', timestamp: new Date(), metadata: { specialty: 'Neurologist', urgency: 'medium' } }
    ]
});

await db.collection('feedbacks').insertOne({
    _id: new ObjectId(),
    userId,
    conversationId: convId,
    messageId: 'm2',
    rating: 5,
    helpful: true,
    categories: ['helpful']
});

await db.collection('consultationnotes').insertOne({
    _id: new ObjectId(),
    appointmentId: paidApptId,
    docId: String(docId),
    userId: String(userId),
    assessmentNote: 'Stable migraine control.',
    source: 'doctor_manual',
    lastEditedByDoctorId: String(docId)
});

await db.collection('knowledgesources').insertOne({
    _id: new ObjectId(),
    title: 'Migraine Triage Note',
    specialty: 'Neurologist',
    source: 'WHO',
    content: 'Evaluate red-flag thunderclap headache urgently.',
    status: 'approved',
    submittedByAdminId: String(adminId),
    reviewedByAdminId: String(adminId)
});

await db.collection('consents').insertOne({
    _id: new ObjectId(),
    userId: String(userId),
    purpose: 'ai_conversation_storage',
    status: 'granted',
    grantedAt: new Date(),
    history: [{ status: 'granted', policyVersion: '2026-12-v1', actorId: String(userId), actorRole: 'patient' }]
});

await db.collection('auditlogs').insertOne({
    _id: new ObjectId(),
    eventType: 'AUTH_LOGIN_SUCCESS',
    actorId: String(userId),
    actorRole: 'patient',
    result: 'success',
    correlationId: 'mig-corr-1',
    timestamp: new Date()
});

const inv = await runMigrationTool({ mongoDb: db, pgUrl: testPgUrl, mode: 'inventory' });
const dry = await runMigrationTool({ mongoDb: db, pgUrl: testPgUrl, mode: 'dry-run' });
const full = await runMigrationTool({ mongoDb: db, pgUrl: testPgUrl, mode: 'full' });
const resume = await runMigrationTool({ mongoDb: db, pgUrl: testPgUrl, mode: 'full' });
const val = await runMigrationTool({ mongoDb: db, pgUrl: testPgUrl, mode: 'validate' });

const [{ amt }] = await pg('appointments').where({ legacy_mongo_id: String(paidApptId) }).select('amount as amt');

console.log(JSON.stringify({
    inventory: inv.summary.collections,
    dryRunInserted: dry.summary.inserted,
    fullOk: full.ok,
    fullFailures: full.failures,
    resumableRepeatOk: resume.ok,
    validation: val,
    exactMoneyCheck: String(amt) === '1250.50'
}, null, 2));

await pg.destroy();
await client.close();
await mongoServer.stop();
