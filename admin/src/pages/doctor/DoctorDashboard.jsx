import React, { useContext, useEffect } from 'react';
import { DoctorContext } from '../../context/DoctorContext';
import { assets } from '../../assets/assets';
import { AppContext } from '../../context/AppContext';

const DoctorDashboard = () => {
  const { dToken, dashData, getDashData, cancelAppointment, completeAppointment, toggleMyAvailability } =
    useContext(DoctorContext);
  const { slotDateFormat, currency } = useContext(AppContext);

  useEffect(() => {
    if (dToken) {
      getDashData();
    }
  }, [dToken]);

  return (
    dashData && (
      <div className='m-5 space-y-6'>
        {/* Top Metrics */}
        <div className='flex flex-wrap gap-3'>
          <div className='flex items-center gap-2 bg-white p-4 min-w-48 rounded border-2 border-gray-100'>
            <img className='w-12' src={assets.earning_icon} alt='' />
            <div>
              <p className='text-xl font-semibold text-gray-600'>
                {currency} {dashData.earnings || 0}
              </p>
              <p className='text-gray-400 text-xs'>Earnings</p>
            </div>
          </div>

          <div className='flex items-center gap-2 bg-white p-4 min-w-48 rounded border-2 border-gray-100'>
            <img className='w-12' src={assets.appointments_icon} alt='' />
            <div>
              <p className='text-xl font-semibold text-gray-600'>{dashData.todayAppointments ?? 0}</p>
              <p className='text-gray-400 text-xs'>Today&apos;s Appointments</p>
            </div>
          </div>

          <div className='flex items-center gap-2 bg-white p-4 min-w-48 rounded border-2 border-gray-100'>
            <img className='w-12' src={assets.appointments_icon} alt='' />
            <div>
              <p className='text-xl font-semibold text-gray-600'>
                {dashData.upcomingCount ?? 0} / {dashData.completedCount ?? 0} / {dashData.cancelledCount ?? 0}
              </p>
              <p className='text-gray-400 text-xs'>Upcoming / Done / Cancelled</p>
            </div>
          </div>

          <div className='flex items-center gap-2 bg-white p-4 min-w-48 rounded border-2 border-gray-100'>
            <img className='w-12' src={assets.patients_icon} alt='' />
            <div>
              <p className='text-xl font-semibold text-gray-600'>{dashData.patients || 0}</p>
              <p className='text-gray-400 text-xs'>Distinct Patients</p>
            </div>
          </div>

          <div className='bg-white p-4 rounded border-2 border-gray-100 flex flex-col justify-center gap-1'>
            <div className='flex items-center gap-2'>
              <label className='flex items-center gap-2 text-sm font-medium text-gray-700 cursor-pointer'>
                <input
                  type='checkbox'
                  checked={Boolean(dashData.available)}
                  onChange={toggleMyAvailability}
                />
                <span>{dashData.available ? 'Accepting Bookings' : 'Unavailable'}</span>
              </label>
            </div>
            <span
              className={`text-[11px] px-2 py-0.5 rounded-full w-fit ${
                dashData.verificationStatus === 'verified'
                  ? 'bg-emerald-100 text-emerald-700'
                  : 'bg-amber-100 text-amber-800'
              }`}
            >
              Credential Status: {String(dashData.verificationStatus || 'pending').toUpperCase()}
            </span>
          </div>
        </div>

        {/* Latest Bookings */}
        <div className='bg-white'>
          <div className='flex items-center gap-2.5 px-4 py-4 rounded-t border'>
            <img src={assets.list_icon} alt='' />
            <p className='font-semibold'>Latest Bookings</p>
          </div>

          <div className='pt-2 border border-t-0'>
            {(dashData.latestAppointments || []).map((item, index) => (
              <div className='flex items-center px-6 py-3 gap-3 hover:bg-gray-50 border-b last:border-b-0' key={item._id || index}>
                <img className='rounded-full w-10 h-10 object-cover' src={item.userData?.image} alt='' />
                <div className='flex-1 text-sm'>
                  <p className='text-gray-800 font-medium'>{item.userData?.name}</p>
                  <p className='text-gray-600 text-xs'>
                    Booking on {slotDateFormat(item.slotDate)} · {item.slotTime}
                  </p>
                </div>
                {item.cancelled ? (
                  <p className='text-red-400 text-xs font-medium'>Cancelled</p>
                ) : item.isCompleted ? (
                  <p className='text-green-600 text-xs font-medium'>Completed</p>
                ) : (
                  <div className='flex'>
                    <img onClick={() => cancelAppointment(item._id)} className='w-10 cursor-pointer' src={assets.cancel_icon} alt='Cancel' />
                    <img onClick={() => completeAppointment(item._id)} className='w-10 cursor-pointer' src={assets.tick_icon} alt='Complete' />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    )
  );
};

export default DoctorDashboard;
