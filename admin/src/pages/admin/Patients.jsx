import React, { useContext, useEffect, useState } from 'react';
import { AdminContext } from '../../context/AdminContext';

const Patients = () => {
  const { aToken, patients, patientsPagination, getPatients, getPatientDetail, updateAccountStatus } =
    useContext(AdminContext);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [selectedDetail, setSelectedDetail] = useState(null);

  useEffect(() => {
    if (aToken) {
      getPatients({ search, status: statusFilter, page, limit: 20 });
    }
  }, [aToken, page, statusFilter]);

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    setPage(1);
    getPatients({ search, status: statusFilter, page: 1, limit: 20 });
  };

  const handleViewPatient = async (patientId) => {
    const detail = await getPatientDetail(patientId);
    if (detail) setSelectedDetail(detail);
  };

  const handleToggleStatus = async (patient) => {
    const nextStatus = patient.status === 'suspended' ? 'active' : 'suspended';
    const ok = await updateAccountStatus('patient', patient._id, nextStatus, 'Admin directory update');
    if (ok) {
      await getPatients({ search, status: statusFilter, page, limit: 20 });
      if (selectedDetail?.patient?._id === patient._id) {
        await handleViewPatient(patient._id);
      }
    }
  };

  return (
    <div className='w-full max-w-6xl m-5 space-y-4'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <h1 className='text-lg font-medium text-gray-800'>Registered Patients ({patientsPagination?.total ?? patients.length})</h1>
        <form onSubmit={handleSearchSubmit} className='flex flex-wrap gap-2 text-xs'>
          <input
            type='text'
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder='Search name, email, phone...'
            className='border rounded px-3 py-1.5 bg-white'
          />
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className='border rounded px-2.5 py-1.5 bg-white'
          >
            <option value=''>All Statuses</option>
            <option value='active'>Active</option>
            <option value='suspended'>Suspended</option>
          </select>
          <button type='submit' className='px-3 py-1.5 bg-primary text-white rounded'>
            Search
          </button>
        </form>
      </div>

      <div className='bg-white border rounded text-sm overflow-x-auto'>
        <div className='grid grid-cols-[2fr_2fr_1fr_1fr_1fr_1.5fr] gap-2 py-3 px-5 border-b font-medium text-gray-600 min-w-[700px]'>
          <p>Name</p>
          <p>Email</p>
          <p>Status</p>
          <p>Joined</p>
          <p>Appointments</p>
          <p>Actions</p>
        </div>

        {patients.map((p) => (
          <div
            key={p._id}
            className='grid grid-cols-[2fr_2fr_1fr_1fr_1fr_1.5fr] gap-2 py-3 px-5 border-b items-center text-gray-700 hover:bg-gray-50 min-w-[700px]'
          >
            <p className='font-medium'>{p.name}</p>
            <p className='text-xs text-gray-500 truncate'>{p.email}</p>
            <div>
              <span
                className={`text-[11px] px-2 py-0.5 rounded-full ${
                  p.status === 'suspended' ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-700'
                }`}
              >
                {p.status || 'active'}
              </span>
            </div>
            <p className='text-xs text-gray-500'>{new Date(p.createdAt).toLocaleDateString()}</p>
            <p className='text-xs font-medium'>{p.appointmentCount ?? 0}</p>
            <div className='flex gap-2 text-xs'>
              <button onClick={() => handleViewPatient(p._id)} className='text-blue-600 hover:underline'>
                View
              </button>
              <button
                onClick={() => handleToggleStatus(p)}
                className={p.status === 'suspended' ? 'text-emerald-600 hover:underline' : 'text-red-600 hover:underline'}
              >
                {p.status === 'suspended' ? 'Reactivate' : 'Suspend'}
              </button>
            </div>
          </div>
        ))}
        {patients.length === 0 && <p className='p-6 text-xs text-gray-500'>No patients match this filter.</p>}
      </div>

      {(patientsPagination?.pages ?? 1) > 1 && (
        <div className='flex items-center gap-3 text-xs'>
          <button
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
            className='px-3 py-1 border rounded bg-white disabled:opacity-40'
          >
            Prev
          </button>
          <span>
            Page {page} of {patientsPagination.pages}
          </span>
          <button
            disabled={page >= patientsPagination.pages}
            onClick={() => setPage((p) => p + 1)}
            className='px-3 py-1 border rounded bg-white disabled:opacity-40'
          >
            Next
          </button>
        </div>
      )}

      {selectedDetail && (
        <div className='fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4'>
          <div className='bg-white rounded-xl p-6 max-w-lg w-full space-y-3 text-sm'>
            <div className='flex justify-between items-center border-b pb-2'>
              <h2 className='font-semibold text-gray-800'>Patient Account: {selectedDetail.patient.name}</h2>
              <button onClick={() => setSelectedDetail(null)} className='text-xs border px-2.5 py-1 rounded'>
                Close
              </button>
            </div>
            <div className='text-xs text-gray-600 space-y-1'>
              <p><strong>Email:</strong> {selectedDetail.patient.email}</p>
              <p><strong>Account Status:</strong> {selectedDetail.patient.status}</p>
              <p><strong>Registered:</strong> {new Date(selectedDetail.patient.createdAt).toLocaleString()}</p>
              <p><strong>Total Appointments:</strong> {selectedDetail.patient.appointmentCount}</p>
              <p className='text-[11px] text-amber-700 pt-1'>
                Sensitive clinical reports and AI medical conversations are excluded from admin account views per RBAC privacy policy.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Patients;
