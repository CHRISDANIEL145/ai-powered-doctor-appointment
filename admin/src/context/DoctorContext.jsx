import { createContext, useState } from "react";
import axios from 'axios';
import { toast } from 'react-toastify';

export const DoctorContext = createContext();

const DoctorContextProvider = (props) => {

    const backendUrl = import.meta.env.VITE_BACKEND_URL;

    const [dToken, setDToken] = useState(localStorage.getItem('dToken') ? localStorage.getItem('dToken') : '');
    const [appointments, setAppointments] = useState([]);
    const [dashData, setDashData] = useState(false);
    const [profileData, setProfileData] = useState(false);

    // Getting Doctor appointment data from Database using API
    const getAppointments = async () => {
        try {
            const { data } = await axios.get(backendUrl + '/api/doctor/appointments', { headers: { dToken } });

            if (data.success) {
                setAppointments(data.appointments);
            } else {
                toast.error(data.message);
            }
        } catch (error) {
            console.error(error);
            toast.error(error.response?.data?.message || error.message);
        }
    };

    // Getting Doctor profile data from Database using API
    const getProfileData = async () => {
        try {
            const { data } = await axios.get(backendUrl + '/api/doctor/profile', { headers: { dToken } });
            if (data.success) {
                setProfileData(data.profileData);
            } else {
                toast.error(data.message);
            }
        } catch (error) {
            console.error(error);
            toast.error(error.response?.data?.message || error.message);
        }
    };

    // Function to cancel doctor appointment using API
    const cancelAppointment = async (appointmentId) => {
        try {
            const { data } = await axios.post(
                backendUrl + '/api/doctor/cancel-appointment',
                { appointmentId },
                { headers: { dToken } }
            );

            if (data.success) {
                toast.success(data.message);
                await Promise.all([getAppointments(), getDashData()]);
            } else {
                toast.error(data.message);
            }
        } catch (error) {
            toast.error(error.response?.data?.message || error.message);
            console.error(error);
        }
    };

    // Function to Mark appointment completed using API
    const completeAppointment = async (appointmentId) => {
        try {
            const { data } = await axios.post(
                backendUrl + '/api/doctor/complete-appointment',
                { appointmentId },
                { headers: { dToken } }
            );

            if (data.success) {
                toast.success(data.message);
                await Promise.all([getAppointments(), getDashData()]);
            } else {
                toast.error(data.message);
            }
        } catch (error) {
            toast.error(error.response?.data?.message || error.message);
            console.error(error);
        }
    };

    // Getting Doctor dashboard data using API
    const getDashData = async () => {
        try {
            const { data } = await axios.get(backendUrl + '/api/doctor/dashboard', { headers: { dToken } });

            if (data.success) {
                setDashData(data.dashData);
            } else {
                toast.error(data.message);
            }
        } catch (error) {
            console.error(error);
            toast.error(error.response?.data?.message || error.message);
        }
    };

    // Toggle authenticated doctor's own availability
    const toggleMyAvailability = async () => {
        try {
            const { data } = await axios.post(
                backendUrl + '/api/doctor/change-availability',
                {},
                { headers: { dToken } }
            );
            if (data.success) {
                toast.success(data.message);
                await Promise.all([getDashData(), getProfileData()]);
            } else {
                toast.error(data.message);
            }
        } catch (error) {
            toast.error(error.response?.data?.message || error.message);
        }
    };

    // Fetch consented patient health info, shared reports, unverified AI pre-visit summary, and consultation notes
    const getPreVisitSummary = async (appointmentId) => {
        try {
            const { data } = await axios.get(
                `${backendUrl}/api/doctor/appointments/${appointmentId}/previsit`,
                { headers: { dToken } }
            );
            if (data.success) return data;
            toast.error(data.message);
        } catch (error) {
            toast.error(error.response?.data?.message || error.message);
        }
        return null;
    };

    // Mark patient shared report as reviewed / needs attention
    const reviewPatientDocument = async (documentId, status, reviewNote = '') => {
        try {
            const { data } = await axios.patch(
                `${backendUrl}/api/documents/${documentId}/review`,
                { status, reviewNote },
                { headers: { dToken } }
            );
            if (data.success) {
                toast.success(data.message);
                return data.document;
            }
            toast.error(data.message);
        } catch (error) {
            toast.error(error.response?.data?.message || error.message);
        }
        return null;
    };

    // Download decrypted original document (authorized doctor only)
    const downloadPatientDocument = async (documentId, originalName) => {
        try {
            const response = await axios.get(`${backendUrl}/api/documents/${documentId}/download`, {
                headers: { dToken },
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
            toast.error(error.response?.data?.message || 'Unable to download document');
        }
    };

    // Save manual clinician consultation note linked strictly to appointment
    const saveConsultationNote = async (appointmentId, payload) => {
        try {
            const { data } = await axios.post(
                `${backendUrl}/api/doctor/appointments/${appointmentId}/consultation-note`,
                payload,
                { headers: { dToken } }
            );
            if (data.success) {
                toast.success(data.message);
                return data.note;
            }
            toast.error(data.message);
        } catch (error) {
            toast.error(error.response?.data?.message || error.message);
        }
        return null;
    };

    // Function to logout doctor
    const logoutDoctor = () => {
        setDToken('');
        setAppointments([]);
        setDashData(false);
        setProfileData(false);
        localStorage.removeItem('dToken');
        localStorage.removeItem('dRefreshToken');
    };

    const value = {
        dToken, setDToken, backendUrl,
        appointments,
        getAppointments,
        cancelAppointment,
        completeAppointment,
        toggleMyAvailability,
        getPreVisitSummary,
        reviewPatientDocument,
        downloadPatientDocument,
        saveConsultationNote,
        dashData, getDashData,
        profileData, setProfileData,
        getProfileData,
        logoutDoctor,
    };

    return (
        <DoctorContext.Provider value={value}>
            {props.children}
        </DoctorContext.Provider>
    );

};

export default DoctorContextProvider;
