import React, { useContext, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AppContext } from '../context/AppContext';
import { toast } from 'react-toastify';

const Verify = () => {

    const [searchParams] = useSearchParams();
    const success = searchParams.get("success");
    const appointmentId = searchParams.get("appointmentId");
    const { token } = useContext(AppContext);
    const navigate = useNavigate();

    useEffect(() => {
        // Stripe backend integration is disabled in Phase 2; redirect cleanly if visited
        if (token && appointmentId && success) {
            toast.info('Stripe verification is unavailable. Please use Razorpay from My Appointments.');
        }
        navigate("/my-appointments");
    }, [token, appointmentId, success, navigate]);

    return (
        <div className='min-h-[60vh] flex items-center justify-center'>
            <div className="w-20 h-20 border-4 border-gray-300 border-t-4 border-t-primary rounded-full animate-spin"></div>
        </div>
    );
};

export default Verify;
