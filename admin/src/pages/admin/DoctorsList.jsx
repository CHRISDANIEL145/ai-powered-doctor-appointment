import React, { useContext, useEffect, useState } from 'react';
import axios from 'axios';
import { toast } from 'react-toastify';
import { AdminContext } from '../../context/AdminContext';

const BADGE_STYLES = {
  verified: 'bg-green-100 text-green-700',
  pending: 'bg-amber-100 text-amber-700',
  rejected: 'bg-red-100 text-red-700',
  suspended: 'bg-gray-200 text-gray-700',
  expired: 'bg-orange-100 text-orange-700'
};

const DoctorsList = () => {
  const {
    doctors,
    doctorsPagination,
    changeAvailability,
    aToken,
    getAllDoctors,
    updateDoctor,
    updateAccountStatus,
    backendUrl
  } = useContext(AdminContext);

  const [search, setSearch] = useState('');
  const [verFilter, setVerFilter] = useState('');
  const [page, setPage] = useState(1);

  const [verifyingDoc, setVerifyingDoc] = useState(null);
  const [regNumber, setRegNumber] = useState('');
  const [authority, setAuthority] = useState('');
  const [statusValue, setStatusValue] = useState('verified');

  const [editingDoc, setEditingDoc] = useState(null);
  const [editFees, setEditFees] = useState('');
  const [editExperience, setEditExperience] = useState('');
  const [editAbout, setEditAbout] = useState('');

  useEffect(() => {
    if (aToken) {
      getAllDoctors({ search, verificationStatus: verFilter, page, limit: 24 });
    }
  }, [aToken, verFilter, page]);

  const handleSearch = (e) => {
    e.preventDefault();
    setPage(1);
    getAllDoctors({ search, verificationStatus: verFilter, page: 1, limit: 24 });
  };

  const handleOpenVerify = (doc) => {
    setVerifyingDoc(doc);
    setRegNumber(doc.registrationNumber || '');
    setAuthority(doc.issuingAuthority || '');
    setStatusValue(doc.verificationStatus || 'verified');
  };

  const handleVerifySubmit = async (e) => {
    e.preventDefault();
    if (!verifyingDoc) return;
    try {
      const { data } = await axios.patch(
        `${backendUrl}/api/admin/doctors/${verifyingDoc._id}/verification`,
        {
          verificationStatus: statusValue,
          registrationNumber: regNumber,
          issuingAuthority: authority
        },
        { headers: { aToken } }
      );
      if (data.success) {
        toast.success(data.message);
        setVerifyingDoc(null);
        await getAllDoctors({ search, verificationStatus: verFilter, page, limit: 24 });
      } else {
        toast.error(data.message);
      }
    } catch (error) {
      toast.error(error.response?.data?.message || error.message);
    }
  };

  const handleOpenEdit = (doc) => {
    setEditingDoc(doc);
    setEditFees(doc.fees ?? '');
    setEditExperience(doc.experience || '');
    setEditAbout(doc.about || '');
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (!editingDoc) return;
    const ok = await updateDoctor(editingDoc._id, {
      fees: Number(editFees),
      experience: editExperience,
      about: editAbout
    });
    if (ok) {
      setEditingDoc(null);
      await getAllDoctors({ search, verificationStatus: verFilter, page, limit: 24 });
    }
  };

  const handleSuspendToggle = async (doc) => {
    const nextStatus = doc.status === 'suspended' ? 'active' : 'suspended';
    const ok = await updateAccountStatus('doctor', doc._id, nextStatus, 'Admin credential/account review');
    if (ok) {
      await getAllDoctors({ search, verificationStatus: verFilter, page, limit: 24 });
    }
  };

  return (
    <div className='m-5 w-full max-w-6xl space-y-4'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <h1 className='text-lg font-medium'>All Doctors ({doctorsPagination?.total ?? doctors.length})</h1>
        <form onSubmit={handleSearch} className='flex flex-wrap gap-2 text-xs'>
          <input
            type='text'
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder='Search name, specialty, reg #...'
            className='border rounded px-3 py-1.5 bg-white'
          />
          <select
            value={verFilter}
            onChange={(e) => {
              setVerFilter(e.target.value);
              setPage(1);
            }}
            className='border rounded px-2.5 py-1.5 bg-white'
          >
            <option value=''>All Verifications</option>
            <option value='verified'>Verified</option>
            <option value='pending'>Pending</option>
            <option value='rejected'>Rejected</option>
            <option value='suspended'>Suspended</option>
          </select>
          <button type='submit' className='px-3 py-1.5 bg-primary text-white rounded'>
            Filter
          </button>
        </form>
      </div>

      <div className='w-full flex flex-wrap gap-4 gap-y-6'>
        {doctors.map((item, index) => (
          <div className='border border-[#C9D8FF] rounded-xl w-56 overflow-hidden group bg-white' key={item._id || index}>
            <img className='bg-[#EAEFFF] group-hover:bg-primary transition-all duration-500 h-44 w-full object-cover' src={item.image} alt={item.name} />
            <div className='p-4 space-y-1.5'>
              <div className='flex items-center justify-between gap-1'>
                <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${BADGE_STYLES[item.verificationStatus || 'pending']}`}>
                  {(item.verificationStatus || 'pending').toUpperCase()}
                </span>
                {item.status === 'suspended' && (
                  <span className='text-[10px] px-2 py-0.5 rounded-full bg-red-100 text-red-700'>SUSPENDED</span>
                )}
              </div>
              <p className='text-[#262626] text-base font-medium truncate'>{item.name}</p>
              <p className='text-[#5C5C5C] text-xs'>{item.speciality} · ₹{item.fees}</p>
              <div className='pt-1 flex items-center justify-between text-xs'>
                <label className='flex items-center gap-1 cursor-pointer'>
                  <input onChange={() => changeAvailability(item._id)} type='checkbox' checked={item.available} />
                  <span>Available</span>
                </label>
                <div className='flex gap-2'>
                  <button type='button' onClick={() => handleOpenEdit(item)} className='text-blue-600 underline'>
                    Edit
                  </button>
                  <button type='button' onClick={() => handleOpenVerify(item)} className='text-primary underline'>
                    Verify
                  </button>
                </div>
              </div>
              <button
                type='button'
                onClick={() => handleSuspendToggle(item)}
                className={`text-[11px] pt-1 ${item.status === 'suspended' ? 'text-emerald-600' : 'text-red-500'} hover:underline`}
              >
                {item.status === 'suspended' ? 'Reinstate Account' : 'Suspend Account'}
              </button>
            </div>
          </div>
        ))}
      </div>

      {(doctorsPagination?.pages ?? 1) > 1 && (
        <div className='flex items-center gap-3 text-xs'>
          <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className='px-3 py-1 border rounded bg-white disabled:opacity-40'>
            Prev
          </button>
          <span>Page {page} of {doctorsPagination.pages}</span>
          <button disabled={page >= doctorsPagination.pages} onClick={() => setPage((p) => p + 1)} className='px-3 py-1 border rounded bg-white disabled:opacity-40'>
            Next
          </button>
        </div>
      )}

      {verifyingDoc && (
        <div className='fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4'>
          <form onSubmit={handleVerifySubmit} className='bg-white rounded-xl p-6 w-full max-w-md space-y-4'>
            <h2 className='text-lg font-semibold'>Verify Credentials: {verifyingDoc.name}</h2>
            <div>
              <label className='text-xs text-gray-600 block mb-1'>Verification Status</label>
              <select value={statusValue} onChange={(e) => setStatusValue(e.target.value)} className='w-full border rounded px-3 py-2 text-sm'>
                <option value='verified'>Verified</option>
                <option value='pending'>Pending</option>
                <option value='rejected'>Rejected</option>
                <option value='suspended'>Suspended</option>
                <option value='expired'>Expired</option>
              </select>
            </div>
            <div>
              <label className='text-xs text-gray-600 block mb-1'>Medical Registration / License Number</label>
              <input type='text' value={regNumber} onChange={(e) => setRegNumber(e.target.value)} placeholder='e.g. NMC-123456' className='w-full border rounded px-3 py-2 text-sm' />
            </div>
            <div>
              <label className='text-xs text-gray-600 block mb-1'>Issuing Authority</label>
              <input type='text' value={authority} onChange={(e) => setAuthority(e.target.value)} placeholder='e.g. National Medical Commission' className='w-full border rounded px-3 py-2 text-sm' />
            </div>
            <div className='flex justify-end gap-2 pt-2'>
              <button type='button' onClick={() => setVerifyingDoc(null)} className='px-4 py-1.5 border rounded text-sm'>Cancel</button>
              <button type='submit' className='px-4 py-1.5 bg-primary text-white rounded text-sm'>Save Status</button>
            </div>
          </form>
        </div>
      )}

      {editingDoc && (
        <div className='fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4'>
          <form onSubmit={handleEditSubmit} className='bg-white rounded-xl p-6 w-full max-w-md space-y-3 text-sm'>
            <h2 className='text-lg font-semibold'>Edit Doctor: {editingDoc.name}</h2>
            <div>
              <label className='text-xs text-gray-600 block mb-1'>Consultation Fees</label>
              <input type='number' required value={editFees} onChange={(e) => setEditFees(e.target.value)} className='w-full border rounded px-3 py-1.5' />
            </div>
            <div>
              <label className='text-xs text-gray-600 block mb-1'>Experience</label>
              <input type='text' required value={editExperience} onChange={(e) => setEditExperience(e.target.value)} className='w-full border rounded px-3 py-1.5' />
            </div>
            <div>
              <label className='text-xs text-gray-600 block mb-1'>About</label>
              <textarea rows={3} required value={editAbout} onChange={(e) => setEditAbout(e.target.value)} className='w-full border rounded px-3 py-1.5' />
            </div>
            <div className='flex justify-end gap-2 pt-2'>
              <button type='button' onClick={() => setEditingDoc(null)} className='px-4 py-1.5 border rounded'>Cancel</button>
              <button type='submit' className='px-4 py-1.5 bg-primary text-white rounded'>Save Changes</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default DoctorsList;
