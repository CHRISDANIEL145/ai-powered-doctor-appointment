import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import bcrypt from 'bcrypt';
import request from 'supertest';

import createApp from '../app.js';
import { getDb, getDatabaseHealth } from '../database/connection.js';
import * as doctorRepo from '../database/repositories/doctorRepository.js';
import * as userRepo from '../database/repositories/userRepository.js';
import * as appointmentRepo from '../database/repositories/appointmentRepository.js';
import { rescheduleAppointmentAtomic } from '../services/appointmentService.js';
import { initTestPg, closeTestPg, resetTestDatabase } from './pgTestSetup.js';

const getFutureSlotDate = (daysAhead = 5) => {
    const d = new Date();
    d.setDate(d.getDate() + daysAhead);
    return `${d.getDate()}_${d.getMonth() + 1}_${d.getFullYear()}`;
};

describe('Phase 7 PostgreSQL 19 Schema, Constraints, Transactions & Reschedule Suite', () => {
    let app;
    let patient1, patient2, doctor1, p1Token, p2Token;

    before(async () => {
        process.env.JWT_SECRET = 'phase7_postgresql_test_jwt_secret_0123456';
        process.env.JWT_ISSUER = 'prescripto-api';
        process.env.JWT_AUDIENCE = 'prescripto-clients';
        process.env.DOCUMENT_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
        process.env.BCRYPT_ROUNDS = '8';
        process.env.RATE_LIMIT_LOGIN_MAX = '200';
        process.env.RATE_LIMIT_BOOKING_MAX = '200';

        await initTestPg();
        app = createApp();
    });

    after(async () => {
        await closeTestPg();
    });

    beforeEach(async () => {
        await resetTestDatabase();

        const pwHash = await bcrypt.hash('Password123!', 8);
        patient1 = await userRepo.createUser({ name: 'PG Patient One', email: 'pg1@test.com', passwordHash: pwHash });
        patient2 = await userRepo.createUser({ name: 'PG Patient Two', email: 'pg2@test.com', passwordHash: pwHash });
        doctor1 = await doctorRepo.createDoctor({
            name: 'Dr. Postgres',
            email: 'drpg@test.com',
            passwordHash: pwHash,
            image: 'https://example.com/pg.png',
            speciality: 'General physician',
            degree: 'MBBS, MD',
            experience: '9 Years',
            about: 'PG relational integrity specialist',
            fees: 700,
            available: true,
            verificationStatus: 'verified',
            registrationNumber: 'PG-REG-101',
            issuingAuthority: 'Medical Council',
            address: { line1: 'PG Clinic', line2: 'Local' }
        });

        p1Token = (await request(app).post('/api/user/login').send({ email: 'pg1@test.com', password: 'Password123!' })).body.token;
        p2Token = (await request(app).post('/api/user/login').send({ email: 'pg2@test.com', password: 'Password123!' })).body.token;
    });

    it('verifies PostgreSQL 19 health, 26 tables, seeded canonical specialties, and FK enforcement', async () => {
        const health = await getDatabaseHealth();
        assert.equal(health.readyState, 1);
        assert.equal(health.engine, 'postgresql');

        const db = getDb();
        const verRes = await db.raw('SELECT version() AS ver');
        assert.match(verRes.rows[0].ver || '', /PostgreSQL 19/);
        const tablesRes = await db.raw(`
            SELECT COUNT(*)::int AS cnt FROM information_schema.tables
            WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
        `);
        assert.equal(tablesRes.rows[0].cnt, 26);

        const specs = await db('specialties').orderBy('name', 'asc');
        assert.deepEqual(
            specs.map((s) => s.name),
            ['Dermatologist', 'Gastroenterologist', 'General physician', 'Gynecologist', 'Neurologist', 'Pediatricians']
        );

        await assert.rejects(
            () =>
                db('appointments').insert({
                    user_id: crypto.randomUUID(),
                    doctor_id: doctor1._id,
                    slot_date: getFutureSlotDate(5),
                    slot_time: '10:00',
                    slot_at: new Date(Date.now() + 5 * 86400000),
                    user_snapshot: '{}',
                    doctor_snapshot: '{}',
                    amount: 700,
                    booked_timestamp_ms: Date.now()
                }),
            (err) => err.code === '23503'
        );
    });

    it('enforces partial unique active slot index and allows rebooking after cancellation', async () => {
        const slotDate = getFutureSlotDate(6);
        const first = await request(app)
            .post('/api/user/book-appointment')
            .set('token', p1Token)
            .send({ docId: String(doctor1._id), slotDate, slotTime: '11:00' });
        assert.equal(first.status, 201);

        // Second active booking on same slot rejected (409)
        const clash = await request(app)
            .post('/api/user/book-appointment')
            .set('token', p2Token)
            .send({ docId: String(doctor1._id), slotDate, slotTime: '11:00' });
        assert.equal(clash.status, 409);

        // Cancel first booking -> slot released in doctor_profiles & doctor_blocked_slots
        const cancelRes = await request(app)
            .post('/api/user/cancel-appointment')
            .set('token', p1Token)
            .send({ appointmentId: first.body.appointment._id });
        assert.equal(cancelRes.status, 200);

        // Rebook released slot succeeds because partial unique index filters WHERE cancelled = false
        const rebookRes = await request(app)
            .post('/api/user/book-appointment')
            .set('token', p2Token)
            .send({ docId: String(doctor1._id), slotDate, slotTime: '11:00' });
        assert.equal(rebookRes.status, 201);

        const apptCount = await appointmentRepo.countAppointmentsForUser(patient2._id);
        assert.equal(apptCount, 1);
    });

    it('performs atomic transactional reschedule and rolls back on occupied target slot', async () => {
        const slotDate = getFutureSlotDate(7);
        const b1 = await request(app)
            .post('/api/user/book-appointment')
            .set('token', p1Token)
            .send({ docId: String(doctor1._id), slotDate, slotTime: '10:00' });
        assert.equal(b1.status, 201);

        const b2 = await request(app)
            .post('/api/user/book-appointment')
            .set('token', p2Token)
            .send({ docId: String(doctor1._id), slotDate, slotTime: '10:30' });
        assert.equal(b2.status, 201);

        // Attempt reschedule of b1 into b2's occupied slot -> must conflict & preserve original 10:00 slot
        const conflictMove = await rescheduleAppointmentAtomic({
            appointmentId: b1.body.appointment._id,
            userId: String(patient1._id),
            newSlotDate: slotDate,
            newSlotTime: '10:30'
        });
        assert.equal(conflictMove.status, 409);

        // Reschedule b1 cleanly into 15:00 -> releases 10:00 and locks 15:00
        const okMove = await rescheduleAppointmentAtomic({
            appointmentId: b1.body.appointment._id,
            userId: String(patient1._id),
            newSlotDate: slotDate,
            newSlotTime: '15:00'
        });
        assert.equal(okMove.status, 200);
        assert.equal(okMove.appointment.slotTime, '15:00');

        const docAfter = await doctorRepo.findById(doctor1._id);
        assert.ok(!docAfter.slots_booked[slotDate].includes('10:00'));
        assert.ok(docAfter.slots_booked[slotDate].includes('10:30'));
        assert.ok(docAfter.slots_booked[slotDate].includes('15:00'));
    });
});
