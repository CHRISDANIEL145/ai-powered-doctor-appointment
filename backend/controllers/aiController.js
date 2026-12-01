import axios from 'axios';

// AI Service URL
const AI_SERVICE_URL = process.env.AI_SERVICE_URL || 'http://localhost:8000';

// Chat with AI assistant
export const chatWithAI = async (req, res) => {
    try {
        const { message, conversationId, userId, context } = req.body;

        const response = await axios.post(`${AI_SERVICE_URL}/api/chat`, {
            message,
            conversation_id: conversationId,
            user_id: userId,
            context
        });

        res.json({
            success: true,
            ...response.data
        });
    } catch (error) {
        console.error('AI Chat Error:', error.message);
        res.status(500).json({
            success: false,
            message: 'Failed to get AI response',
            error: error.message
        });
    }
};

// Analyze symptoms
export const analyzeSymptoms = async (req, res) => {
    try {
        const { symptoms, userId, age, gender, medicalHistory } = req.body;

        const response = await axios.post(`${AI_SERVICE_URL}/api/symptoms/analyze`, {
            symptoms,
            user_id: userId,
            age,
            gender,
            medical_history: medicalHistory
        });

        res.json({
            success: true,
            ...response.data
        });
    } catch (error) {
        console.error('Symptom Analysis Error:', error.message);
        res.status(500).json({
            success: false,
            message: 'Failed to analyze symptoms',
            error: error.message
        });
    }
};

// Scan medical report
export const scanReport = async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({
                success: false,
                message: 'No file uploaded'
            });
        }

        const FormData = (await import('form-data')).default;
        const formData = new FormData();
        formData.append('file', req.file.buffer, {
            filename: req.file.originalname,
            contentType: req.file.mimetype
        });

        if (req.body.reportType) {
            formData.append('report_type', req.body.reportType);
        }
        if (req.body.additionalContext) {
            formData.append('additional_context', req.body.additionalContext);
        }

        const response = await axios.post(`${AI_SERVICE_URL}/api/report/scan`, formData, {
            headers: formData.getHeaders()
        });

        res.json({
            success: true,
            ...response.data
        });
    } catch (error) {
        console.error('Report Scan Error:', error.message);
        res.status(500).json({
            success: false,
            message: 'Failed to scan report',
            error: error.message
        });
    }
};

// Get doctor recommendations
export const getDoctorRecommendations = async (req, res) => {
    try {
        const { specialty, symptoms, urgency } = req.body;

        const response = await axios.post(`${AI_SERVICE_URL}/api/doctors/recommend`, {
            specialty,
            symptoms,
            urgency
        });

        res.json({
            success: true,
            ...response.data
        });
    } catch (error) {
        console.error('Doctor Recommendation Error:', error.message);
        res.status(500).json({
            success: false,
            message: 'Failed to get recommendations',
            error: error.message
        });
    }
};

// Web search for health information
export const searchHealth = async (req, res) => {
    try {
        const { query, maxResults } = req.body;

        const response = await axios.post(`${AI_SERVICE_URL}/api/search`, {
            query,
            max_results: maxResults || 5
        });

        res.json({
            success: true,
            ...response.data
        });
    } catch (error) {
        console.error('Health Search Error:', error.message);
        res.status(500).json({
            success: false,
            message: 'Failed to search',
            error: error.message
        });
    }
};

// Submit feedback for RLHF
export const submitFeedback = async (req, res) => {
    try {
        const { conversationId, messageId, rating, feedback, helpful, userId } = req.body;

        const response = await axios.post(`${AI_SERVICE_URL}/api/feedback`, {
            conversation_id: conversationId,
            message_id: messageId,
            rating,
            feedback,
            helpful,
            user_id: userId
        });

        res.json({
            success: true,
            ...response.data
        });
    } catch (error) {
        console.error('Feedback Error:', error.message);
        res.status(500).json({
            success: false,
            message: 'Failed to submit feedback',
            error: error.message
        });
    }
};

// Get AI service health status
export const getAIHealth = async (req, res) => {
    try {
        const response = await axios.get(`${AI_SERVICE_URL}/health`);
        res.json({
            success: true,
            ...response.data
        });
    } catch (error) {
        res.status(503).json({
            success: false,
            message: 'AI service unavailable',
            error: error.message
        });
    }
};
