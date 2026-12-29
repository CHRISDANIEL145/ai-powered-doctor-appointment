import React, { useContext, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppContext } from '../context/AppContext';
import axios from 'axios';
import { toast } from 'react-toastify';
import { assets } from '../assets/assets';

const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const formatDisplayTime = (slotTime) => {
    const match24 = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(slotTime || '').trim());
    if (!match24) return slotTime;
    const hour = Number(match24[1]);
    const minute = match24[2];
    const period = hour >= 12 ? 'PM' : 'AM';
    const hour12 = hour % 12 === 0 ? 12 : hour % 12;
    return `${String(hour12).padStart(2, '0')}:${minute} ${period}`;
};

const MyAppointments = () => {

    const { backendUrl, token, getDoctosData } = useContext(AppContext);
    const navigate = useNavigate();

    const [appointments, setAppointments] = useState([]);
    const [payment, setPayment] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [busyId, setBusyId] = useState('');

    // Format slotDate ("20_1_2026" => "20 Jan 2026")
    const slotDateFormat = (slotDate) => {
        if (!slotDate || typeof slotDate !== 'string') return '';
        const dateArray = slotDate.split('_');
        const monthIndex = Number(dateArray[1]) - 1;
        const monthName = months[monthIndex] || dateArray[1] || '';
        return `${dateArray[0]} ${monthName} ${dateArray[2] || ''}`.trim();
    };

    // Getting User Appointments Data Using API
    const getUserAppointments = async () => {
        setIsLoading(true);
        try {
            const { data } = await axios.get(backendUrl + '/api/user/appointments', { headers: { token } });
            if (data.success) {
                setAppointments(data.appointments);
            } else {
                toast.error(data.message);
            }
        } catch (error) {
            console.error(error);
            toast.error(error.response?.data?.message || error.message);
        } finally {
            setIsLoading(false);
        }
    };

    // Cancel appointment and refresh doctor slots
    const cancelAppointment = async (appointmentId) => {
        setBusyId(appointmentId);
        try {
            const { data } = await axios.post(
                backendUrl + '/api/user/cancel-appointment',
                { appointmentId },
                { headers: { token } }
            );

            if (data.success) {
                toast.success(data.message);
                await Promise.all([getUserAppointments(), getDoctosData()]);
            } else {
                toast.error(data.message);
            }
        } catch (error) {
            console.error(error);
            toast.error(error.response?.data?.message || error.message);
        } finally {
            setBusyId('');
        }
    };

    const initPay = (order) => {
        if (!window.Razorpay) {
            toast.error('Razorpay payment script is not loaded');
            return;
        }
        const options = {
            key: import.meta.env.VITE_RAZORPAY_KEY_ID,
            amount: order.amount,
            currency: order.currency,
            name: 'Appointment Payment',
            description: "Appointment Payment",
            order_id: order.id,
            receipt: order.receipt,
            handler: async (response) => {
                try {
                    const { data } = await axios.post(
                        backendUrl + "/api/user/verifyRazorpay",
                        {
                            razorpay_order_id: response.razorpay_order_id,
                            razorpay_payment_id: response.razorpay_payment_id,
                            razorpay_signature: response.razorpay_signature
                        },
                        { headers: { token } }
                    );
                    if (data.success) {
                        toast.success(data.message);
                        setPayment('');
                        navigate('/my-appointments');
                        await getUserAppointments();
                    } else {
                        toast.error(data.message);
                    }
                } catch (error) {
                    console.error(error);
                    toast.error(error.response?.data?.message || error.message);
                }
            }
        };
        const rzp = new window.Razorpay(options);
        rzp.open();
    };

    // Function to make payment using Razorpay
    const appointmentRazorpay = async (appointmentId) => {
        setBusyId(appointmentId);
        try {
            const { data } = await axios.post(
                backendUrl + '/api/user/payment-razorpay',
                { appointmentId },
                { headers: { token } }
            );
            if (data.success) {
                initPay(data.order);
            } else {
                toast.error(data.message);
            }
        } catch (error) {
            console.error(error);
            toast.error(error.response?.data?.message || error.message);
        } finally {
            setBusyId('');
        }
    };

    useEffect(() => {
        if (token) {
            getUserAppointments();
        }
    }, [token]);

    return (
        <div>
            <p className='pb-3 mt-12 text-lg font-medium text-gray-600 border-b'>My appointments</p>
            <div className=''>
                {isLoading ? (
                    <p className='py-8 text-sm text-gray-500'>Loading appointments...</p>
                ) : appointments.length === 0 ? (
                    <p className='py-8 text-sm text-gray-500'>No appointments booked yet.</p>
                ) : appointments.map((item) => (
                    <div key={item._id} className='grid grid-cols-[1fr_2fr] gap-4 sm:flex sm:gap-6 py-4 border-b'>
                        <div>
                            <img className='w-36 bg-[#EAEFFF]' src={item.docData?.image} alt="" />
                        </div>
                        <div className='flex-1 text-sm text-[#5E5E5E]'>
                            <p className='text-[#262626] text-base font-semibold'>{item.docData?.name}</p>
                            <p>{item.docData?.speciality}</p>
                            <p className='text-[#464646] font-medium mt-1'>Address:</p>
                            <p className=''>{item.docData?.address?.line1}</p>
                            <p className=''>{item.docData?.address?.line2}</p>
                            <p className='mt-1'>
                                <span className='text-sm text-[#3C3C3C] font-medium'>Date & Time:</span>{' '}
                                {slotDateFormat(item.slotDate)} | {formatDisplayTime(item.slotTime)}
                            </p>
                        </div>
                        <div></div>
                        <div className='flex flex-col gap-2 justify-end text-sm text-center'>
                            {!item.cancelled && !item.payment && !item.isCompleted && payment !== item._id && (
                                <button
                                    onClick={() => setPayment(item._id)}
                                    disabled={busyId === item._id}
                                    className='text-[#696969] sm:min-w-48 py-2 border rounded hover:bg-primary hover:text-white transition-all duration-300 disabled:opacity-50'
                                >
                                    Pay Online
                                </button>
                            )}
                            {!item.cancelled && !item.payment && !item.isCompleted && payment === item._id && (
                                <>
                                    <button
                                        onClick={() => appointmentRazorpay(item._id)}
                                        disabled={busyId === item._id}
                                        className='text-[#696969] sm:min-w-48 py-2 border rounded hover:bg-gray-100 transition-all duration-300 flex items-center justify-center disabled:opacity-50'
                                    >
                                        <img className='max-w-20 max-h-5' src={assets.razorpay_logo} alt="Pay with Razorpay" />
                                    </button>
                                    <button
                                        type="button"
                                        disabled
                                        title="Stripe payments are currently disabled"
                                        className='text-gray-400 sm:min-w-48 py-2 border rounded bg-gray-50 cursor-not-allowed flex items-center justify-center gap-2 opacity-60'
                                    >
                                        <img className='max-w-16 max-h-4 grayscale' src={assets.stripe_logo} alt="Stripe unavailable" />
                                        <span className='text-xs'>Unavailable</span>
                                    </button>
                                </>
                            )}
                            {!item.cancelled && item.payment && !item.isCompleted && (
                                <button className='sm:min-w-48 py-2 border rounded text-[#696969] bg-[#EAEFFF]'>Paid</button>
                            )}

                            {item.isCompleted && (
                                <button className='sm:min-w-48 py-2 border border-green-500 rounded text-green-500'>Completed</button>
                            )}

                            {!item.cancelled && !item.isCompleted && (
                                <button
                                    onClick={() => cancelAppointment(item._id)}
                                    disabled={busyId === item._id}
                                    className='text-[#696969] sm:min-w-48 py-2 border rounded hover:bg-red-600 hover:text-white transition-all duration-300 disabled:opacity-50'
                                >
                                    {busyId === item._id ? 'Cancelling...' : 'Cancel appointment'}
                                </button>
                            )}
                            {item.cancelled && !item.isCompleted && (
                                <button className='sm:min-w-48 py-2 border border-red-500 rounded text-red-500'>Appointment cancelled</button>
                            )}
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
};

export default MyAppointments;
