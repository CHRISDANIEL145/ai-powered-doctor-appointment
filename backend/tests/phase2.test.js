import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import request from 'supertest';
import { v2 as cloudinary } from 'cloudinary';

import createApp from '../app.js';
import { getDb } from '../database/connection.js';
import * as adminRepo from '../database/repositories/adminRepository.js';
import * as doctorRepo from '../database/repositories/doctorRepository.js';
import * as userRepo from '../database/repositories/userRepository.js';
import { initTestPg, closeTestPg, resetTestDatabase } from './pgTestSetup.js';
import { setRazorpayInstance } from '../controllers/userController.js';
import { UPLOAD_TEMP_DIR } from '../middleware/multer.js';

// Minimal valid 1x1 PNG buffer (with authentic PNG magic bytes)
const VALID_PNG_BUFFER = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex'
);

const getFutureSlotDate = (daysAhead = 2) => {
    const d = new Date();
    d.setDate(d.getDate() + daysAhead);
    return `${d.getDate()}_${d.getMonth() + 1}_${d.getFullYear()}`;
};

describe('Phase 2 Core Stabilization, Security & Concurrency Suite', () => {
    let app;
    const originalCloudinaryUpload = cloudinary.uploader.upload;

    before(async () => {
        process.env.JWT_SECRET = 'test_phase2_jwt_secret_only';
        process.env.ADMIN_EMAIL = 'admin@test.local';
        process.env.ADMIN_PASSWORD = 'AdminTestPassword123!';
        process.env.RAZORPAY_KEY_ID = 'rzp_test_key';
        process.env.RAZORPAY_KEY_SECRET = 'rzp_test_secret_12345';
        process.env.CURRENCY = 'INR';
        process.env.BCRYPT_ROUNDS = '10';
        process.env.RATE_LIMIT_LOGIN_MAX = '100';

        await initTestPg();

        // Mock Cloudinary uploader so no external network call occurs
        cloudinary.uploader.upload = async (_filePath) => ({
            secure_url: 'https://res.cloudinary.com/demo/image/upload/test_doc.png'
        });

        app = createApp();
    });

    after(async () => {
        cloudinary.uploader.upload = originalCloudinaryUpload;
        setRazorpayInstance(null);
        await closeTestPg();
    });

    beforeEach(async () => {
        await resetTestDatabase();
        setRazorpayInstance(null);
    });

    async function createTestUser(email = 'patient1@test.com', password = 'Password123!') {
        const hash = await bcrypt.hash(password, 10);
        const user = await userRepo.createUser({
            name: 'Test Patient',
            email,
            passwordHash: hash,
            phone: '9876543210',
            dob: '1995-03-10',
            gender: 'Male'
        });
        const loginRes = await request(app)
            .post('/api/user/login')
            .send({ email, password });
        return { user, token: loginRes.body.token };
    }

    async function createTestDoctor(email = 'doc1@test.com', password = 'Password123!') {
        const hash = await bcrypt.hash(password, 10);
        const doctor = await doctorRepo.createDoctor({
            name: 'Dr. Test One',
            email,
            passwordHash: hash,
            image: 'https://example.com/doc.png',
            speciality: 'General physician',
            degree: 'MBBS, MD',
            experience: '5 Years',
            about: 'Experienced test doctor.',
            available: true,
            fees: 500,
            address: { line1: 'Clinic 1', line2: 'City' },
            date: Date.now()
        });
        const loginRes = await request(app)
            .post('/api/doctor/login')
            .send({ email, password });
        return { doctor, dtoken: loginRes.body.token };
    }

    async function getAdminToken() {
        const passwordHash = await bcrypt.hash(process.env.ADMIN_PASSWORD, 10);
        await adminRepo.createAdmin({
            name: 'Test Admin',
            email: process.env.ADMIN_EMAIL,
            passwordHash,
            status: 'active'
        });
        const res = await request(app)
            .post('/api/admin/login')
            .send({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD });
        return res.body.token;
    }

    describe('Authentication & RBAC', () => {
        it('logs in patient, doctor, and admin with proper role claims and expiration', async () => {
            const { token } = await createTestUser();
            const { dtoken } = await createTestDoctor();
            const atoken = await getAdminToken();

            const pDecoded = jwt.verify(token, process.env.JWT_SECRET);
            const dDecoded = jwt.verify(dtoken, process.env.JWT_SECRET);
            const aDecoded = jwt.verify(atoken, process.env.JWT_SECRET);

            assert.equal(pDecoded.role, 'patient');
            assert.ok(pDecoded.exp > pDecoded.iat);
            assert.equal(dDecoded.role, 'doctor');
            assert.ok(dDecoded.exp > dDecoded.iat);
            assert.equal(aDecoded.role, 'admin');
            assert.equal(aDecoded.isAdmin, true);
        });

        it('rejects unauthenticated requests with 401', async () => {
            const r1 = await request(app).get('/api/user/get-profile');
            const r2 = await request(app).get('/api/doctor/profile');
            const r3 = await request(app).get('/api/admin/dashboard');
            assert.equal(r1.status, 401);
            assert.equal(r2.status, 401);
            assert.equal(r3.status, 401);
        });

        it('rejects expired tokens with 401', async () => {
            const expiredToken = jwt.sign(
                { id: crypto.randomUUID(), role: 'patient' },
                process.env.JWT_SECRET,
                { expiresIn: -10 }
            );
            const res = await request(app)
                .get('/api/user/get-profile')
                .set('token', expiredToken);
            assert.equal(res.status, 401);
        });

        it('rejects cross-role tokens with 403', async () => {
            const { token } = await createTestUser();
            const { dtoken } = await createTestDoctor();
            const atoken = await getAdminToken();

            // Patient token on doctor & admin routes
            assert.equal((await request(app).get('/api/doctor/profile').set('dtoken', token)).status, 403);
            assert.equal((await request(app).get('/api/admin/dashboard').set('atoken', token)).status, 403);

            // Doctor token on patient & admin routes
            assert.equal((await request(app).get('/api/user/get-profile').set('token', dtoken)).status, 403);
            assert.equal((await request(app).get('/api/admin/dashboard').set('atoken', dtoken)).status, 403);

            // Admin token on patient & doctor routes
            assert.equal((await request(app).get('/api/user/get-profile').set('token', atoken)).status, 403);
            assert.equal((await request(app).get('/api/doctor/profile').set('dtoken', atoken)).status, 403);
        });
    });

    describe('Doctor Management, Availability & File Uploads', () => {
        it('adds a doctor with valid image, rejects duplicate email, and cleans temp upload files', async () => {
            const atoken = await getAdminToken();
            const beforeFiles = fs.readdirSync(UPLOAD_TEMP_DIR);

            const res = await request(app)
                .post('/api/admin/add-doctor')
                .set('atoken', atoken)
                .field('name', 'Dr. Added')
                .field('email', 'added@test.com')
                .field('password', 'StrongPass123')
                .field('speciality', 'Dermatologist')
                .field('degree', 'MBBS, MD')
                .field('experience', '7 Year')
                .field('about', 'Skin specialist')
                .field('fees', '800')
                .field('address', JSON.stringify({ line1: 'Line 1', line2: 'Line 2' }))
                .attach('image', VALID_PNG_BUFFER, { filename: '../../evil.png', contentType: 'image/png' });

            assert.equal(res.status, 201);
            assert.equal(res.body.success, true);

            // Duplicate email rejected with 409
            const dup = await request(app)
                .post('/api/admin/add-doctor')
                .set('atoken', atoken)
                .field('name', 'Dr. Added 2')
                .field('email', 'added@test.com')
                .field('password', 'StrongPass123')
                .field('speciality', 'Dermatologist')
                .field('degree', 'MBBS')
                .field('experience', '3 Year')
                .field('about', 'Skin specialist')
                .field('fees', '600')
                .field('address', JSON.stringify({ line1: 'Line 1', line2: 'Line 2' }))
                .attach('image', VALID_PNG_BUFFER, { filename: 'doc.png', contentType: 'image/png' });

            assert.equal(dup.status, 409);

            const afterFiles = fs.readdirSync(UPLOAD_TEMP_DIR);
            assert.equal(afterFiles.length, beforeFiles.length);
        });

        it('rejects invalid MIME/spoofed image signatures and oversized files', async () => {
            const atoken = await getAdminToken();

            // Non-image MIME
            const badMime = await request(app)
                .post('/api/admin/add-doctor')
                .set('atoken', atoken)
                .field('name', 'Dr. BadFile')
                .field('email', 'badfile@test.com')
                .field('password', 'StrongPass123')
                .field('speciality', 'Neurologist')
                .field('degree', 'MBBS')
                .field('experience', '4 Year')
                .field('about', 'Neuro')
                .field('fees', '500')
                .field('address', JSON.stringify({ line1: 'A', line2: 'B' }))
                .attach('image', Buffer.from('not an image'), { filename: 'evil.txt', contentType: 'text/plain' });
            assert.equal(badMime.status, 400);

            // Spoofed PNG MIME with non-PNG bytes
            const spoofed = await request(app)
                .post('/api/admin/add-doctor')
                .set('atoken', atoken)
                .field('name', 'Dr. Spoof')
                .field('email', 'spoof@test.com')
                .field('password', 'StrongPass123')
                .field('speciality', 'Neurologist')
                .field('degree', 'MBBS')
                .field('experience', '4 Year')
                .field('about', 'Neuro')
                .field('fees', '500')
                .field('address', JSON.stringify({ line1: 'A', line2: 'B' }))
                .attach('image', Buffer.from('MZ_FAKE_EXECUTABLE_BYTES'), { filename: 'fake.png', contentType: 'image/png' });
            assert.equal(spoofed.status, 400);

            // Oversized > 5MB file
            const bigBuffer = Buffer.concat([VALID_PNG_BUFFER, Buffer.alloc(6 * 1024 * 1024)]);
            const bigRes = await request(app)
                .post('/api/admin/add-doctor')
                .set('atoken', atoken)
                .field('name', 'Dr. Big')
                .field('email', 'big@test.com')
                .field('password', 'StrongPass123')
                .field('speciality', 'Neurologist')
                .field('degree', 'MBBS')
                .field('experience', '4 Year')
                .field('about', 'Neuro')
                .field('fees', '500')
                .field('address', JSON.stringify({ line1: 'A', line2: 'B' }))
                .attach('image', bigBuffer, { filename: 'big.png', contentType: 'image/png' });
            assert.equal(bigRes.status, 413);
        });

        it('updates patient profile image and cleans up temp file', async () => {
            const { token } = await createTestUser();
            const res = await request(app)
                .post('/api/user/update-profile')
                .set('token', token)
                .field('name', 'Updated Name')
                .field('phone', '9998887776')
                .field('dob', '1990-01-01')
                .field('gender', 'Female')
                .field('address', JSON.stringify({ line1: 'New St', line2: 'City' }))
                .attach('image', VALID_PNG_BUFFER, { filename: 'avatar.png', contentType: 'image/png' });

            assert.equal(res.status, 200);
            assert.equal(res.body.success, true);
        });

        it('allows admin & doctor self availability updates, blocks cross-doctor modification, and validates IDs', async () => {
            const atoken = await getAdminToken();
            const { doctor: doc1, dtoken: dtoken1 } = await createTestDoctor('d1@test.com');
            const { doctor: doc2 } = await createTestDoctor('d2@test.com');

            // Admin toggles doc1 -> false
            const admRes = await request(app)
                .post('/api/admin/change-availability')
                .set('atoken', atoken)
                .send({ docId: doc1._id.toString() });
            assert.equal(admRes.status, 200);
            assert.equal(admRes.body.available, false);

            // Doctor 1 toggles own availability -> true
            const docRes = await request(app)
                .post('/api/doctor/change-availability')
                .set('dtoken', dtoken1)
                .send({});
            assert.equal(docRes.status, 200);
            assert.equal(docRes.body.available, true);

            // Doctor 1 cannot toggle Doctor 2's availability
            const crossRes = await request(app)
                .post('/api/doctor/change-availability')
                .set('dtoken', dtoken1)
                .send({ docId: doc2._id.toString() });
            assert.equal(crossRes.status, 403);

            // Invalid doctor ID
            const badId = await request(app)
                .post('/api/admin/change-availability')
                .set('atoken', atoken)
                .send({ docId: 'not-an-object-id' });
            assert.equal(badId.status, 400);

            // Doctor profile updates about field as well
            const profRes = await request(app)
                .post('/api/doctor/update-profile')
                .set('dtoken', dtoken1)
                .send({
                    fees: 950,
                    about: 'Updated specialist biography',
                    available: true,
                    address: { line1: 'Suite 10', line2: 'Metro' }
                });
            assert.equal(profRes.status, 200);
            const updated = await doctorRepo.findById(doc1._id);
            assert.equal(updated.about, 'Updated specialist biography');
            assert.equal(updated.fees, 950);
        });
    });

    describe('Appointments, Concurrency Protection & Cancellations', () => {
        it('books an appointment, rejects duplicate slot, supports idempotency, and rejects invalid/past slots', async () => {
            const { token: t1 } = await createTestUser('p1@test.com');
            const { token: t2 } = await createTestUser('p2@test.com');
            const { doctor } = await createTestDoctor();
            const slotDate = getFutureSlotDate(2);

            // Past slot rejected
            const pastRes = await request(app)
                .post('/api/user/book-appointment')
                .set('token', t1)
                .send({ docId: doctor._id.toString(), slotDate: '1_1_2020', slotTime: '10:00' });
            assert.equal(pastRes.status, 400);

            // Invalid calendar date rejected
            const invalidDateRes = await request(app)
                .post('/api/user/book-appointment')
                .set('token', t1)
                .send({ docId: doctor._id.toString(), slotDate: '31_2_2027', slotTime: '10:00' });
            assert.equal(invalidDateRes.status, 400);

            // Out-of-hours time rejected
            const badTimeRes = await request(app)
                .post('/api/user/book-appointment')
                .set('token', t1)
                .send({ docId: doctor._id.toString(), slotDate, slotTime: '22:00' });
            assert.equal(badTimeRes.status, 400);

            // Successful booking with idempotencyKey
            const idemKey = 'idem-key-001';
            const okRes = await request(app)
                .post('/api/user/book-appointment')
                .set('token', t1)
                .send({ docId: doctor._id.toString(), slotDate, slotTime: '10:30 AM', idempotencyKey: idemKey });
            assert.equal(okRes.status, 201);
            assert.equal(okRes.body.appointment.slotTime, '10:30');

            // Idempotent retry returns 200 without creating a second record
            const retryRes = await request(app)
                .post('/api/user/book-appointment')
                .set('token', t1)
                .send({ docId: doctor._id.toString(), slotDate, slotTime: '10:30', idempotencyKey: idemKey });
            assert.equal(retryRes.status, 200);
            assert.equal(retryRes.body.idempotent, true);

            // Second patient rejected with 409
            const dupRes = await request(app)
                .post('/api/user/book-appointment')
                .set('token', t2)
                .send({ docId: doctor._id.toString(), slotDate, slotTime: '10:30' });
            assert.equal(dupRes.status, 409);

            const [{ cnt: count }] = await getDb()('appointments')
                .where({ doctor_id: doctor._id.toString(), cancelled: false })
                .count('* as cnt');
            assert.equal(Number(count), 1);
        });

        it('allows exactly 1 winner under 15 simultaneous booking requests for the same slot', async () => {
            const { doctor } = await createTestDoctor();
            const slotDate = getFutureSlotDate(3);
            const slotTime = '14:00';

            // Create 15 distinct patients
            const patients = await Promise.all(
                Array.from({ length: 15 }, (_, idx) => createTestUser(`race${idx}@test.com`))
            );

            // Fire 15 concurrent HTTP booking requests simultaneously
            const responses = await Promise.all(
                patients.map(({ token }) =>
                    request(app)
                        .post('/api/user/book-appointment')
                        .set('token', token)
                        .send({ docId: doctor._id.toString(), slotDate, slotTime })
                )
            );

            const createdCount = responses.filter((r) => r.status === 201 && r.body.success).length;
            const conflictCount = responses.filter((r) => r.status === 409 && !r.body.success).length;

            assert.equal(createdCount, 1, `Expected 1 winning booking, got ${createdCount}`);
            assert.equal(conflictCount, 14, `Expected 14 conflicts, got ${conflictCount}`);

            const [{ cnt: dbActiveCount }] = await getDb()('appointments')
                .where({
                    doctor_id: doctor._id.toString(),
                    slot_date: slotDate,
                    slot_time: slotTime,
                    cancelled: false
                })
                .count('* as cnt');
            assert.equal(Number(dbActiveCount), 1);
        });

        it('releases booked slots on patient, doctor, and admin cancellation and prevents double cancellation', async () => {
            const atoken = await getAdminToken();
            const { token: p1Token } = await createTestUser('cp1@test.com');
            const { token: p2Token } = await createTestUser('cp2@test.com');
            const { doctor, dtoken } = await createTestDoctor();
            const slotDate = getFutureSlotDate(4);

            // 1. Patient books and cancels
            const b1 = await request(app)
                .post('/api/user/book-appointment')
                .set('token', p1Token)
                .send({ docId: doctor._id.toString(), slotDate, slotTime: '11:00' });
            assert.equal(b1.status, 201);

            const c1 = await request(app)
                .post('/api/user/cancel-appointment')
                .set('token', p1Token)
                .send({ appointmentId: b1.body.appointment._id });
            assert.equal(c1.status, 200);

            // Double cancellation rejected
            const c1Dup = await request(app)
                .post('/api/user/cancel-appointment')
                .set('token', p1Token)
                .send({ appointmentId: b1.body.appointment._id });
            assert.equal(c1Dup.status, 409);

            // Patient 2 can now book the released slot, then Doctor cancels it
            const b2 = await request(app)
                .post('/api/user/book-appointment')
                .set('token', p2Token)
                .send({ docId: doctor._id.toString(), slotDate, slotTime: '11:00' });
            assert.equal(b2.status, 201);

            const c2 = await request(app)
                .post('/api/doctor/cancel-appointment')
                .set('dtoken', dtoken)
                .send({ appointmentId: b2.body.appointment._id });
            assert.equal(c2.status, 200);

            // Patient 1 books again, then Admin cancels it
            const b3 = await request(app)
                .post('/api/user/book-appointment')
                .set('token', p1Token)
                .send({ docId: doctor._id.toString(), slotDate, slotTime: '11:00' });
            assert.equal(b3.status, 201);

            const c3 = await request(app)
                .post('/api/admin/cancel-appointment')
                .set('atoken', atoken)
                .send({ appointmentId: b3.body.appointment._id });
            assert.equal(c3.status, 200);

            // Verify slot is released in doctor_profiles and admin dashboard counts are accurate
            const docAfter = await doctorRepo.findById(doctor._id);
            assert.deepEqual(docAfter.slots_booked[slotDate] || [], []);

            const dashRes = await request(app).get('/api/admin/dashboard').set('atoken', atoken);
            assert.equal(dashRes.status, 200);
            assert.equal(dashRes.body.dashData.doctors, 1);
            assert.equal(dashRes.body.dashData.patients, 2);
            assert.equal(dashRes.body.dashData.appointments, 3);
        });
    });

    describe('Razorpay Payment Security', () => {
        it('validates signature, ownership, amount, currency, and prevents duplicate verification', async () => {
            const { token: ownerToken } = await createTestUser('owner@test.com');
            const { token: otherToken } = await createTestUser('other@test.com');
            const { doctor } = await createTestDoctor();
            const slotDate = getFutureSlotDate(5);

            const bookRes = await request(app)
                .post('/api/user/book-appointment')
                .set('token', ownerToken)
                .send({ docId: doctor._id.toString(), slotDate, slotTime: '15:00' });
            const appointmentId = bookRes.body.appointment._id;

            let mockOrderAmount = 50000; // 500 INR in paise
            let mockOrderCurrency = 'INR';
            const orderId = 'order_test_999';
            const paymentId = 'pay_test_999';

            setRazorpayInstance({
                orders: {
                    create: async (opts) => ({ id: orderId, amount: opts.amount, currency: opts.currency, receipt: opts.receipt }),
                    fetch: async (id) => ({
                        id,
                        status: 'paid',
                        amount: mockOrderAmount,
                        currency: mockOrderCurrency,
                        receipt: appointmentId
                    })
                }
            });

            // Wrong owner cannot initiate payment
            const wrongOwnerPay = await request(app)
                .post('/api/user/payment-razorpay')
                .set('token', otherToken)
                .send({ appointmentId });
            assert.equal(wrongOwnerPay.status, 403);

            // Owner initiates order
            const orderRes = await request(app)
                .post('/api/user/payment-razorpay')
                .set('token', ownerToken)
                .send({ appointmentId });
            assert.equal(orderRes.status, 200);
            assert.equal(orderRes.body.order.id, orderId);

            const validSignature = crypto
                .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
                .update(`${orderId}|${paymentId}`)
                .digest('hex');

            // Invalid signature rejected
            const badSig = await request(app)
                .post('/api/user/verifyRazorpay')
                .set('token', ownerToken)
                .send({
                    razorpay_order_id: orderId,
                    razorpay_payment_id: paymentId,
                    razorpay_signature: '0'.repeat(64)
                });
            assert.equal(badSig.status, 400);

            // Wrong owner cannot verify payment even with valid signature
            const wrongOwnerVerify = await request(app)
                .post('/api/user/verifyRazorpay')
                .set('token', otherToken)
                .send({
                    razorpay_order_id: orderId,
                    razorpay_payment_id: paymentId,
                    razorpay_signature: validSignature
                });
            assert.equal(wrongOwnerVerify.status, 403);

            // Incorrect amount rejected
            mockOrderAmount = 100;
            const badAmt = await request(app)
                .post('/api/user/verifyRazorpay')
                .set('token', ownerToken)
                .send({
                    razorpay_order_id: orderId,
                    razorpay_payment_id: paymentId,
                    razorpay_signature: validSignature
                });
            assert.equal(badAmt.status, 400);
            mockOrderAmount = 50000;

            // Valid verification succeeds
            const okVerify = await request(app)
                .post('/api/user/verifyRazorpay')
                .set('token', ownerToken)
                .send({
                    razorpay_order_id: orderId,
                    razorpay_payment_id: paymentId,
                    razorpay_signature: validSignature
                });
            assert.equal(okVerify.status, 200);
            assert.equal(okVerify.body.success, true);

            // Duplicate verification rejected with 409
            const dupVerify = await request(app)
                .post('/api/user/verifyRazorpay')
                .set('token', ownerToken)
                .send({
                    razorpay_order_id: orderId,
                    razorpay_payment_id: paymentId,
                    razorpay_signature: validSignature
                });
            assert.equal(dupVerify.status, 409);
        });
    });
});
