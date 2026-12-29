import React from 'react';
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { AdminContext } from '../context/AdminContext';
import { DoctorContext } from '../context/DoctorContext';
import { AppContext } from '../context/AppContext';
import Dashboard from '../pages/admin/Dashboard';
import Patients from '../pages/admin/Patients';
import KnowledgeBase from '../pages/admin/KnowledgeBase';
import DoctorAppointments from '../pages/doctor/DoctorAppointments';

vi.mock('react-toastify', () => ({
    toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() }
}));

describe('Admin & Doctor Panel Phase 5 Workflows', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    afterEach(() => {
        cleanup();
    });

    it('renders Admin Dashboard real analytics & verified revenue metrics', () => {
        render(
            <MemoryRouter>
                <AdminContext.Provider
                    value={{
                        aToken: 'admin_jwt',
                        getDashData: vi.fn(),
                        cancelAppointment: vi.fn(),
                        dashData: {
                            doctors: 5,
                            verifiedDoctors: 4,
                            pendingDoctors: 1,
                            patients: 12,
                            appointments: 9,
                            upcomingAppointments: 3,
                            completedAppointments: 5,
                            cancelledAppointments: 1,
                            verifiedRevenue: 4500,
                            specialtyDemand: [{ specialty: 'Neurologist', count: 4 }],
                            aiUsage: { conversationsCount: 7, documentsCount: 3, feedbackTotal: 2, feedbackHelpful: 2, feedbackAvgRating: 5 },
                            latestAppointments: []
                        }
                    }}
                >
                    <AppContext.Provider value={{ slotDateFormat: (s) => s, currency: '₹' }}>
                        <Dashboard />
                    </AppContext.Provider>
                </AdminContext.Provider>
            </MemoryRouter>
        );
        expect(screen.getByText('₹4500')).toBeInTheDocument();
        expect(screen.getByText(/4 \/ 5/)).toBeInTheDocument();
        expect(screen.getByText('Neurologist')).toBeInTheDocument();
    });

    it('renders Admin Patients directory and KnowledgeBase moderation UI', async () => {
        const getKnowledgeSources = vi.fn().mockResolvedValue({
            sources: [
                {
                    _id: 'kb1',
                    title: 'WHO Fever Triage',
                    source: 'WHO',
                    specialty: 'General physician',
                    docType: 'clinical_guideline',
                    content: 'Hydration and clinical follow-up.',
                    status: 'pending_review',
                    version: 1
                }
            ],
            indexStats: { vector_db: { backend: 'faiss-cpu', total: 16, embedding_model: 'all-MiniLM-L6-v2' }, graph_db: { diseases: 12, edges: 105 } }
        });
        const updateKnowledgeSourceStatus = vi.fn().mockResolvedValue({ success: true });

        render(
            <MemoryRouter>
                <AdminContext.Provider
                    value={{
                        aToken: 'admin_jwt',
                        patients: [{ _id: 'p1', name: 'John Doe', email: 'john@test.com', status: 'active', createdAt: new Date().toISOString(), appointmentCount: 2 }],
                        patientsPagination: { page: 1, pages: 1, total: 1 },
                        getPatients: vi.fn(),
                        getPatientDetail: vi.fn(),
                        updateAccountStatus: vi.fn(),
                        getKnowledgeSources,
                        createKnowledgeSource: vi.fn(),
                        updateKnowledgeSourceStatus,
                        rebuildKnowledgeIndex: vi.fn()
                    }}
                >
                    <Patients />
                    <KnowledgeBase />
                </AdminContext.Provider>
            </MemoryRouter>
        );

        expect(screen.getByText('John Doe')).toBeInTheDocument();
        await waitFor(() => expect(screen.getByText(/WHO Fever Triage/)).toBeInTheDocument());
        fireEvent.click(screen.getByText('Approve & Index'));
        await waitFor(() => expect(updateKnowledgeSourceStatus).toHaveBeenCalledWith('kb1', 'approved'));
    });

    it('opens Doctor Pre-Visit Briefing modal showing unverified AI summary & clinician note form', async () => {
        const getPreVisitSummary = vi.fn().mockResolvedValue({
            appointment: { _id: 'apt1', slotDate: '12_12_2026', slotTime: '10:00' },
            patient: { name: 'Jane Doe' },
            consents: { share_health_info_for_appointment: true, share_reports_with_doctor: true },
            healthProfile: { bloodGroup: 'O+', medicalHistory: [{ condition: 'Asthma' }], allergies: [], currentMedications: [] },
            documents: [],
            preVisitAiSummary: {
                unverified: true,
                label: 'UNVERIFIED AI PRE-VISIT BRIEFING — Requires independent clinician verification',
                recentAiTriage: { statedConcern: 'Persistent cough', urgencyReported: 'medium', recommendedSpecialty: 'General physician' }
            },
            consultationNotes: []
        });

        render(
            <MemoryRouter>
                <DoctorContext.Provider
                    value={{
                        dToken: 'doc_jwt',
                        appointments: [{ _id: 'apt1', slotDate: '12_12_2026', slotTime: '10:00', amount: 500, payment: true, userData: { name: 'Jane Doe', dob: '1995-01-01' } }],
                        getAppointments: vi.fn(),
                        cancelAppointment: vi.fn(),
                        completeAppointment: vi.fn(),
                        getPreVisitSummary,
                        reviewPatientDocument: vi.fn(),
                        downloadPatientDocument: vi.fn(),
                        saveConsultationNote: vi.fn().mockResolvedValue({ _id: 'n1' })
                    }}
                >
                    <AppContext.Provider value={{ slotDateFormat: (s) => s, formatSlotTime: (s) => s, calculateAge: () => 30, currency: '₹' }}>
                        <DoctorAppointments />
                    </AppContext.Provider>
                </DoctorContext.Provider>
            </MemoryRouter>
        );

        fireEvent.click(screen.getByText('Pre-Visit & Notes'));
        await waitFor(() => {
            expect(screen.getByText(/UNVERIFIED AI PRE-VISIT BRIEFING/i)).toBeInTheDocument();
            expect(screen.getByText(/Clinician Consultation Record/i)).toBeInTheDocument();
        });
    });
});
