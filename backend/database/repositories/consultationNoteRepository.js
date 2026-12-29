import { getDb, isValidUuid } from '../connection.js';
import { mapConsultationNoteRow } from './mappers.js';

export const upsertNote = async ({
    appointmentId,
    docId,
    userId,
    chiefComplaint = '',
    clinicalObservations = '',
    assessmentNote,
    followUpPlan = '',
    visibleToPatient = true
}) => {
    const db = getDb();
    return db.transaction(async (trx) => {
        const existing = await trx('consultation_notes')
            .where({ appointment_id: appointmentId, doctor_id: docId })
            .first();

        let row;
        if (!existing) {
            [row] = await trx('consultation_notes')
                .insert({
                    appointment_id: appointmentId,
                    doctor_id: docId,
                    user_id: userId,
                    chief_complaint: chiefComplaint,
                    clinical_observations: clinicalObservations,
                    assessment_note: assessmentNote,
                    follow_up_plan: followUpPlan,
                    visible_to_patient: Boolean(visibleToPatient),
                    source: 'doctor_manual',
                    last_edited_by_doctor_id: docId
                })
                .returning('*');
        } else {
            [row] = await trx('consultation_notes')
                .where({ id: existing.id })
                .update({
                    chief_complaint: chiefComplaint,
                    clinical_observations: clinicalObservations,
                    assessment_note: assessmentNote,
                    follow_up_plan: followUpPlan,
                    visible_to_patient: Boolean(visibleToPatient),
                    last_edited_by_doctor_id: docId,
                    updated_at: new Date()
                })
                .returning('*');
        }
        return mapConsultationNoteRow(row);
    });
};

export const findByAppointmentAndDoctor = async (appointmentId, docId) => {
    if (!isValidUuid(appointmentId) || !isValidUuid(docId)) return null;
    const row = await getDb()('consultation_notes')
        .where({ appointment_id: appointmentId, doctor_id: docId })
        .first();
    return mapConsultationNoteRow(row);
};

export const listVisibleForPatient = async (userId, limit = 10) => {
    if (!isValidUuid(userId)) return [];
    const rows = await getDb()('consultation_notes')
        .where({ user_id: userId, visible_to_patient: true })
        .orderBy('updated_at', 'desc')
        .limit(limit);
    return rows.map(mapConsultationNoteRow);
};
