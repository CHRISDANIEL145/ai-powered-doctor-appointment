import React, { useContext, useEffect, useState } from 'react';
import axios from 'axios';
import { toast } from 'react-toastify';
import { AdminContext } from '../../context/AdminContext';

const AuditLogs = () => {
    const { aToken, backendUrl } = useContext(AdminContext);
    const [logs, setLogs] = useState([]);
    const [eventType, setEventType] = useState('');
    const [actorRole, setActorRole] = useState('');
    const [result, setResult] = useState('');
    const [page, setPage] = useState(1);
    const [pagination, setPagination] = useState({ total: 0, pages: 1 });
    const [loading, setLoading] = useState(false);

    const fetchLogs = async (targetPage = page) => {
        if (!aToken) return;
        setLoading(true);
        try {
            const params = { page: targetPage, limit: 25 };
            if (eventType) params.eventType = eventType;
            if (actorRole) params.actorRole = actorRole;
            if (result) params.result = result;

            const { data } = await axios.get(`${backendUrl}/api/admin/audit-logs`, {
                headers: { aToken },
                params
            });
            if (data.success) {
                setLogs(data.logs);
                setPagination(data.pagination || { total: 0, pages: 1 });
            } else {
                toast.error(data.message);
            }
        } catch (error) {
            toast.error(error.response?.data?.message || error.message);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchLogs(page);
    }, [aToken, page]);

    return (
        <div className='w-full max-w-6xl m-5'>
            <div className='flex flex-wrap items-center justify-between gap-4 mb-4'>
                <h1 className='text-lg font-medium'>Security Audit Logs</h1>
                <div className='flex flex-wrap gap-2 text-sm'>
                    <input
                        type='text'
                        placeholder='Event type (e.g. AUTH_LOGIN_FAILURE)'
                        value={eventType}
                        onChange={(e) => setEventType(e.target.value)}
                        className='border rounded px-3 py-1.5 bg-white'
                    />
                    <select
                        value={actorRole}
                        onChange={(e) => setActorRole(e.target.value)}
                        className='border rounded px-3 py-1.5 bg-white'
                    >
                        <option value=''>All Roles</option>
                        <option value='patient'>Patient</option>
                        <option value='doctor'>Doctor</option>
                        <option value='admin'>Admin</option>
                        <option value='anonymous'>Anonymous</option>
                    </select>
                    <select
                        value={result}
                        onChange={(e) => setResult(e.target.value)}
                        className='border rounded px-3 py-1.5 bg-white'
                    >
                        <option value=''>All Results</option>
                        <option value='success'>Success</option>
                        <option value='failure'>Failure</option>
                        <option value='denied'>Denied</option>
                    </select>
                    <button
                        onClick={() => { setPage(1); fetchLogs(1); }}
                        className='bg-primary text-white px-4 py-1.5 rounded'
                    >
                        Filter
                    </button>
                </div>
            </div>

            <div className='bg-white border rounded text-xs max-h-[75vh] overflow-y-scroll'>
                <div className='hidden sm:grid grid-cols-[2fr_2fr_1fr_1fr_2fr_2fr] gap-2 py-3 px-4 border-b font-medium text-gray-700'>
                    <p>Timestamp</p>
                    <p>Event</p>
                    <p>Role</p>
                    <p>Result</p>
                    <p>Target</p>
                    <p>Correlation ID</p>
                </div>
                {loading ? (
                    <p className='p-6 text-gray-500'>Loading audit logs...</p>
                ) : logs.length === 0 ? (
                    <p className='p-6 text-gray-500'>No audit logs found.</p>
                ) : logs.map((log) => (
                    <div
                        key={log._id}
                        className='grid grid-cols-1 sm:grid-cols-[2fr_2fr_1fr_1fr_2fr_2fr] gap-2 py-2.5 px-4 border-b text-gray-600 items-center'
                    >
                        <p>{new Date(log.timestamp).toLocaleString()}</p>
                        <p className='font-medium text-gray-800'>{log.eventType}</p>
                        <p>{log.actorRole}</p>
                        <p className={
                            log.result === 'success'
                                ? 'text-green-600 font-medium'
                                : log.result === 'denied'
                                    ? 'text-red-600 font-medium'
                                    : 'text-amber-600 font-medium'
                        }>
                            {log.result}
                        </p>
                        <p className='truncate'>{log.targetType ? `${log.targetType}:${log.targetId || ''}` : '-'}</p>
                        <p className='truncate font-mono'>{log.correlationId}</p>
                    </div>
                ))}
            </div>

            <div className='flex items-center justify-between mt-3 text-sm text-gray-600'>
                <p>Total records: {pagination.total}</p>
                <div className='flex gap-2'>
                    <button
                        disabled={page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        className='px-3 py-1 border rounded disabled:opacity-40'
                    >
                        Prev
                    </button>
                    <span>Page {page} / {Math.max(1, pagination.pages || 1)}</span>
                    <button
                        disabled={page >= (pagination.pages || 1)}
                        onClick={() => setPage((p) => p + 1)}
                        className='px-3 py-1 border rounded disabled:opacity-40'
                    >
                        Next
                    </button>
                </div>
            </div>
        </div>
    );
};

export default AuditLogs;
