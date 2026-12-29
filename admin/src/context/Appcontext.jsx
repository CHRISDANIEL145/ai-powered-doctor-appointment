import { createContext } from "react";

export const AppContext = createContext();

const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const AppContextProvider = (props) => {

    const currency = import.meta.env.VITE_CURRENCY;
    const backendUrl = import.meta.env.VITE_BACKEND_URL;

    // Function to format the date eg. ( 20_1_2026 => 20 Jan 2026 )
    const slotDateFormat = (slotDate) => {
        if (!slotDate || typeof slotDate !== 'string') return '';
        const dateArray = slotDate.split('_');
        const monthIndex = Number(dateArray[1]) - 1;
        const monthName = months[monthIndex] || dateArray[1] || '';
        return `${dateArray[0]} ${monthName} ${dateArray[2] || ''}`.trim();
    };

    const formatSlotTime = (slotTime) => {
        const match24 = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(slotTime || '').trim());
        if (!match24) return slotTime || '';
        const hour = Number(match24[1]);
        const minute = match24[2];
        const period = hour >= 12 ? 'PM' : 'AM';
        const hour12 = hour % 12 === 0 ? 12 : hour % 12;
        return `${String(hour12).padStart(2, '0')}:${minute} ${period}`;
    };

    // Function to calculate the age from ISO or YYYY-MM-DD dob
    const calculateAge = (dob) => {
        if (!dob || dob === 'Not Selected') return 'N/A';
        const birthDate = new Date(dob);
        if (Number.isNaN(birthDate.getTime())) return 'N/A';
        const today = new Date();
        let age = today.getFullYear() - birthDate.getFullYear();
        const m = today.getMonth() - birthDate.getMonth();
        if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) {
            age--;
        }
        return age >= 0 ? age : 'N/A';
    };

    const value = {
        backendUrl,
        currency,
        slotDateFormat,
        formatSlotTime,
        calculateAge,
    };

    return (
        <AppContext.Provider value={value}>
            {props.children}
        </AppContext.Provider>
    );

};

export default AppContextProvider;
