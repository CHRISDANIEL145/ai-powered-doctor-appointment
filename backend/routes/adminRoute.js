import express from 'express';
import {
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
} from '../controllers/adminController.js';
import { changeAvailability } from '../controllers/doctorController.js';
import authAdmin from '../middleware/authAdmin.js';
import { requirePermission } from '../middleware/authorize.js';
import upload from '../middleware/multer.js';
import { adminLimiter, loginLimiter, uploadLimiter } from '../middleware/security.js';

const adminRouter = express.Router();

adminRouter.post("/login", loginLimiter, loginAdmin);
adminRouter.post("/refresh-token", loginLimiter, refreshAdminToken);
adminRouter.post("/logout", authAdmin, logoutAdmin);

adminRouter.post("/mfa/setup", authAdmin, adminLimiter, requirePermission('security:manage'), setupAdminMfa);
adminRouter.post("/mfa/verify", authAdmin, adminLimiter, requirePermission('security:manage'), verifyAdminMfa);

adminRouter.post(
    "/add-doctor",
    authAdmin,
    adminLimiter,
    uploadLimiter,
    requirePermission('doctors:manage'),
    upload.single('image'),
    addDoctor
);
adminRouter.patch(
    "/doctors/:docId/verification",
    authAdmin,
    adminLimiter,
    requirePermission('doctors:verify'),
    verifyDoctorCredentials
);
adminRouter.patch(
    "/doctors/:docId",
    authAdmin,
    adminLimiter,
    requirePermission('doctors:manage'),
    updateDoctorByAdmin
);
adminRouter.get("/patients", authAdmin, adminLimiter, requirePermission('users:manage'), listPatientsAdmin);
adminRouter.get("/patients/:patientId", authAdmin, adminLimiter, requirePermission('users:manage'), getPatientDetailAdmin);
adminRouter.patch(
    "/accounts/:role/:targetId/status",
    authAdmin,
    adminLimiter,
    requirePermission('users:manage'),
    updateAccountStatus
);
adminRouter.get("/appointments", authAdmin, adminLimiter, requirePermission('appointments:manage'), appointmentsAdmin);
adminRouter.post("/cancel-appointment", authAdmin, adminLimiter, requirePermission('appointments:manage'), appointmentCancel);
adminRouter.get("/all-doctors", authAdmin, adminLimiter, requirePermission('doctors:manage'), allDoctors);
adminRouter.post("/all-doctors", authAdmin, adminLimiter, requirePermission('doctors:manage'), allDoctors);
adminRouter.post("/change-availability", authAdmin, adminLimiter, requirePermission('doctors:manage'), changeAvailability);
adminRouter.get("/dashboard", authAdmin, adminLimiter, adminDashboard);
adminRouter.get("/analytics", authAdmin, adminLimiter, adminDashboard);
adminRouter.get("/audit-logs", authAdmin, adminLimiter, requirePermission('audit:read'), getAuditLogs);
adminRouter.get("/knowledge", authAdmin, adminLimiter, requirePermission('doctors:manage'), listKnowledgeSources);
adminRouter.post("/knowledge", authAdmin, adminLimiter, requirePermission('doctors:manage'), createKnowledgeSource);
adminRouter.patch("/knowledge/:sourceId/status", authAdmin, adminLimiter, requirePermission('doctors:manage'), updateKnowledgeSourceStatus);
adminRouter.post("/knowledge/rebuild", authAdmin, adminLimiter, requirePermission('doctors:manage'), rebuildKnowledgeIndexAdmin);

export default adminRouter;
