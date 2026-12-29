import { createContext, useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "react-toastify";
import axios from 'axios';

export const AppContext = createContext();

const AppContextProvider = (props) => {

    const currencySymbol = '₹';
    const backendUrl = import.meta.env.VITE_BACKEND_URL;

    const [doctors, setDoctors] = useState([]);
    const [token, setToken] = useState(localStorage.getItem('token') ? localStorage.getItem('token') : '');
    const [userData, setUserData] = useState(false);

    // Getting Doctors using API
    const getDoctosData = useCallback(async (signal) => {
        try {
            const { data } = await axios.get(backendUrl + '/api/doctor/list', { signal });
            if (data.success) {
                setDoctors(data.doctors);
            } else {
                toast.error(data.message);
            }
        } catch (error) {
            if (axios.isCancel(error) || error.name === 'CanceledError' || error.name === 'AbortError') return;
            console.error(error);
            toast.error(error.response?.data?.message || error.message);
        }
    }, [backendUrl]);

    // Getting User Profile using API
    const loadUserProfileData = useCallback(async (signal) => {
        try {
            const { data } = await axios.get(backendUrl + '/api/user/get-profile', { headers: { token }, signal });

            if (data.success) {
                setUserData(data.userData);
            } else {
                toast.error(data.message);
            }
        } catch (error) {
            if (axios.isCancel(error) || error.name === 'CanceledError' || error.name === 'AbortError') return;
            console.error(error);
            if (error.response?.status === 401 || error.response?.status === 403) {
                localStorage.removeItem('token');
                setToken('');
                setUserData(false);
            } else {
                toast.error(error.response?.data?.message || error.message);
            }
        }
    }, [backendUrl, token]);

    useEffect(() => {
        const controller = new AbortController();
        getDoctosData(controller.signal);
        return () => controller.abort();
    }, [getDoctosData]);

    useEffect(() => {
        if (token) {
            const controller = new AbortController();
            loadUserProfileData(controller.signal);
            return () => controller.abort();
        } else {
            setUserData(false);
        }
    }, [token, loadUserProfileData]);

    const value = useMemo(() => ({
        doctors, getDoctosData,
        currencySymbol,
        backendUrl,
        token, setToken,
        userData, setUserData, loadUserProfileData
    }), [doctors, getDoctosData, backendUrl, token, userData, loadUserProfileData]);

    return (
        <AppContext.Provider value={value}>
            {props.children}
        </AppContext.Provider>
    );
};

export default AppContextProvider;
