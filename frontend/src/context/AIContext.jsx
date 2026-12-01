import React, { createContext, useState, useContext, useEffect, useCallback } from 'react';
import axios from 'axios';

const AIContext = createContext();

export const useAI = () => {
    const context = useContext(AIContext);
    if (!context) {
        throw new Error('useAI must be used within an AIProvider');
    }
    return context;
};

export const AIProvider = ({ children }) => {
    const [isOpen, setIsOpen] = useState(false);
    const [messages, setMessages] = useState([]);
    const [isLoading, setIsLoading] = useState(false);
    const [conversationId, setConversationId] = useState(null);
    const [error, setError] = useState(null);

    const backendUrl = import.meta.env.VITE_BACKEND_URL || 'http://localhost:4000';

    // Initialize with welcome message
    useEffect(() => {
        if (messages.length === 0) {
            setMessages([{
                role: 'assistant',
                content: "Hello! I'm your AI Health Assistant. I can help you with:\n\n• Understanding your symptoms\n• Finding the right specialist\n• Analyzing medical reports\n• General health questions\n\nHow can I help you today?",
                timestamp: new Date().toISOString()
            }]);
        }
    }, []);

    // Add a local message (for non-authenticated users)
    const addLocalMessage = useCallback((role, content, specialty = null, showLoginButton = false) => {
        const newMessage = {
            role,
            content,
            timestamp: new Date().toISOString(),
            specialty,
            showLoginButton
        };
        setMessages(prev => [...prev, newMessage]);
    }, []);

    // Send message to AI
    const sendMessage = useCallback(async (message, token) => {
        if (!message.trim()) return;

        setIsLoading(true);
        setError(null);

        // Add user message
        const userMessage = {
            role: 'user',
            content: message,
            timestamp: new Date().toISOString()
        };
        setMessages(prev => [...prev, userMessage]);

        try {
            const response = await axios.post(
                `${backendUrl}/api/ai/chat`,
                {
                    message,
                    conversationId
                },
                {
                    headers: { token }
                }
            );

            if (response.data.success) {
                const assistantMessage = {
                    role: 'assistant',
                    content: response.data.response,
                    timestamp: new Date().toISOString(),
                    specialty: response.data.recommended_specialty,
                    predicted_diseases: response.data.predicted_diseases,
                    urgency: response.data.urgency,
                    sources: response.data.sources
                };
                setMessages(prev => [...prev, assistantMessage]);
                setConversationId(response.data.conversation_id);
            } else {
                throw new Error(response.data.message);
            }
        } catch (err) {
            console.error('AI Chat Error:', err);
            // Fallback response when AI service is unavailable
            const fallbackMessage = {
                role: 'assistant',
                content: `I apologize, but I'm having trouble connecting to my AI brain right now. 🤖\n\nIn the meantime, based on your message about "${message.slice(0, 50)}...", I suggest:\n\n• Book an appointment with a General Physician\n• They can properly evaluate your condition\n\nOur doctors are available to help you!`,
                timestamp: new Date().toISOString(),
                specialty: 'General physician'
            };
            setMessages(prev => [...prev, fallbackMessage]);
        } finally {
            setIsLoading(false);
        }
    }, [backendUrl, conversationId]);

    // Analyze symptoms
    const analyzeSymptoms = useCallback(async (symptoms, token, userInfo = {}) => {
        setIsLoading(true);
        setError(null);

        try {
            const response = await axios.post(
                `${backendUrl}/api/ai/symptoms`,
                {
                    symptoms,
                    ...userInfo
                },
                {
                    headers: { token }
                }
            );

            if (response.data.success) {
                return response.data;
            }
            throw new Error(response.data.message);
        } catch (err) {
            setError('Failed to analyze symptoms.');
            console.error('Symptom Analysis Error:', err);
            return null;
        } finally {
            setIsLoading(false);
        }
    }, [backendUrl]);

    // Scan medical report
    const scanReport = useCallback(async (file, token, reportType = null) => {
        setIsLoading(true);
        setError(null);

        const formData = new FormData();
        formData.append('file', file);
        if (reportType) formData.append('reportType', reportType);

        try {
            const response = await axios.post(
                `${backendUrl}/api/ai/scan-report`,
                formData,
                {
                    headers: {
                        token,
                        'Content-Type': 'multipart/form-data'
                    }
                }
            );

            if (response.data.success) {
                return response.data;
            }
            throw new Error(response.data.message);
        } catch (err) {
            setError('Failed to scan report.');
            console.error('Report Scan Error:', err);
            return null;
        } finally {
            setIsLoading(false);
        }
    }, [backendUrl]);

    // Get doctor recommendations
    const getDoctorRecommendations = useCallback(async (specialty, token, symptoms = []) => {
        try {
            const response = await axios.post(
                `${backendUrl}/api/ai/recommendations`,
                { specialty, symptoms },
                { headers: { token } }
            );

            if (response.data.success) {
                return response.data.doctors;
            }
            return [];
        } catch (err) {
            console.error('Doctor Recommendation Error:', err);
            return [];
        }
    }, [backendUrl]);

    // Submit feedback
    const submitFeedback = useCallback(async (messageIndex, rating, helpful, token, feedbackText = '') => {
        try {
            await axios.post(
                `${backendUrl}/api/ai/feedback`,
                {
                    conversationId,
                    messageId: `msg_${messageIndex}`,
                    rating,
                    helpful,
                    feedback: feedbackText
                },
                { headers: { token } }
            );
            return true;
        } catch (err) {
            console.error('Feedback Error:', err);
            return false;
        }
    }, [backendUrl, conversationId]);

    // Clear conversation
    const clearConversation = useCallback(() => {
        setMessages([{
            role: 'assistant',
            content: "Hello! I'm your AI Health Assistant. How can I help you today?",
            timestamp: new Date().toISOString()
        }]);
        setConversationId(null);
        setError(null);
    }, []);

    const value = {
        isOpen,
        setIsOpen,
        messages,
        isLoading,
        error,
        conversationId,
        sendMessage,
        addLocalMessage,
        analyzeSymptoms,
        scanReport,
        getDoctorRecommendations,
        submitFeedback,
        clearConversation
    };

    return (
        <AIContext.Provider value={value}>
            {children}
        </AIContext.Provider>
    );
};

export default AIContext;
