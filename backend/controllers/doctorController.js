import bcrypt from "bcrypt";
import { isValidUuid } from "../database/connection.js";
import * as appointmentRepo from "../database/repositories/appointmentRepository.js";
import * as consultationNoteRepo from "../database/repositories/consultationNoteRepository.js";
import * as conversationRepo from "../database/repositories/conversationRepository.js";
import * as doctorRepo from "../database/repositories/doctorRepository.js";
import * as healthProfileRepo from "../database/repositories/healthProfileRepository.js";
import * as medicalDocumentRepo from "../database/repositories/medicalDocumentRepository.js";
import * as userRepo from "../database/repositories/userRepository.js";
import { cancelAppointmentAtomic } from "../services/appointmentService.js";
import { recordAuditEvent } from "../services/auditService.js";
import { hasActiveConsent } from "../services/consentService.js";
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

// API for doctor Login
const loginDoctor = async (req, res) => {
    try {
        const { email, password } = req.body || {};
        if (!email || !password) {
            return res.status(400).json({ success: false, message: "Email and password are required" });
        }

        const normalizedEmail = String(email).trim().toLowerCase();
        const user = await doctorRepo.findByEmail(normalizedEmail);

        if (!user) {
            await recordAuditEvent({
                eventType: 'AUTH_LOGIN_FAILURE',
                actorRole: 'doctor',
                targetType: 'doctor',
                targetId: normalizedEmail,
                result: 'failure',
                correlationId: req.correlationId,
                ip: req.ip,
                metadata: { reason: 'unknown_email' }
            });
            return res.status(401).json({ success: false, message: "Invalid credentials" });
        }

        if (user.status === 'suspended') {
            return res.status(403).json({ success: false, message: "Doctor account is suspended" });
        }

        if (user.lockUntil && new Date(user.lockUntil) > new Date()) {
            return res.status(423).json({
                success: false,
                message: "Account temporarily locked due to repeated failed login attempts"
            });
        }

        const isMatch = await bcrypt.compare(password, user.password);

        if (isMatch) {
            await doctorRepo.updateById(user._id, { failedLoginAttempts: 0, lockUntil: null });

            const session = await issueSessionTokens({
                userId: user._id.toString(),
                role: 'doctor',
                email: user.email,
                req
            });

            await recordAuditEvent({
                eventType: 'AUTH_LOGIN_SUCCESS',
                actorId: user._id,
                actorRole: 'doctor',
                targetType: 'doctor',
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
        await doctorRepo.updateById(user._id, {
            failedLoginAttempts: attempts,
            ...(attempts >= MAX_FAILED_ATTEMPTS ? { lockUntil: new Date(Date.now() + LOCK_DURATION_MS) } : {})
        });

        await recordAuditEvent({
            eventType: 'AUTH_LOGIN_FAILURE',
            actorId: user._id,
            actorRole: 'doctor',
            targetType: 'doctor',
            targetId: user._id,
            result: 'failure',
            correlationId: req.correlationId,
            ip: req.ip,
            metadata: { attempts }
        });

        return res.status(401).json({ success: false, message: "Invalid credentials" });
    } catch (error) {
        console.error('Doctor login error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

const logoutDoctor = async (req, res) => {
    try {
        await revokeSession(req.auth.sid, 'doctor_logout');
        await recordAuditEvent({
            eventType: 'AUTH_LOGOUT',
            actorId: req.auth.id,
            actorRole: 'doctor',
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

const refreshDoctorToken = async (req, res) => {
    try {
        const { refreshToken } = req.body || {};
        const rotated = await rotateRefreshSession({ refreshToken, expectedRole: 'doctor', req });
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

const forgotDoctorPassword = async (req, res) => {
    try {
        const { email } = req.body || {};
        const genericMessage = 'If an account exists for this email, password reset instructions have been issued.';
        if (!email) {
            return res.status(200).json({ success: true, message: genericMessage });
        }

        const normalizedEmail = String(email).trim().toLowerCase();
        const doctor = await doctorRepo.findByEmail(normalizedEmail);

        if (doctor && doctor.status !== 'suspended') {
            const { rawToken, tokenHash } = generateSingleUseToken();
            await doctorRepo.updateById(doctor._id, {
                passwordResetTokenHash: tokenHash,
                passwordResetExpires: new Date(Date.now() + RESET_TOKEN_TTL_MS)
            });
            await dispatchSecurityNotification({
                type: 'password_reset',
                role: 'doctor',
                email: doctor.email,
                resetToken: rawToken
            });
            await recordAuditEvent({
                eventType: 'PASSWORD_RESET_REQUEST',
                actorId: doctor._id,
                actorRole: 'doctor',
                targetType: 'doctor',
                targetId: doctor._id,
                result: 'success',
                correlationId: req.correlationId,
                ip: req.ip
            });
        }

        return res.status(200).json({ success: true, message: genericMessage });
    } catch (error) {
        console.error('Doctor forgot password error:', error.message);
        return res.status(500).json({ success: false, message: 'Failed to process password reset request' });
    }
};

const resetDoctorPassword = async (req, res) => {
    try {
        const { token, newPassword } = req.body || {};
        if (!token || !newPassword) {
            return res.status(400).json({ success: false, message: 'Token and newPassword are required' });
        }

        const pwCheck = validatePasswordStrength(newPassword, 'doctor');
        if (!pwCheck.valid) {
            return res.status(400).json({ success: false, message: pwCheck.message });
        }

        const tokenHash = hashToken(token);
        const now = new Date();
        const salt = await bcrypt.genSalt(getBcryptRounds());
        const hashedPassword = await bcrypt.hash(newPassword, salt);

        // Single-use atomic token consumption
        const updated = await doctorRepo.consumeResetToken(tokenHash, hashedPassword, now);

        if (!updated) {
            return res.status(400).json({ success: false, message: 'Invalid or expired reset token' });
        }

        await revokeAllUserSessions(updated._id, 'doctor', 'password_reset');

        await recordAuditEvent({
            eventType: 'PASSWORD_CHANGED',
            actorId: updated._id,
            actorRole: 'doctor',
            targetType: 'doctor',
            targetId: updated._id,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip
        });

        return res.status(200).json({ success: true, message: 'Password reset successful. Please login again.' });
    } catch (error) {
        console.error('Doctor reset password error:', error.message);
        return res.status(500).json({ success: false, message: 'Failed to reset password' });
    }
};

// API to get doctor appointments for doctor panel (supports optional pagination)
const appointmentsDoctor = async (req, res) => {
    try {
        const { docId } = req.doctor;
        const hasPaging = req.query.page !== undefined || req.query.limit !== undefined;
        if (!hasPaging) {
            const { appointments } = await appointmentRepo.listForDoctor(docId);
            return res.status(200).json({ success: true, appointments });
        }

        const page = Math.max(1, Number(req.query.page) || 1);
        const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
        const { appointments, total } = await appointmentRepo.listForDoctor(docId, { page, limit });
        return res.status(200).json({
            success: true,
            appointments,
            pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) }
        });
    } catch (error) {
        console.error('Doctor appointments error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Authorized doctor access to a patient's pre-visit health info (requires appointment + consent)
const getPatientHealthInfoForDoctor = async (req, res) => {
    try {
        const doctorId = req.doctor.docId;
        const { patientId } = req.params;

        if (!isValidUuid(patientId)) {
            return res.status(400).json({ success: false, message: 'Invalid patient ID' });
        }

        const hasRelationship = await appointmentRepo.hasDoctorPatientRelationship(doctorId, patientId, { activeOnly: true });

        if (!hasRelationship) {
            await recordAuditEvent({
                eventType: 'PATIENT_RECORD_ACCESS',
                actorId: doctorId,
                actorRole: 'doctor',
                targetType: 'health_profile',
                targetId: patientId,
                result: 'denied',
                correlationId: req.correlationId,
                ip: req.ip,
                metadata: { reason: 'no_active_appointment_relationship' }
            });
            return res.status(403).json({
                success: false,
                message: 'No active appointment relationship with this patient'
            });
        }

        const hasShareConsent = await hasActiveConsent(patientId, 'share_health_info_for_appointment');
        if (!hasShareConsent) {
            await recordAuditEvent({
                eventType: 'PATIENT_RECORD_ACCESS',
                actorId: doctorId,
                actorRole: 'doctor',
                targetType: 'health_profile',
                targetId: patientId,
                result: 'denied',
                correlationId: req.correlationId,
                ip: req.ip,
                metadata: { reason: 'missing_share_health_info_consent' }
            });
            return res.status(403).json({
                success: false,
                code: 'CONSENT_REQUIRED',
                message: 'Patient has not consented to share health info for appointments'
            });
        }

        const [rawPatient, rawHealth] = await Promise.all([
            userRepo.findById(patientId),
            healthProfileRepo.findByUserId(patientId)
        ]);

        if (!rawPatient) {
            return res.status(404).json({ success: false, message: 'Patient not found' });
        }

        const patient = {
            _id: rawPatient._id,
            name: rawPatient.name,
            gender: rawPatient.gender,
            dob: rawPatient.dob
        };
        const healthProfile = rawHealth
            ? {
                  _id: rawHealth._id,
                  medicalHistory: rawHealth.medicalHistory,
                  allergies: rawHealth.allergies,
                  currentMedications: rawHealth.currentMedications,
                  bloodGroup: rawHealth.bloodGroup,
                  height: rawHealth.height,
                  weight: rawHealth.weight
              }
            : null;

        await recordAuditEvent({
            eventType: 'PATIENT_RECORD_ACCESS',
            actorId: doctorId,
            actorRole: 'doctor',
            targetType: 'health_profile',
            targetId: patientId,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip
        });

        return res.status(200).json({
            success: true,
            patient,
            healthProfile
        });
    } catch (error) {
        console.error('Get patient health info error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// API to cancel appointment for doctor panel (releases booked slot)
const appointmentCancel = async (req, res) => {
    try {
        const { docId } = req.doctor;
        const { appointmentId } = req.body || {};

        const result = await cancelAppointmentAtomic({
            appointmentId,
            actorRole: 'doctor',
            actorId: docId
        });

        await recordAuditEvent({
            eventType: 'APPOINTMENT_CANCEL',
            actorId: docId,
            actorRole: 'doctor',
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
        console.error('Doctor cancel appointment error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// API to mark appointment completed for doctor panel
const appointmentComplete = async (req, res) => {
    try {
        const { docId } = req.doctor;
        const { appointmentId } = req.body || {};

        const result = await appointmentRepo.completeByDoctorAtomic({ appointmentId, docId });
        if (!result.success) {
            return res.status(result.status).json({ success: false, message: result.message });
        }

        await recordAuditEvent({
            eventType: 'APPOINTMENT_COMPLETE',
            actorId: docId,
            actorRole: 'doctor',
            targetType: 'appointment',
            targetId: appointmentId,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip
        });

        return res.status(200).json({ success: true, message: 'Appointment Completed' });
    } catch (error) {
        console.error('Complete appointment error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Public API to get doctors list for Frontend (data minimization: exclude sensitive fields)
const doctorList = async (_req, res) => {
    try {
        const rawDoctors = await doctorRepo.listPublicDoctors();
        const doctors = rawDoctors.map((doc) => {
            const { email, verificationNotes, verifiedBy, ...publicDoc } = doc;
            return publicDoc;
        });
        return res.status(200).json({ success: true, doctors });
    } catch (error) {
        console.error('Doctor list error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// API to change doctor availability for Admin and Doctor Panel
const changeAvailability = async (req, res) => {
    try {
        let targetDocId = null;

        if (req.admin?.role === 'admin') {
            targetDocId = req.body?.docId;
        } else if (req.doctor?.role === 'doctor') {
            if (req.body?.docId && String(req.body.docId) !== String(req.doctor.docId)) {
                await recordAuditEvent({
                    eventType: 'PERMISSION_DENIED',
                    actorId: req.doctor.docId,
                    actorRole: 'doctor',
                    targetType: 'doctor',
                    targetId: req.body.docId,
                    result: 'denied',
                    correlationId: req.correlationId,
                    ip: req.ip
                });
                return res.status(403).json({
                    success: false,
                    message: 'Forbidden - Cannot modify another doctor availability'
                });
            }
            targetDocId = req.doctor.docId;
        } else {
            return res.status(403).json({ success: false, message: 'Forbidden' });
        }

        if (!targetDocId || !isValidUuid(targetDocId)) {
            return res.status(400).json({ success: false, message: 'Invalid doctor ID' });
        }

        const updatedDoc = await doctorRepo.toggleAvailability(targetDocId);
        if (!updatedDoc) {
            return res.status(404).json({ success: false, message: 'Doctor not found' });
        }

        await recordAuditEvent({
            eventType: 'DOCTOR_PROFILE_UPDATE',
            actorId: req.auth.id,
            actorRole: req.auth.role,
            targetType: 'doctor',
            targetId: targetDocId,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip,
            metadata: { available: updatedDoc.available }
        });

        return res.status(200).json({
            success: true,
            message: 'Availability Changed',
            available: updatedDoc.available
        });
    } catch (error) {
        console.error('Change availability error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// API to get doctor profile for Doctor Panel
const doctorProfile = async (req, res) => {
    try {
        const { docId } = req.doctor;
        const doc = await doctorRepo.findById(docId);
        if (!doc) {
            return res.status(404).json({ success: false, message: 'Doctor not found' });
        }
        const { password, passwordResetTokenHash, passwordResetExpires, ...profileData } = doc;
        return res.status(200).json({ success: true, profileData });
    } catch (error) {
        console.error('Doctor profile error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// API to update doctor profile data from Doctor Panel (mass assignment restricted to allowlisted fields)
const updateDoctorProfile = async (req, res) => {
    try {
        const { docId } = req.doctor;
        const { fees, address, available, about } = req.body || {};

        const updateFields = {};

        if (fees !== undefined) {
            const parsedFees = Number(fees);
            if (!Number.isFinite(parsedFees) || parsedFees <= 0) {
                return res.status(400).json({ success: false, message: 'Fees must be a valid positive number' });
            }
            updateFields.fees = parsedFees;
        }

        if (available !== undefined) {
            if (typeof available !== 'boolean') {
                return res.status(400).json({ success: false, message: 'Available must be a boolean' });
            }
            updateFields.available = available;
        }

        if (about !== undefined) {
            if (typeof about !== 'string' || !about.trim()) {
                return res.status(400).json({ success: false, message: 'About must be a non-empty string' });
            }
            updateFields.about = about.trim();
        }

        if (address !== undefined) {
            let parsedAddress = address;
            if (typeof address === 'string') {
                try {
                    parsedAddress = JSON.parse(address);
                } catch {
                    return res.status(400).json({ success: false, message: 'Invalid address JSON format' });
                }
            }
            if (!parsedAddress || typeof parsedAddress !== 'object' || Array.isArray(parsedAddress)) {
                return res.status(400).json({ success: false, message: 'Invalid address object' });
            }
            updateFields.address = {
                line1: typeof parsedAddress.line1 === 'string' ? parsedAddress.line1.trim() : '',
                line2: typeof parsedAddress.line2 === 'string' ? parsedAddress.line2.trim() : ''
            };
        }

        if (Object.keys(updateFields).length === 0) {
            return res.status(400).json({ success: false, message: 'No valid fields provided for update' });
        }

        const updated = await doctorRepo.updateById(docId, updateFields);
        if (!updated) {
            return res.status(404).json({ success: false, message: 'Doctor not found' });
        }

        await recordAuditEvent({
            eventType: 'DOCTOR_PROFILE_UPDATE',
            actorId: docId,
            actorRole: 'doctor',
            targetType: 'doctor',
            targetId: docId,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip,
            metadata: { updatedFields: Object.keys(updateFields) }
        });

        return res.status(200).json({ success: true, message: 'Profile Updated' });
    } catch (error) {
        console.error('Update doctor profile error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// API to get dashboard data for doctor panel using PostgreSQL aggregation
const doctorDashboard = async (req, res) => {
    try {
        const { docId } = req.doctor;

        const [doctorDoc, stats] = await Promise.all([
            doctorRepo.findById(docId),
            appointmentRepo.getDoctorDashboardStats(docId)
        ]);

        const dashData = {
            earnings: stats?.earnings || 0,
            appointments: stats?.appointments || 0,
            todayAppointments: stats?.todayAppointments || 0,
            upcomingCount: stats?.upcomingCount || 0,
            completedCount: stats?.completedCount || 0,
            cancelledCount: stats?.cancelledCount || 0,
            patients: stats?.patients || 0,
            available: Boolean(doctorDoc?.available),
            verificationStatus: doctorDoc?.verificationStatus || 'pending',
            latestAppointments: stats?.latestAppointments || []
        };

        return res.status(200).json({ success: true, dashData });
    } catch (error) {
        console.error('Doctor dashboard error:', error.message);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Authorized doctor pre-visit briefing (consented health profile, consented documents & unverified AI summary)
const getAppointmentPreVisitSummary = async (req, res) => {
    try {
        const doctorId = req.doctor.docId;
        const { appointmentId } = req.params;

        if (!isValidUuid(appointmentId)) {
            return res.status(400).json({ success: false, message: 'Invalid appointment ID' });
        }

        const appointment = await appointmentRepo.findById(appointmentId);
        if (!appointment) {
            return res.status(404).json({ success: false, message: 'Appointment not found' });
        }
        if (String(appointment.docId) !== String(doctorId)) {
            await recordAuditEvent({
                eventType: 'PATIENT_RECORD_ACCESS',
                actorId: doctorId,
                actorRole: 'doctor',
                targetType: 'previsit_summary',
                targetId: appointmentId,
                result: 'denied',
                correlationId: req.correlationId,
                ip: req.ip,
                metadata: { reason: 'cross_doctor_appointment_access_blocked' }
            });
            return res.status(403).json({ success: false, message: 'Forbidden - Appointment belongs to another doctor' });
        }

        const patientId = String(appointment.userId);
        const [hasHealthConsent, hasReportsConsent, hasAiConsent, rawPatient, singleNote] = await Promise.all([
            hasActiveConsent(patientId, 'share_health_info_for_appointment'),
            hasActiveConsent(patientId, 'share_reports_with_doctor'),
            hasActiveConsent(patientId, 'ai_conversation_storage'),
            userRepo.findById(patientId),
            consultationNoteRepo.findByAppointmentAndDoctor(appointment._id, String(doctorId))
        ]);

        const patient = rawPatient
            ? { _id: rawPatient._id, name: rawPatient.name, gender: rawPatient.gender, dob: rawPatient.dob }
            : null;
        const consultationNotes = singleNote ? [singleNote] : [];

        let healthProfile = null;
        if (hasHealthConsent) {
            const rawHp = await healthProfileRepo.findByUserId(patientId);
            if (rawHp) {
                healthProfile = {
                    _id: rawHp._id,
                    medicalHistory: rawHp.medicalHistory,
                    allergies: rawHp.allergies,
                    currentMedications: rawHp.currentMedications,
                    bloodGroup: rawHp.bloodGroup,
                    height: rawHp.height,
                    weight: rawHp.weight
                };
            }
        }

        let documents = [];
        if (hasReportsConsent) {
            const rawDocs = await medicalDocumentRepo.listSharedWithDoctor(patientId, doctorId, { limit: 10 });
            documents = rawDocs.map((d) => ({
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
        }

        // Unverified pre-visit AI summary derived strictly from consented sources
        let recentAiTriage = null;
        if (hasHealthConsent && hasAiConsent) {
            const { conversations } = await conversationRepo.listByUser(patientId, { page: 1, limit: 1 });
            const latestConv = conversations?.[0] || null;
            if (latestConv) {
                const firstUserMsg = (latestConv.messages || []).find((m) => m.role === 'user');
                const lastAssistantMsg = [...(latestConv.messages || [])].reverse().find((m) => m.role === 'assistant');
                recentAiTriage = {
                    conversationTitle: latestConv.title,
                    statedConcern: firstUserMsg ? String(firstUserMsg.content || '').slice(0, 400) : latestConv.title,
                    recommendedSpecialty: latestConv.metadata?.recommendedSpecialty || lastAssistantMsg?.metadata?.specialty || null,
                    urgencyLevel: latestConv.metadata?.urgencyLevel || lastAssistantMsg?.metadata?.urgency || null,
                    aiExcerpt: lastAssistantMsg ? String(lastAssistantMsg.content || '').slice(0, 600) : '',
                    updatedAt: latestConv.updatedAt
                };
            }
        }

        const preVisitAiSummary = {
            unverified: true,
            label: 'UNVERIFIED AI PRE-VISIT BRIEFING — Requires independent clinician verification',
            sharedHealthInfoPermitted: hasHealthConsent,
            sharedReportsPermitted: hasReportsConsent,
            statedConcern: recentAiTriage?.statedConcern || 'No AI triage statement shared',
            urgencyReported: recentAiTriage?.urgencyLevel || null,
            sharedConditionsCount: healthProfile?.medicalHistory?.length || 0,
            sharedAllergiesCount: healthProfile?.allergies?.length || 0,
            sharedReportsCount: documents.length,
            recentAiTriage
        };

        await recordAuditEvent({
            eventType: 'PATIENT_RECORD_ACCESS',
            actorId: doctorId,
            actorRole: 'doctor',
            targetType: 'previsit_summary',
            targetId: appointmentId,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip,
            metadata: { hasHealthConsent, hasReportsConsent }
        });

        return res.status(200).json({
            success: true,
            appointment: {
                _id: appointment._id,
                slotDate: appointment.slotDate,
                slotTime: appointment.slotTime,
                isCompleted: appointment.isCompleted,
                cancelled: appointment.cancelled,
                payment: appointment.payment
            },
            patient: patient || { name: appointment.userData?.name, gender: appointment.userData?.gender, dob: appointment.userData?.dob },
            consents: {
                share_health_info_for_appointment: hasHealthConsent,
                share_reports_with_doctor: hasReportsConsent
            },
            healthProfile,
            documents,
            preVisitAiSummary,
            consultationNotes
        });
    } catch (error) {
        console.error('Pre-visit summary error:', error.message);
        return res.status(500).json({ success: false, message: 'Failed to load pre-visit patient briefing' });
    }
};

// Doctor-controlled clinical consultation note workflow (never AI-authored silently)
const upsertConsultationNote = async (req, res) => {
    try {
        const doctorId = req.doctor.docId;
        const { appointmentId } = req.params;
        const {
            chiefComplaint = '',
            clinicalObservations = '',
            assessmentNote = '',
            followUpPlan = '',
            visibleToPatient = true
        } = req.body || {};

        if (!isValidUuid(appointmentId)) {
            return res.status(400).json({ success: false, message: 'Invalid appointment ID' });
        }
        if (typeof assessmentNote !== 'string' || !assessmentNote.trim()) {
            return res.status(400).json({ success: false, message: 'Clinical assessment note is required' });
        }

        const appointment = await appointmentRepo.findById(appointmentId);
        if (!appointment) {
            return res.status(404).json({ success: false, message: 'Appointment not found' });
        }
        if (String(appointment.docId) !== String(doctorId)) {
            return res.status(403).json({ success: false, message: 'Forbidden - Cannot author notes for another doctor appointment' });
        }

        const note = await consultationNoteRepo.upsertNote({
            appointmentId: appointment._id,
            docId: String(doctorId),
            userId: String(appointment.userId),
            chiefComplaint: String(chiefComplaint).trim().slice(0, 1000),
            clinicalObservations: String(clinicalObservations).trim().slice(0, 4000),
            assessmentNote: assessmentNote.trim().slice(0, 4000),
            followUpPlan: String(followUpPlan).trim().slice(0, 2000),
            visibleToPatient: Boolean(visibleToPatient)
        });

        await recordAuditEvent({
            eventType: 'CONSULTATION_NOTE_UPSERT',
            actorId: doctorId,
            actorRole: 'doctor',
            targetType: 'consultation_note',
            targetId: note._id,
            result: 'success',
            correlationId: req.correlationId,
            ip: req.ip,
            metadata: { appointmentId, visibleToPatient: note.visibleToPatient }
        });

        return res.status(200).json({
            success: true,
            message: 'Consultation record saved',
            note
        });
    } catch (error) {
        console.error('Consultation note error:', error.message);
        return res.status(500).json({ success: false, message: 'Failed to save consultation note' });
    }
};

export {
    loginDoctor,
    logoutDoctor,
    refreshDoctorToken,
    forgotDoctorPassword,
    resetDoctorPassword,
    appointmentsDoctor,
    getPatientHealthInfoForDoctor,
    getAppointmentPreVisitSummary,
    upsertConsultationNote,
    appointmentCancel,
    doctorList,
    changeAvailability,
    appointmentComplete,
    doctorDashboard,
    doctorProfile,
    updateDoctorProfile
};
