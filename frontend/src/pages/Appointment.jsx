import React, { useContext, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AppContext } from '../context/AppContext';
import { assets } from '../assets/assets';
import RelatedDoctors from '../components/RelatedDoctors';
import axios from 'axios';
import { toast } from 'react-toastify';

const formatTime24 = (hour, minute) =>
    `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;

const formatTime12Label = (hour, minute) => {
    const period = hour >= 12 ? 'PM' : 'AM';
    const hour12 = hour % 12 === 0 ? 12 : hour % 12;
    return `${String(hour12).padStart(2, '0')}:${String(minute).padStart(2, '0')} ${period}`;
};

const getTimeMatchAliases = (hour, minute) => {
    const t24 = formatTime24(hour, minute);
    const t12Padded = formatTime12Label(hour, minute);
    const hour12 = hour % 12 === 0 ? 12 : hour % 12;
    const period = hour >= 12 ? 'PM' : 'AM';
    const t12Unpadded = `${hour12}:${String(minute).padStart(2, '0')} ${period}`;
    return [t24, t12Padded, t12Unpadded, t12Padded.toLowerCase(), t12Unpadded.toLowerCase()];
};

const Appointment = () => {

    const { docId } = useParams();
    const { doctors, currencySymbol, backendUrl, token, getDoctosData } = useContext(AppContext);
    const daysOfWeek = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

    const [docInfo, setDocInfo] = useState(null);
    const [docSlots, setDocSlots] = useState([]);
    const [slotIndex, setSlotIndex] = useState(0);
    const [slotTime, setSlotTime] = useState('');
    const [isBooking, setIsBooking] = useState(false);

    const navigate = useNavigate();

    const fetchDocInfo = () => {
        const found = doctors.find((doc) => doc._id === docId) || null;
        setDocInfo(found);
    };

    const getAvailableSlots = () => {
        if (!docInfo) return;

        const today = new Date();
        const slotsByDay = [];
        const bookedMap = docInfo.slots_booked || {};

        for (let i = 0; i < 7; i++) {
            const dayDate = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
            const endTime = new Date(dayDate.getFullYear(), dayDate.getMonth(), dayDate.getDate(), 21, 0, 0, 0);

            const currentDate = new Date(dayDate);
            if (i === 0) {
                const now = new Date();
                if (now.getHours() >= 10) {
                    currentDate.setHours(now.getHours() + 1, now.getMinutes() > 30 ? 30 : 0, 0, 0);
                } else {
                    currentDate.setHours(10, 0, 0, 0);
                }
            } else {
                currentDate.setHours(10, 0, 0, 0);
            }

            const day = dayDate.getDate();
            const month = dayDate.getMonth() + 1;
            const year = dayDate.getFullYear();
            const slotDateKey = `${day}_${month}_${year}`;
            const bookedForDay = bookedMap[slotDateKey] || [];

            const timeSlots = [];
            while (currentDate < endTime) {
                const hour = currentDate.getHours();
                const minute = currentDate.getMinutes();
                const canonicalTime = formatTime24(hour, minute);
                const displayLabel = formatTime12Label(hour, minute);
                const aliases = getTimeMatchAliases(hour, minute);

                const isSlotTaken = bookedForDay.some((booked) => aliases.includes(String(booked).trim()));
                if (!isSlotTaken) {
                    timeSlots.push({
                        datetime: new Date(currentDate),
                        slotDate: slotDateKey,
                        time: canonicalTime,
                        label: displayLabel
                    });
                }

                currentDate.setMinutes(currentDate.getMinutes() + 30);
            }

            // Only include days that actually have bookable slots (prevents empty-day crashes)
            if (timeSlots.length > 0) {
                slotsByDay.push({
                    date: dayDate,
                    slotDate: slotDateKey,
                    slots: timeSlots
                });
            }
        }

        setDocSlots(slotsByDay);
        setSlotIndex(0);
        setSlotTime('');
    };

    const bookAppointment = async () => {
        if (isBooking) return;

        if (!token) {
            toast.warning('Login to book appointment');
            return navigate('/login');
        }

        if (!docInfo?.available) {
            toast.error('Doctor is currently unavailable for booking');
            return;
        }

        const selectedDay = docSlots[slotIndex];
        if (!selectedDay || !selectedDay.slots || selectedDay.slots.length === 0) {
            toast.warning('No available slots for the selected day');
            return;
        }

        if (!slotTime) {
            toast.warning('Please select a time slot');
            return;
        }

        const idempotencyKey =
            typeof crypto !== 'undefined' && crypto.randomUUID
                ? crypto.randomUUID()
                : `${Date.now()}_${Math.random().toString(36).slice(2)}`;

        setIsBooking(true);
        try {
            const { data } = await axios.post(
                backendUrl + '/api/user/book-appointment',
                { docId, slotDate: selectedDay.slotDate, slotTime, idempotencyKey },
                { headers: { token, 'Idempotency-Key': idempotencyKey } }
            );
            if (data.success) {
                toast.success(data.message);
                await getDoctosData();
                navigate('/my-appointments');
            } else {
                toast.error(data.message);
            }
        } catch (error) {
            console.error(error);
            toast.error(error.response?.data?.message || error.message);
            await getDoctosData();
        } finally {
            setIsBooking(false);
        }
    };

    useEffect(() => {
        if (doctors.length > 0) {
            fetchDocInfo();
        }
    }, [doctors, docId]);

    useEffect(() => {
        if (docInfo) {
            getAvailableSlots();
        }
    }, [docInfo]);

    return docInfo ? (
        <div>

            {/* ---------- Doctor Details ----------- */}
            <div className='flex flex-col sm:flex-row gap-4'>
                <div>
                    <img className='bg-primary w-full sm:max-w-72 rounded-lg' src={docInfo.image} alt="" />
                </div>

                <div className='flex-1 border border-[#ADADAD] rounded-lg p-8 py-7 bg-white mx-2 sm:mx-0 mt-[-80px] sm:mt-0'>

                    {/* ----- Doc Info : name, degree, experience ----- */}
                    <p className='flex items-center gap-2 text-3xl font-medium text-gray-700'>
                        {docInfo.name}
                        {docInfo.verificationStatus === 'verified' ? (
                            <img className='w-5' src={assets.verified_icon} title='Verified Practitioner' alt='Verified' />
                        ) : (
                            <span className='text-xs font-normal px-2 py-0.5 rounded-full bg-amber-100 text-amber-800'>
                                Pending Verification
                            </span>
                        )}
                    </p>
                    <div className='flex items-center gap-2 mt-1 text-gray-600'>
                        <p>{docInfo.degree} - {docInfo.speciality}</p>
                        <button className='py-0.5 px-2 border text-xs rounded-full'>{docInfo.experience}</button>
                    </div>

                    {/* ----- Doc About ----- */}
                    <div>
                        <p className='flex items-center gap-1 text-sm font-medium text-[#262626] mt-3'>About <img className='w-3' src={assets.info_icon} alt="" /></p>
                        <p className='text-sm text-gray-600 max-w-[700px] mt-1'>{docInfo.about}</p>
                    </div>

                    <p className='text-gray-600 font-medium mt-4'>Appointment fee: <span className='text-gray-800'>{currencySymbol}{docInfo.fees}</span> </p>
                </div>
            </div>

            {/* Booking slots */}
            <div className='sm:ml-72 sm:pl-4 mt-8 font-medium text-[#565656]'>
                <p>Booking slots</p>
                {docSlots.length > 0 ? (
                    <>
                        <div className='flex gap-3 items-center w-full overflow-x-scroll mt-4'>
                            {docSlots.map((dayItem, index) => (
                                <div
                                    onClick={() => { setSlotIndex(index); setSlotTime(''); }}
                                    key={dayItem.slotDate}
                                    className={`text-center py-6 min-w-16 rounded-full cursor-pointer ${slotIndex === index ? 'bg-primary text-white' : 'border border-[#DDDDDD]'}`}
                                >
                                    <p>{daysOfWeek[dayItem.date.getDay()]}</p>
                                    <p>{dayItem.date.getDate()}</p>
                                </div>
                            ))}
                        </div>

                        <div className='flex items-center gap-3 w-full overflow-x-scroll mt-4'>
                            {docSlots[slotIndex]?.slots.map((item) => (
                                <p
                                    onClick={() => setSlotTime(item.time)}
                                    key={item.time}
                                    className={`text-sm font-light flex-shrink-0 px-5 py-2 rounded-full cursor-pointer ${item.time === slotTime ? 'bg-primary text-white' : 'text-[#949494] border border-[#B4B4B4]'}`}
                                >
                                    {item.label.toLowerCase()}
                                </p>
                            ))}
                        </div>

                        <button
                            onClick={bookAppointment}
                            disabled={isBooking || !docInfo.available}
                            className='bg-primary text-white text-sm font-light px-20 py-3 rounded-full my-6 disabled:opacity-50'
                        >
                            {isBooking ? 'Booking...' : docInfo.available ? 'Book an appointment' : 'Doctor Unavailable'}
                        </button>
                    </>
                ) : (
                    <p className='text-sm text-gray-500 mt-4'>No available booking slots in the next 7 days.</p>
                )}
            </div>

            {/* Listing Related Doctors */}
            <RelatedDoctors speciality={docInfo.speciality} docId={docId} />
        </div>
    ) : null;
};

export default Appointment;
