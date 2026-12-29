import React, { useContext, useEffect, useState } from 'react';
import { DoctorContext } from '../../context/DoctorContext';
import { AppContext } from '../../context/AppContext';
import { assets } from '../../assets/assets';

const DoctorAppointments = () => {
  const {
    dToken,
    appointments,
    getAppointments,
    cancelAppointment,
    completeAppointment,
    getPreVisitSummary,
    reviewPatientDocument,
    downloadPatientDocument,
    saveConsultationNote
  } = useContext(DoctorContext);
  const { slotDateFormat, formatSlotTime, calculateAge, currency } = useContext(AppContext);

  const [statusFilter, setStatusFilter] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedBriefing, setSelectedBriefing] = useState(null);
  const [loadingBriefing, setLoadingBriefing] = useState(false);

  // Consultation note form
  const [chiefComplaint, setChiefComplaint] = useState('');
  const [clinicalObservations, setClinicalObservations] = useState('');
  const [assessmentNote, setAssessmentNote] = useState('');
  const [followUpPlan, setFollowUpPlan] = useState('');
  const [visibleToPatient, setVisibleToPatient] = useState(true);
  const [savingNote, setSavingNote] = useState(false);

  useEffect(() => {
    if (dToken) {
      getAppointments();
    }
  }, [dToken]);

  const handleOpenPreVisit = async (appointmentId) => {
    setLoadingBriefing(true);
    const data = await getPreVisitSummary(appointmentId);
    setLoadingBriefing(false);
    if (data) {
      setSelectedBriefing(data);
      const latestNote = data.consultationNotes?.[0];
      setChiefComplaint(latestNote?.chiefComplaint || '');
      setClinicalObservations(latestNote?.clinicalObservations || '');
      setAssessmentNote(latestNote?.assessmentNote || '');
      setFollowUpPlan(latestNote?.followUpPlan || '');
      setVisibleToPatient(latestNote?.visibleToPatient ?? true);
    }
  };

  const handleSaveNote = async (e) => {
    e.preventDefault();
    if (!selectedBriefing?.appointment?._id) return;
    setSavingNote(true);
    const saved = await saveConsultationNote(selectedBriefing.appointment._id, {
      chiefComplaint,
      clinicalObservations,
      assessmentNote,
      followUpPlan,
      visibleToPatient
    });
    setSavingNote(false);
    if (saved) {
      await handleOpenPreVisit(selectedBriefing.appointment._id);
    }
  };

  const handleMarkDoc = async (docId, status) => {
    const updated = await reviewPatientDocument(docId, status);
    if (updated && selectedBriefing) {
      setSelectedBriefing((prev) => ({
        ...prev,
        documents: prev.documents.map((d) => (d._id === docId ? { ...d, doctorReview: updated.doctorReview } : d))
      }));
    }
  };

  const filtered = (appointments || []).filter((apt) => {
    if (statusFilter === 'upcoming' && (apt.cancelled || apt.isCompleted)) return false;
    if (statusFilter === 'completed' && !apt.isCompleted) return false;
    if (statusFilter === 'cancelled' && !apt.cancelled) return false;
    if (searchTerm.trim()) {
      const q = searchTerm.trim().toLowerCase();
      if (!String(apt.userData?.name || '').toLowerCase().includes(q)) return false;
    }
    return true;
  });

  return (
    <div className='w-full max-w-6xl m-5 space-y-4'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <p className='text-lg font-medium'>My Appointments</p>
        <div className='flex flex-wrap items-center gap-2 text-xs'>
          <input
            type='text'
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder='Search patient name...'
            className='border rounded px-3 py-1.5 bg-white'
          />
          {['all', 'upcoming', 'completed', 'cancelled'].map((st) => (
            <button
              key={st}
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded border capitalize ${
                statusFilter === st ? 'bg-primary text-white border-primary' : 'bg-white text-gray-600'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      <div className='bg-white border rounded text-sm max-h-[80vh] overflow-y-scroll'>
        <div className='max-sm:hidden grid grid-cols-[0.5fr_2fr_1fr_0.8fr_2.5fr_0.8fr_2fr] gap-1 py-3 px-6 border-b font-medium text-gray-600'>
          <p>#</p>
          <p>Patient</p>
          <p>Payment</p>
          <p>Age</p>
          <p>Date &amp; Time</p>
          <p>Fees</p>
          <p>Actions &amp; Records</p>
        </div>

        {filtered.map((item, index) => (
          <div
            className='flex flex-wrap justify-between max-sm:gap-5 max-sm:text-base sm:grid grid-cols-[0.5fr_2fr_1fr_0.8fr_2.5fr_0.8fr_2fr] gap-1 items-center text-gray-500 py-3 px-6 border-b hover:bg-gray-50'
            key={item._id || index}
          >
            <p className='max-sm:hidden'>{index + 1}</p>
            <div className='flex items-center gap-2'>
              <img src={item.userData?.image} className='w-8 h-8 rounded-full object-cover' alt='' />
              <p className='text-gray-800'>{item.userData?.name}</p>
            </div>
            <div>
              <p className='text-xs inline border border-primary px-2 rounded-full'>
                {item.payment ? 'Online' : 'CASH'}
              </p>
            </div>
            <p className='max-sm:hidden'>{calculateAge(item.userData?.dob)}</p>
            <p>
              {slotDateFormat(item.slotDate)}, {formatSlotTime(item.slotTime)}
            </p>
            <p>
              {currency}
              {item.amount}
            </p>
            <div className='flex items-center gap-2 flex-wrap'>
              <button
                type='button'
                onClick={() => handleOpenPreVisit(item._id)}
                disabled={loadingBriefing}
                className='text-xs px-2.5 py-1 border border-blue-200 bg-blue-50 text-blue-700 rounded hover:bg-blue-100'
              >
                Pre-Visit &amp; Notes
              </button>
              {item.cancelled ? (
                <p className='text-red-400 text-xs font-medium'>Cancelled</p>
              ) : item.isCompleted ? (
                <p className='text-green-600 text-xs font-medium'>Completed</p>
              ) : (
                <div className='flex'>
                  <img onClick={() => cancelAppointment(item._id)} className='w-8 cursor-pointer' src={assets.cancel_icon} alt='Cancel' />
                  <img onClick={() => completeAppointment(item._id)} className='w-8 cursor-pointer' src={assets.tick_icon} alt='Complete' />
                </div>
              )}
            </div>
          </div>
        ))}
        {filtered.length === 0 && <p className='p-6 text-gray-500 text-sm'>No appointments match the current filter.</p>}
      </div>

      {/* PRE-VISIT BRIEFING, CONSENTED REPORTS & CONSULTATION NOTE MODAL */}
      {selectedBriefing && (
        <div className='fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4'>
          <div className='bg-white rounded-xl max-w-3xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5 text-sm'>
            <div className='flex items-center justify-between border-b pb-3'>
              <div>
                <h2 className='text-lg font-semibold text-gray-800'>
                  Patient Briefing: {selectedBriefing.patient?.name || 'Patient'}
                </h2>
                <p className='text-xs text-gray-500'>
                  {selectedBriefing.appointment.slotDate} at {selectedBriefing.appointment.slotTime}
                </p>
              </div>
              <button onClick={() => setSelectedBriefing(null)} className='text-gray-500 hover:text-gray-800 text-sm border px-3 py-1 rounded'>
                Close
              </button>
            </div>

            {/* Unverified AI Summary Banner */}
            <div className='bg-amber-50 border border-amber-200 rounded-lg p-4 space-y-2'>
              <p className='text-xs font-bold text-amber-900 uppercase'>
                {selectedBriefing.preVisitAiSummary?.label || 'UNVERIFIED AI PRE-VISIT BRIEFING'}
              </p>
              <div className='text-xs text-amber-800 space-y-1'>
                <p>
                  <strong>Consent Status:</strong> Health Info Sharing:{' '}
                  {selectedBriefing.consents.share_health_info_for_appointment ? 'Granted' : 'Not Permitted'} · Reports Sharing:{' '}
                  {selectedBriefing.consents.share_reports_with_doctor ? 'Granted' : 'Not Permitted'}
                </p>
                {selectedBriefing.preVisitAiSummary?.recentAiTriage ? (
                  <>
                    <p><strong>Stated Patient Concern:</strong> {selectedBriefing.preVisitAiSummary.statedConcern}</p>
                    <p><strong>Urgency / Suggested Track:</strong> {selectedBriefing.preVisitAiSummary.urgencyReported || 'unspecified'} ({selectedBriefing.preVisitAiSummary.recentAiTriage.recommendedSpecialty || 'General physician'})</p>
                  </>
                ) : (
                  <p>No consented AI triage summary available.</p>
                )}
              </div>
            </div>

            {/* Consented Health Profile */}
            <div className='border rounded-lg p-4 space-y-2'>
              <h3 className='font-semibold text-gray-800'>Patient Health Profile</h3>
              {!selectedBriefing.consents.share_health_info_for_appointment ? (
                <p className='text-xs text-gray-500'>Restricted: patient has not granted health-profile sharing consent.</p>
              ) : selectedBriefing.healthProfile ? (
                <div className='grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-gray-700'>
                  <p><strong>Blood Group:</strong> {selectedBriefing.healthProfile.bloodGroup || 'N/A'}</p>
                  <p><strong>Height / Weight:</strong> {selectedBriefing.healthProfile.height || '-'} cm / {selectedBriefing.healthProfile.weight || '-'} kg</p>
                  <p className='sm:col-span-2'>
                    <strong>History:</strong>{' '}
                    {(selectedBriefing.healthProfile.medicalHistory || []).map((m) => m.condition).join(', ') || 'None supplied'}
                  </p>
                  <p className='sm:col-span-2'>
                    <strong>Allergies:</strong>{' '}
                    {(selectedBriefing.healthProfile.allergies || []).map((a) => a.allergen).join(', ') || 'None supplied'}
                  </p>
                  <p className='sm:col-span-2'>
                    <strong>Medications:</strong>{' '}
                    {(selectedBriefing.healthProfile.currentMedications || []).map((m) => m.name).join(', ') || 'None supplied'}
                  </p>
                </div>
              ) : (
                <p className='text-xs text-gray-500'>No health profile submitted by patient.</p>
              )}
            </div>

            {/* Consented Uploaded Medical Reports */}
            <div className='border rounded-lg p-4 space-y-3'>
              <h3 className='font-semibold text-gray-800'>Consented Medical Reports</h3>
              {!selectedBriefing.consents.share_reports_with_doctor ? (
                <p className='text-xs text-gray-500'>Restricted: patient has not granted medical report sharing consent.</p>
              ) : (selectedBriefing.documents || []).length === 0 ? (
                <p className='text-xs text-gray-500'>No uploaded medical documents found.</p>
              ) : (
                selectedBriefing.documents.map((doc) => (
                  <div key={doc._id} className='bg-gray-50 p-3 rounded border text-xs space-y-1.5'>
                    <div className='flex items-center justify-between gap-2'>
                      <span className='font-semibold text-gray-800'>{doc.originalName} ({doc.reportType})</span>
                      <span className='px-2 py-0.5 rounded bg-white border'>
                        Review: {doc.doctorReview?.status || 'pending'}
                      </span>
                    </div>
                    {doc.aiSummary?.summary && (
                      <p className='text-gray-700'>
                        <strong>Unverified AI Summary:</strong> {doc.aiSummary.summary}
                      </p>
                    )}
                    <div className='flex flex-wrap gap-3 pt-1'>
                      <button
                        type='button'
                        onClick={() => downloadPatientDocument(doc._id, doc.originalName)}
                        className='text-blue-600 hover:underline'
                      >
                        Download Original
                      </button>
                      <button
                        type='button'
                        onClick={() => handleMarkDoc(doc._id, 'reviewed')}
                        className='text-emerald-700 hover:underline'
                      >
                        Mark as Reviewed
                      </button>
                      <button
                        type='button'
                        onClick={() => handleMarkDoc(doc._id, 'needs_attention')}
                        className='text-amber-700 hover:underline'
                      >
                        Flag Needs Attention
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Doctor-Controlled Consultation Record */}
            <form onSubmit={handleSaveNote} className='border rounded-lg p-4 space-y-3'>
              <h3 className='font-semibold text-gray-800'>Clinician Consultation Record (Doctor Authored)</h3>
              <input
                type='text'
                value={chiefComplaint}
                onChange={(e) => setChiefComplaint(e.target.value)}
                placeholder='Chief complaint'
                className='w-full border rounded px-3 py-1.5 text-xs'
              />
              <textarea
                rows={2}
                value={clinicalObservations}
                onChange={(e) => setClinicalObservations(e.target.value)}
                placeholder='Objective clinical observations / vitals'
                className='w-full border rounded px-3 py-1.5 text-xs'
              />
              <textarea
                rows={3}
                required
                value={assessmentNote}
                onChange={(e) => setAssessmentNote(e.target.value)}
                placeholder='Clinician assessment note (required)'
                className='w-full border rounded px-3 py-1.5 text-xs'
              />
              <input
                type='text'
                value={followUpPlan}
                onChange={(e) => setFollowUpPlan(e.target.value)}
                placeholder='Follow-up instructions'
                className='w-full border rounded px-3 py-1.5 text-xs'
              />
              <div className='flex items-center justify-between'>
                <label className='flex items-center gap-1.5 text-xs text-gray-600'>
                  <input
                    type='checkbox'
                    checked={visibleToPatient}
                    onChange={(e) => setVisibleToPatient(e.target.checked)}
                  />
                  Share summary with patient in Health Dashboard
                </label>
                <button
                  type='submit'
                  disabled={savingNote}
                  className='px-4 py-1.5 bg-primary text-white rounded text-xs disabled:opacity-50'
                >
                  {savingNote ? 'Saving...' : 'Save Consultation Record'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default DoctorAppointments;
