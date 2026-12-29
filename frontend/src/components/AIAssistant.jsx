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
        isStreaming,
        error,
        conversationId,
        conversations,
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
    } = useAI();

    const { token, currencySymbol } = useContext(AppContext);
    const navigate = useNavigate();

    const [activeTab, setActiveTab] = useState('chat'); // 'chat' | 'history' | 'symptoms' | 'media'
    const [historyFilter, setHistoryFilter] = useState('active');
    const [input, setInput] = useState('');
    const [feedbackSubmitted, setFeedbackSubmitted] = useState({});

    // Symptom Triage state
    const [symptomName, setSymptomName] = useState('');
    const [symptomSeverity, setSymptomSeverity] = useState(5);
    const [symptomDuration, setSymptomDuration] = useState('2 days');
    const [symptomList, setSymptomList] = useState([]);
    const [symptomResult, setSymptomResult] = useState(null);
    const [recommendedDoctors, setRecommendedDoctors] = useState([]);

    // Report / Multimodal Image state
    const [selectedFile, setSelectedFile] = useState(null);
    const [imagePreviewUrl, setImagePreviewUrl] = useState('');
    const [mediaQuestion, setMediaQuestion] = useState('');
    const [analysisResult, setAnalysisResult] = useState(null);

    const messagesEndRef = useRef(null);
    const fileInputRef = useRef(null);

    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages, activeTab]);

    useEffect(() => {
        if (isOpen && token && activeTab === 'history') {
            loadConversations(token, 1, historyFilter);
        }
    }, [isOpen, token, activeTab, historyFilter, loadConversations]);

    useEffect(() => {
        return () => {
            if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl);
        };
    }, [imagePreviewUrl]);

    const handleSend = async () => {
        if (!input.trim() || isLoading) return;
        const userMessage = input;
        setInput('');

        if (!token) {
            addLocalMessage('user', userMessage);
            setTimeout(() => {
                addLocalMessage(
                    'assistant',
                    'Please sign in so we can securely check your AI consent preferences, store your conversation privately, and provide grounded health guidance.',
                    null,
                    true
                );
            }, 300);
            return;
        }

        await sendMessageStream(userMessage, token);
    };

    const handleKeyPress = (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSend();
        }
    };

    const handleFileSelect = (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl);
        setSelectedFile(file);
        if (file.type.startsWith('image/')) {
            setImagePreviewUrl(URL.createObjectURL(file));
        } else {
            setImagePreviewUrl('');
        }
        setActiveTab('media');
    };

    const handleRunMediaAnalysis = async () => {
        if (!selectedFile) return;
        if (!token) {
            toast.info('Please log in to analyze reports or medical images.');
            navigate('/login');
            setIsOpen(false);
            return;
        }

        if (selectedFile.type === 'application/pdf') {
            const res = await scanReport(selectedFile, token, 'lab_report', mediaQuestion.trim());
            if (res) {
                setAnalysisResult({ kind: 'pdf', ...res });
                const docs = await getDoctorRecommendations(res.recommended_specialty || 'General physician', token);
                setRecommendedDoctors(docs);
            }
        } else {
            const res = await analyzeMedicalImage(selectedFile, token, mediaQuestion.trim(), 'medical_image');
            if (res) {
                setAnalysisResult({
                    kind: 'image',
                    summary: res.safe_summary || res.vision_analysis?.response || 'Analysis completed.',
                    findings: res.structured_extraction?.findings || [],
                    abnormalities: res.structured_extraction?.abnormalities || [],
                    recommended_specialty: res.recommended_specialty,
                    ocr_engine: res.ocr?.engine,
                    ocr_confidence: res.ocr?.confidence,
                    low_confidence: res.ocr?.low_confidence,
                    disclaimer: res.disclaimer,
                    documentId: res.documentId
                });
                const docs = await getDoctorRecommendations(res.recommended_specialty || 'General physician', token);
                setRecommendedDoctors(docs);
            }
        }
    };

    const handleAddSymptom = () => {
        if (!symptomName.trim()) return;
        setSymptomList((prev) => [
            ...prev,
            { name: symptomName.trim(), severity: Number(symptomSeverity) || 5, duration: symptomDuration.trim() || 'unspecified' }
        ]);
        setSymptomName('');
    };

    const handleRunSymptomAnalysis = async () => {
        if (!token) {
            toast.info('Please log in to run symptom analysis.');
            navigate('/login');
            setIsOpen(false);
            return;
        }
        const payload =
            symptomList.length > 0
                ? symptomList
                : symptomName.trim()
                  ? [{ name: symptomName.trim(), severity: Number(symptomSeverity) || 5, duration: symptomDuration }]
                  : [];
        if (payload.length === 0) return;

        const res = await analyzeSymptoms(payload, token);
        if (res) {
            setSymptomResult(res);
            const docs = await getDoctorRecommendations(
                res.recommended_specialty || 'General physician',
                token,
                payload.map((s) => s.name)
            );
            setRecommendedDoctors(docs);
        }
    };

    const handleFeedback = async (msgIndex, kind) => {
        if (!token || !conversationId) {
            toast.info('Send a message while logged in before submitting feedback.');
            return;
        }
        const map = {
            helpful: { rating: 5, helpful: true, categories: ['helpful'] },
            not_helpful: { rating: 2, helpful: false, categories: ['confusing'] },
            inaccurate: { rating: 1, helpful: false, categories: ['inaccurate'] },
            missing_info: { rating: 2, helpful: false, categories: ['missing_info'] },
            unsafe: { rating: 1, helpful: false, categories: ['unsafe'] }
        };
        const cfg = map[kind];
        const ok = await submitFeedback(msgIndex, cfg.rating, cfg.helpful, token, kind, cfg.categories);
        if (ok) {
            setFeedbackSubmitted((prev) => ({ ...prev, [msgIndex]: kind }));
            toast.success('Feedback recorded for quality monitoring.');
        }
    };

    const handleFindDoctor = (specialty) => {
        const specialtyPath = String(specialty || 'General physician').toLowerCase().replace(/\s+/g, '-');
        navigate(`/doctors/${specialtyPath}`);
        setIsOpen(false);
    };

    const quickSymptoms = ['Headache', 'Fever', 'Cough', 'Stomach pain', 'Skin rash'];

    return (
        <>
            {/* Floating Chat Button */}
            <button
                onClick={() => setIsOpen(!isOpen)}
                aria-label='Toggle AI Health Assistant'
                className='fixed bottom-6 right-6 w-14 h-14 bg-gradient-to-r from-primary to-blue-600 rounded-full shadow-lg flex items-center justify-center hover:scale-110 transition-transform z-50'
            >
                {isOpen ? (
                    <svg className='w-6 h-6 text-white' fill='none' viewBox='0 0 24 24' stroke='currentColor'>
                        <path strokeLinecap='round' strokeLinejoin='round' strokeWidth={2} d='M6 18L18 6M6 6l12 12' />
                    </svg>
                ) : (
                    <svg className='w-6 h-6 text-white' fill='none' viewBox='0 0 24 24' stroke='currentColor'>
                        <path
                            strokeLinecap='round'
                            strokeLinejoin='round'
                            strokeWidth={2}
                            d='M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z'
                        />
                    </svg>
                )}
                <span className='absolute -top-1 -right-1 w-4 h-4 bg-green-500 rounded-full border-2 border-white animate-pulse'></span>
            </button>

            {isOpen && (
                <div className='fixed bottom-24 right-6 w-[92vw] sm:w-[420px] h-[640px] bg-slate-900 rounded-2xl shadow-2xl border border-slate-700/50 flex flex-col overflow-hidden z-50'>
                    {/* Header */}
                    <div className='bg-gradient-to-r from-primary to-blue-600 px-4 py-3 text-white flex items-center justify-between'>
                        <div className='flex items-center gap-2.5'>
                            <div className='w-9 h-9 bg-white/20 rounded-full flex items-center justify-center text-sm font-semibold'>
                                AI
                            </div>
                            <div>
                                <h3 className='font-semibold text-sm'>AI Health Assistant</h3>
                                <p className='text-[11px] text-white/80'>Local Private Runtime</p>
                            </div>
                        </div>
                        <button
                            onClick={clearConversation}
                            className='px-2 py-1 text-xs bg-white/15 hover:bg-white/25 rounded transition-colors'
                            title='Start new conversation'
                        >
                            New Chat
                        </button>
                    </div>

                    {/* Navigation Tabs */}
                    <div className='grid grid-cols-4 bg-slate-800 border-b border-slate-700 text-xs text-slate-300'>
                        {[
                            { id: 'chat', label: 'Chat' },
                            { id: 'history', label: 'History' },
                            { id: 'symptoms', label: 'Symptoms' },
                            { id: 'media', label: 'Reports/Img' }
                        ].map((tab) => (
                            <button
                                key={tab.id}
                                type='button'
                                onClick={() => setActiveTab(tab.id)}
                                className={`py-2 font-medium transition-colors ${
                                    activeTab === tab.id ? 'bg-slate-900 text-white border-b-2 border-primary' : 'hover:bg-slate-700/50'
                                }`}
                            >
                                {tab.label}
                            </button>
                        ))}
                    </div>

                    {error && (
                        <div className='bg-amber-900/50 text-amber-200 text-xs px-3 py-1.5 border-b border-amber-700/50'>
                            {error}
                        </div>
                    )}

                    {/* TAB 1: CHAT */}
                    {activeTab === 'chat' && (
                        <>
                            <div className='flex-1 overflow-y-auto p-4 space-y-4'>
                                {messages.map((msg, index) => (
                                    <div key={index} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                                        <div
                                            className={`max-w-[85%] p-3 rounded-2xl ${
                                                msg.role === 'user'
                                                    ? 'bg-gradient-to-r from-primary to-blue-600 text-white rounded-br-none'
                                                    : 'bg-slate-800 text-slate-200 rounded-bl-none'
                                            }`}
                                        >
                                            <p className='text-sm whitespace-pre-wrap'>
                                                {msg.content || (msg.streaming ? 'Thinking locally...' : '')}
                                            </p>

                                            {msg.predicted_diseases && msg.predicted_diseases.length > 0 && (
                                                <div className='mt-2 bg-slate-900/60 p-2 rounded-lg border border-slate-700/50'>
                                                    <p className='text-[11px] text-slate-400 mb-1'>Areas to discuss with doctor:</p>
                                                    <div className='flex flex-wrap gap-1.5'>
                                                        {msg.predicted_diseases.map((d, idx) => (
                                                            <span key={idx} className='text-[11px] bg-slate-800 px-2 py-0.5 rounded border border-slate-700'>
                                                                {d}
                                                            </span>
                                                        ))}
                                                    </div>
                                                </div>
                                            )}

                                            {msg.sources && msg.sources.length > 0 && (
                                                <div className='mt-2 pt-2 border-t border-slate-700/60'>
                                                    <p className='text-[11px] text-slate-400 mb-1'>Sources:</p>
                                                    <div className='flex flex-wrap gap-1'>
                                                        {msg.sources.slice(0, 3).map((src, sIdx) => (
                                                            <span key={sIdx} className='text-[10px] bg-slate-900 text-slate-300 px-2 py-0.5 rounded border border-slate-700'>
                                                                {src}
                                                            </span>
                                                        ))}
                                                    </div>
                                                </div>
                                            )}

                                            {(msg.urgency === 'high' || msg.urgency === 'emergency') && (
                                                <div className='mt-2 text-xs bg-red-500/20 text-red-200 px-2.5 py-1.5 rounded-lg border border-red-500/30'>
                                                    {msg.urgency === 'emergency'
                                                        ? '⚠️ Emergency warning signs detected. Seek emergency care immediately.'
                                                        : '⚠️ Prompt clinician evaluation recommended.'}
                                                </div>
                                            )}

                                            {msg.specialty && (
                                                <button
                                                    onClick={() => handleFindDoctor(msg.specialty)}
                                                    className='mt-2 w-full text-xs bg-emerald-600 text-white px-3 py-1.5 rounded-lg hover:bg-emerald-500 transition-colors'
                                                >
                                                    📅 Find Verified {msg.specialty}
                                                </button>
                                            )}

                                            {msg.showLoginButton && !token && (
                                                <button
                                                    onClick={() => {
                                                        navigate('/login');
                                                        setIsOpen(false);
                                                    }}
                                                    className='mt-2 w-full text-xs bg-primary/40 text-white px-3 py-1.5 rounded-lg'
                                                >
                                                    Login / Sign Up
                                                </button>
                                            )}

                                            {msg.role === 'assistant' && index > 0 && !msg.streaming && token && conversationId && (
                                                <div className='mt-2 pt-1.5 border-t border-slate-700/40 flex flex-wrap gap-1.5 text-[10px] text-slate-400'>
                                                    {[
                                                        { k: 'helpful', lbl: 'Helpful' },
                                                        { k: 'not_helpful', lbl: 'Not helpful' },
                                                        { k: 'inaccurate', lbl: 'Inaccurate' },
                                                        { k: 'missing_info', lbl: 'Missing info' },
                                                        { k: 'unsafe', lbl: 'Report unsafe' }
                                                    ].map((f) => (
                                                        <button
                                                            key={f.k}
                                                            type='button'
                                                            onClick={() => handleFeedback(index, f.k)}
                                                            className={`px-1.5 py-0.5 rounded border ${
                                                                feedbackSubmitted[index] === f.k
                                                                    ? 'bg-primary text-white border-primary'
                                                                    : 'border-slate-700 hover:bg-slate-700'
                                                            }`}
                                                        >
                                                            {f.lbl}
                                                        </button>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                ))}
                                <div ref={messagesEndRef} />
                            </div>

                            {messages.length <= 2 && (
                                <div className='px-4 pb-2 flex flex-wrap gap-1.5'>
                                    {quickSymptoms.map((sym) => (
                                        <button
                                            key={sym}
                                            onClick={() => setInput(`I am experiencing ${sym.toLowerCase()}`)}
                                            className='text-xs bg-slate-800 text-slate-300 px-2.5 py-1 rounded-full hover:bg-slate-700'
                                        >
                                            {sym}
                                        </button>
                                    ))}
                                </div>
                            )}

                            <div className='p-3 border-t border-slate-700/50'>
                                <div className='flex items-center gap-2 bg-slate-800 rounded-full px-3 py-1.5'>
                                    <button
                                        onClick={() => fileInputRef.current?.click()}
                                        className='p-1.5 hover:bg-slate-700 rounded-full text-slate-300 text-sm'
                                        title='Upload medical report or image'
                                    >
                                        📎
                                    </button>
                                    <input
                                        ref={fileInputRef}
                                        type='file'
                                        className='hidden'
                                        accept='.pdf,.jpg,.jpeg,.png,.webp'
                                        onChange={handleFileSelect}
                                    />
                                    <input
                                        type='text'
                                        value={input}
                                        onChange={(e) => setInput(e.target.value)}
                                        onKeyDown={handleKeyPress}
                                        placeholder='Ask a health question...'
                                        className='flex-1 bg-transparent text-white placeholder-slate-500 outline-none text-sm'
                                        disabled={isLoading}
                                    />
                                    {isStreaming ? (
                                        <button
                                            type='button'
                                            onClick={stopStreaming}
                                            className='px-3 py-1 rounded-full bg-red-600 text-white text-xs'
                                        >
                                            Stop
                                        </button>
                                    ) : (
                                        <button
                                            onClick={handleSend}
                                            disabled={!input.trim() || isLoading}
                                            type='button'
                                            className='px-3 py-1 rounded-full bg-primary text-white text-xs disabled:opacity-40'
                                        >
                                            Send
                                        </button>
                                    )}
                                </div>
                                <p className='text-[10px] text-slate-500 text-center mt-1.5'>
                                    General health information only — never a clinical diagnosis.
                                </p>
                            </div>
                        </>
                    )}

                    {/* TAB 2: CONVERSATION HISTORY */}
                    {activeTab === 'history' && (
                        <div className='flex-1 overflow-y-auto p-4 space-y-3 text-slate-200 text-xs'>
                            {!token ? (
                                <p className='text-slate-400'>Login to view and manage your saved conversations.</p>
                            ) : (
                                <>
                                    <div className='flex gap-2'>
                                        <button
                                            onClick={() => setHistoryFilter('active')}
                                            className={`px-3 py-1 rounded ${historyFilter === 'active' ? 'bg-primary text-white' : 'bg-slate-800'}`}
                                        >
                                            Active
                                        </button>
                                        <button
                                            onClick={() => setHistoryFilter('archived')}
                                            className={`px-3 py-1 rounded ${historyFilter === 'archived' ? 'bg-primary text-white' : 'bg-slate-800'}`}
                                        >
                                            Archived
                                        </button>
                                    </div>
                                    {conversations.length === 0 ? (
                                        <p className='text-slate-400 pt-4'>No {historyFilter} conversations saved yet.</p>
                                    ) : (
                                        conversations.map((c) => (
                                            <div key={c._id} className='bg-slate-800 p-3 rounded-xl border border-slate-700 space-y-1.5'>
                                                <p className='font-semibold text-white truncate'>{c.title}</p>
                                                <p className='text-slate-400 line-clamp-2'>{c.lastMessagePreview}</p>
                                                <div className='flex items-center justify-between pt-1'>
                                                    <span className='text-[10px] text-slate-500'>
                                                        {c.messageCount} msgs · {new Date(c.updatedAt).toLocaleDateString()}
                                                    </span>
                                                    <div className='flex gap-2'>
                                                        <button
                                                            onClick={async () => {
                                                                await loadConversation(c._id, token);
                                                                setActiveTab('chat');
                                                            }}
                                                            className='text-blue-400 hover:underline'
                                                        >
                                                            Open
                                                        </button>
                                                        <button
                                                            onClick={() =>
                                                                archiveConversation(c._id, c.status === 'archived' ? 'active' : 'archived', token)
                                                            }
                                                            className='text-amber-300 hover:underline'
                                                        >
                                                            {c.status === 'archived' ? 'Restore' : 'Archive'}
                                                        </button>
                                                        <button
                                                            onClick={() => deleteConversation(c._id, token)}
                                                            className='text-red-400 hover:underline'
                                                        >
                                                            Delete
                                                        </button>
                                                    </div>
                                                </div>
                                            </div>
                                        ))
                                    )}
                                </>
                            )}
                        </div>
                    )}

                    {/* TAB 3: SYMPTOM TRIAGE */}
                    {activeTab === 'symptoms' && (
                        <div className='flex-1 overflow-y-auto p-4 space-y-3 text-slate-200 text-xs'>
                            <p className='text-slate-400'>
                                Describe symptoms, severity, and duration to view general health information and matched verified doctors.
                            </p>
                            <div className='space-y-2 bg-slate-800 p-3 rounded-xl border border-slate-700'>
                                <input
                                    type='text'
                                    value={symptomName}
                                    onChange={(e) => setSymptomName(e.target.value)}
                                    placeholder='Symptom (e.g., migraine headache)'
                                    className='w-full bg-slate-900 border border-slate-700 rounded px-2.5 py-1.5 text-white'
                                />
                                <div className='flex gap-2'>
                                    <label className='flex-1'>
                                        Severity ({symptomSeverity}/10)
                                        <input
                                            type='range'
                                            min={1}
                                            max={10}
                                            value={symptomSeverity}
                                            onChange={(e) => setSymptomSeverity(e.target.value)}
                                            className='w-full'
                                        />
                                    </label>
                                    <input
                                        type='text'
                                        value={symptomDuration}
                                        onChange={(e) => setSymptomDuration(e.target.value)}
                                        placeholder='Duration'
                                        className='w-28 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-white'
                                    />
                                </div>
                                <div className='flex gap-2'>
                                    <button
                                        type='button'
                                        onClick={handleAddSymptom}
                                        className='px-3 py-1.5 bg-slate-700 rounded hover:bg-slate-600'
                                    >
                                        + Add Symptom
                                    </button>
                                    <button
                                        type='button'
                                        onClick={handleRunSymptomAnalysis}
                                        disabled={isLoading}
                                        className='flex-1 px-3 py-1.5 bg-primary text-white rounded hover:opacity-90 disabled:opacity-50'
                                    >
                                        {isLoading ? 'Analyzing...' : 'Analyze Symptoms'}
                                    </button>
                                </div>
                                {symptomList.length > 0 && (
                                    <div className='flex flex-wrap gap-1.5 pt-1'>
                                        {symptomList.map((s, idx) => (
                                            <span key={idx} className='bg-slate-900 px-2 py-0.5 rounded border border-slate-700'>
                                                {s.name} ({s.severity}/10, {s.duration})
                                            </span>
                                        ))}
                                    </div>
                                )}
                            </div>

                            {symptomResult && (
                                <div className='bg-slate-800 p-3 rounded-xl border border-slate-700 space-y-2'>
                                    <div className='flex items-center justify-between'>
                                        <span className='font-semibold text-white'>Specialty: {symptomResult.recommended_specialty}</span>
                                        <span className='px-2 py-0.5 rounded bg-slate-900 text-amber-300 uppercase'>
                                            {symptomResult.urgency_level}
                                        </span>
                                    </div>
                                    {symptomResult.possible_conditions?.map((c, idx) => (
                                        <div key={idx} className='bg-slate-900/60 p-2 rounded border border-slate-700/50'>
                                            <p className='font-medium text-white'>{c.name}</p>
                                            <p className='text-slate-400 mt-0.5'>{c.description}</p>
                                        </div>
                                    ))}
                                    <p className='text-[10px] text-slate-400'>{symptomResult.disclaimer}</p>
                                </div>
                            )}

                            {recommendedDoctors.length > 0 && (
                                <div className='space-y-2'>
                                    <p className='font-semibold text-white'>Verified Available Specialists</p>
                                    {recommendedDoctors.map((doc) => (
                                        <div key={doc.id} className='bg-slate-800 p-2.5 rounded-lg border border-slate-700 flex items-center justify-between'>
                                            <div>
                                                <p className='font-medium text-white'>{doc.name}</p>
                                                <p className='text-[11px] text-slate-400'>
                                                    {doc.specialty} · {doc.experience} {doc.fees ? `· ${currencySymbol}${doc.fees}` : ''}
                                                </p>
                                            </div>
                                            <button
                                                onClick={() => {
                                                    navigate(`/appointment/${doc.id}`);
                                                    setIsOpen(false);
                                                }}
                                                className='px-2.5 py-1 bg-emerald-600 text-white rounded text-[11px]'
                                            >
                                                Book
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}

                    {/* TAB 4: REPORT & MULTIMODAL IMAGE ANALYSIS */}
                    {activeTab === 'media' && (
                        <div className='flex-1 overflow-y-auto p-4 space-y-3 text-slate-200 text-xs'>
                            <div className='bg-slate-800 p-3 rounded-xl border border-slate-700 space-y-2.5'>
                                <p className='text-slate-300 font-medium'>Upload Medical Report (PDF) or Clinical Image (JPG/PNG/WEBP)</p>
                                <input
                                    type='file'
                                    accept='.pdf,.jpg,.jpeg,.png,.webp'
                                    onChange={handleFileSelect}
                                    className='w-full text-xs text-slate-300'
                                />
                                {imagePreviewUrl && (
                                    <img
                                        src={imagePreviewUrl}
                                        alt='Uploaded preview'
                                        className='max-h-36 rounded-lg border border-slate-700 object-contain'
                                    />
                                )}
                                <input
                                    type='text'
                                    value={mediaQuestion}
                                    onChange={(e) => setMediaQuestion(e.target.value)}
                                    placeholder='Question about this report or image...'
                                    className='w-full bg-slate-900 border border-slate-700 rounded px-2.5 py-1.5 text-white'
                                />
                                <button
                                    type='button'
                                    disabled={!selectedFile || isLoading}
                                    onClick={handleRunMediaAnalysis}
                                    className='w-full py-2 bg-primary text-white rounded-lg disabled:opacity-40'
                                >
                                    {isLoading ? 'Processing Locally...' : 'Run Local OCR / VLM Analysis'}
                                </button>
                                <p className='text-[10px] text-slate-400'>
                                    Automated VLM/OCR output is unverified preparation only and never replaces radiology, pathology, or dermatologist exam.
                                </p>
                            </div>

                            {analysisResult && (
                                <div className='bg-slate-800 p-3 rounded-xl border border-slate-700 space-y-2'>
                                    <div className='flex items-center justify-between'>
                                        <span className='font-semibold text-white'>Summary</span>
                                        {analysisResult.ocr_engine && (
                                            <span className='text-[10px] bg-slate-900 px-2 py-0.5 rounded border border-slate-700'>
                                                {analysisResult.ocr_engine}
                                            </span>
                                        )}
                                    </div>
                                    <p className='text-slate-300 whitespace-pre-wrap'>{analysisResult.summary}</p>
                                    {analysisResult.findings?.length > 0 && (
                                        <div className='bg-slate-900/60 p-2 rounded space-y-1'>
                                            {analysisResult.findings.slice(0, 6).map((f, idx) => (
                                                <div key={idx} className='flex justify-between'>
                                                    <span>{f.parameter}</span>
                                                    <span className={f.status === 'normal' ? 'text-emerald-300' : 'text-amber-300'}>
                                                        {f.value} ({f.status})
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                    {analysisResult.recommended_specialty && (
                                        <button
                                            onClick={() => handleFindDoctor(analysisResult.recommended_specialty)}
                                            className='w-full py-1.5 bg-emerald-600 text-white rounded'
                                        >
                                            Find Verified {analysisResult.recommended_specialty}
                                        </button>
                                    )}
                                    {analysisResult.disclaimer && (
                                        <p className='text-[10px] text-slate-400'>{analysisResult.disclaimer}</p>
                                    )}
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}
        </>
    );
};

export default AIAssistant;
