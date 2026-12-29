import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import axios from 'axios';

import { AppContext } from '../context/AppContext';
import Login from '../pages/Login';
import Doctors from '../pages/Doctor';
import Appointment from '../pages/Appointment';
import MyAppointments from '../pages/MyAppointments';

vi.mock('axios');
vi.mock('react-toastify', () => ({
    toast: {
        success: vi.fn(),
        error: vi.fn(),
        warning: vi.fn(),
        info: vi.fn()
    }
}));

const sampleDoctors = [
    {
        _id: 'doc1',
        name: 'Dr. Alice Physician',
        speciality: 'General physician',
        degree: 'MBBS, MD',
        experience: '5 Years',
        about: 'Primary care doctor',
        fees: 500,
        available: true,
        image: 'https://example.com/doc1.png',
        slots_booked: {}
    },
    {
        _id: 'doc2',
        name: 'Dr. Bob Neuro',
        speciality: 'Neurologist',
        degree: 'MBBS, DM',
        experience: '10 Years',
        about: 'Neuro specialist',
        fees: 1000,
        available: true,
        image: 'https://example.com/doc2.png',
        slots_booked: {}
    }
];

describe('Patient Frontend Phase 2 Workflows', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        localStorage.clear();
        window.scrollTo = vi.fn();
    });

    afterEach(() => {
        cleanup();
    });

    it('supports patient login and updates token state', async () => {
        const setToken = vi.fn();
        axios.post.mockResolvedValueOnce({ data: { success: true, token: 'jwt_patient_token' } });

        render(
            <MemoryRouter initialEntries={['/login']}>
                <AppContext.Provider value={{ backendUrl: 'http://localhost:4000', token: '', setToken }}>
                    <Routes>
                        <Route path='/login' element={<Login />} />
                        <Route path='/' element={<div>Home Page</div>} />
                    </Routes>
                </AppContext.Provider>
            </MemoryRouter>
        );

        fireEvent.click(screen.getByText('Login here'));
        const inputs = document.querySelectorAll('input');
        fireEvent.change(inputs[0], { target: { value: 'patient@test.com' } });
        fireEvent.change(inputs[1], { target: { value: 'Password123!' } });
        fireEvent.click(screen.getByRole('button', { name: 'Login' }));

        await waitFor(() => {
            expect(axios.post).toHaveBeenCalledWith('http://localhost:4000/api/user/login', {
                email: 'patient@test.com',
                password: 'Password123!'
            });
            expect(setToken).toHaveBeenCalledWith('jwt_patient_token');
            expect(localStorage.getItem('token')).toBe('jwt_patient_token');
        });
    });

    it('filters doctors by specialty URL and navigates to appointment page', async () => {
        render(
            <MemoryRouter initialEntries={['/doctors/general-physician']}>
                <AppContext.Provider value={{ doctors: sampleDoctors }}>
                    <Routes>
                        <Route path='/doctors/:speciality' element={<Doctors />} />
                        <Route path='/appointment/:docId' element={<div>Doctor Booking View</div>} />
                    </Routes>
                </AppContext.Provider>
            </MemoryRouter>
        );

        expect(screen.getByText('Dr. Alice Physician')).toBeInTheDocument();
        expect(screen.queryByText('Dr. Bob Neuro')).not.toBeInTheDocument();

        fireEvent.click(screen.getByText('Dr. Alice Physician'));
        expect(screen.getByText('Doctor Booking View')).toBeInTheDocument();
    });

    it('renders future booking slots cleanly and submits canonical booking payload', async () => {
        const getDoctosData = vi.fn().mockResolvedValue(undefined);
        axios.post.mockResolvedValueOnce({ data: { success: true, message: 'Appointment Booked' } });

        render(
            <MemoryRouter initialEntries={['/appointment/doc1']}>
                <AppContext.Provider
                    value={{
                        doctors: sampleDoctors,
                        currencySymbol: '₹',
                        backendUrl: 'http://localhost:4000',
                        token: 'patient_jwt',
                        getDoctosData
                    }}
                >
                    <Routes>
                        <Route path='/appointment/:docId' element={<Appointment />} />
                        <Route path='/my-appointments' element={<div>My Appointments View</div>} />
                    </Routes>
                </AppContext.Provider>
            </MemoryRouter>
        );

        expect(screen.getByText('Dr. Alice Physician')).toBeInTheDocument();
        // Select tomorrow's date pill so '10:00 am' is guaranteed available regardless of test execution time of day
        const tomorrow = new Date();
        tomorrow.setDate(tomorrow.getDate() + 1);
        const tomorrowDays = screen.getAllByText(String(tomorrow.getDate()));
        fireEvent.click(tomorrowDays[tomorrowDays.length - 1]);
        const slotButton = screen.getByText('10:00 am');
        fireEvent.click(slotButton);
        fireEvent.click(screen.getByRole('button', { name: 'Book an appointment' }));

        await waitFor(() => {
            expect(axios.post).toHaveBeenCalledTimes(1);
            const [url, body, config] = axios.post.mock.calls[0];
            expect(url).toBe('http://localhost:4000/api/user/book-appointment');
            expect(body.docId).toBe('doc1');
            expect(body.slotTime).toBe('10:00');
            expect(body.slotDate).toMatch(/^\d{1,2}_\d{1,2}_\d{4}$/);
            expect(config.headers.token).toBe('patient_jwt');
            expect(config.headers['Idempotency-Key']).toBeTruthy();
        });
    });

    it('formats Jan/Dec dates accurately, disables Stripe, and cancels appointments', async () => {
        const getDoctosData = vi.fn().mockResolvedValue(undefined);
        axios.get.mockResolvedValueOnce({
            data: {
                success: true,
                appointments: [
                    {
                        _id: 'apt1',
                        slotDate: '15_1_2027',
                        slotTime: '14:30',
                        cancelled: false,
                        payment: false,
                        isCompleted: false,
                        docData: {
                            name: 'Dr. Alice Physician',
                            speciality: 'General physician',
                            image: 'doc1.png',
                            address: { line1: 'Main St', line2: 'City' }
                        }
                    },
                    {
                        _id: 'apt2',
                        slotDate: '20_12_2027',
                        slotTime: '10:00',
                        cancelled: true,
                        payment: false,
                        isCompleted: false,
                        docData: {
                            name: 'Dr. Bob Neuro',
                            speciality: 'Neurologist',
                            image: 'doc2.png',
                            address: { line1: '2nd St', line2: 'City' }
                        }
                    }
                ]
            }
        });
        axios.post.mockResolvedValueOnce({ data: { success: true, message: 'Appointment Cancelled' } });
        axios.get.mockResolvedValueOnce({ data: { success: true, appointments: [] } });

        render(
            <MemoryRouter initialEntries={['/my-appointments']}>
                <AppContext.Provider value={{ backendUrl: 'http://localhost:4000', token: 'patient_jwt', getDoctosData }}>
                    <MyAppointments />
                </AppContext.Provider>
            </MemoryRouter>
        );

        await waitFor(() => {
            expect(screen.getByText(/15 Jan 2027 \| 02:30 PM/)).toBeInTheDocument();
            expect(screen.getByText(/20 Dec 2027 \| 10:00 AM/)).toBeInTheDocument();
            expect(screen.getByText('Appointment cancelled')).toBeInTheDocument();
        });

        // Open Pay Online options and verify Stripe is disabled
        fireEvent.click(screen.getByRole('button', { name: 'Pay Online' }));
        expect(screen.getByText('Unavailable')).toBeInTheDocument();

        // Cancel appointment
        fireEvent.click(screen.getByRole('button', { name: 'Cancel appointment' }));
        await waitFor(() => {
            expect(axios.post).toHaveBeenCalledWith(
                'http://localhost:4000/api/user/cancel-appointment',
                { appointmentId: 'apt1' },
                { headers: { token: 'patient_jwt' } }
            );
        });
    });
});
