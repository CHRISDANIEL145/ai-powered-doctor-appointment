import React, { useContext, useEffect, useState } from 'react';
import axios from 'axios';
import { toast } from 'react-toastify';
import { AppContext } from '../context/AppContext';
import { useNavigate } from 'react-router-dom';

const PURPOSE_LABELS = {
    medical_report_storage: 'Encrypted Medical Report Storage',
    medical_document_processing: 'Automated Medical Document Processing (OCR)',
    ai_report_summary: 'AI-Assisted Medical Report Summaries',
    ai_conversation_storage: 'AI Health Assistant Conversation Storage',
    share_reports_with_doctor: 'Share Uploaded Reports with Consulting Doctors',
    share_health_info_for_appointment: 'Share Health Info for Appointment Preparation',
    optional_research_model_improvement: 'Optional Research & Model Improvement (Opt-In Only)'
};

const PrivacyConsents = () => {
    const { backendUrl, token, setToken, setUserData } = useContext(AppContext);
    const navigate = useNavigate();

    const [consents, setConsents] = useState([]);
    const [documents, setDocuments] = useState([]);
    const [loading, setLoading] = useState(false);

    const fetchPrivacyData = async () => {
        if (!token) return;
        setLoading(true);
        try {
            const [consentRes, docsRes] = await Promise.all([
                axios.get(`${backendUrl}/api/consents`, { headers: { token } }),
                axios.get(`${backendUrl}/api/documents/my`, { headers: { token } })
            ]);
            if (consentRes.data.success) setConsents(consentRes.data.consents);
            if (docsRes.data.success) setDocuments(docsRes.data.documents);
        } catch (error) {
            toast.error(error.response?.data?.message || error.message);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        if (token) {
            fetchPrivacyData();
        }
    }, [token]);

    const toggleConsent = async (purpose, currentStatus) => {
        const nextStatus = currentStatus === 'granted' ? 'withdrawn' : 'granted';
        try {
            const endpoint =
                nextStatus === 'withdrawn'
                    ? `${backendUrl}/api/consents/withdraw`
                    : `${backendUrl}/api/consents`;
            const payload =
                nextStatus === 'withdrawn' ? { purpose } : { purpose, status: 'granted' };
            const { data } = await axios.post(endpoint, payload, { headers: { token } });
            if (data.success) {
                setConsents(data.consents);
                toast.success(data.message);
                if (nextStatus === 'withdrawn') await fetchPrivacyData();
            }
        } catch (error) {
            toast.error(error.response?.data?.message || error.message);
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
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to download document');
        }
    };

    const handleDeleteDocument = async (docId) => {
        try {
            const { data } = await axios.delete(`${backendUrl}/api/documents/${docId}`, {
                headers: { token }
            });
            if (data.success) {
                toast.success(data.message);
                setDocuments((prev) => prev.filter((d) => d._id !== docId));
            }
        } catch (error) {
            toast.error(error.response?.data?.message || error.message);
        }
    };

    const handleExportData = async () => {
        try {
            const { data } = await axios.get(`${backendUrl}/api/user/export-data`, {
                headers: { token }
            });
            const blob = new Blob([JSON.stringify(data.data, null, 2)], { type: 'application/json' });
            const url = window.URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', 'my-health-data-export.json');
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(url);
            toast.success('Data export downloaded');
        } catch (error) {
            toast.error(error.response?.data?.message || error.message);
        }
    };

    const handleRequestDeletion = async () => {
        if (!window.confirm('Request erasure of non-mandated personal data and deactivate your account?')) {
            return;
        }
        try {
            const { data } = await axios.post(`${backendUrl}/api/user/request-deletion`, {}, {
                headers: { token }
            });
            if (data.success) {
                toast.info(data.message);
                localStorage.removeItem('token');
                localStorage.removeItem('refreshToken');
                setToken('');
                setUserData(false);
                navigate('/login');
            }
        } catch (error) {
            toast.error(error.response?.data?.message || error.message);
        }
    };

    if (!token) {
        return (
            <div className='min-h-[60vh] flex flex-col items-center justify-center gap-4'>
                <p className='text-gray-600'>Please login to manage your privacy and consent settings.</p>
                <button onClick={() => navigate('/login')} className='bg-primary text-white px-6 py-2 rounded-full'>
                    Login
                </button>
            </div>
        );
    }

    return (
        <div className='max-w-4xl mx-auto py-8 space-y-8'>
            <div>
                <h1 className='text-2xl font-semibold text-gray-800'>Privacy, Consents & Medical Records</h1>
                <p className='text-sm text-gray-500 mt-1'>
                    Manage granular consent for AI processing, medical report storage, doctor sharing, and your data rights.
                </p>
            </div>

            {loading ? (
                <p className='text-sm text-gray-500'>Loading privacy settings...</p>
            ) : (
                <>
                    <div className='border rounded-xl p-6 bg-white space-y-4'>
                        <h2 className='text-lg font-medium text-gray-800'>Consent Preferences</h2>
                        {consents.map((item) => (
                            <div key={item.purpose} className='flex items-center justify-between border-b pb-3 last:border-none'>
                                <div>
                                    <p className='font-medium text-gray-700'>{PURPOSE_LABELS[item.purpose] || item.purpose}</p>
                                    <p className='text-xs text-gray-500'>
                                        Status: <span className={item.status === 'granted' ? 'text-green-600 font-medium' : 'text-red-500 font-medium'}>{item.status}</span>
                                        {' · '}Policy v{item.policyVersion}
                                    </p>
                                </div>
                                <button
                                    onClick={() => toggleConsent(item.purpose, item.status)}
                                    className={`px-4 py-1.5 rounded-full text-xs border transition-colors ${
                                        item.status === 'granted'
                                            ? 'border-red-500 text-red-600 hover:bg-red-50'
                                            : 'border-primary text-primary hover:bg-blue-50'
                                    }`}
                                >
                                    {item.status === 'granted' ? 'Withdraw' : 'Grant Consent'}
                                </button>
                            </div>
                        ))}
                    </div>

                    <div className='border rounded-xl p-6 bg-white space-y-4'>
                        <h2 className='text-lg font-medium text-gray-800'>Stored Medical Documents</h2>
                        {documents.length === 0 ? (
                            <p className='text-sm text-gray-500'>No medical documents stored.</p>
                        ) : (
                            <div className='space-y-3'>
                                {documents.map((doc) => (
                                    <div key={doc._id} className='flex items-center justify-between border p-3 rounded-lg'>
                                        <div>
                                            <p className='text-sm font-medium text-gray-800'>{doc.originalName}</p>
                                            <p className='text-xs text-gray-500'>
                                                {doc.reportType} · {(doc.sizeBytes / 1024).toFixed(1)} KB
                                            </p>
                                        </div>
                                        <div className='flex gap-2'>
                                            <button
                                                onClick={() => handleDownloadDocument(doc._id, doc.originalName)}
                                                className='text-xs px-3 py-1 border border-primary text-primary rounded-full'
                                            >
                                                Download
                                            </button>
                                            <button
                                                onClick={() => handleDeleteDocument(doc._id)}
                                                className='text-xs px-3 py-1 border border-red-500 text-red-600 rounded-full'
                                            >
                                                Delete
                                            </button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    <div className='border rounded-xl p-6 bg-white flex flex-wrap gap-4 items-center justify-between'>
                        <div>
                            <h2 className='text-lg font-medium text-gray-800'>Your Data Rights</h2>
                            <p className='text-xs text-gray-500'>Download your personal data or request controlled erasure.</p>
                        </div>
                        <div className='flex gap-3'>
                            <button
                                onClick={handleExportData}
                                className='px-4 py-2 text-sm border border-primary text-primary rounded-full hover:bg-blue-50'
                            >
                                Export My Data (JSON)
                            </button>
                            <button
                                onClick={handleRequestDeletion}
                                className='px-4 py-2 text-sm border border-red-600 text-red-600 rounded-full hover:bg-red-50'
                            >
                                Request Data Erasure
                            </button>
                        </div>
                    </div>
                </>
            )}
        </div>
    );
};

export default PrivacyConsents;
