import React, { createContext, useState, useContext, useEffect, useCallback, useRef } from 'react';
import axios from 'axios';

const AIContext = createContext();

export const useAI = () => {
    const context = useContext(AIContext);
    if (!context) {
        throw new Error('useAI must be used within an AIProvider');
    }
    return context;
};

const WELCOME_MSG = {
    role: 'assistant',
    content:
        "Hello! I'm your Local AI Health Assistant. I can help you with:\n\n• Understanding general symptoms and warning signs\n• Finding verified clinic specialists\n• Reviewing uploaded lab reports and medical images\n• Preparing questions for your doctor\n\nHow can I help you today?",
    timestamp: new Date().toISOString()
};

export const AIProvider = ({ children }) => {
    const [isOpen, setIsOpen] = useState(false);
    const [messages, setMessages] = useState([]);
    const [isLoading, setIsLoading] = useState(false);
    const [isStreaming, setIsStreaming] = useState(false);
    const [conversationId, setConversationId] = useState(null);
    const [conversations, setConversations] = useState([]);
    const [conversationsPagination, setConversationsPagination] = useState({ page: 1, pages: 1, total: 0 });
    const [error, setError] = useState(null);
    const streamAbortRef = useRef(null);

    const backendUrl = import.meta.env.VITE_BACKEND_URL || 'http://localhost:4000';

    useEffect(() => {
        if (messages.length === 0) {
            setMessages([{ ...WELCOME_MSG, timestamp: new Date().toISOString() }]);
        }
    }, [messages.length]);

    const addLocalMessage = useCallback((role, content, specialty = null, showLoginButton = false) => {
        setMessages((prev) => [
            ...prev,
            {
                role,
                content,
                timestamp: new Date().toISOString(),
                specialty,
                showLoginButton
            }
        ]);
    }, []);

    const loadConversations = useCallback(
        async (token, page = 1, status = 'active') => {
            if (!token) return [];
            try {
                const { data } = await axios.get(`${backendUrl}/api/ai/conversations`, {
                    params: { page, limit: 15, status },
                    headers: { token }
                });
                if (data.success) {
                    setConversations(data.conversations || []);
                    setConversationsPagination(data.pagination || { page: 1, pages: 1, total: 0 });
                    return data.conversations || [];
                }
            } catch (err) {
                console.error('Load conversations error:', err);
            }
            return [];
        },
        [backendUrl]
    );

    const loadConversation = useCallback(
        async (convId, token) => {
            if (!token || !convId) return null;
            setIsLoading(true);
            setError(null);
            try {
                const { data } = await axios.get(`${backendUrl}/api/ai/conversations/${convId}`, {
                    headers: { token }
                });
                if (data.success && data.conversation) {
                    const loadedMsgs = (data.conversation.messages || []).map((m) => ({
                        role: m.role,
                        content: m.content,
                        timestamp: m.timestamp,
                        specialty: m.metadata?.specialty || null,
                        predicted_diseases: m.metadata?.predictedDiseases || [],
                        urgency: m.metadata?.urgency || null,
                        sources: m.metadata?.sources || [],
                        safety_flags: m.metadata?.safetyFlags || []
                    }));
                    setMessages(loadedMsgs.length ? loadedMsgs : [WELCOME_MSG]);
                    setConversationId(data.conversation._id);
                    return data.conversation;
                }
            } catch (err) {
                setError(err.response?.data?.message || 'Failed to load conversation');
            } finally {
                setIsLoading(false);
            }
            return null;
        },
        [backendUrl]
    );

    const archiveConversation = useCallback(
        async (convId, status, token) => {
            if (!token || !convId) return false;
            try {
                const { data } = await axios.patch(
                    `${backendUrl}/api/ai/conversations/${convId}`,
                    { status },
                    { headers: { token } }
                );
                if (data.success) {
                    await loadConversations(token);
                    return true;
                }
            } catch (err) {
                console.error('Archive conversation error:', err);
            }
            return false;
        },
        [backendUrl, loadConversations]
    );

    const deleteConversation = useCallback(
        async (convId, token) => {
            if (!token || !convId) return false;
            try {
                const { data } = await axios.delete(`${backendUrl}/api/ai/conversations/${convId}`, {
                    headers: { token }
                });
                if (data.success) {
                    if (conversationId === convId) {
                        setConversationId(null);
                        setMessages([{ ...WELCOME_MSG, timestamp: new Date().toISOString() }]);
                    }
                    await loadConversations(token);
                    return true;
                }
            } catch (err) {
                console.error('Delete conversation error:', err);
            }
            return false;
        },
        [backendUrl, conversationId, loadConversations]
    );

    const stopStreaming = useCallback(() => {
        if (streamAbortRef.current) {
            streamAbortRef.current.abort();
            streamAbortRef.current = null;
        }
        setIsStreaming(false);
        setIsLoading(false);
    }, []);

    // Standard non-stream chat (preserved for fallback and direct tests)
    const sendMessage = useCallback(
        async (message, token, context = undefined) => {
            if (!message.trim()) return;

            setIsLoading(true);
            setError(null);

            const userMessage = {
                role: 'user',
                content: message,
                timestamp: new Date().toISOString()
            };
            setMessages((prev) => [...prev, userMessage]);

            try {
                const response = await axios.post(
                    `${backendUrl}/api/ai/chat`,
                    { message, conversationId, context },
                    { headers: { token } }
                );

                if (response.data.success) {
                    const assistantMessage = {
                        role: 'assistant',
                        content: response.data.response,
                        timestamp: new Date().toISOString(),
                        specialty: response.data.recommended_specialty,
                        predicted_diseases: response.data.predicted_diseases,
                        urgency: response.data.urgency,
                        sources: response.data.sources,
                        safety_flags: response.data.safety_flags,
                        disclaimer: response.data.disclaimer
                    };
                    setMessages((prev) => [...prev, assistantMessage]);
                    setConversationId(response.data.conversation_id);
                } else {
                    throw new Error(response.data.message);
                }
            } catch (err) {
                console.error('AI Chat Error:', err);
                const isConsentError = err.response?.status === 403 && err.response?.data?.code === 'CONSENT_REQUIRED';
                const isBusy = err.response?.status === 503 || err.response?.data?.retryable;
                setMessages((prev) => [
                    ...prev,
                    {
                        role: 'assistant',
                        content: isConsentError
                            ? 'Consent is required before using AI Health Chat. Please grant "AI Health Assistant Conversation Storage" in **Privacy & Consents**.'
                            : isBusy
                              ? 'Local AI inference runtime is currently busy or temporarily unavailable. You can still browse doctors and book appointments directly.'
                              : 'Unable to reach AI assistant right now. Please consult a General physician or retry shortly.',
                        timestamp: new Date().toISOString(),
                        specialty: isConsentError ? null : 'General physician'
                    }
                ]);
            } finally {
                setIsLoading(false);
            }
        },
        [backendUrl, conversationId]
    );

    // Progressive Server-Sent Events streaming chat with cancellation support
    const sendMessageStream = useCallback(
        async (message, token, context = undefined) => {
            if (!message.trim()) return;
            setIsLoading(true);
            setIsStreaming(true);
            setError(null);

            const userMsg = { role: 'user', content: message, timestamp: new Date().toISOString() };
            const placeholderAssistant = {
                role: 'assistant',
                content: '',
                timestamp: new Date().toISOString(),
                streaming: true
            };
            setMessages((prev) => [...prev, userMsg, placeholderAssistant]);

            const controller = new AbortController();
            streamAbortRef.current = controller;

            try {
                const resp = await fetch(`${backendUrl}/api/ai/chat/stream`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        token
                    },
                    body: JSON.stringify({ message, conversationId, context }),
                    signal: controller.signal
                });

                if (!resp.ok) {
                    const errJson = await resp.json().catch(() => ({}));
                    const isConsent = resp.status === 403 && errJson?.code === 'CONSENT_REQUIRED';
                    throw new Error(
                        isConsent
                            ? 'CONSENT_REQUIRED'
                            : errJson?.message || `HTTP ${resp.status}`
                    );
                }

                const reader = resp.body?.getReader();
                if (!reader) {
                    throw new Error('Streaming body unavailable');
                }

                const decoder = new TextDecoder();
                let buffer = '';

                while (true) {
                    const { value, done } = await reader.read();
                    if (done) break;
                    buffer += decoder.decode(value, { stream: true });
                    const frames = buffer.split('\n\n');
                    buffer = frames.pop() || '';

                    for (const frame of frames) {
                        const dataLine = frame
                            .split('\n')
                            .find((l) => l.startsWith('data:'));
                        if (!dataLine) continue;
                        let evt = null;
                        try {
                            evt = JSON.parse(dataLine.slice(5).trim());
                        } catch {
                            continue;
                        }

                        if (evt.conversation_id) {
                            setConversationId(evt.conversation_id);
                        }

                        if (evt.type === 'delta' && evt.text) {
                            setMessages((prev) => {
                                const next = [...prev];
                                const lastIdx = next.length - 1;
                                if (lastIdx >= 0 && next[lastIdx].role === 'assistant') {
                                    next[lastIdx] = {
                                        ...next[lastIdx],
                                        content: (next[lastIdx].content || '') + evt.text
                                    };
                                }
                                return next;
                            });
                        } else if (evt.type === 'meta' || evt.type === 'done') {
                            setMessages((prev) => {
                                const next = [...prev];
                                const lastIdx = next.length - 1;
                                if (lastIdx >= 0 && next[lastIdx].role === 'assistant') {
                                    next[lastIdx] = {
                                        ...next[lastIdx],
                                        ...(evt.response ? { content: evt.response } : {}),
                                        specialty: evt.recommended_specialty || next[lastIdx].specialty,
                                        predicted_diseases: evt.predicted_diseases || next[lastIdx].predicted_diseases,
                                        urgency: evt.urgency || next[lastIdx].urgency,
                                        sources: evt.sources || next[lastIdx].sources,
                                        safety_flags: evt.safety_flags || next[lastIdx].safety_flags,
                                        disclaimer: evt.disclaimer || next[lastIdx].disclaimer,
                                        streaming: evt.type !== 'done'
                                    };
                                }
                                return next;
                            });
                        } else if (evt.type === 'error') {
                            setError(evt.message || 'Stream interrupted');
                        }
                    }
                }
            } catch (err) {
                if (err.name === 'AbortError') {
                    setMessages((prev) => {
                        const next = [...prev];
                        const lastIdx = next.length - 1;
                        if (lastIdx >= 0 && next[lastIdx].role === 'assistant') {
                            next[lastIdx] = {
                                ...next[lastIdx],
                                content: (next[lastIdx].content || '') + '\n\n[Generation stopped by user]',
                                streaming: false
                            };
                        }
                        return next;
                    });
                } else {
                    const isConsent = err.message === 'CONSENT_REQUIRED';
                    setMessages((prev) => {
                        const next = [...prev];
                        const lastIdx = next.length - 1;
                        if (lastIdx >= 0 && next[lastIdx].role === 'assistant') {
                            next[lastIdx] = {
                                role: 'assistant',
                                content: isConsent
                                    ? 'Consent is required before using AI Health Chat. Please grant "AI Health Assistant Conversation Storage" in **Privacy & Consents**.'
                                    : 'Local AI streaming runtime is unavailable or timed out. Core booking workflows remain operational, or click a verified specialty to browse doctors.',
                                timestamp: new Date().toISOString(),
                                specialty: isConsent ? null : 'General physician',
                                streaming: false
                            };
                        }
                        return next;
                    });
                }
            } finally {
                streamAbortRef.current = null;
                setIsStreaming(false);
                setIsLoading(false);
            }
        },
        [backendUrl, conversationId]
    );

    const analyzeSymptoms = useCallback(
        async (symptoms, token, userInfo = {}) => {
            setIsLoading(true);
            setError(null);
            try {
                const response = await axios.post(
                    `${backendUrl}/api/ai/symptoms`,
                    { symptoms, ...userInfo },
                    { headers: { token } }
                );
                if (response.data.success) return response.data;
                throw new Error(response.data.message);
            } catch (err) {
                setError(err.response?.data?.message || 'Failed to analyze symptoms.');
                return null;
            } finally {
                setIsLoading(false);
            }
        },
        [backendUrl]
    );

    const scanReport = useCallback(
        async (file, token, reportType = null, additionalContext = '') => {
            setIsLoading(true);
            setError(null);
            const formData = new FormData();
            formData.append('file', file);
            if (reportType) formData.append('reportType', reportType);
            if (additionalContext) formData.append('additionalContext', additionalContext);

            try {
                const response = await axios.post(`${backendUrl}/api/ai/scan-report`, formData, {
                    headers: { token, 'Content-Type': 'multipart/form-data' }
                });
                if (response.data.success) return response.data;
                throw new Error(response.data.message);
            } catch (err) {
                setError(err.response?.data?.message || 'Failed to scan report.');
                return null;
            } finally {
                setIsLoading(false);
            }
        },
        [backendUrl]
    );

    const analyzeMedicalImage = useCallback(
        async (file, token, question = '', reportType = 'general') => {
            setIsLoading(true);
            setError(null);
            const formData = new FormData();
            formData.append('file', file);
            if (question) formData.append('question', question);
            if (reportType) formData.append('reportType', reportType);

            try {
                const response = await axios.post(`${backendUrl}/api/ai/analyze-image`, formData, {
                    headers: { token, 'Content-Type': 'multipart/form-data' }
                });
                if (response.data.success) return response.data;
                throw new Error(response.data.message);
            } catch (err) {
                setError(err.response?.data?.message || 'Failed to analyze image.');
                return null;
            } finally {
                setIsLoading(false);
            }
        },
        [backendUrl]
    );

    const getDoctorRecommendations = useCallback(
        async (specialty, token, symptoms = [], filters = {}) => {
            try {
                const response = await axios.post(
                    `${backendUrl}/api/ai/recommendations`,
                    { specialty, symptoms, ...filters },
                    { headers: { token } }
                );
                if (response.data.success) return response.data.doctors || [];
                return [];
            } catch (err) {
                console.error('Doctor Recommendation Error:', err);
                return [];
            }
        },
        [backendUrl]
    );

    const submitFeedback = useCallback(
        async (messageIndex, rating, helpful, token, feedbackText = '', categories = []) => {
            if (!conversationId || !token) return false;
            try {
                const { data } = await axios.post(
                    `${backendUrl}/api/ai/feedback`,
                    {
                        conversationId,
                        messageId: `msg_${messageIndex}`,
                        rating,
                        helpful,
                        feedback: feedbackText,
                        categories
                    },
                    { headers: { token } }
                );
                return Boolean(data?.success);
            } catch (err) {
                console.error('Feedback Error:', err);
                return false;
            }
        },
        [backendUrl, conversationId]
    );

    const clearConversation = useCallback(() => {
        stopStreaming();
        setMessages([{ ...WELCOME_MSG, timestamp: new Date().toISOString() }]);
        setConversationId(null);
        setError(null);
    }, [stopStreaming]);

    const value = {
        isOpen,
        setIsOpen,
        messages,
        isLoading,
        isStreaming,
        error,
        conversationId,
        conversations,
        conversationsPagination,
        sendMessage,
        sendMessageStream,
        stopStreaming,
        addLocalMessage,
        loadConversations,
        loadConversation,
        archiveConversation,
        deleteConversation,
        analyzeSymptoms,
        scanReport,
        analyzeMedicalImage,
        getDoctorRecommendations,
        submitFeedback,
        clearConversation
    };

    return <AIContext.Provider value={value}>{children}</AIContext.Provider>;
};

export default AIContext;
