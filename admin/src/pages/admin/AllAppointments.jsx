import React, { useContext, useEffect, useState } from 'react';
import { assets } from '../../assets/assets';
import { AdminContext } from '../../context/AdminContext';
import { AppContext } from '../../context/AppContext';

const AllAppointments = () => {
  const { aToken, appointments, appointmentsPagination, cancelAppointment, getAllAppointments } =
    useContext(AdminContext);
  const { slotDateFormat, formatSlotTime, calculateAge, currency } = useContext(AppContext);

  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [detailApt, setDetailApt] = useState(null);

  useEffect(() => {
    if (aToken) {
      getAllAppointments({ search, status, page, limit: 25 });
    }
  }, [aToken, status, page]);

  const handleSearch = (e) => {
    e.preventDefault();
    setPage(1);
    getAllAppointments({ search, status, page: 1, limit: 25 });
  };

  return (
    <div className='w-full max-w-6xl m-5 space-y-4'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <p className='text-lg font-medium'>
          All Appointments ({appointmentsPagination?.total ?? appointments.length})
        </p>
        <form onSubmit={handleSearch} className='flex flex-wrap gap-2 text-xs'>
          <input
            type='text'
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder='Search patient or doctor...'
            className='border rounded px-3 py-1.5 bg-white'
          />
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className='border rounded px-2.5 py-1.5 bg-white'
          >
            <option value=''>All Statuses</option>
            <option value='upcoming'>Upcoming</option>
            <option value='completed'>Completed</option>
            <option value='cancelled'>Cancelled</option>
          </select>
          <button type='submit' className='px-3 py-1.5 bg-primary text-white rounded'>
            Search
          </button>
        </form>
      </div>

      <div className='bg-white border rounded text-sm max-h-[80vh] overflow-y-scroll'>
        <div className='hidden sm:grid grid-cols-[0.5fr_2.5fr_0.8fr_2.5fr_2.5fr_1fr_1fr_1.5fr] grid-flow-col py-3 px-6 border-b font-medium text-gray-600'>
          <p>#</p>
          <p>Patient</p>
          <p>Age</p>
          <p>Date &amp; Time</p>
          <p>Doctor</p>
          <p>Payment</p>
          <p>Fees</p>
          <p>Action</p>
        </div>
        {appointments.map((item, index) => (
          <div
            className='flex flex-wrap justify-between max-sm:gap-2 sm:grid sm:grid-cols-[0.5fr_2.5fr_0.8fr_2.5fr_2.5fr_1fr_1fr_1.5fr] items-center text-gray-500 py-3 px-6 border-b hover:bg-gray-50'
            key={item._id || index}
          >
            <p className='max-sm:hidden'>{(page - 1) * 25 + index + 1}</p>
            <div className='flex items-center gap-2'>
              <img src={item.userData?.image} className='w-8 h-8 rounded-full object-cover' alt='' />
              <p>{item.userData?.name}</p>
            </div>
            <p className='max-sm:hidden'>{calculateAge(item.userData?.dob)}</p>
            <p>
              {slotDateFormat(item.slotDate)}, {formatSlotTime(item.slotTime)}
            </p>
            <div className='flex items-center gap-2'>
              <img src={item.docData?.image} className='w-8 h-8 rounded-full bg-gray-200 object-cover' alt='' />
              <p>{item.docData?.name}</p>
            </div>
            <span className={`text-xs ${item.payment ? 'text-emerald-700 font-medium' : 'text-amber-700'}`}>
              {item.payment ? 'Paid' : 'Unpaid'}
            </span>
            <p>
              {currency}
              {item.amount}
            </p>
            <div className='flex items-center gap-2'>
              <button onClick={() => setDetailApt(item)} className='text-xs text-blue-600 hover:underline'>
                Details
              </button>
              {item.cancelled ? (
                <p className='text-red-400 text-xs font-medium'>Cancelled</p>
              ) : item.isCompleted ? (
                <p className='text-green-600 text-xs font-medium'>Completed</p>
              ) : (
                <img onClick={() => cancelAppointment(item._id)} className='w-8 cursor-pointer' src={assets.cancel_icon} alt='Cancel' />
              )}
            </div>
          </div>
        ))}
        {appointments.length === 0 && <p className='p-6 text-xs text-gray-500'>No matching appointments found.</p>}
      </div>

      {(appointmentsPagination?.pages ?? 1) > 1 && (
        <div className='flex items-center gap-3 text-xs'>
          <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className='px-3 py-1 border rounded bg-white disabled:opacity-40'>
            Prev
          </button>
          <span>Page {page} of {appointmentsPagination.pages}</span>
          <button disabled={page >= appointmentsPagination.pages} onClick={() => setPage((p) => p + 1)} className='px-3 py-1 border rounded bg-white disabled:opacity-40'>
            Next
          </button>
        </div>
      )}

      {detailApt && (
        <div className='fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4'>
          <div className='bg-white rounded-xl p-6 max-w-md w-full space-y-2 text-xs text-gray-700'>
            <div className='flex justify-between items-center border-b pb-2 mb-2'>
              <h2 className='text-base font-semibold text-gray-800'>Appointment Detail</h2>
              <button onClick={() => setDetailApt(null)} className='border px-2.5 py-1 rounded'>Close</button>
            </div>
            <p><strong>Appointment ID:</strong> {detailApt._id}</p>
            <p><strong>Patient:</strong> {detailApt.userData?.name} ({detailApt.userData?.email})</p>
            <p><strong>Doctor:</strong> {detailApt.docData?.name} — {detailApt.docData?.speciality}</p>
            <p><strong>Slot:</strong> {slotDateFormat(detailApt.slotDate)} at {formatSlotTime(detailApt.slotTime)}</p>
            <p><strong>Payment:</strong> {detailApt.payment ? `Paid (${detailApt.razorpayPaymentId || 'Verified'})` : 'Pending / Unpaid'}</p>
            <p><strong>Status:</strong> {detailApt.cancelled ? `Cancelled (${detailApt.cancelledBy || 'system'})` : detailApt.isCompleted ? 'Completed' : 'Scheduled'}</p>
          </div>
        </div>
      )}
    </div>
  );
};

export default AllAppointments;
