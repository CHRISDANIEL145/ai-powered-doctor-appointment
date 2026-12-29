import React, { useContext, useEffect, useState } from 'react';
import { assets } from '../../assets/assets';
import { AdminContext } from '../../context/AdminContext';
import { AppContext } from '../../context/AppContext';

const Dashboard = () => {
  const { aToken, getDashData, cancelAppointment, dashData } = useContext(AdminContext);
  const { slotDateFormat, currency } = useContext(AppContext);

  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  useEffect(() => {
    if (aToken) {
      getDashData();
    }
  }, [aToken]);

  const handleApplyDateFilter = (e) => {
    e.preventDefault();
    getDashData({
      ...(fromDate ? { from: fromDate } : {}),
      ...(toDate ? { to: toDate } : {})
    });
  };

  return (
    dashData && (
      <div className='m-5 space-y-6 w-full max-w-6xl'>
        {/* Date Filter */}
        <form onSubmit={handleApplyDateFilter} className='flex flex-wrap items-center gap-3 text-xs bg-white p-3 rounded border'>
          <span className='font-medium text-gray-700'>Analytics Window:</span>
          <input type='date' value={fromDate} onChange={(e) => setFromDate(e.target.value)} className='border rounded px-2 py-1' />
          <span>to</span>
          <input type='date' value={toDate} onChange={(e) => setToDate(e.target.value)} className='border rounded px-2 py-1' />
          <button type='submit' className='px-3 py-1 bg-primary text-white rounded'>
            Apply
          </button>
          {(fromDate || toDate) && (
            <button
              type='button'
              onClick={() => {
                setFromDate('');
                setToDate('');
                getDashData({});
              }}
              className='px-2 py-1 border rounded text-gray-600'
            >
              Reset
            </button>
          )}
        </form>

        {/* Core KPI Cards */}
        <div className='grid grid-cols-2 sm:grid-cols-4 gap-3'>
          <div className='flex items-center gap-2 bg-white p-4 rounded border-2 border-gray-100'>
            <img className='w-12' src={assets.doctor_icon} alt='' />
            <div>
              <p className='text-xl font-semibold text-gray-700'>
                {dashData.verifiedDoctors ?? 0} / {dashData.doctors ?? 0}
              </p>
              <p className='text-gray-400 text-xs'>Verified Doctors ({dashData.pendingDoctors ?? 0} pending)</p>
            </div>
          </div>

          <div className='flex items-center gap-2 bg-white p-4 rounded border-2 border-gray-100'>
            <img className='w-12' src={assets.appointments_icon} alt='' />
            <div>
              <p className='text-xl font-semibold text-gray-700'>{dashData.appointments ?? 0}</p>
              <p className='text-gray-400 text-xs'>
                Appointments ({dashData.upcomingAppointments ?? 0} up · {dashData.completedAppointments ?? 0} done ·{' '}
                {dashData.cancelledAppointments ?? 0} canc)
              </p>
            </div>
          </div>

          <div className='flex items-center gap-2 bg-white p-4 rounded border-2 border-gray-100'>
            <img className='w-12' src={assets.patients_icon} alt='' />
            <div>
              <p className='text-xl font-semibold text-gray-700'>{dashData.patients ?? 0}</p>
              <p className='text-gray-400 text-xs'>Registered Patients</p>
            </div>
          </div>

          <div className='flex items-center gap-2 bg-white p-4 rounded border-2 border-gray-100'>
            <img className='w-12' src={assets.earning_icon} alt='' />
            <div>
              <p className='text-xl font-semibold text-gray-700'>
                {currency}
                {dashData.verifiedRevenue ?? 0}
              </p>
              <p className='text-gray-400 text-xs'>Verified Paid Revenue</p>
            </div>
          </div>
        </div>

        {/* Specialty Demand & AI/Document Usage */}
        <div className='grid grid-cols-1 md:grid-cols-2 gap-4 text-sm'>
          <div className='bg-white border rounded p-4 space-y-2'>
            <p className='font-semibold text-gray-800'>Specialty Demand</p>
            {(dashData.specialtyDemand || []).length === 0 ? (
              <p className='text-xs text-gray-500'>No appointments recorded in range.</p>
            ) : (
              dashData.specialtyDemand.map((s) => (
                <div key={s.specialty} className='flex justify-between text-xs border-b py-1'>
                  <span className='text-gray-700'>{s.specialty}</span>
                  <span className='font-semibold'>{s.count}</span>
                </div>
              ))
            )}
          </div>

          <div className='bg-white border rounded p-4 space-y-2'>
            <p className='font-semibold text-gray-800'>AI &amp; Document Usage Metrics (De-identified)</p>
            <div className='grid grid-cols-2 gap-2 text-xs text-gray-700'>
              <p><strong>AI Conversations:</strong> {dashData.aiUsage?.conversationsCount ?? 0}</p>
              <p><strong>Documents Processed:</strong> {dashData.aiUsage?.documentsCount ?? 0}</p>
              <p><strong>Feedback Submissions:</strong> {dashData.aiUsage?.feedbackTotal ?? 0}</p>
              <p><strong>Helpful / Avg Rating:</strong> {dashData.aiUsage?.feedbackHelpful ?? 0} ({dashData.aiUsage?.feedbackAvgRating ?? 0}/5)</p>
            </div>
          </div>
        </div>

        {/* Latest Bookings */}
        <div className='bg-white'>
          <div className='flex items-center gap-2.5 px-4 py-4 rounded-t border'>
            <img src={assets.list_icon} alt='' />
            <p className='font-semibold'>Latest Bookings</p>
          </div>

          <div className='pt-2 border border-t-0'>
            {(dashData.latestAppointments || []).slice(0, 6).map((item, index) => (
              <div className='flex items-center px-6 py-3 gap-3 hover:bg-gray-50 border-b last:border-b-0' key={item._id || index}>
                <img className='rounded-full w-10 h-10 object-cover' src={item.docData?.image} alt='' />
                <div className='flex-1 text-sm'>
                  <p className='text-gray-800 font-medium'>{item.docData?.name}</p>
                  <p className='text-gray-600 text-xs'>Booking on {slotDateFormat(item.slotDate)} · {item.payment ? 'Paid' : 'Unpaid'}</p>
                </div>
                {item.cancelled ? (
                  <p className='text-red-400 text-xs font-medium'>Cancelled</p>
                ) : item.isCompleted ? (
                  <p className='text-green-600 text-xs font-medium'>Completed</p>
                ) : (
                  <img onClick={() => cancelAppointment(item._id)} className='w-10 cursor-pointer' src={assets.cancel_icon} alt='Cancel' />
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    )
  );
};

export default Dashboard;
