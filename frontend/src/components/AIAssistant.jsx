import React, { useState, useRef, useEffect, useContext } from 'react';
import { useAI } from '../context/AIContext';
import { AppContext } from '../context/AppContext';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';

const AIAssistant = () => {
    const {
        isOpen,
        setIsOpen,
        messages,
        isLoading,
        sendMessage,
        scanReport,
        getDoctorRecommendations,
        clearConversation,
        addLocalMessage
    } = useAI();

    const { token } = useContext(AppContext);
    const navigate = useNavigate();

    const [input, setInput] = useState('');
    const [analysisResult, setAnalysisResult] = useState(null);

    const messagesEndRef = useRef(null);
    const fileInputRef = useRef(null);

    // Auto-scroll to bottom
    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages]);

    const handleSend = async () => {
        if (!input.trim() || isLoading) return;

        const message = input;
        setInput('');

        // If not logged in, show helpful response locally
        if (!token) {
            addLocalMessage('user', message);
            setTimeout(() => {
                addLocalMessage('assistant',
                    `I'd love to help you with "${message}"! 🏥\n\nTo get personalized health advice and AI-powered analysis:\n\n1. Please **login** or **create an account**\n2. Then I can analyze your symptoms\n3. And recommend the right doctor for you!\n\nClick the button below to login.`,
                    null,
                    true // showLoginButton
                );
            }, 500);
            return;
        }

        await sendMessage(message, token);
    };

    const handleKeyPress = (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSend();
        }
    };

    const handleFileUpload = async (e) => {
        const file = e.target.files[0];
        if (!file) return;

        if (!token) {
            toast.info('Please login to upload and analyze medical reports');
            return;
        }

        const result = await scanReport(file, token);
        if (result) {
            setAnalysisResult(result);
        }
    };

    const handleQuickSymptom = async (symptom) => {
        const message = `I'm experiencing ${symptom}`;
        setInput('');

        if (!token) {
            addLocalMessage('user', message);
            setTimeout(() => {
                const responses = {
                    'Headache': `For **headaches**, common causes include:\n• Tension or stress\n• Dehydration\n• Eye strain\n• Migraine\n\n**Recommended:** General Physician or Neurologist\n\n⚠️ Login to get personalized advice and book a doctor!`,
                    'Fever': `For **fever**, it could indicate:\n• Viral infection (cold, flu)\n• Bacterial infection\n• COVID-19\n\n**Immediate steps:**\n• Rest and stay hydrated\n• Take paracetamol if temp > 101°F\n\n**Recommended:** General Physician\n\n⚠️ Login to get personalized advice!`,
                    'Cough': `For **cough**, consider:\n• Is it dry or with phlegm?\n• How long has it lasted?\n\n**Common causes:**\n• Cold or flu\n• Allergies\n• Asthma\n\n**Recommended:** General Physician\n\n⚠️ Login for AI-powered analysis!`,
                    'Stomach pain': `For **stomach pain**, location matters:\n• Upper: Could be gastritis, acid reflux\n• Lower: Could be IBS, appendicitis\n\n**Recommended:** Gastroenterologist\n\n⚠️ Login to describe your symptoms in detail!`,
                    'Skin rash': `For **skin rash**, possible causes:\n• Allergic reaction\n• Eczema or psoriasis\n• Fungal infection\n• Contact dermatitis\n\n**Recommended:** Dermatologist\n\n⚠️ Login to upload a photo for analysis!`
                };
                addLocalMessage('assistant', responses[symptom] || `I can help with ${symptom}. Please login for detailed analysis!`, symptom === 'Skin rash' ? 'Dermatologist' : symptom === 'Stomach pain' ? 'Gastroenterologist' : symptom === 'Headache' ? 'Neurologist' : 'General physician');
            }, 500);
            return;
        }

        await sendMessage(message, token);
    };

    const handleFindDoctor = (specialty) => {
        const specialtyPath = specialty.toLowerCase().replace(/\s+/g, '-');
        navigate(`/doctors/${specialtyPath}`);
        setIsOpen(false);
    };

    const handleLogin = () => {
        navigate('/login');
        setIsOpen(false);
    };

    // Quick symptom buttons
    const quickSymptoms = ['Headache', 'Fever', 'Cough', 'Stomach pain', 'Skin rash'];

    return (
        <>
            {/* Floating Chat Button */}
            <button
                onClick={() => setIsOpen(!isOpen)}
                className="fixed bottom-6 right-6 w-14 h-14 bg-gradient-to-r from-primary to-blue-600 rounded-full shadow-lg flex items-center justify-center hover:scale-110 transition-transform z-50"
            >
                {isOpen ? (
                    <svg className="w-6 h-6 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                ) : (
                    <svg className="w-6 h-6 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                    </svg>
                )}
                <span className="absolute -top-1 -right-1 w-4 h-4 bg-green-500 rounded-full border-2 border-white animate-pulse"></span>
            </button>

            {/* Chat Window */}
            {isOpen && (
                <div className="fixed bottom-24 right-6 w-96 h-[550px] bg-slate-900/95 backdrop-blur-xl rounded-2xl shadow-2xl flex flex-col z-50 border border-slate-700/50 overflow-hidden">
                    {/* Header */}
                    <div className="bg-gradient-to-r from-primary/20 to-blue-600/20 p-4 border-b border-slate-700/50">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-3">
                                <div className="relative">
                                    <div className="w-10 h-10 bg-gradient-to-br from-primary to-blue-600 rounded-full flex items-center justify-center">
                                        <span className="text-white text-xl">AI</span>
                                    </div>
                                    <span className="absolute -bottom-1 -right-1 w-4 h-4 bg-green-500 rounded-full border-2 border-slate-900"></span>
                                </div>
                                <div>
                                    <h3 className="font-semibold text-white">AI Assistant</h3>
                                    <p className="text-xs text-slate-400">Always here to help</p>
                                </div>
                            </div>
                            <div className="flex gap-2">
                                <button
                                    onClick={clearConversation}
                                    className="p-2 hover:bg-slate-700 rounded-lg transition-colors"
                                    title="Clear chat"
                                >
                                    <svg className="w-5 h-5 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                    </svg>
                                </button>
                                <button
                                    onClick={() => setIsOpen(false)}
                                    className="p-2 hover:bg-slate-700 rounded-lg transition-colors"
                                >
                                    <svg className="w-5 h-5 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                    </svg>
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* Messages */}
                    <div className="flex-1 overflow-y-auto p-4 space-y-4">
                        {messages.map((msg, index) => (
                            <div
                                key={index}
                                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                            >
                                <div
                                    className={`max-w-[80%] p-3 rounded-2xl ${msg.role === 'user'
                                        ? 'bg-gradient-to-r from-primary to-blue-600 text-white rounded-br-none'
                                        : 'bg-slate-800 text-slate-200 rounded-bl-none'
                                        }`}
                                >
                                    {msg.role === 'assistant' && (
                                        <div className="flex items-center gap-2 mb-2">
                                            <div className="w-6 h-6 bg-gradient-to-br from-primary to-blue-600 rounded-full flex items-center justify-center">
                                                <span className="text-white text-xs">AI</span>
                                            </div>
                                        </div>
                                    )}
                                    <p className="text-sm whitespace-pre-wrap">{msg.content}</p>

                                    {/* Disease Prediction Card */}
                                    {msg.predicted_diseases && msg.predicted_diseases.length > 0 && (
                                        <div className="mt-3 bg-slate-900/50 p-3 rounded-xl border border-slate-700/50">
                                            <p className="text-xs text-slate-400 font-medium mb-1">Possible Conditions:</p>
                                            <div className="flex flex-wrap gap-2">
                                                {msg.predicted_diseases.map((disease, idx) => (
                                                    <span key={idx} className="text-xs bg-slate-800 text-slate-200 px-2 py-1 rounded-md border border-slate-700">
                                                        {disease}
                                                    </span>
                                                ))}
                                            </div>
                                        </div>
                                    )}

                                    {/* Urgency Alert */}
                                    {msg.urgency === 'high' && (
                                        <div className="mt-2 text-xs bg-red-500/20 text-red-200 px-3 py-2 rounded-lg border border-red-500/30 flex items-start gap-2">
                                            <span className="text-red-500 text-base">⚠️</span>
                                            <span>This sounds serious. Please see a doctor immediately.</span>
                                        </div>
                                    )}

                                    {/* Doctor Recommendation */}
                                    {msg.specialty && (
                                        <button
                                            onClick={() => handleFindDoctor(msg.specialty)}
                                            className="mt-2 w-full text-xs bg-gradient-to-r from-emerald-600 to-teal-600 text-white px-3 py-2 rounded-lg hover:from-emerald-500 hover:to-teal-500 transition-all shadow-lg shadow-emerald-900/20 flex items-center justify-center gap-2"
                                        >
                                            <span>📅 Book {msg.specialty}</span>
                                            <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14 5l7 7m0 0l-7 7m7-7H3" />
                                            </svg>
                                        </button>
                                    )}
                                    {msg.showLoginButton && !token && (
                                        <button
                                            onClick={handleLogin}
                                            className="mt-2 w-full text-xs bg-primary/30 text-white px-3 py-2 rounded-lg hover:bg-primary/50 transition-colors"
                                        >
                                            🔐 Login / Sign Up
                                        </button>
                                    )}
                                </div>
                            </div>
                        ))}

                        {isLoading && (
                            <div className="flex justify-start">
                                <div className="bg-slate-800 p-3 rounded-2xl rounded-bl-none">
                                    <div className="flex gap-1">
                                        <span className="w-2 h-2 bg-slate-500 rounded-full animate-bounce"></span>
                                        <span className="w-2 h-2 bg-slate-500 rounded-full animate-bounce" style={{ animationDelay: '0.1s' }}></span>
                                        <span className="w-2 h-2 bg-slate-500 rounded-full animate-bounce" style={{ animationDelay: '0.2s' }}></span>
                                    </div>
                                </div>
                            </div>
                        )}

                        {analysisResult && (
                            <div className="bg-slate-800 rounded-xl p-4 space-y-3">
                                <h4 className="font-semibold text-white">📋 Report Analysis</h4>
                                <p className="text-sm text-slate-300">{analysisResult.summary}</p>
                                {analysisResult.recommended_specialty && (
                                    <button
                                        onClick={() => handleFindDoctor(analysisResult.recommended_specialty)}
                                        className="w-full bg-primary/20 text-primary py-2 rounded-lg hover:bg-primary/30 transition-colors"
                                    >
                                        Find {analysisResult.recommended_specialty}
                                    </button>
                                )}
                                <button
                                    onClick={() => setAnalysisResult(null)}
                                    className="text-xs text-slate-500 hover:text-slate-400"
                                >
                                    Dismiss
                                </button>
                            </div>
                        )}

                        <div ref={messagesEndRef} />
                    </div>

                    {/* Quick Symptoms */}
                    {messages.length <= 2 && (
                        <div className="px-4 pb-2">
                            <p className="text-xs text-slate-500 mb-2">Quick symptoms:</p>
                            <div className="flex flex-wrap gap-2">
                                {quickSymptoms.map((symptom) => (
                                    <button
                                        key={symptom}
                                        onClick={() => handleQuickSymptom(symptom)}
                                        className="text-xs bg-slate-800 text-slate-300 px-3 py-1 rounded-full hover:bg-slate-700 transition-colors"
                                    >
                                        {symptom}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Input Area */}
                    <div className="p-4 border-t border-slate-700/50">
                        <div className="flex items-center gap-2 bg-slate-800 rounded-full px-4 py-2">
                            <button
                                onClick={() => fileInputRef.current?.click()}
                                className="p-2 hover:bg-slate-700 rounded-full transition-colors"
                                title="Upload medical report"
                            >
                                <svg className="w-5 h-5 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" />
                                </svg>
                            </button>
                            <input
                                ref={fileInputRef}
                                type="file"
                                className="hidden"
                                accept=".pdf,.jpg,.jpeg,.png,.webp"
                                onChange={handleFileUpload}
                            />

                            <input
                                type="text"
                                value={input}
                                onChange={(e) => setInput(e.target.value)}
                                onKeyDown={handleKeyPress}
                                placeholder="Ask anything..."
                                className="flex-1 bg-transparent text-white placeholder-slate-500 outline-none text-sm"
                                disabled={isLoading}
                            />

                            <button
                                onClick={handleSend}
                                disabled={!input.trim() || isLoading}
                                type="button"
                                className={`p-2 rounded-full transition-colors ${input.trim() && !isLoading
                                    ? 'bg-gradient-to-r from-primary to-blue-600 text-white hover:opacity-90'
                                    : 'bg-slate-700 text-slate-500'
                                    }`}
                            >
                                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
                                </svg>
                            </button>
                        </div>
                        <p className="text-[10px] text-slate-600 text-center mt-2">
                            AI can make mistakes. Always consult a doctor.
                        </p>
                    </div>
                </div>
            )}
        </>
    );
};

export default AIAssistant;
