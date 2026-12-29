import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import axios from 'axios';

import AppContextProvider, { AppContext } from '../context/AppContext';
import { AdminContext } from '../context/AdminContext';
import AddDoctor from '../pages/admin/AddDoctor';
import DoctorsList from '../pages/admin/DoctorsList';

vi.mock('axios');
vi.mock('react-toastify', () => ({
    toast: {
        success: vi.fn(),
        error: vi.fn()
    }
}));

describe('Admin Panel Phase 2 Workflows', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        global.URL.createObjectURL = vi.fn(() => 'blob:mock-url');
    });

    afterEach(() => {
        cleanup();
    });

    it('formats Jan and Dec dates accurately and handles invalid dob in AppContext', () => {
        let ctxValues;
        const Consumer = () => {
            ctxValues = React.useContext(AppContext);
            return null;
        };

        render(
            <AppContextProvider>
                <Consumer />
            </AppContextProvider>
        );

        expect(ctxValues.slotDateFormat('5_1_2027')).toBe('5 Jan 2027');
        expect(ctxValues.slotDateFormat('25_12_2027')).toBe('25 Dec 2027');
        expect(ctxValues.calculateAge('Not Selected')).toBe('N/A');
    });

    it('submits AddDoctor form with FormData and admin token', async () => {
        axios.post.mockResolvedValueOnce({ data: { success: true, message: 'Doctor Added' } });

        render(
            <AppContext.Provider value={{ backendUrl: 'http://localhost:4000' }}>
                <AdminContext.Provider value={{ aToken: 'admin_jwt_token' }}>
                    <AddDoctor />
                </AdminContext.Provider>
            </AppContext.Provider>
        );

        const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'doc.png', { type: 'image/png' });
        const fileInput = document.getElementById('doc-img');
        fireEvent.change(fileInput, { target: { files: [file] } });

        fireEvent.change(screen.getByPlaceholderText('Name'), { target: { value: 'Dr. Admin Created' } });
        fireEvent.change(screen.getByPlaceholderText('Email'), { target: { value: 'newdoc@test.com' } });
        fireEvent.change(screen.getByPlaceholderText('Doctors Password'), { target: { value: 'Password123!' } });
        fireEvent.change(screen.getByPlaceholderText('Doctor fees'), { target: { value: '750' } });
        fireEvent.change(screen.getByPlaceholderText('Education'), { target: { value: 'MBBS, MD' } });
        fireEvent.change(screen.getByPlaceholderText('Address 1'), { target: { value: 'Clinic Ave' } });
        fireEvent.change(screen.getByPlaceholderText('Address 2'), { target: { value: 'Metro' } });
        fireEvent.change(screen.getByPlaceholderText('write about doctor'), { target: { value: 'Experienced specialist' } });

        fireEvent.click(screen.getByRole('button', { name: 'Add doctor' }));

        await waitFor(() => {
            expect(axios.post).toHaveBeenCalledTimes(1);
            const [url, formData, config] = axios.post.mock.calls[0];
            expect(url).toBe('http://localhost:4000/api/admin/add-doctor');
            expect(formData).toBeInstanceOf(FormData);
            expect(formData.get('email')).toBe('newdoc@test.com');
            expect(config.headers.aToken).toBe('admin_jwt_token');
        });
    });

    it('triggers availability update from Admin DoctorsList', () => {
        const getAllDoctors = vi.fn();
        const changeAvailability = vi.fn();

        render(
            <AdminContext.Provider
                value={{
                    aToken: 'admin_jwt_token',
                    doctors: [
                        { _id: 'd1', name: 'Dr. One', speciality: 'Neurologist', image: 'img.png', available: true }
                    ],
                    getAllDoctors,
                    changeAvailability
                }}
            >
                <DoctorsList />
            </AdminContext.Provider>
        );

        expect(getAllDoctors).toHaveBeenCalledTimes(1);
        const checkbox = screen.getByRole('checkbox');
        expect(checkbox).toBeChecked();

        fireEvent.click(checkbox);
        expect(changeAvailability).toHaveBeenCalledWith('d1');
    });
});
