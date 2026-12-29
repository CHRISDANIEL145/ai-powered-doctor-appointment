import axios from "axios";
import { createContext, useState } from "react";
import { toast } from "react-toastify";

export const AdminContext = createContext();

const AdminContextProvider = (props) => {
    const backendUrl = import.meta.env.VITE_BACKEND_URL;

    const [aToken, setAToken] = useState(localStorage.getItem('aToken') ? localStorage.getItem('aToken') : '');
    const [appointments, setAppointments] = useState([]);
    const [appointmentsPagination, setAppointmentsPagination] = useState({ page: 1, pages: 1, total: 0 });
    const [doctors, setDoctors] = useState([]);
    const [doctorsPagination, setDoctorsPagination] = useState({ page: 1, pages: 1, total: 0 });
    const [patients, setPatients] = useState([]);
    const [patientsPagination, setPatientsPagination] = useState({ page: 1, pages: 1, total: 0 });
    const [dashData, setDashData] = useState(false);

    const getAllDoctors = async (params = {}) => {
        try {
            const { data } = await axios.get(`${backendUrl}/api/admin/all-doctors`, {
                params,
                headers: { aToken }
            });
            if (data.success) {
                setDoctors(data.doctors || []);
                if (data.pagination) setDoctorsPagination(data.pagination);
            } else {
                toast.error(data.message);
            }
        } catch (error) {
            toast.error(error.response?.data?.message || error.message);
        }
    };

    const updateDoctor = async (docId, payload) => {
        try {
            const { data } = await axios.patch(`${backendUrl}/api/admin/doctors/${docId}`, payload, {
                headers: { aToken }
            });
            if (data.success) {
                toast.success(data.message);
                await getAllDoctors();
                return data.doctor;
            }
            toast.error(data.message);
        } catch (error) {
            toast.error(error.response?.data?.message || error.message);
        }
        return null;
    };

    const changeAvailability = async (docId) => {
        try {
            const { data } = await axios.post(
                `${backendUrl}/api/admin/change-availability`,
                { docId },
                { headers: { aToken } }
            );
            if (data.success) {
                toast.success(data.message);
                await getAllDoctors();
            } else {
                toast.error(data.message);
            }
        } catch (error) {
            toast.error(error.response?.data?.message || error.message);
        }
    };

    const updateAccountStatus = async (role, targetId, status, reason = '') => {
        try {
            const { data } = await axios.patch(
                `${backendUrl}/api/admin/accounts/${role}/${targetId}/status`,
                { status, reason },
                { headers: { aToken } }
            );
            if (data.success) {
                toast.success(data.message);
                return true;
            }
            toast.error(data.message);
        } catch (error) {
            toast.error(error.response?.data?.message || error.message);
        }
        return false;
    };

    const getAllAppointments = async (params = {}) => {
        try {
            const { data } = await axios.get(`${backendUrl}/api/admin/appointments`, {
                params,
                headers: { aToken }
            });
            if (data.success) {
                setAppointments(data.appointments || []);
                if (data.pagination) setAppointmentsPagination(data.pagination);
            } else {
                toast.error(data.message);
            }
        } catch (error) {
            toast.error(error.response?.data?.message || error.message);
        }
    };

    const cancelAppointment = async (appointmentId) => {
        try {
            const { data } = await axios.post(
                `${backendUrl}/api/admin/cancel-appointment`,
                { appointmentId },
                { headers: { aToken } }
            );
            if (data.success) {
                toast.success(data.message);
                await Promise.all([getAllAppointments(), getDashData()]);
            } else {
                toast.error(data.message);
            }
        } catch (error) {
            toast.error(error.response?.data?.message || error.message);
        }
    };

    const getDashData = async (params = {}) => {
        try {
            const { data } = await axios.get(`${backendUrl}/api/admin/dashboard`, {
                params,
                headers: { aToken }
            });
            if (data.success) {
                setDashData(data.dashData);
            } else {
                toast.error(data.message);
            }
        } catch (error) {
            toast.error(error.response?.data?.message || error.message);
        }
    };

    const getPatients = async (params = {}) => {
        try {
            const { data } = await axios.get(`${backendUrl}/api/admin/patients`, {
                params,
                headers: { aToken }
            });
            if (data.success) {
                setPatients(data.patients || []);
                if (data.pagination) setPatientsPagination(data.pagination);
            } else {
                toast.error(data.message);
            }
        } catch (error) {
            toast.error(error.response?.data?.message || error.message);
        }
    };

    const getPatientDetail = async (patientId) => {
        try {
            const { data } = await axios.get(`${backendUrl}/api/admin/patients/${patientId}`, {
                headers: { aToken }
            });
            if (data.success) return data;
        } catch (error) {
            toast.error(error.response?.data?.message || error.message);
        }
        return null;
    };

    const getKnowledgeSources = async () => {
        try {
            const { data } = await axios.get(`${backendUrl}/api/admin/knowledge`, {
                headers: { aToken }
            });
            if (data.success) return data;
        } catch (error) {
            toast.error(error.response?.data?.message || error.message);
        }
        return { sources: [], indexStats: null };
    };

    const createKnowledgeSource = async (payload) => {
        try {
            const { data } = await axios.post(`${backendUrl}/api/admin/knowledge`, payload, {
                headers: { aToken }
            });
            if (data.success) {
                toast.success('Submitted knowledge source for review');
                return data.source;
            }
            toast.error(data.message);
        } catch (error) {
            toast.error(error.response?.data?.message || error.message);
        }
        return null;
    };

    const updateKnowledgeSourceStatus = async (sourceId, status) => {
        try {
            const { data } = await axios.patch(
                `${backendUrl}/api/admin/knowledge/${sourceId}/status`,
                { status },
                { headers: { aToken } }
            );
            if (data.success) {
                toast.success(`Source status updated to ${status}`);
                return data;
            }
            toast.error(data.message);
        } catch (error) {
            toast.error(error.response?.data?.message || error.message);
        }
        return null;
    };

    const rebuildKnowledgeIndex = async () => {
        try {
            const { data } = await axios.post(
                `${backendUrl}/api/admin/knowledge/rebuild`,
                {},
                { headers: { aToken } }
            );
            if (data.success) {
                toast.success('FAISS index rebuilt successfully');
                return data;
            }
            toast.error(data.error || 'Rebuild failed');
        } catch (error) {
            toast.error(error.response?.data?.error || error.response?.data?.message || error.message);
        }
        return null;
    };

    const value = {
        aToken,
        setAToken,
        backendUrl,
        doctors,
        doctorsPagination,
        getAllDoctors,
        updateDoctor,
        changeAvailability,
        updateAccountStatus,
        appointments,
        appointmentsPagination,
        getAllAppointments,
        cancelAppointment,
        dashData,
        getDashData,
        patients,
        patientsPagination,
        getPatients,
        getPatientDetail,
        getKnowledgeSources,
        createKnowledgeSource,
        updateKnowledgeSourceStatus,
        rebuildKnowledgeIndex
    };

    return <AdminContext.Provider value={value}>{props.children}</AdminContext.Provider>;
};

export default AdminContextProvider;
