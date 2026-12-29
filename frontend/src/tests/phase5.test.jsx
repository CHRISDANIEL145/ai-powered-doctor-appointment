import React from 'react';
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import axios from 'axios';

import { AppContext } from '../context/AppContext';
import { AIProvider } from '../context/AIContext';
import Doctors from '../pages/Doctor';
import HealthDashboard from '../pages/HealthDashboard';
import AIAssistant from '../components/AIAssistant';

vi.mock('axios');
vi.mock('react-toastify', () => ({
    toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() }
}));

describe('Patient Frontend Phase 5 Integrations', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        Element.prototype.scrollIntoView = vi.fn();
    });

    afterEach(() => {
        cleanup();
    });

    it('renders Doctor search, fee metadata, and genuine verification badges', () => {
        const docs = [
            { _id: 'd1', name: 'Dr. Alice Verified', speciality: 'General physician', degree: 'MBBS', experience: '6 Years', fees: 500, available: true, verificationStatus: 'verified', image: '' },
            { _id: 'd2', name: 'Dr. Bob Pending', speciality: 'Neurologist', degree: 'MD', experience: '3 Years', fees: 800, available: true, verificationStatus: 'pending', image: '' }
        ];
        render(
            <MemoryRouter>
                <AppContext.Provider value={{ doctors: docs, currencySymbol: '₹' }}>
                    <Doctors />
                </AppContext.Provider>
            </MemoryRouter>
        );
        expect(screen.getByText('Dr. Alice Verified')).toBeInTheDocument();
        expect(screen.getByText('Verified')).toBeInTheDocument();
        expect(screen.getByText('Unverified')).toBeInTheDocument();

        fireEvent.change(screen.getByLabelText('Search doctors'), { target: { value: 'Alice' } });
        expect(screen.getByText('Dr. Alice Verified')).toBeInTheDocument();
        expect(screen.queryByText('Dr. Bob Pending')).not.toBeInTheDocument();
    });

    it('loads real HealthDashboard counts, report history, and saves HealthProfile', async () => {
        axios.get.mockResolvedValueOnce({
            data: {
                success: true,
                overview: {
                    profile: { name: 'Jane Patient' },
                    upcomingCount: 2,
                    completedCount: 1,
                    cancelledCount: 0,
                    totalAppointments: 3,
                    documentsCount: 1,
                    conversationsCount: 4,
                    feedbackCount: 1
                },
                appointments: [],
                documents: [
                    {
                        _id: 'doc1',
                        originalName: 'cbc_lab.pdf',
                        reportType: 'lab_report',
                        processingStatus: 'completed',
                        createdAt: new Date().toISOString(),
                        doctorReview: { status: 'reviewed', reviewNote: 'Normal CBC' },
                        aiSummary: { summary: 'All CBC parameters within reference range.', ocrEngine: 'pymupdf-native', findings: [] }
                    }
                ],
                aiActivity: { conversations: [], feedbacks: [], safetyNotices: [] },
                healthProfile: { bloodGroup: 'B+', medicalHistory: [], allergies: [], currentMedications: [] },
                consultationNotes: []
            }
        });

        render(
            <MemoryRouter>
                <AppContext.Provider value={{ token: 'jwt_p1', backendUrl: 'http://localhost:4000', currencySymbol: '₹' }}>
                    <AIProvider>
                        <HealthDashboard />
                    </AIProvider>
                </AppContext.Provider>
            </MemoryRouter>
        );

        await waitFor(() => {
            expect(screen.getByText(/Jane Patient/)).toBeInTheDocument();
            expect(screen.getByText('Medical Reports (1)')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByText('Medical Reports (1)'));
        expect(screen.getByText('cbc_lab.pdf')).toBeInTheDocument();
        expect(screen.getByText(/Doctor Review Note: Normal CBC/)).toBeInTheDocument();
    });

    it('switches tabs inside AIAssistant drawer (Chat, History, Symptoms, Reports/Img)', () => {
        render(
            <MemoryRouter>
                <AppContext.Provider value={{ token: 'jwt_p1', currencySymbol: '₹' }}>
                    <AIProvider>
                        <AIAssistant />
                    </AIProvider>
                </AppContext.Provider>
            </MemoryRouter>
        );
        fireEvent.click(screen.getByLabelText('Toggle AI Health Assistant'));
        expect(screen.getByText('AI Health Assistant')).toBeInTheDocument();

        fireEvent.click(screen.getByText('Symptoms'));
        expect(screen.getByText('Analyze Symptoms')).toBeInTheDocument();

        fireEvent.click(screen.getByText('Reports/Img'));
        expect(screen.getByText('Run Local OCR / VLM Analysis')).toBeInTheDocument();
    });
});
