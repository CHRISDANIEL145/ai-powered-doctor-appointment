import bcrypt from "bcrypt";
import crypto from "crypto";
import validator from "validator";
import { v2 as cloudinary } from 'cloudinary';
import Razorpay from 'razorpay';
import { isValidUuid } from "../database/connection.js";
import * as appointmentRepo from "../database/repositories/appointmentRepository.js";
import * as consentRepo from "../database/repositories/consentRepository.js";
import * as consultationNoteRepo from "../database/repositories/consultationNoteRepository.js";
import * as conversationRepo from "../database/repositories/conversationRepository.js";
import * as feedbackRepo from "../database/repositories/feedbackRepository.js";
import * as healthProfileRepo from "../database/repositories/healthProfileRepository.js";
import * as medicalDocumentRepo from "../database/repositories/medicalDocumentRepository.js";
import * as paymentRepo from "../database/repositories/paymentRepository.js";
import * as userRepo from "../database/repositories/userRepository.js";
import { safeUnlink, validateImageSignature } from "../middleware/multer.js";
import { bookAppointmentAtomic, cancelAppointmentAtomic } from "../services/appointmentService.js";
import { recordAuditEvent } from "../services/auditService.js";
import { getPatientConsents } from "../services/consentService.js";
import { unlinkVaultBlob } from "../services/documentService.js";
import {
    dispatchSecurityNotification,
    generateSingleUseToken,
    getBcryptRounds,
    hashToken,
    issueSessionTokens,
    revokeAllUserSessions,
    revokeSession,
    rotateRefreshSession,
    validatePasswordStrength
} from "../services/tokenService.js";

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;
const RESET_TOKEN_TTL_MS = 15 * 60 * 1000;
const VERIFY_EMAIL_TTL_MS = 24 * 60 * 60 * 1000;

let customRazorpayInstance = null;

export const setRazorpayInstance = (instance) => {
    customRazorpayInstance = instance;
};

export const getRazorpayInstance = () => {
    if (customRazorpayInstance) return customRazorpayInstance;
    return new Razorpay({
        key_id: process.env.RAZORPAY_KEY_ID || '',
        key_secret: process.env.RAZORPAY_KEY_SECRET || ''
    });
};

const sanitizeUserForClient = (user) => {
    if (!user) return null;
    const {
        password,
        passwordResetTokenHash,
        passwordResetExpires,
        emailVerificationTokenHash,
        emailVerificationExpires,
        failedLoginAttempts,
        lockUntil,
        ...safeUser
    } = user;
    return safeUser;
};

// API to register user
const registerUser = async (req, res) => {
    try {
        const { name, email, password } = req.body || {};

        if (!name || !email || !password) {
            return res.status(400).json({ success: false, message: 'Missing Details' });
        }

        const trimmedName = String(name).trim();
        const normalizedEmail = String(email).trim().toLowerCase();

        if (!trimmedName) {
            return res.status(400).json({ success: false, message: 'Name is required' });
        }

        if (!validator.isEmail(normalizedEmail)) {
            return res.status(400).json({ success: false, message: "Please enter a valid email" });
        }

        const pwCheck = validatePasswordStrength(password, 'patient');
        if (!pwCheck.valid) {
            return res.status(400).json({ success: false, message: pwCheck.message });
        }

        const existingUser = await userRepo.findByEmail(normalizedEmail);
        if (existingUser) {
            return res.status(409).json({ success: false, message: "User already exists with this email" });
        }

        const salt = await bcrypt.genSalt(getBcryptRounds());
        const hashedPassword = await bcrypt.hash(password, salt);
        const { rawToken: verifyRaw, tokenHash: verifyHash } = generateSingleUseToken();

        const user = await userRepo.createUser({
            name: trimmedName,
            email: normalizedEmail,
            passwordHash: hashedPassword,
            emailVerificationTokenHash: verifyHash,
            emailVerificationExpires: new Date(Date.now() + VERIFY_EMAIL_TTL_MS)
        });

        await dispatchSecurityNotification({
            type: 'email_verification',
            role: 'patient',
            email: user.email,
            verificationToken: verifyRaw
        });

        const session = await issueSessionTokens({
            userId: user._id.toString(),
            role: 'patient',
            email: user.email,
            req
        });

        await recordAuditEvent({
            eventType: 'USER_REGISTERED',
            actorId: user._id,
            actorRole: 'patient',
            targetType: 'user',
            targetId: user._id,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip,
            userAgent: req.headers['user-agent']
        });

        const userResponseData = {
            _id: user._id,
            name: user.name,
            email: user.email,
            image: user.image || null,
            phone: user.phone || null,
            address: user.address || null,
            dob: user.dob || null,
            gender: user.gender || null,
            isEmailVerified: user.isEmailVerified
        };

        return res.status(201).json({
            success: true,
            token: session.token,
            refreshToken: session.refreshToken,
            userData: userResponseData
        });
    } catch (error) {
        if (error && error.code === '23505') {
            return res.status(409).json({ success: false, message: "User already exists with this email" });
        }
        console.error('Register error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// API to login user
const loginUser = async (req, res) => {
    try {
        const { email, password } = req.body || {};
        if (!email || !password) {
            return res.status(400).json({ success: false, message: "Email and password are required" });
        }

        const normalizedEmail = String(email).trim().toLowerCase();
        const user = await userRepo.findByEmail(normalizedEmail);

        if (!user || user.deletedAt) {
            await recordAuditEvent({
                eventType: 'AUTH_LOGIN_FAILURE',
                actorRole: 'patient',
                targetType: 'user',
                targetId: normalizedEmail,
                result: 'failure',
                correlationId: req.correlationId,
                ip: req.ip,
                metadata: { reason: 'unknown_user' }
            });
            return res.status(401).json({ success: false, message: "Invalid credentials" });
        }

        if (user.status === 'suspended') {
            return res.status(403).json({ success: false, message: "Account is suspended" });
        }

        if (user.lockUntil && new Date(user.lockUntil) > new Date()) {
            return res.status(423).json({
                success: false,
                message: "Account temporarily locked due to repeated failed login attempts"
            });
        }

        const isMatch = await bcrypt.compare(password, user.password);

        if (isMatch) {
            await userRepo.updateById(user._id, { failedLoginAttempts: 0, lockUntil: null });

            const session = await issueSessionTokens({
                userId: user._id.toString(),
                role: 'patient',
                email: user.email,
                req
            });

            await recordAuditEvent({
                eventType: 'AUTH_LOGIN_SUCCESS',
                actorId: user._id,
                actorRole: 'patient',
                targetType: 'user',
                targetId: user._id,
                result: 'success',
                correlationId: req.correlationId,
                ip: req.ip,
                userAgent: req.headers['user-agent']
            });

            return res.status(200).json({
                success: true,
                token: session.token,
                refreshToken: session.refreshToken
            });
        }

        const attempts = (user.failedLoginAttempts || 0) + 1;
        await userRepo.updateById(user._id, {
            failedLoginAttempts: attempts,
            ...(attempts >= MAX_FAILED_ATTEMPTS ? { lockUntil: new Date(Date.now() + LOCK_DURATION_MS) } : {})
        });

        await recordAuditEvent({
            eventType: 'AUTH_LOGIN_FAILURE',
            actorId: user._id,
            actorRole: 'patient',
            targetType: 'user',
            targetId: user._id,
            result: 'failure',
            correlationId: req.correlationId,
            ip: req.ip,
            metadata: { attempts }
        });

        return res.status(401).json({ success: false, message: "Invalid credentials" });
    } catch (error) {
        console.error('Login error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

const logoutUser = async (req, res) => {
    try {
        await revokeSession(req.auth.sid, 'patient_logout');
        await recordAuditEvent({
            eventType: 'AUTH_LOGOUT',
            actorId: req.auth.id,
            actorRole: 'patient',
            targetType: 'session',
            targetId: req.auth.sid,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip
        });
        return res.status(200).json({ success: true, message: 'Logged out successfully' });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const refreshUserToken = async (req, res) => {
    try {
        const { refreshToken } = req.body || {};
        const rotated = await rotateRefreshSession({ refreshToken, expectedRole: 'patient', req });
        if (!rotated.ok) {
            return res.status(rotated.status).json({ success: false, message: rotated.message });
        }
        return res.status(200).json({
            success: true,
            token: rotated.token,
            refreshToken: rotated.refreshToken
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const verifyEmail = async (req, res) => {
    try {
        const { token } = req.body || {};
        if (!token) {
            return res.status(400).json({ success: false, message: 'Verification token is required' });
        }

        const tokenHash = hashToken(token);
        const updated = await userRepo.consumeVerificationToken(tokenHash, new Date());

        if (!updated) {
            return res.status(400).json({ success: false, message: 'Invalid or expired verification token' });
        }

        await recordAuditEvent({
            eventType: 'ACCOUNT_VERIFIED',
            actorId: updated._id,
            actorRole: 'patient',
            targetType: 'user',
            targetId: updated._id,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip
        });

        return res.status(200).json({ success: true, message: 'Email verified successfully' });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const forgotPassword = async (req, res) => {
    try {
        const { email } = req.body || {};
        const genericMessage = 'If an account exists for this email, password reset instructions have been issued.';
        if (!email) {
            return res.status(200).json({ success: true, message: genericMessage });
        }

        const normalizedEmail = String(email).trim().toLowerCase();
        const user = await userRepo.findByEmail(normalizedEmail);

        if (user && !user.deletedAt && user.status !== 'suspended') {
            const { rawToken, tokenHash } = generateSingleUseToken();
            await userRepo.updateById(user._id, {
                passwordResetTokenHash: tokenHash,
                passwordResetExpires: new Date(Date.now() + RESET_TOKEN_TTL_MS)
            });

            await dispatchSecurityNotification({
                type: 'password_reset',
                role: 'patient',
                email: user.email,
                resetToken: rawToken
            });

            await recordAuditEvent({
                eventType: 'PASSWORD_RESET_REQUEST',
                actorId: user._id,
                actorRole: 'patient',
                targetType: 'user',
                targetId: user._id,
                result: 'success',
                correlationId: req.correlationId,
                ip: req.ip
            });
        }

        return res.status(200).json({ success: true, message: genericMessage });
    } catch (error) {
        console.error('Forgot password error:', error.message);
        return res.status(500).json({ success: false, message: 'Failed to process request' });
    }
};

const resetPassword = async (req, res) => {
    try {
        const { token, newPassword } = req.body || {};
        if (!token || !newPassword) {
            return res.status(400).json({ success: false, message: 'Token and newPassword are required' });
        }

        const pwCheck = validatePasswordStrength(newPassword, 'patient');
        if (!pwCheck.valid) {
            return res.status(400).json({ success: false, message: pwCheck.message });
        }

        const tokenHash = hashToken(token);
        const now = new Date();
        const salt = await bcrypt.genSalt(getBcryptRounds());
        const hashedPassword = await bcrypt.hash(newPassword, salt);

        // Single-use atomic token consumption
        const updated = await userRepo.consumeResetToken(tokenHash, hashedPassword, now);

        if (!updated) {
            return res.status(400).json({ success: false, message: 'Invalid or expired reset token' });
        }

        await revokeAllUserSessions(updated._id, 'patient', 'password_reset');

        await recordAuditEvent({
            eventType: 'PASSWORD_CHANGED',
            actorId: updated._id,
            actorRole: 'patient',
            targetType: 'user',
            targetId: updated._id,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip
        });

        return res.status(200).json({ success: true, message: 'Password reset successful. Please login again.' });
    } catch (error) {
        console.error('Reset password error:', error.message);
        return res.status(500).json({ success: false, message: 'Failed to reset password' });
    }
};

// API to get user profile data (data minimization: strip sensitive security metadata)
const getProfile = async (req, res) => {
    try {
        const userId = req.user.id;
        const user = await userRepo.findById(userId);
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }
        return res.status(200).json({ success: true, userData: sanitizeUserForClient(user) });
    } catch (error) {
        console.error('Get profile error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// API to update user profile (allowlisted fields only — prevents mass assignment)
const updateProfile = async (req, res) => {
    const imageFile = req.file;

    try {
        const { name, phone, address, dob, gender } = req.body || {};
        const userId = req.user.id;

        if (!name || !phone || !dob || !gender) {
            return res.status(400).json({ success: false, message: "Data Missing" });
        }

        let parsedAddress = { line1: '', line2: '' };
        if (address !== undefined && address !== null && address !== '') {
            if (typeof address === 'string') {
                try {
                    parsedAddress = JSON.parse(address);
                } catch {
                    return res.status(400).json({ success: false, message: "Invalid address format" });
                }
            } else if (typeof address === 'object') {
                parsedAddress = address;
            }
        }

        const updatePayload = {
            name: String(name).trim(),
            phone: String(phone).trim(),
            address: {
                line1: typeof parsedAddress?.line1 === 'string' ? parsedAddress.line1.trim() : '',
                line2: typeof parsedAddress?.line2 === 'string' ? parsedAddress.line2.trim() : ''
            },
            dob: String(dob).trim(),
            gender: String(gender).trim()
        };

        if (imageFile) {
            const validSignature = await validateImageSignature(imageFile.path);
            if (!validSignature) {
                return res.status(400).json({ success: false, message: "Uploaded file is not a valid image" });
            }
            const imageUpload = await cloudinary.uploader.upload(imageFile.path, { resource_type: 'image' });
            updatePayload.image = imageUpload.secure_url;
        }

        const updatedUser = await userRepo.updateById(userId, updatePayload);
        if (!updatedUser) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        await recordAuditEvent({
            eventType: 'PATIENT_PROFILE_UPDATE',
            actorId: userId,
            actorRole: 'patient',
            targetType: 'user',
            targetId: userId,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip
        });

        return res.status(200).json({ success: true, message: 'Profile Updated' });
    } catch (error) {
        console.error('Update profile error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    } finally {
        await safeUnlink(imageFile?.path);
    }
};

// Patient data access request (DPDP Act Sec 11)
const exportMyData = async (req, res) => {
    try {
        const userId = req.user.id;
        const [rawProfile, apptResult, consents, rawDocs, convResult] = await Promise.all([
            userRepo.findById(userId),
            appointmentRepo.listForUser(userId),
            getPatientConsents(userId),
            medicalDocumentRepo.listByUser(userId, { limit: 100 }),
            conversationRepo.listByUser(userId, { page: 1, limit: 100 })
        ]);

        const profile = sanitizeUserForClient(rawProfile);
        const documents = rawDocs.map((d) => ({
            _id: d._id,
            originalName: d.originalName,
            mimeType: d.mimeType,
            sizeBytes: d.sizeBytes,
            reportType: d.reportType,
            aiSummary: d.aiSummary,
            createdAt: d.createdAt
        }));
        const conversations = (convResult.conversations || []).map((c) => ({
            _id: c._id,
            title: c.title,
            status: c.status,
            messages: c.messages,
            metadata: c.metadata,
            createdAt: c.createdAt
        }));

        await recordAuditEvent({
            eventType: 'PATIENT_DATA_EXPORT',
            actorId: userId,
            actorRole: 'patient',
            targetType: 'user',
            targetId: userId,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip
        });

        return res.status(200).json({
            success: true,
            exportedAt: new Date().toISOString(),
            data: {
                profile,
                appointments: apptResult.appointments,
                consents,
                documents,
                conversations
            }
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Controlled patient deletion request (preserves legally required clinical/financial records)
const requestAccountDeletion = async (req, res) => {
    try {
        const userId = req.user.id;
        const now = new Date();

        // 1. Delete non-mandated AI conversations & withdraw consents
        await conversationRepo.deleteAllForUser(userId);
        await consentRepo.withdrawAllForUser(userId, now);

        // 2. Delete un-locked medical documents; keep legally locked clinical docs unshared
        const deletableDocs = await medicalDocumentRepo.listUnlockedForUser(userId, now);

        for (const doc of deletableDocs) {
            await unlinkVaultBlob(doc.storageKey);
        }

        await medicalDocumentRepo.markErasedByIds(
            deletableDocs.map((d) => d._id),
            now
        );

        // 3. Check if user has appointments/payments requiring clinical/financial retention
        const retainedAppointmentsCount = await appointmentRepo.countAppointmentsForUser(userId);
        await userRepo.updateById(userId, {
            deletionRequestedAt: now,
            ...(retainedAppointmentsCount === 0 ? { deletedAt: now, status: 'suspended' } : { status: 'suspended' }),
            phone: 'REDACTED',
            address: { line1: '', line2: '' }
        });

        await revokeAllUserSessions(userId, 'patient', 'account_deletion_requested');

        await recordAuditEvent({
            eventType: 'PATIENT_ERASURE_REQUEST',
            actorId: userId,
            actorRole: 'patient',
            targetType: 'user',
            targetId: userId,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip,
            metadata: { retainedAppointmentsCount }
        });

        return res.status(200).json({
            success: true,
            message:
                retainedAppointmentsCount > 0
                    ? 'Account deactivated and non-mandated data erased. Clinical/payment records are retained per legal retention requirements.'
                    : 'Account and associated personal records erased.'
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// API to book appointment atomically
const bookAppointment = async (req, res) => {
    try {
        const { docId, slotDate, slotTime, idempotencyKey } = req.body || {};
        const userId = req.user.id;
        const headerIdempotencyKey = req.headers['idempotency-key'];

        const result = await bookAppointmentAtomic({
            userId,
            docId,
            slotDate,
            slotTime,
            idempotencyKey: headerIdempotencyKey || idempotencyKey || null
        });

        await recordAuditEvent({
            eventType: 'APPOINTMENT_CREATE',
            actorId: userId,
            actorRole: 'patient',
            targetType: 'appointment',
            targetId: result.appointment?._id || docId,
            result: result.success ? 'success' : 'failure',
            correlationId: req.correlationId,
            ip: req.ip,
            metadata: { docId, slotDate, slotTime }
        });

        return res.status(result.status).json({
            success: result.success,
            message: result.message,
            ...(result.appointment ? { appointment: result.appointment } : {}),
            ...(result.idempotent ? { idempotent: true } : {})
        });
    } catch (error) {
        console.error('Book appointment error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// API to cancel appointment (atomic status transition + slot release)
const cancelAppointment = async (req, res) => {
    try {
        const { appointmentId } = req.body || {};
        const userId = req.user.id;

        const result = await cancelAppointmentAtomic({
            appointmentId,
            actorRole: 'patient',
            actorId: userId
        });

        await recordAuditEvent({
            eventType: 'APPOINTMENT_CANCEL',
            actorId: userId,
            actorRole: 'patient',
            targetType: 'appointment',
            targetId: appointmentId,
            result: result.success ? 'success' : 'denied',
            correlationId: req.correlationId,
            ip: req.ip
        });

        return res.status(result.status).json({
            success: result.success,
            message: result.message
        });
    } catch (error) {
        console.error('Cancel appointment error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// API to get user appointments for frontend my-appointments page (supports optional pagination)
const listAppointment = async (req, res) => {
    try {
        const userId = req.user.id;
        const hasPaging = req.query.page !== undefined || req.query.limit !== undefined;
        if (!hasPaging) {
            const { appointments } = await appointmentRepo.listForUser(userId);
            return res.status(200).json({ success: true, appointments });
        }

        const page = Math.max(1, Number(req.query.page) || 1);
        const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
        const { appointments, total } = await appointmentRepo.listForUser(userId, { page, limit });
        return res.status(200).json({
            success: true,
            appointments,
            pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) }
        });
    } catch (error) {
        console.error('List appointment error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// API to initiate Razorpay payment for an appointment
const paymentRazorpay = async (req, res) => {
    try {
        const { appointmentId } = req.body || {};
        const userId = req.user.id;

        if (!isValidUuid(appointmentId)) {
            return res.status(400).json({ success: false, message: 'Invalid appointment ID' });
        }

        const appointmentData = await appointmentRepo.findById(appointmentId);
        if (!appointmentData) {
            return res.status(404).json({ success: false, message: 'Appointment not found' });
        }

        if (String(appointmentData.userId) !== String(userId)) {
            await recordAuditEvent({
                eventType: 'PAYMENT_ORDER_CREATE',
                actorId: userId,
                actorRole: 'patient',
                targetType: 'appointment',
                targetId: appointmentId,
                result: 'denied',
                correlationId: req.correlationId,
                ip: req.ip
            });
            return res.status(403).json({ success: false, message: 'Unauthorized access to appointment payment' });
        }

        if (appointmentData.cancelled) {
            return res.status(400).json({ success: false, message: 'Cannot pay for a cancelled appointment' });
        }

        if (appointmentData.payment) {
            return res.status(409).json({ success: false, message: 'Appointment is already paid' });
        }

        if (!Number.isFinite(appointmentData.amount) || appointmentData.amount <= 0) {
            return res.status(400).json({ success: false, message: 'Invalid appointment amount' });
        }

        const currency = process.env.CURRENCY || 'INR';
        const options = {
            amount: Math.round(appointmentData.amount * 100),
            currency,
            receipt: String(appointmentId)
        };

        const razorpay = getRazorpayInstance();
        const order = await razorpay.orders.create(options);

        await paymentRepo.upsertPaymentOrder({
            appointmentId,
            userId,
            razorpayOrderId: order.id,
            amount: appointmentData.amount,
            currency
        });

        await recordAuditEvent({
            eventType: 'PAYMENT_ORDER_CREATE',
            actorId: userId,
            actorRole: 'patient',
            targetType: 'appointment',
            targetId: appointmentId,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip,
            metadata: { orderId: order.id, amount: options.amount, currency }
        });

        return res.status(200).json({ success: true, order });
    } catch (error) {
        console.error('Razorpay order error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// API to verify Razorpay payment with HMAC-SHA256 signature & ownership validation
const verifyRazorpay = async (req, res) => {
    try {
        const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};
        const userId = req.user.id;

        if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
            return res.status(400).json({
                success: false,
                message: 'Missing required payment verification fields'
            });
        }

        const keySecret = process.env.RAZORPAY_KEY_SECRET;
        if (!keySecret) {
            return res.status(500).json({ success: false, message: 'Payment gateway not configured' });
        }

        const expectedSignature = crypto
            .createHmac('sha256', keySecret)
            .update(`${razorpay_order_id}|${razorpay_payment_id}`)
            .digest('hex');

        const providedBuf = Buffer.from(String(razorpay_signature), 'utf8');
        const expectedBuf = Buffer.from(expectedSignature, 'utf8');

        if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
            await recordAuditEvent({
                eventType: 'PAYMENT_VERIFY',
                actorId: userId,
                actorRole: 'patient',
                targetType: 'payment',
                targetId: razorpay_order_id,
                result: 'denied',
                correlationId: req.correlationId,
                ip: req.ip,
                metadata: { reason: 'invalid_signature' }
            });
            return res.status(400).json({ success: false, message: 'Invalid payment signature' });
        }

        const razorpay = getRazorpayInstance();
        const orderInfo = await razorpay.orders.fetch(razorpay_order_id);

        if (!orderInfo || orderInfo.status !== 'paid') {
            return res.status(400).json({ success: false, message: 'Payment not completed' });
        }

        const appointmentId = orderInfo.receipt;
        if (!isValidUuid(appointmentId)) {
            return res.status(400).json({ success: false, message: 'Invalid order receipt reference' });
        }

        const appointmentData = await appointmentRepo.findById(appointmentId);
        if (!appointmentData) {
            return res.status(404).json({ success: false, message: 'Appointment not found' });
        }

        if (String(appointmentData.userId) !== String(userId)) {
            await recordAuditEvent({
                eventType: 'PAYMENT_VERIFY',
                actorId: userId,
                actorRole: 'patient',
                targetType: 'appointment',
                targetId: appointmentId,
                result: 'denied',
                correlationId: req.correlationId,
                ip: req.ip,
                metadata: { reason: 'wrong_owner' }
            });
            return res.status(403).json({ success: false, message: 'Unauthorized payment verification' });
        }

        if (appointmentData.razorpayOrderId && appointmentData.razorpayOrderId !== razorpay_order_id) {
            return res.status(400).json({ success: false, message: 'Order ID mismatch for appointment' });
        }

        if (appointmentData.cancelled) {
            return res.status(400).json({ success: false, message: 'Appointment is cancelled' });
        }

        const expectedAmountPaise = Math.round(appointmentData.amount * 100);
        const expectedCurrency = process.env.CURRENCY || 'INR';

        if (Number(orderInfo.amount) !== expectedAmountPaise || orderInfo.currency !== expectedCurrency) {
            return res.status(400).json({ success: false, message: 'Payment amount or currency mismatch' });
        }

        const settlement = await paymentRepo.settleAppointmentPayment({
            appointmentId,
            userId,
            razorpayOrderId: razorpay_order_id,
            razorpayPaymentId: razorpay_payment_id,
            amount: appointmentData.amount,
            currency: expectedCurrency
        });

        if (!settlement.success) {
            return res.status(settlement.status).json({ success: false, message: settlement.message });
        }

        await recordAuditEvent({
            eventType: 'PAYMENT_VERIFY',
            actorId: userId,
            actorRole: 'patient',
            targetType: 'appointment',
            targetId: appointmentId,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip,
            metadata: { orderId: razorpay_order_id, paymentId: razorpay_payment_id }
        });

        return res.status(200).json({ success: true, message: "Payment Successful" });
    } catch (error) {
        console.error('Razorpay verify error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Get authenticated patient's structured health profile
const getHealthProfile = async (req, res) => {
    try {
        const userId = req.user.id;
        const profile = await healthProfileRepo.findByUserId(userId);
        return res.status(200).json({
            success: true,
            healthProfile: profile || {
                userId,
                medicalHistory: [],
                allergies: [],
                currentMedications: [],
                bloodGroup: '',
                height: null,
                weight: null,
                emergencyContact: { name: '', phone: '', relationship: '' }
            }
        });
    } catch (error) {
        console.error('Get health profile error:', error.message);
        return res.status(500).json({ success: false, message: 'Failed to load health profile' });
    }
};

// Update/save patient-provided health profile (no automatic medical inference)
const upsertHealthProfile = async (req, res) => {
    try {
        const userId = req.user.id;
        const {
            medicalHistory,
            allergies,
            currentMedications,
            bloodGroup,
            height,
            weight,
            emergencyContact
        } = req.body || {};

        const update = {};
        if (Array.isArray(medicalHistory)) {
            update.medicalHistory = medicalHistory
                .filter((m) => m && typeof m.condition === 'string' && m.condition.trim())
                .slice(0, 30)
                .map((m) => ({
                    condition: m.condition.trim().slice(0, 120),
                    diagnosedDate: m.diagnosedDate ? new Date(m.diagnosedDate) : undefined,
                    status: ['active', 'resolved', 'managed'].includes(m.status) ? m.status : 'active'
                }));
        }
        if (Array.isArray(allergies)) {
            update.allergies = allergies
                .filter((a) => a && typeof a.allergen === 'string' && a.allergen.trim())
                .slice(0, 30)
                .map((a) => ({
                    allergen: a.allergen.trim().slice(0, 120),
                    severity: ['mild', 'moderate', 'severe'].includes(a.severity) ? a.severity : 'moderate',
                    reactions: Array.isArray(a.reactions)
                        ? a.reactions.map((r) => String(r).slice(0, 80)).slice(0, 10)
                        : []
                }));
        }
        if (Array.isArray(currentMedications)) {
            update.currentMedications = currentMedications
                .filter((m) => m && typeof m.name === 'string' && m.name.trim())
                .slice(0, 30)
                .map((m) => ({
                    name: m.name.trim().slice(0, 120),
                    dosage: typeof m.dosage === 'string' ? m.dosage.trim().slice(0, 64) : '',
                    frequency: typeof m.frequency === 'string' ? m.frequency.trim().slice(0, 64) : ''
                }));
        }
        if (bloodGroup !== undefined) {
            update.bloodGroup = String(bloodGroup || '').trim().slice(0, 8);
        }
        if (height !== undefined && height !== '') {
            const h = Number(height);
            if (!Number.isFinite(h) || h < 20 || h > 300) {
                return res.status(400).json({ success: false, message: 'Height must be between 20 and 300 cm' });
            }
            update.height = h;
        }
        if (weight !== undefined && weight !== '') {
            const w = Number(weight);
            if (!Number.isFinite(w) || w < 1 || w > 500) {
                return res.status(400).json({ success: false, message: 'Weight must be between 1 and 500 kg' });
            }
            update.weight = w;
        }
        if (emergencyContact && typeof emergencyContact === 'object') {
            update.emergencyContact = {
                name: String(emergencyContact.name || '').trim().slice(0, 80),
                phone: String(emergencyContact.phone || '').trim().slice(0, 32),
                relationship: String(emergencyContact.relationship || '').trim().slice(0, 40)
            };
        }

        const saved = await healthProfileRepo.upsertForUser(userId, update);

        await recordAuditEvent({
            eventType: 'HEALTH_PROFILE_UPDATE',
            actorId: userId,
            actorRole: 'patient',
            targetType: 'health_profile',
            targetId: saved._id,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip
        });

        return res.status(200).json({
            success: true,
            message: 'Health profile saved',
            healthProfile: saved
        });
    } catch (error) {
        console.error('Update health profile error:', error.message);
        return res.status(500).json({ success: false, message: 'Failed to update health profile' });
    }
};

// Aggregated Patient Health Dashboard backed strictly by PostgreSQL records
const getHealthDashboard = async (req, res) => {
    try {
        const userId = req.user.id;
        const [
            rawProfile,
            apptResult,
            rawDocuments,
            convResult,
            feedbacks,
            healthProfile,
            consultationNotes
        ] = await Promise.all([
            userRepo.findById(userId),
            appointmentRepo.listForUser(userId),
            medicalDocumentRepo.listByUser(userId, { limit: 50 }),
            conversationRepo.listByUser(userId, { page: 1, limit: 20 }),
            feedbackRepo.listByUser(userId),
            healthProfileRepo.findByUserId(userId),
            consultationNoteRepo.listVisibleForPatient(userId, 20)
        ]);

        const profile = rawProfile
            ? {
                  _id: rawProfile._id,
                  name: rawProfile.name,
                  email: rawProfile.email,
                  image: rawProfile.image,
                  phone: rawProfile.phone,
                  gender: rawProfile.gender,
                  dob: rawProfile.dob,
                  isEmailVerified: rawProfile.isEmailVerified,
                  createdAt: rawProfile.createdAt
              }
            : null;
        const appointments = apptResult.appointments || [];
        const documents = (rawDocuments || []).map((d) => ({
            _id: d._id,
            originalName: d.originalName,
            mimeType: d.mimeType,
            sizeBytes: d.sizeBytes,
            reportType: d.reportType,
            processingStatus: d.processingStatus,
            aiSummary: d.aiSummary,
            doctorReview: d.doctorReview,
            createdAt: d.createdAt
        }));
        const conversations = convResult.conversations || [];

        const upcomingAppointments = appointments.filter((a) => !a.cancelled && !a.isCompleted);
        const completedAppointments = appointments.filter((a) => a.isCompleted);
        const cancelledAppointments = appointments.filter((a) => a.cancelled);

        const safetyNotices = [];
        for (const conv of conversations) {
            const msgs = Array.isArray(conv.messages) ? conv.messages : [];
            for (const m of msgs) {
                if (m.metadata?.urgency === 'emergency' || (m.metadata?.safetyFlags || []).length > 0) {
                    safetyNotices.push({
                        conversationId: conv._id,
                        title: conv.title,
                        urgency: m.metadata?.urgency || 'low',
                        safetyFlags: m.metadata?.safetyFlags || [],
                        timestamp: m.timestamp
                    });
                }
            }
        }

        return res.status(200).json({
            success: true,
            overview: {
                profile,
                upcomingCount: upcomingAppointments.length,
                completedCount: completedAppointments.length,
                cancelledCount: cancelledAppointments.length,
                totalAppointments: appointments.length,
                documentsCount: documents.length,
                conversationsCount: conversations.length,
                feedbackCount: feedbacks.length
            },
            appointments: appointments.slice(0, 30),
            documents,
            aiActivity: {
                conversations: conversations.map((c) => ({
                    _id: c._id,
                    title: c.title,
                    status: c.status,
                    metadata: c.metadata || {},
                    messageCount: Array.isArray(c.messages) ? c.messages.length : 0,
                    updatedAt: c.updatedAt
                })),
                feedbacks: feedbacks.slice(0, 20),
                safetyNotices: safetyNotices.slice(0, 10)
            },
            healthProfile: healthProfile || null,
            consultationNotes
        });
    } catch (error) {
        console.error('Health dashboard error:', error.message);
        return res.status(500).json({ success: false, message: 'Failed to load health dashboard' });
    }
};

export {
    loginUser,
    registerUser,
    logoutUser,
    refreshUserToken,
    verifyEmail,
    forgotPassword,
    resetPassword,
    getProfile,
    updateProfile,
    getHealthProfile,
    upsertHealthProfile,
    getHealthDashboard,
    exportMyData,
    requestAccountDeletion,
    bookAppointment,
    listAppointment,
    cancelAppointment,
    paymentRazorpay,
    verifyRazorpay
};
