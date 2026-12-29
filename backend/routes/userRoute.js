import express from 'express';
import {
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
} from '../controllers/userController.js';
import upload from '../middleware/multer.js';
import authUser from '../middleware/authUser.js';
import {
    bookingLimiter,
    loginLimiter,
    passwordResetLimiter,
    paymentLimiter,
    registerLimiter,
    uploadLimiter
} from '../middleware/security.js';

const userRouter = express.Router();

userRouter.post("/register", registerLimiter, registerUser);
userRouter.post("/login", loginLimiter, loginUser);
userRouter.post("/refresh-token", loginLimiter, refreshUserToken);
userRouter.post("/logout", authUser, logoutUser);
userRouter.post("/verify-email", passwordResetLimiter, verifyEmail);
userRouter.post("/forgot-password", passwordResetLimiter, forgotPassword);
userRouter.post("/reset-password", passwordResetLimiter, resetPassword);

userRouter.get("/get-profile", authUser, getProfile);
userRouter.post("/update-profile", authUser, uploadLimiter, upload.single('image'), updateProfile);
userRouter.get("/health-profile", authUser, getHealthProfile);
userRouter.put("/health-profile", authUser, upsertHealthProfile);
userRouter.get("/health-dashboard", authUser, getHealthDashboard);
userRouter.get("/export-data", authUser, exportMyData);
userRouter.post("/request-deletion", authUser, requestAccountDeletion);

userRouter.post("/book-appointment", authUser, bookingLimiter, bookAppointment);
userRouter.get("/appointments", authUser, listAppointment);
userRouter.post("/cancel-appointment", authUser, bookingLimiter, cancelAppointment);
userRouter.post("/payment-razorpay", authUser, paymentLimiter, paymentRazorpay);
userRouter.post("/verifyRazorpay", authUser, paymentLimiter, verifyRazorpay);

export default userRouter;
