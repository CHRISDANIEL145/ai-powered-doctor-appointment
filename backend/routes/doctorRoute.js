import express from 'express';
import {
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
} from '../controllers/doctorController.js';
import authDoctor from "../middleware/authDoctor.js";
import { loginLimiter, passwordResetLimiter } from "../middleware/security.js";

const doctorRouter = express.Router();

doctorRouter.post("/login", loginLimiter, loginDoctor);
doctorRouter.post("/refresh-token", loginLimiter, refreshDoctorToken);
doctorRouter.post("/logout", authDoctor, logoutDoctor);
doctorRouter.post("/forgot-password", passwordResetLimiter, forgotDoctorPassword);
doctorRouter.post("/reset-password", passwordResetLimiter, resetDoctorPassword);

doctorRouter.get("/list", doctorList);

doctorRouter.post("/cancel-appointment", authDoctor, appointmentCancel);
doctorRouter.get("/appointments", authDoctor, appointmentsDoctor);
doctorRouter.get("/appointments/:appointmentId/previsit", authDoctor, getAppointmentPreVisitSummary);
doctorRouter.post("/appointments/:appointmentId/consultation-note", authDoctor, upsertConsultationNote);
doctorRouter.get("/patients/:patientId/health-info", authDoctor, getPatientHealthInfoForDoctor);
doctorRouter.post("/change-availability", authDoctor, changeAvailability);
doctorRouter.post("/complete-appointment", authDoctor, appointmentComplete);
doctorRouter.get("/dashboard", authDoctor, doctorDashboard);
doctorRouter.get("/profile", authDoctor, doctorProfile);
doctorRouter.post("/update-profile", authDoctor, updateDoctorProfile);

export default doctorRouter;
