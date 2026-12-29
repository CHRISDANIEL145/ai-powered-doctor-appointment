import express from 'express';
import multer from 'multer';
import {
    chatWithAI,
    chatWithAIStream,
    listConversations,
    getConversationById,
    updateConversation,
    deleteConversation,
    analyzeSymptoms,
    scanReport,
    analyzeMedicalImage,
    getDoctorRecommendations,
    searchHealth,
    submitFeedback,
    getAIHealth
} from '../controllers/aiController.js';
import authUser from '../middleware/authUser.js';
import { aiLimiter, uploadLimiter } from '../middleware/security.js';

const aiRouter = express.Router();

const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 10 * 1024 * 1024,
        files: 1
    },
    fileFilter: (_req, file, cb) => {
        const allowedTypes = ['application/pdf', 'image/jpeg', 'image/png', 'image/jpg', 'image/webp'];
        if (allowedTypes.includes(file.mimetype)) {
            cb(null, true);
        } else {
            const err = new Error('Invalid file type. Only PDF, JPEG, PNG, and WebP are allowed.');
            err.statusCode = 400;
            cb(err);
        }
    }
});

// Public health probe (exposes status only, no patient data)
aiRouter.get('/health', getAIHealth);

// All patient AI operations require valid patient JWT + rate limiting + backend consent enforcement
aiRouter.post('/chat', authUser, aiLimiter, chatWithAI);
aiRouter.post('/chat/stream', authUser, aiLimiter, chatWithAIStream);
aiRouter.get('/conversations', authUser, listConversations);
aiRouter.get('/conversations/:conversationId', authUser, getConversationById);
aiRouter.patch('/conversations/:conversationId', authUser, updateConversation);
aiRouter.delete('/conversations/:conversationId', authUser, deleteConversation);

aiRouter.post('/symptoms', authUser, aiLimiter, analyzeSymptoms);
aiRouter.post('/scan-report', authUser, aiLimiter, uploadLimiter, upload.single('file'), scanReport);
aiRouter.post('/analyze-image', authUser, aiLimiter, uploadLimiter, upload.single('file'), analyzeMedicalImage);
aiRouter.post('/recommendations', authUser, aiLimiter, getDoctorRecommendations);
aiRouter.post('/search', authUser, aiLimiter, searchHealth);
aiRouter.post('/feedback', authUser, aiLimiter, submitFeedback);

export default aiRouter;
