import axios from "axios";
import bcrypt from "bcrypt";
import validator from "validator";
import { v2 as cloudinary } from "cloudinary";
import { isValidUuid } from "../database/connection.js";
import * as adminRepo from "../database/repositories/adminRepository.js";
import * as appointmentRepo from "../database/repositories/appointmentRepository.js";
import * as auditLogRepo from "../database/repositories/auditLogRepository.js";
import * as conversationRepo from "../database/repositories/conversationRepository.js";
import * as doctorRepo from "../database/repositories/doctorRepository.js";
import * as feedbackRepo from "../database/repositories/feedbackRepository.js";
import * as knowledgeSourceRepo from "../database/repositories/knowledgeSourceRepository.js";
import * as medicalDocumentRepo from "../database/repositories/medicalDocumentRepository.js";
import * as userRepo from "../database/repositories/userRepository.js";
import { safeUnlink, validateImageSignature } from "../middleware/multer.js";
import { cancelAppointmentAtomic } from "../services/appointmentService.js";
import { recordAuditEvent } from "../services/auditService.js";
import {
    getBcryptRounds,
    issueSessionTokens,
    revokeAllUserSessions,
    revokeSession,
    rotateRefreshSession,
    validatePasswordStrength
} from "../services/tokenService.js";
import {
    decryptMfaSecret,
    encryptMfaSecret,
    generateTotpSecret,
    verifyTotpCode
} from "../services/totpService.js";

const AI_SERVICE_URL = process.env.AI_SERVICE_URL || "http://localhost:8000";
const getInternalAiToken = () => process.env.INTERNAL_AI_SERVICE_TOKEN || "prescripto_local_internal_ai_token";

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;

// API for admin login (strictly database-backed bcrypt + optional TOTP MFA; zero hardcoded passwords)
const loginAdmin = async (req, res) => {
    try {
        const { email, password, mfaCode } = req.body || {};

        if (!email || !password) {
            return res.status(400).json({ success: false, message: "Email and password are required" });
        }

        const normalizedEmail = String(email).trim().toLowerCase();
        const admin = await adminRepo.findByEmail(normalizedEmail);

        if (!admin) {
            await recordAuditEvent({
                eventType: 'AUTH_LOGIN_FAILURE',
                actorRole: 'admin',
                targetType: 'admin',
                targetId: normalizedEmail,
                result: 'failure',
                correlationId: req.correlationId,
                ip: req.ip,
                userAgent: req.headers['user-agent'],
                metadata: { reason: 'unknown_admin' }
            });
            return res.status(401).json({ success: false, message: "Invalid credentials" });
        }

        if (admin.status === 'suspended') {
            await recordAuditEvent({
                eventType: 'AUTH_LOGIN_FAILURE',
                actorId: admin._id,
                actorRole: 'admin',
                targetType: 'admin',
                targetId: admin._id,
                result: 'denied',
                correlationId: req.correlationId,
                ip: req.ip,
                metadata: { reason: 'account_suspended' }
            });
            return res.status(403).json({ success: false, message: "Admin account is suspended" });
        }

        if (admin.lockUntil && new Date(admin.lockUntil) > new Date()) {
            return res.status(423).json({
                success: false,
                message: "Account temporarily locked due to repeated failed login attempts"
            });
        }

        const isMatch = await bcrypt.compare(password, admin.passwordHash);
        if (!isMatch) {
            const attempts = (admin.failedLoginAttempts || 0) + 1;
            await adminRepo.updateById(admin._id, {
                failedLoginAttempts: attempts,
                ...(attempts >= MAX_FAILED_ATTEMPTS ? { lockUntil: new Date(Date.now() + LOCK_DURATION_MS) } : {})
            });

            await recordAuditEvent({
                eventType: 'AUTH_LOGIN_FAILURE',
                actorId: admin._id,
                actorRole: 'admin',
                targetType: 'admin',
                targetId: admin._id,
                result: 'failure',
                correlationId: req.correlationId,
                ip: req.ip,
                metadata: { attempts }
            });
            return res.status(401).json({ success: false, message: "Invalid credentials" });
        }

        if (admin.mfaEnabled) {
            if (!mfaCode) {
                return res.status(401).json({
                    success: false,
                    mfaRequired: true,
                    message: "MFA verification code is required"
                });
            }
            const secret = decryptMfaSecret(admin.mfaSecretEncrypted);
            if (!secret || !verifyTotpCode(secret, mfaCode)) {
                await recordAuditEvent({
                    eventType: 'AUTH_LOGIN_FAILURE',
                    actorId: admin._id,
                    actorRole: 'admin',
                    targetType: 'admin',
                    targetId: admin._id,
                    result: 'failure',
                    correlationId: req.correlationId,
                    ip: req.ip,
                    metadata: { reason: 'invalid_mfa_code' }
                });
                return res.status(401).json({ success: false, message: "Invalid MFA code" });
            }
        }

        await adminRepo.updateById(admin._id, {
            failedLoginAttempts: 0,
            lockUntil: null,
            lastLoginAt: new Date()
        });

        const session = await issueSessionTokens({
            userId: admin._id.toString(),
            role: 'admin',
            email: admin.email,
            permissions: admin.permissions,
            req
        });

        await recordAuditEvent({
            eventType: 'AUTH_LOGIN_SUCCESS',
            actorId: admin._id,
            actorRole: 'admin',
            targetType: 'admin',
            targetId: admin._id,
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
    } catch (error) {
        console.error('Admin login error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

const logoutAdmin = async (req, res) => {
    try {
        await revokeSession(req.auth.sid, 'admin_logout');
        await recordAuditEvent({
            eventType: 'AUTH_LOGOUT',
            actorId: req.auth.id,
            actorRole: 'admin',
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

const refreshAdminToken = async (req, res) => {
    try {
        const { refreshToken } = req.body || {};
        const rotated = await rotateRefreshSession({ refreshToken, expectedRole: 'admin', req });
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

const setupAdminMfa = async (req, res) => {
    try {
        const admin = await adminRepo.findById(req.admin.id);
        if (!admin) return res.status(404).json({ success: false, message: 'Admin not found' });

        const secret = generateTotpSecret();
        await adminRepo.updateById(admin._id, {
            mfaSecretEncrypted: encryptMfaSecret(secret),
            mfaEnabled: false
        });

        const issuer = encodeURIComponent('Prescripto Admin');
        const label = encodeURIComponent(admin.email);
        const otpauthUrl = `otpauth://totp/${issuer}:${label}?secret=${secret}&issuer=${issuer}`;

        await recordAuditEvent({
            eventType: 'SECURITY_CONFIG_CHANGE',
            actorId: admin._id,
            actorRole: 'admin',
            targetType: 'admin_mfa',
            targetId: admin._id,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip,
            metadata: { action: 'mfa_setup_initiated' }
        });

        return res.status(200).json({ success: true, secret, otpauthUrl });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const verifyAdminMfa = async (req, res) => {
    try {
        const { code } = req.body || {};
        const admin = await adminRepo.findById(req.admin.id);
        if (!admin || !admin.mfaSecretEncrypted) {
            return res.status(400).json({ success: false, message: 'MFA setup not initiated' });
        }
        const secret = decryptMfaSecret(admin.mfaSecretEncrypted);
        if (!secret || !verifyTotpCode(secret, code)) {
            return res.status(400).json({ success: false, message: 'Invalid verification code' });
        }
        await adminRepo.updateById(admin._id, { mfaEnabled: true });

        await recordAuditEvent({
            eventType: 'SECURITY_CONFIG_CHANGE',
            actorId: admin._id,
            actorRole: 'admin',
            targetType: 'admin_mfa',
            targetId: admin._id,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip,
            metadata: { action: 'mfa_enabled' }
        });

        return res.status(200).json({ success: true, message: 'MFA enabled successfully' });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// API to get all appointments list with search, filtering, and pagination
const appointmentsAdmin = async (req, res) => {
    try {
        const { search = '', status = '', docId = '', slotDate = '', page = 1, limit = 50 } = req.query || {};
        const pageNum = Math.max(1, Number(page) || 1);
        const pageSize = Math.min(100, Math.max(1, Number(limit) || 50));

        const { appointments, total } = await appointmentRepo.listAppointmentsAdmin({
            docId: docId && isValidUuid(docId) ? String(docId) : '',
            slotDate: slotDate ? String(slotDate).trim() : '',
            status,
            search,
            page: pageNum,
            limit: pageSize
        });

        return res.status(200).json({
            success: true,
            appointments,
            pagination: {
                page: pageNum,
                limit: pageSize,
                total,
                pages: Math.ceil(total / pageSize)
            }
        });
    } catch (error) {
        console.error('Admin appointments error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// API for appointment cancellation (releases doctor's booked slot atomically)
const appointmentCancel = async (req, res) => {
    try {
        const { appointmentId } = req.body || {};
        const result = await cancelAppointmentAtomic({
            appointmentId,
            actorRole: 'admin'
        });

        await recordAuditEvent({
            eventType: 'APPOINTMENT_CANCEL',
            actorId: req.admin.id,
            actorRole: 'admin',
            targetType: 'appointment',
            targetId: appointmentId,
            result: result.success ? 'success' : 'failure',
            correlationId: req.correlationId,
            ip: req.ip
        });

        return res.status(result.status).json({
            success: result.success,
            message: result.message
        });
    } catch (error) {
        console.error('Admin cancel error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// API for adding Doctor (defaults verificationStatus to 'pending' — never auto-verified)
const addDoctor = async (req, res) => {
    const imageFile = req.file;

    try {
        const {
            name,
            email,
            password,
            speciality,
            degree,
            experience,
            about,
            fees,
            address,
            registrationNumber,
            issuingAuthority,
            licenseExpiryDate
        } = req.body || {};

        const trimmedName = typeof name === 'string' ? name.trim() : '';
        const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
        const trimmedSpeciality = typeof speciality === 'string' ? speciality.trim() : '';
        const trimmedDegree = typeof degree === 'string' ? degree.trim() : '';
        const trimmedExperience = typeof experience === 'string' ? experience.trim() : '';
        const trimmedAbout = typeof about === 'string' ? about.trim() : '';

        if (
            !trimmedName ||
            !normalizedEmail ||
            !password ||
            !trimmedSpeciality ||
            !trimmedDegree ||
            !trimmedExperience ||
            !trimmedAbout ||
            fees === undefined ||
            fees === null ||
            fees === '' ||
            !address
        ) {
            return res.status(400).json({ success: false, message: "Missing Details" });
        }

        if (!imageFile) {
            return res.status(400).json({ success: false, message: "Please upload a doctor image" });
        }

        if (!validator.isEmail(normalizedEmail)) {
            return res.status(400).json({ success: false, message: "Please enter a valid email" });
        }

        const pwCheck = validatePasswordStrength(password, 'doctor');
        if (!pwCheck.valid) {
            return res.status(400).json({ success: false, message: pwCheck.message });
        }

        const parsedFees = Number(fees);
        if (!Number.isFinite(parsedFees) || parsedFees <= 0) {
            return res.status(400).json({ success: false, message: "Fees must be a valid positive number" });
        }

        if (!/^\d+\s+Years?$/i.test(trimmedExperience)) {
            return res.status(400).json({ success: false, message: "Experience must be in '<N> Year(s)' format" });
        }

        let parsedAddress;
        if (typeof address === 'string') {
            try {
                parsedAddress = JSON.parse(address);
            } catch {
                return res.status(400).json({ success: false, message: "Invalid address JSON format" });
            }
        } else if (typeof address === 'object') {
            parsedAddress = address;
        }

        if (
            !parsedAddress ||
            typeof parsedAddress !== 'object' ||
            Array.isArray(parsedAddress) ||
            typeof parsedAddress.line1 !== 'string' ||
            !parsedAddress.line1.trim()
        ) {
            return res.status(400).json({ success: false, message: "Address must include a valid line1" });
        }

        const existingDoctor = await doctorRepo.findByEmail(normalizedEmail);
        if (existingDoctor) {
            return res.status(409).json({ success: false, message: "Doctor with this email already exists" });
        }

        const validSignature = await validateImageSignature(imageFile.path);
        if (!validSignature) {
            return res.status(400).json({ success: false, message: "Uploaded file is not a valid image" });
        }

        const imageUpload = await cloudinary.uploader.upload(imageFile.path, { resource_type: "image" });
        const imageUrl = imageUpload.secure_url;

        const salt = await bcrypt.genSalt(getBcryptRounds());
        const hashedPassword = await bcrypt.hash(password, salt);

        const newDoctor = await doctorRepo.createDoctor({
            name: trimmedName,
            email: normalizedEmail,
            image: imageUrl,
            passwordHash: hashedPassword,
            speciality: trimmedSpeciality,
            degree: trimmedDegree,
            experience: trimmedExperience,
            about: trimmedAbout,
            fees: parsedFees,
            address: {
                line1: parsedAddress.line1.trim(),
                line2: typeof parsedAddress.line2 === 'string' ? parsedAddress.line2.trim() : ''
            },
            registrationNumber: typeof registrationNumber === 'string' ? registrationNumber.trim() : '',
            issuingAuthority: typeof issuingAuthority === 'string' ? issuingAuthority.trim() : '',
            licenseExpiryDate: licenseExpiryDate ? new Date(licenseExpiryDate) : null,
            verificationStatus: 'pending',
            date: Date.now()
        });

        await recordAuditEvent({
            eventType: 'DOCTOR_CREATED',
            actorId: req.admin.id,
            actorRole: 'admin',
            targetType: 'doctor',
            targetId: newDoctor._id,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip,
            metadata: { speciality: trimmedSpeciality, verificationStatus: 'pending' }
        });

        return res.status(201).json({ success: true, message: 'Doctor Added', doctorId: newDoctor._id });
    } catch (error) {
        if (error && error.code === '23505') {
            return res.status(409).json({ success: false, message: "Doctor with this email already exists" });
        }
        console.error('Add doctor error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    } finally {
        await safeUnlink(imageFile?.path);
    }
};

// Admin-only doctor verification workflow
const verifyDoctorCredentials = async (req, res) => {
    try {
        const { docId } = req.params;
        if (!isValidUuid(docId)) {
            return res.status(400).json({ success: false, message: 'Invalid doctor ID' });
        }

        const {
            verificationStatus,
            registrationNumber,
            issuingAuthority,
            licenseExpiryDate,
            verificationNotes
        } = req.body || {};

        const allowedStatuses = ['pending', 'verified', 'rejected', 'suspended', 'expired'];
        if (!allowedStatuses.includes(verificationStatus)) {
            return res.status(400).json({
                success: false,
                message: `verificationStatus must be one of: ${allowedStatuses.join(', ')}`
            });
        }

        const docExisting = await doctorRepo.findById(docId);
        if (!docExisting) {
            return res.status(404).json({ success: false, message: 'Doctor not found' });
        }

        if (verificationStatus === 'verified') {
            const regNum = registrationNumber || docExisting.registrationNumber;
            const authOrg = issuingAuthority || docExisting.issuingAuthority;
            if (!regNum || !authOrg) {
                return res.status(400).json({
                    success: false,
                    message: 'registrationNumber and issuingAuthority are required to mark a doctor as verified'
                });
            }
        }

        const updatePayload = {
            verificationStatus,
            verifiedBy: req.admin.id,
            verificationDate: new Date(),
            ...(registrationNumber !== undefined ? { registrationNumber: String(registrationNumber).trim() } : {}),
            ...(issuingAuthority !== undefined ? { issuingAuthority: String(issuingAuthority).trim() } : {}),
            ...(licenseExpiryDate !== undefined ? { licenseExpiryDate: licenseExpiryDate ? new Date(licenseExpiryDate) : null } : {}),
            ...(verificationNotes !== undefined ? { verificationNotes: String(verificationNotes).trim().slice(0, 1000) } : {}),
            ...(verificationStatus === 'suspended' ? { available: false } : {})
        };

        const updatedRaw = await doctorRepo.updateById(docId, updatePayload);
        if (!updatedRaw) {
            return res.status(404).json({ success: false, message: 'Doctor not found' });
        }

        await doctorRepo.recordVerificationEvent({
            doctorId: docId,
            reviewedByAdminId: req.admin.id,
            previousStatus: docExisting.verificationStatus,
            newStatus: verificationStatus,
            registrationNumber: updatedRaw.registrationNumber,
            issuingAuthority: updatedRaw.issuingAuthority,
            licenseExpiryDate: updatedRaw.licenseExpiryDate,
            notes: updatedRaw.verificationNotes
        });

        await recordAuditEvent({
            eventType: 'DOCTOR_VERIFICATION_CHANGE',
            actorId: req.admin.id,
            actorRole: 'admin',
            targetType: 'doctor',
            targetId: docId,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip,
            metadata: { verificationStatus }
        });

        const { password, passwordResetTokenHash, passwordResetExpires, ...doctor } = updatedRaw;
        return res.status(200).json({
            success: true,
            message: `Doctor verification status updated to ${verificationStatus}`,
            doctor
        });
    } catch (error) {
        console.error('Verify doctor error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Admin account status management (suspend/reactivate patient, doctor, or admin)
const updateAccountStatus = async (req, res) => {
    try {
        const { role, targetId } = req.params;
        const { status, reason } = req.body || {};

        if (!['patient', 'doctor', 'admin'].includes(role)) {
            return res.status(400).json({ success: false, message: 'Invalid role' });
        }
        if (!['active', 'suspended'].includes(status)) {
            return res.status(400).json({ success: false, message: 'Status must be active or suspended' });
        }
        if (!isValidUuid(targetId)) {
            return res.status(400).json({ success: false, message: 'Invalid target ID' });
        }
        if (role === 'admin' && String(targetId) === String(req.admin.id) && status === 'suspended') {
            return res.status(400).json({ success: false, message: 'Cannot suspend your own admin account' });
        }

        let updated = null;
        if (role === 'patient') {
            updated = await userRepo.updateById(targetId, { status });
        } else if (role === 'doctor') {
            updated = await doctorRepo.updateById(targetId, {
                status,
                ...(status === 'suspended' ? { available: false } : {})
            });
        } else {
            updated = await adminRepo.updateById(targetId, { status });
        }

        if (!updated) {
            return res.status(404).json({ success: false, message: 'Account not found' });
        }

        if (status === 'suspended') {
            await revokeAllUserSessions(targetId, role, `suspended_by_admin:${reason || 'policy'}`);
        }

        await recordAuditEvent({
            eventType: 'ACCOUNT_STATUS_CHANGE',
            actorId: req.admin.id,
            actorRole: 'admin',
            targetType: role,
            targetId,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip,
            metadata: { status, reason: reason || '' }
        });

        return res.status(200).json({
            success: true,
            message: `Account status set to ${status}`
        });
    } catch (error) {
        console.error('Update account status error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Admin audit log viewer with filtering and pagination
const getAuditLogs = async (req, res) => {
    try {
        const {
            eventType = '',
            actorRole = '',
            result = '',
            from = null,
            to = null,
            page = 1,
            limit = 50
        } = req.query || {};

        const pageNum = Math.max(1, Number(page) || 1);
        const pageSize = Math.min(100, Math.max(1, Number(limit) || 50));

        const { logs, total } = await auditLogRepo.queryAuditLogs({
            eventType: String(eventType || ''),
            actorRole: String(actorRole || ''),
            result: String(result || ''),
            from,
            to,
            page: pageNum,
            limit: pageSize
        });

        return res.status(200).json({
            success: true,
            logs,
            pagination: {
                page: pageNum,
                limit: pageSize,
                total,
                pages: Math.ceil(total / pageSize)
            }
        });
    } catch (error) {
        console.error('Audit logs query error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// API to get all doctors list for admin panel (supports search & pagination)
const allDoctors = async (req, res) => {
    try {
        const { search = '', verificationStatus = '', page = 1, limit = 100 } = req.query || {};
        const pageNum = Math.max(1, Number(page) || 1);
        const pageSize = Math.min(100, Math.max(1, Number(limit) || 100));

        const { doctors, total } = await doctorRepo.listDoctorsAdmin({
            search,
            verificationStatus,
            page: pageNum,
            limit: pageSize
        });

        return res.status(200).json({
            success: true,
            doctors,
            pagination: { page: pageNum, limit: pageSize, total, pages: Math.ceil(total / pageSize) }
        });
    } catch (error) {
        console.error('All doctors error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Admin doctor profile editor (never modifies verificationStatus without credential workflow)
const updateDoctorByAdmin = async (req, res) => {
    try {
        const { docId } = req.params;
        if (!isValidUuid(docId)) {
            return res.status(400).json({ success: false, message: 'Invalid doctor ID' });
        }

        const { name, speciality, degree, experience, about, fees, available, address } = req.body || {};
        const updates = {};
        if (typeof name === 'string' && name.trim()) updates.name = name.trim();
        if (typeof speciality === 'string' && speciality.trim()) updates.speciality = speciality.trim();
        if (typeof degree === 'string' && degree.trim()) updates.degree = degree.trim();
        if (typeof experience === 'string' && experience.trim()) updates.experience = experience.trim();
        if (typeof about === 'string' && about.trim()) updates.about = about.trim();
        if (fees !== undefined) {
            const parsedFees = Number(fees);
            if (!Number.isFinite(parsedFees) || parsedFees <= 0) {
                return res.status(400).json({ success: false, message: 'Fees must be a positive number' });
            }
            updates.fees = parsedFees;
        }
        if (typeof available === 'boolean') updates.available = available;
        if (address && typeof address === 'object' && !Array.isArray(address)) {
            updates.address = {
                line1: String(address.line1 || '').trim(),
                line2: String(address.line2 || '').trim()
            };
        }

        if (Object.keys(updates).length === 0) {
            return res.status(400).json({ success: false, message: 'No valid doctor fields supplied' });
        }

        const updatedRaw = await doctorRepo.updateById(docId, updates);
        if (!updatedRaw) {
            return res.status(404).json({ success: false, message: 'Doctor not found' });
        }

        const { password, passwordResetTokenHash, passwordResetExpires, ...doctor } = updatedRaw;

        await recordAuditEvent({
            eventType: 'DOCTOR_PROFILE_UPDATE',
            actorId: req.admin.id,
            actorRole: 'admin',
            targetType: 'doctor',
            targetId: docId,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip,
            metadata: { updatedFields: Object.keys(updates) }
        });

        return res.status(200).json({ success: true, message: 'Doctor updated', doctor });
    } catch (error) {
        console.error('Admin update doctor error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Admin patient directory (excludes sensitive medical reports/clinical bodies)
const listPatientsAdmin = async (req, res) => {
    try {
        const { search = '', status = '', page = 1, limit = 25 } = req.query || {};
        const pageNum = Math.max(1, Number(page) || 1);
        const pageSize = Math.min(100, Math.max(1, Number(limit) || 25));

        const { patients, total } = await userRepo.listPatientsAdmin({
            search,
            status,
            page: pageNum,
            limit: pageSize
        });

        const countMap = await appointmentRepo.countAppointmentsByUserIds(patients.map((p) => p._id));

        return res.status(200).json({
            success: true,
            patients: patients.map((p) => ({
                ...p,
                appointmentCount: countMap.get(String(p._id)) || 0
            })),
            pagination: {
                page: pageNum,
                limit: pageSize,
                total,
                pages: Math.ceil(total / pageSize)
            }
        });
    } catch (error) {
        console.error('List patients error:', error.message);
        return res.status(500).json({ success: false, message: 'Failed to load patients' });
    }
};

const getPatientDetailAdmin = async (req, res) => {
    try {
        const { patientId } = req.params;
        if (!isValidUuid(patientId)) {
            return res.status(400).json({ success: false, message: 'Invalid patient ID' });
        }

        const [rawPatient, apptData] = await Promise.all([
            userRepo.findById(patientId),
            appointmentRepo.listForUser(patientId, { page: 1, limit: 10 })
        ]);

        if (!rawPatient || rawPatient.deletedAt) {
            return res.status(404).json({ success: false, message: 'Patient not found' });
        }

        const patient = {
            _id: rawPatient._id,
            name: rawPatient.name,
            email: rawPatient.email,
            phone: rawPatient.phone,
            gender: rawPatient.gender,
            dob: rawPatient.dob,
            address: rawPatient.address,
            status: rawPatient.status,
            isEmailVerified: rawPatient.isEmailVerified,
            createdAt: rawPatient.createdAt,
            updatedAt: rawPatient.updatedAt,
            appointmentCount: apptData.total
        };

        const recentAppointments = (apptData.appointments || []).map((a) => ({
            _id: a._id,
            slotDate: a.slotDate,
            slotTime: a.slotTime,
            amount: a.amount,
            payment: a.payment,
            cancelled: a.cancelled,
            isCompleted: a.isCompleted,
            docData: {
                name: a.docData?.name,
                speciality: a.docData?.speciality
            },
            createdAt: a.createdAt
        }));

        await recordAuditEvent({
            eventType: 'ADMIN_PATIENT_VIEW',
            actorId: req.admin.id,
            actorRole: 'admin',
            targetType: 'user',
            targetId: patientId,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip
        });

        return res.status(200).json({
            success: true,
            patient,
            recentAppointments
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Real DB Analytics + Admin Dashboard (never counts unpaid/failed payments as revenue; exposes no patient PHI)
const adminDashboard = async (req, res) => {
    try {
        const { from, to } = req.query || {};
        const start = from ? new Date(from) : null;
        const end = to ? new Date(to) : null;

        const [
            doctorsCount,
            verifiedDoctors,
            pendingDoctors,
            patientsCount,
            apptStats,
            documentsCount,
            docStatusAgg,
            conversationsCount,
            fStats
        ] = await Promise.all([
            doctorRepo.countDoctors({}),
            doctorRepo.countDoctors({ verificationStatus: 'verified' }),
            doctorRepo.countDoctors({ verificationStatus: 'pending' }),
            userRepo.countUsers({ deletedAt: null }),
            appointmentRepo.getAdminDashboardAggregates({ start, end }),
            medicalDocumentRepo.countDocuments({ start, end }),
            medicalDocumentRepo.countDocumentsByStatus({ start, end }),
            conversationRepo.countConversations({ start, end }),
            feedbackRepo.getFeedbackAggregateStats({ start, end })
        ]);

        const dashData = {
            doctors: doctorsCount,
            verifiedDoctors,
            pendingDoctors,
            appointments: apptStats.totalAppointments,
            upcomingAppointments: apptStats.upcomingAppointments,
            completedAppointments: apptStats.completedAppointments,
            cancelledAppointments: apptStats.cancelledAppointments,
            verifiedRevenue: apptStats.verifiedRevenue,
            patients: patientsCount,
            specialtyDemand: apptStats.specialtyDemand,
            aiUsage: {
                conversationsCount,
                documentsCount,
                documentsByStatus: docStatusAgg,
                feedbackTotal: fStats.total,
                feedbackHelpful: fStats.helpfulCount,
                feedbackAvgRating: Number((fStats.avgRating || 0).toFixed(2))
            },
            latestAppointments: apptStats.latestAppointments
        };

        return res.status(200).json({ success: true, dashData });
    } catch (error) {
        console.error('Admin dashboard error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Admin Knowledge Base Management (strictly moderated; unreviewed uploads cannot auto-index)
const listKnowledgeSources = async (_req, res) => {
    try {
        const [sources, aiStats] = await Promise.all([
            knowledgeSourceRepo.listSources(),
            axios
                .get(`${AI_SERVICE_URL}/api/knowledge/stats`, {
                    headers: { 'X-Internal-Service-Token': getInternalAiToken() },
                    timeout: 4000
                })
                .then((r) => r.data)
                .catch(() => null)
        ]);
        return res.status(200).json({ success: true, sources, indexStats: aiStats });
    } catch (error) {
        return res.status(500).json({ success: false, message: 'Failed to load knowledge sources' });
    }
};

const createKnowledgeSource = async (req, res) => {
    try {
        const { title, docType, specialty, source, sourceUrl, content, keywords } = req.body || {};
        if (!title || !source || !content) {
            return res.status(400).json({ success: false, message: 'title, source, and content are required' });
        }

        const created = await knowledgeSourceRepo.createSource({
            title: String(title).trim().slice(0, 200),
            docType: docType || 'clinical_guideline',
            specialty: specialty || 'General physician',
            source: String(source).trim().slice(0, 200),
            sourceUrl: String(sourceUrl || '').trim().slice(0, 500),
            content: String(content).trim().slice(0, 8000),
            keywords: Array.isArray(keywords)
                ? keywords.map((k) => String(k).trim()).filter(Boolean).slice(0, 15)
                : [],
            submittedByAdminId: req.admin.id
        });

        await recordAuditEvent({
            eventType: 'KB_SOURCE_CREATE',
            actorId: req.admin.id,
            actorRole: 'admin',
            targetType: 'knowledge_source',
            targetId: created._id,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip,
            metadata: { status: 'pending_review' }
        });

        return res.status(201).json({ success: true, source: created });
    } catch (error) {
        return res.status(400).json({ success: false, message: error.message });
    }
};

const _syncApprovedKnowledgeToFaiss = async () => {
    const approved = await knowledgeSourceRepo.listSources({ status: 'approved' });
    const approvedIds = approved.map((s) => s._id);
    const payload = {
        approved_sources: approved.map((s) => ({
            id: `admin_kb_${s._id}_v${s.version}`,
            title: s.title,
            doc_type: s.docType,
            specialty: s.specialty,
            source: s.source,
            source_url: s.sourceUrl,
            content: s.content,
            category: s.specialty
        }))
    };

    try {
        const r = await axios.post(`${AI_SERVICE_URL}/api/knowledge/rebuild`, payload, {
            headers: { 'X-Internal-Service-Token': getInternalAiToken() },
            timeout: 20000
        });
        await knowledgeSourceRepo.markApprovedBatchIndexed(approvedIds, { indexedAt: new Date(), error: null });
        return { indexed: true, stats: r.data?.stats || null };
    } catch (err) {
        await knowledgeSourceRepo.markApprovedBatchIndexed(approvedIds, {
            indexedAt: null,
            error: err.message || 'AI index rebuild failed'
        });
        return { indexed: false, error: err.message };
    }
};

const updateKnowledgeSourceStatus = async (req, res) => {
    try {
        const { sourceId } = req.params;
        const { status, title, content, specialty } = req.body || {};
        if (!isValidUuid(sourceId)) {
            return res.status(400).json({ success: false, message: 'Invalid knowledge source ID' });
        }
        if (status && !['pending_review', 'approved', 'inactive'].includes(status)) {
            return res.status(400).json({ success: false, message: 'Invalid knowledge status' });
        }

        const updates = {
            reviewedByAdminId: req.admin.id,
            reviewedAt: new Date(),
            incrementVersion: true
        };
        if (status) updates.status = status;
        if (typeof title === 'string' && title.trim()) updates.title = title.trim().slice(0, 200);
        if (typeof content === 'string' && content.trim()) updates.content = content.trim().slice(0, 8000);
        if (typeof specialty === 'string' && specialty.trim()) updates.specialty = specialty.trim();

        const updated = await knowledgeSourceRepo.updateStatusAndMeta(sourceId, updates);
        if (!updated) {
            return res.status(404).json({ success: false, message: 'Knowledge source not found' });
        }

        const syncOutcome = await _syncApprovedKnowledgeToFaiss();

        await recordAuditEvent({
            eventType: 'KB_SOURCE_UPDATE',
            actorId: req.admin.id,
            actorRole: 'admin',
            targetType: 'knowledge_source',
            targetId: sourceId,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip,
            metadata: { status: updated.status, indexed: syncOutcome.indexed }
        });

        return res.status(200).json({ success: true, source: updated, syncOutcome });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const rebuildKnowledgeIndexAdmin = async (req, res) => {
    try {
        const syncOutcome = await _syncApprovedKnowledgeToFaiss();
        await recordAuditEvent({
            eventType: 'KB_INDEX_REBUILD',
            actorId: req.admin.id,
            actorRole: 'admin',
            targetType: 'knowledge_index',
            result: syncOutcome.indexed ? 'success' : 'failure',
            correlationId: req.correlationId,
            ip: req.ip
        });
        return res.status(syncOutcome.indexed ? 200 : 503).json({
            success: syncOutcome.indexed,
            ...syncOutcome
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

export {
    loginAdmin,
    logoutAdmin,
    refreshAdminToken,
    setupAdminMfa,
    verifyAdminMfa,
    appointmentsAdmin,
    appointmentCancel,
    addDoctor,
    updateDoctorByAdmin,
    verifyDoctorCredentials,
    listPatientsAdmin,
    getPatientDetailAdmin,
    updateAccountStatus,
    getAuditLogs,
    allDoctors,
    adminDashboard,
    listKnowledgeSources,
    createKnowledgeSource,
    updateKnowledgeSourceStatus,
    rebuildKnowledgeIndexAdmin
};
