import express from 'express';
import multer from 'multer';
import {
    chatWithAI,
    analyzeSymptoms,
    scanReport,
    getDoctorRecommendations,
    searchHealth,
    submitFeedback,
    getAIHealth
} from '../controllers/aiController.js';
import authUser from '../middleware/authUser.js';

const aiRouter = express.Router();

// Configure multer for file uploads (memory storage for proxying)
const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 10 * 1024 * 1024, // 10MB limit
    },
    fileFilter: (req, file, cb) => {
        const allowedTypes = ['application/pdf', 'image/jpeg', 'image/png', 'image/jpg', 'image/webp'];
        if (allowedTypes.includes(file.mimetype)) {
            cb(null, true);
        } else {
            cb(new Error('Invalid file type. Only PDF, JPEG, PNG, and WebP are allowed.'));
        }
    }
});

// Health check (public)
aiRouter.get('/health', getAIHealth);

// Chat with AI (requires user authentication)
aiRouter.post('/chat', authUser, chatWithAI);

// Analyze symptoms (requires user authentication)
aiRouter.post('/symptoms', authUser, analyzeSymptoms);

// Scan medical report (requires user authentication)
aiRouter.post('/scan-report', authUser, upload.single('file'), scanReport);

// Get doctor recommendations (requires user authentication)
aiRouter.post('/recommendations', authUser, getDoctorRecommendations);

// Web search for health info (requires user authentication)
aiRouter.post('/search', authUser, searchHealth);

// Submit feedback (requires user authentication)
aiRouter.post('/feedback', authUser, submitFeedback);

export default aiRouter;
