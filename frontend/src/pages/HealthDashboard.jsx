import React, { useState, useEffect, useContext, useCallback } from 'react';
import { AppContext } from '../context/AppContext';
import { useAI } from '../context/AIContext';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { toast } from 'react-toastify';

const STATUS_BADGE = {
    uploaded: 'bg-slate-100 text-slate-700',
    queued: 'bg-blue-100 text-blue-700',
    processing: 'bg-indigo-100 text-indigo-700',
    completed: 'bg-emerald-100 text-emerald-700',
    failed: 'bg-red-100 text-red-700',
    requires_review: 'bg-amber-100 text-amber-800'
};

const HealthDashboard = () => {
    const { token, backendUrl, currencySymbol } = useContext(AppContext);
    const { setIsOpen, loadConversation } = useAI();
    const navigate = useNavigate();

    const [activeSection, setActiveSection] = useState('overview');
    const [loading, setLoading] = useState(false);
    const [dashboard, setDashboard] = useState(null);

    // Health Profile Form
    const [bloodGroup, setBloodGroup] = useState('');
    const [height, setHeight] = useState('');
    const [weight, setWeight] = useState('');
    const [conditionInput, setConditionInput] = useState('');
    const [medicalHistory, setMedicalHistory] = useState([]);
    const [allergyInput, setAllergyInput] = useState('');
    const [allergies, setAllergies] = useState([]);
    const [medInput, setMedInput] = useState('');
    const [currentMedications, setCurrentMedications] = useState([]);
    const [emergencyContact, setEmergencyContact] = useState({ name: '', phone: '', relationship: '' });

    // Report Upload Form
    const [uploadFile, setUploadFile] = useState(null);
    const [reportType, setReportType] = useState('lab_report');
    const [analyzeNow, setAnalyzeNow] = useState(true);
    const [uploading, setUploading] = useState(false);

    const fetchDashboard = useCallback(async () => {
        if (!token) return;
        setLoading(true);
        try {
            const { data } = await axios.get(`${backendUrl}/api/user/health-dashboard`, {
                headers: { token }
            });
            if (data.success) {
                setDashboard(data);
                const hp = data.healthProfile;
                if (hp) {
                    setBloodGroup(hp.bloodGroup || '');
                    setHeight(hp.height ?? '');
                    setWeight(hp.weight ?? '');
                    setMedicalHistory(hp.medicalHistory || []);
                    setAllergies(hp.allergies || []);
                    setCurrentMedications(hp.currentMedications || []);
                    setEmergencyContact(hp.emergencyContact || { name: '', phone: '', relationship: '' });
                }
            }
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to load health dashboard');
        } finally {
            setLoading(false);
        }
    }, [backendUrl, token]);

    useEffect(() => {
        fetchDashboard();
    }, [fetchDashboard]);

    const handleUploadReport = async (e) => {
        e.preventDefault();
        if (!uploadFile) {
            toast.error('Please select a PDF or image report.');
            return;
        }
        setUploading(true);
        try {
            const formData = new FormData();
            formData.append('file', uploadFile);
            formData.append('reportType', reportType);
            formData.append('analyze', analyzeNow ? 'true' : 'false');

            const { data } = await axios.post(`${backendUrl}/api/documents/upload`, formData, {
                headers: { token, 'Content-Type': 'multipart/form-data' }
            });
            if (data.success) {
                toast.success('Medical document stored securely in encrypted vault.');
                setUploadFile(null);
                await fetchDashboard();
            }
        } catch (err) {
            toast.error(err.response?.data?.message || 'Document upload failed');
        } finally {
            setUploading(false);
        }
    };

    const handleTriggerAiAnalyze = async (docId) => {
        try {
            const { data } = await axios.post(
                `${backendUrl}/api/documents/${docId}/analyze`,
                {},
                { headers: { token } }
            );
            toast.success(data.message || 'Analysis completed');
            await fetchDashboard();
        } catch (err) {
            toast.error(err.response?.data?.message || 'Analysis unavailable right now');
            await fetchDashboard();
        }
    };

    const handleDownloadDocument = async (docId, originalName) => {
        try {
            const response = await axios.get(`${backendUrl}/api/documents/${docId}/download`, {
                headers: { token },
                responseType: 'blob'
            });
            const url = window.URL.createObjectURL(new Blob([response.data]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', originalName || 'medical-report');
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(url);
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to download document');
        }
    };

    const handleDeleteDocument = async (docId) => {
        try {
            const { data } = await axios.delete(`${backendUrl}/api/documents/${docId}`, {
                headers: { token }
            });
            if (data.success) {
                toast.success(data.message);
                await fetchDashboard();
            }
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to delete document');
        }
    };

    const handleSaveHealthProfile = async (e) => {
        e.preventDefault();
        try {
            const { data } = await axios.put(
                `${backendUrl}/api/user/health-profile`,
                {
                    bloodGroup,
                    height: height === '' ? undefined : Number(height),
                    weight: weight === '' ? undefined : Number(weight),
                    medicalHistory,
                    allergies,
                    currentMedications,
                    emergencyContact
                },
                { headers: { token } }
            );
            if (data.success) {
                toast.success('Health profile saved');
                await fetchDashboard();
            }
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to save health profile');
        }
    };

    if (!token) {
        return (
            <div className='min-h-[60vh] flex items-center justify-center'>
                <div className='text-center'>
                    <h2 className='text-2xl font-bold text-gray-800 mb-4'>Patient Health Dashboard</h2>
                    <p className='text-gray-600 mb-6'>Please login to access your appointments, reports, and health records.</p>
                    <button
                        onClick={() => navigate('/login')}
                        className='bg-primary text-white px-8 py-3 rounded-full hover:opacity-90'
                    >
                        Login Now
                    </button>
                </div>
            </div>
        );
    }

    const overview = dashboard?.overview || {};
    const appointments = dashboard?.appointments || [];
    const documents = dashboard?.documents || [];
    const aiActivity = dashboard?.aiActivity || { conversations: [], feedbacks: [], safetyNotices: [] };
    const consultationNotes = dashboard?.consultationNotes || [];

    return (
        <div className='py-8 space-y-6'>
            <div className='flex flex-col sm:flex-row sm:items-center justify-between gap-4'>
                <div>
                    <h1 className='text-2xl font-bold text-gray-800'>
                        Health Dashboard — {overview.profile?.name || 'Patient'}
                    </h1>
                    <p className='text-sm text-gray-500'>Real-time database summary of appointments, reports, consents, and AI activity</p>
                </div>
                <button
                    onClick={() => setIsOpen(true)}
                    className='px-4 py-2 bg-primary text-white text-sm rounded-full hover:opacity-90'
                >
                    Open AI Assistant
                </button>
            </div>

            {/* Section Tabs */}
            <div className='flex flex-wrap gap-2 border-b pb-3 text-sm'>
                {[
                    { id: 'overview', label: 'Overview' },
                    { id: 'appointments', label: `Appointments (${overview.totalAppointments || 0})` },
                    { id: 'reports', label: `Medical Reports (${overview.documentsCount || 0})` },
                    { id: 'ai', label: `AI Activity (${overview.conversationsCount || 0})` },
                    { id: 'profile', label: 'Health Profile' }
                ].map((t) => (
                    <button
                        key={t.id}
                        onClick={() => setActiveSection(t.id)}
                        className={`px-4 py-1.5 rounded-full border transition-colors ${
                            activeSection === t.id ? 'bg-primary text-white border-primary' : 'bg-white text-gray-600 hover:bg-gray-50'
                        }`}
                    >
                        {t.label}
                    </button>
                ))}
            </div>

            {loading && !dashboard && <p className='text-sm text-gray-500'>Loading your health records...</p>}

            {/* SECTION: OVERVIEW */}
            {activeSection === 'overview' && (
                <div className='space-y-6'>
                    <div className='grid grid-cols-2 sm:grid-cols-4 gap-4'>
                        <div className='bg-white border rounded-xl p-4'>
                            <p className='text-xs text-gray-500'>Upcoming Visits</p>
                            <p className='text-2xl font-bold text-blue-600'>{overview.upcomingCount || 0}</p>
                        </div>
                        <div className='bg-white border rounded-xl p-4'>
                            <p className='text-xs text-gray-500'>Completed / Cancelled</p>
                            <p className='text-2xl font-bold text-gray-800'>
                                {overview.completedCount || 0} / {overview.cancelledCount || 0}
                            </p>
                        </div>
                        <div className='bg-white border rounded-xl p-4'>
                            <p className='text-xs text-gray-500'>Vault Reports</p>
                            <p className='text-2xl font-bold text-emerald-600'>{overview.documentsCount || 0}</p>
                        </div>
                        <div className='bg-white border rounded-xl p-4'>
                            <p className='text-xs text-gray-500'>AI Conversations</p>
                            <p className='text-2xl font-bold text-purple-600'>{overview.conversationsCount || 0}</p>
                        </div>
                    </div>

                    <div className='grid grid-cols-1 md:grid-cols-4 gap-4'>
                        <button onClick={() => navigate('/doctors')} className='bg-white border rounded-xl p-4 text-left hover:border-primary'>
                            <p className='font-medium text-gray-800'>Find Specialists</p>
                            <p className='text-xs text-gray-500'>Search verified doctors & book slots</p>
                        </button>
                        <button onClick={() => setActiveSection('reports')} className='bg-white border rounded-xl p-4 text-left hover:border-primary'>
                            <p className='font-medium text-gray-800'>Upload Medical Report</p>
                            <p className='text-xs text-gray-500'>Encrypted AES-256-GCM storage + OCR</p>
                        </button>
                        <button onClick={() => navigate('/privacy-consents')} className='bg-white border rounded-xl p-4 text-left hover:border-primary'>
                            <p className='font-medium text-gray-800'>Privacy & Consents</p>
                            <p className='text-xs text-gray-500'>Control doctor sharing & AI permissions</p>
                        </button>
                        <button onClick={() => setIsOpen(true)} className='bg-white border rounded-xl p-4 text-left hover:border-primary'>
                            <p className='font-medium text-gray-800'>Launch AI Assistant</p>
                            <p className='text-xs text-gray-500'>Chat, symptoms & report scanner</p>
                        </button>
                    </div>
                </div>
            )}

            {/* SECTION: APPOINTMENTS & DOCTOR NOTES */}
            {activeSection === 'appointments' && (
                <div className='space-y-4'>
                    <div className='bg-white border rounded-xl divide-y'>
                        {appointments.length === 0 ? (
                            <p className='p-6 text-sm text-gray-500'>No appointments found.</p>
                        ) : (
                            appointments.map((apt) => (
                                <div key={apt._id} className='p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3'>
                                    <div>
                                        <p className='font-medium text-gray-800'>{apt.docData?.name} ({apt.docData?.speciality})</p>
                                        <p className='text-xs text-gray-500'>
                                            {apt.slotDate} at {apt.slotTime} · Fee: {currencySymbol}{apt.amount} · {apt.payment ? 'Paid' : 'Pending Payment'}
                                        </p>
                                    </div>
                                    <span className={`text-xs px-2.5 py-1 rounded-full self-start sm:self-center ${
                                        apt.cancelled ? 'bg-red-100 text-red-700' : apt.isCompleted ? 'bg-emerald-100 text-emerald-700' : 'bg-blue-100 text-blue-700'
                                    }`}>
                                        {apt.cancelled ? 'Cancelled' : apt.isCompleted ? 'Completed' : 'Upcoming'}
                                    </span>
                                </div>
                            ))
                        )}
                    </div>

                    {consultationNotes.length > 0 && (
                        <div className='bg-white border rounded-xl p-5 space-y-3'>
                            <h3 className='font-semibold text-gray-800'>Clinician Consultation Records</h3>
                            {consultationNotes.map((note) => (
                                <div key={note._id} className='p-3 bg-gray-50 rounded-lg border text-sm space-y-1'>
                                    <p className='text-xs text-gray-500'>Recorded {new Date(note.updatedAt).toLocaleString()} (Doctor Authored)</p>
                                    {note.chiefComplaint && <p><strong>Chief Complaint:</strong> {note.chiefComplaint}</p>}
                                    <p><strong>Clinical Assessment:</strong> {note.assessmentNote}</p>
                                    {note.followUpPlan && <p><strong>Follow-up Plan:</strong> {note.followUpPlan}</p>}
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {/* SECTION: MEDICAL REPORTS & DOCUMENT HISTORY */}
            {activeSection === 'reports' && (
                <div className='space-y-6'>
                    <form onSubmit={handleUploadReport} className='bg-white border rounded-xl p-5 space-y-3'>
                        <h3 className='font-semibold text-gray-800'>Upload Medical Report to Encrypted Vault</h3>
                        <div className='flex flex-wrap gap-3 items-center'>
                            <input
                                type='file'
                                accept='.pdf,.jpg,.jpeg,.png,.webp'
                                onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                                className='text-sm'
                            />
                            <select
                                value={reportType}
                                onChange={(e) => setReportType(e.target.value)}
                                className='border rounded px-3 py-1.5 text-sm'
                            >
                                <option value='lab_report'>Lab Report</option>
                                <option value='prescription'>Prescription</option>
                                <option value='imaging_summary'>Imaging Summary</option>
                                <option value='discharge_summary'>Discharge Summary</option>
                                <option value='general'>General</option>
                            </select>
                            <label className='flex items-center gap-1.5 text-xs text-gray-700'>
                                <input type='checkbox' checked={analyzeNow} onChange={(e) => setAnalyzeNow(e.target.checked)} />
                                Run Local AI Extraction
                            </label>
                            <button
                                type='submit'
                                disabled={uploading}
                                className='px-4 py-1.5 bg-primary text-white rounded-lg text-sm disabled:opacity-50'
                            >
                                {uploading ? 'Uploading...' : 'Upload Report'}
                            </button>
                        </div>
                    </form>

                    <div className='space-y-3'>
                        {documents.length === 0 ? (
                            <div className='bg-white border rounded-xl p-6 text-sm text-gray-500'>No uploaded medical documents found.</div>
                        ) : (
                            documents.map((doc) => (
                                <div key={doc._id} className='bg-white border rounded-xl p-5 space-y-2'>
                                    <div className='flex flex-wrap items-center justify-between gap-2'>
                                        <div>
                                            <p className='font-semibold text-gray-800'>{doc.originalName}</p>
                                            <p className='text-xs text-gray-500'>
                                                Type: {doc.reportType} · Uploaded: {new Date(doc.createdAt).toLocaleString()} ·
                                                Doctor Review: <strong>{doc.doctorReview?.status || 'pending'}</strong>
                                            </p>
                                        </div>
                                        <span className={`text-xs px-2.5 py-0.5 rounded-full font-medium ${STATUS_BADGE[doc.processingStatus] || STATUS_BADGE.uploaded}`}>
                                            {doc.processingStatus || 'uploaded'}
                                        </span>
                                    </div>

                                    {doc.aiSummary?.summary && (
                                        <div className='bg-blue-50 border border-blue-100 rounded-lg p-3 text-sm space-y-1'>
                                            <p className='text-[11px] font-semibold text-amber-800 uppercase'>
                                                AI-Generated Unverified Summary ({doc.aiSummary.ocrEngine || 'OCR'}) — Not a Medical Diagnosis
                                            </p>
                                            <p className='text-gray-700'>{doc.aiSummary.summary}</p>
                                            {doc.aiSummary.findings?.length > 0 && (
                                                <div className='pt-1 text-xs text-gray-600'>
                                                    Extracted Values: {doc.aiSummary.findings.map((f) => `${f.parameter}: ${f.value} (${f.status})`).join(' · ')}
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    {doc.doctorReview?.reviewNote && (
                                        <p className='text-xs text-emerald-700 bg-emerald-50 p-2 rounded'>
                                            Doctor Review Note: {doc.doctorReview.reviewNote}
                                        </p>
                                    )}

                                    <div className='flex flex-wrap gap-3 pt-1 text-xs'>
                                        <button
                                            onClick={() => handleDownloadDocument(doc._id, doc.originalName)}
                                            className='text-blue-600 hover:underline'
                                        >
                                            Download Original
                                        </button>
                                        <button
                                            onClick={() => handleTriggerAiAnalyze(doc._id)}
                                            className='text-primary hover:underline'
                                        >
                                            {doc.aiSummary?.summary ? 'Re-run AI Extraction' : 'Analyze with Local AI'}
                                        </button>
                                        <button
                                            onClick={() => handleDeleteDocument(doc._id)}
                                            className='text-red-600 hover:underline'
                                        >
                                            Delete Document
                                        </button>
                                    </div>
                                </div>
                            ))
                        )}
                    </div>
                </div>
            )}

            {/* SECTION: AI ACTIVITY */}
            {activeSection === 'ai' && (
                <div className='space-y-4'>
                    <div className='bg-white border rounded-xl p-5 space-y-3'>
                        <h3 className='font-semibold text-gray-800'>Recent AI Conversations</h3>
                        {aiActivity.conversations.length === 0 ? (
                            <p className='text-sm text-gray-500'>No AI conversations stored yet.</p>
                        ) : (
                            aiActivity.conversations.map((c) => (
                                <div key={c._id} className='flex items-center justify-between p-3 bg-gray-50 rounded-lg border'>
                                    <div>
                                        <p className='font-medium text-sm text-gray-800'>{c.title}</p>
                                        <p className='text-xs text-gray-500'>
                                            Specialty: {c.metadata?.recommendedSpecialty || 'General physician'} · {c.messageCount} messages
                                        </p>
                                    </div>
                                    <button
                                        onClick={async () => {
                                            await loadConversation(c._id, token);
                                            setIsOpen(true);
                                        }}
                                        className='px-3 py-1 text-xs bg-primary text-white rounded'
                                    >
                                        Open in Assistant
                                    </button>
                                </div>
                            ))
                        )}
                    </div>

                    {aiActivity.safetyNotices.length > 0 && (
                        <div className='bg-amber-50 border border-amber-200 rounded-xl p-4 text-xs space-y-1'>
                            <p className='font-semibold text-amber-900'>Safety Notices Logged</p>
                            {aiActivity.safetyNotices.map((n, idx) => (
                                <p key={idx} className='text-amber-800'>
                                    {n.title}: {n.safetyFlags.join(', ')} ({n.urgency})
                                </p>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {/* SECTION: PATIENT-PROVIDED HEALTH PROFILE */}
            {activeSection === 'profile' && (
                <form onSubmit={handleSaveHealthProfile} className='bg-white border rounded-xl p-6 space-y-4'>
                    <div>
                        <h3 className='font-semibold text-gray-800'>Personal Health Profile (Patient-Provided Only)</h3>
                        <p className='text-xs text-gray-500'>Only save details you personally confirm; AI does not infer or populate this profile.</p>
                    </div>
                    <div className='grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm'>
                        <div>
                            <label className='text-xs text-gray-600'>Blood Group</label>
                            <input
                                type='text'
                                value={bloodGroup}
                                onChange={(e) => setBloodGroup(e.target.value)}
                                placeholder='e.g. O+'
                                className='w-full border rounded px-3 py-1.5 mt-1'
                            />
                        </div>
                        <div>
                            <label className='text-xs text-gray-600'>Height (cm)</label>
                            <input
                                type='number'
                                value={height}
                                onChange={(e) => setHeight(e.target.value)}
                                className='w-full border rounded px-3 py-1.5 mt-1'
                            />
                        </div>
                        <div>
                            <label className='text-xs text-gray-600'>Weight (kg)</label>
                            <input
                                type='number'
                                value={weight}
                                onChange={(e) => setWeight(e.target.value)}
                                className='w-full border rounded px-3 py-1.5 mt-1'
                            />
                        </div>
                    </div>

                    {/* Medical History Conditions */}
                    <div className='text-sm space-y-2'>
                        <label className='text-xs font-medium text-gray-700'>Known Conditions</label>
                        <div className='flex gap-2'>
                            <input
                                type='text'
                                value={conditionInput}
                                onChange={(e) => setConditionInput(e.target.value)}
                                placeholder='Add condition (e.g. Hypertension)'
                                className='flex-1 border rounded px-3 py-1.5'
                            />
                            <button
                                type='button'
                                onClick={() => {
                                    if (!conditionInput.trim()) return;
                                    setMedicalHistory((p) => [...p, { condition: conditionInput.trim(), status: 'active' }]);
                                    setConditionInput('');
                                }}
                                className='px-3 py-1.5 bg-gray-100 rounded border'
                            >
                                Add
                            </button>
                        </div>
                        <div className='flex flex-wrap gap-2'>
                            {medicalHistory.map((m, i) => (
                                <span key={i} className='text-xs bg-gray-100 px-2.5 py-1 rounded-full flex items-center gap-1.5'>
                                    {m.condition}
                                    <button type='button' onClick={() => setMedicalHistory((p) => p.filter((_, idx) => idx !== i))} className='text-red-500'>×</button>
                                </span>
                            ))}
                        </div>
                    </div>

                    {/* Allergies */}
                    <div className='text-sm space-y-2'>
                        <label className='text-xs font-medium text-gray-700'>Allergies</label>
                        <div className='flex gap-2'>
                            <input
                                type='text'
                                value={allergyInput}
                                onChange={(e) => setAllergyInput(e.target.value)}
                                placeholder='Add allergy (e.g. Penicillin)'
                                className='flex-1 border rounded px-3 py-1.5'
                            />
                            <button
                                type='button'
                                onClick={() => {
                                    if (!allergyInput.trim()) return;
                                    setAllergies((p) => [...p, { allergen: allergyInput.trim(), severity: 'moderate' }]);
                                    setAllergyInput('');
                                }}
                                className='px-3 py-1.5 bg-gray-100 rounded border'
                            >
                                Add
                            </button>
                        </div>
                        <div className='flex flex-wrap gap-2'>
                            {allergies.map((a, i) => (
                                <span key={i} className='text-xs bg-red-50 text-red-800 px-2.5 py-1 rounded-full flex items-center gap-1.5'>
                                    {a.allergen}
                                    <button type='button' onClick={() => setAllergies((p) => p.filter((_, idx) => idx !== i))} className='text-red-500'>×</button>
                                </span>
                            ))}
                        </div>
                    </div>

                    {/* Current Medications */}
                    <div className='text-sm space-y-2'>
                        <label className='text-xs font-medium text-gray-700'>Current Medications</label>
                        <div className='flex gap-2'>
                            <input
                                type='text'
                                value={medInput}
                                onChange={(e) => setMedInput(e.target.value)}
                                placeholder='Medication name'
                                className='flex-1 border rounded px-3 py-1.5'
                            />
                            <button
                                type='button'
                                onClick={() => {
                                    if (!medInput.trim()) return;
                                    setCurrentMedications((p) => [...p, { name: medInput.trim(), dosage: '', frequency: '' }]);
                                    setMedInput('');
                                }}
                                className='px-3 py-1.5 bg-gray-100 rounded border'
                            >
                                Add
                            </button>
                        </div>
                        <div className='flex flex-wrap gap-2'>
                            {currentMedications.map((m, i) => (
                                <span key={i} className='text-xs bg-blue-50 text-blue-800 px-2.5 py-1 rounded-full flex items-center gap-1.5'>
                                    {m.name}
                                    <button type='button' onClick={() => setCurrentMedications((p) => p.filter((_, idx) => idx !== i))} className='text-red-500'>×</button>
                                </span>
                            ))}
                        </div>
                    </div>

                    {/* Emergency Contact */}
                    <div className='grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm'>
                        <input
                            type='text'
                            value={emergencyContact.name || ''}
                            onChange={(e) => setEmergencyContact((p) => ({ ...p, name: e.target.value }))}
                            placeholder='Emergency Contact Name'
                            className='border rounded px-3 py-1.5'
                        />
                        <input
                            type='text'
                            value={emergencyContact.phone || ''}
                            onChange={(e) => setEmergencyContact((p) => ({ ...p, phone: e.target.value }))}
                            placeholder='Emergency Phone'
                            className='border rounded px-3 py-1.5'
                        />
                        <input
                            type='text'
                            value={emergencyContact.relationship || ''}
                            onChange={(e) => setEmergencyContact((p) => ({ ...p, relationship: e.target.value }))}
                            placeholder='Relationship'
                            className='border rounded px-3 py-1.5'
                        />
                    </div>

                    <button type='submit' className='px-6 py-2 bg-primary text-white rounded-full text-sm'>
                        Save Health Profile
                    </button>
                </form>
            )}
        </div>
    );
};

export default HealthDashboard;
