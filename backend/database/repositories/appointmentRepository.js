import { getDb, isValidUuid } from '../connection.js';
import { mapAppointmentRow } from './mappers.js';

export const findById = async (id) => {
    if (!isValidUuid(id)) return null;
    const row = await getDb()('appointments').where({ id }).first();
    return mapAppointmentRow(row);
};

export const findByRazorpayPaymentId = async (razorpayPaymentId) => {
    if (!razorpayPaymentId) return null;
    const row = await getDb()('appointments').where({ razorpay_payment_id: razorpayPaymentId }).first();
    return mapAppointmentRow(row);
};

export const listForUser = async (userId, { page = null, limit = 20 } = {}) => {
    if (!isValidUuid(userId)) return { appointments: [], total: 0 };
    const base = getDb()('appointments').where({ user_id: userId });
    const [{ cnt }] = await base.clone().count('* as cnt');
    const total = Number(cnt || 0);
    const q = base.clone().orderBy('booked_timestamp_ms', 'desc');
    if (page !== null && page !== undefined) {
        q.limit(limit).offset((page - 1) * limit);
    }
    const rows = await q;
    return { appointments: rows.map(mapAppointmentRow), total };
};

export const listForDoctor = async (docId, { page = null, limit = 20 } = {}) => {
    if (!isValidUuid(docId)) return { appointments: [], total: 0 };
    const base = getDb()('appointments').where({ doctor_id: docId });
    const [{ cnt }] = await base.clone().count('* as cnt');
    const total = Number(cnt || 0);
    const q = base.clone().orderBy('booked_timestamp_ms', 'desc');
    if (page !== null && page !== undefined) {
        q.limit(limit).offset((page - 1) * limit);
    }
    const rows = await q;
    return { appointments: rows.map(mapAppointmentRow), total };
};

export const completeByDoctorAtomic = async ({ appointmentId, docId }) => {
    if (!isValidUuid(appointmentId)) return { status: 400, success: false, message: 'Invalid appointment ID' };
    return getDb().transaction(async (trx) => {
        const appt = await trx('appointments').where({ id: appointmentId }).forUpdate().first();
        if (!appt) {
            return { status: 404, success: false, message: 'Appointment not found' };
        }
        if (String(appt.doctor_id) !== String(docId)) {
            return { status: 403, success: false, message: 'Unauthorized action' };
        }
        if (appt.cancelled) {
            return { status: 400, success: false, message: 'Cannot complete a cancelled appointment' };
        }
        if (appt.is_completed) {
            return { status: 409, success: false, message: 'Appointment is already completed' };
        }
        await trx('appointments')
            .where({ id: appointmentId })
            .update({ is_completed: true, updated_at: new Date() });
        return { status: 200, success: true, message: 'Appointment Completed' };
    });
};

export const hasDoctorPatientRelationship = async (doctorId, patientId, { activeOnly = true } = {}) => {
    if (!isValidUuid(doctorId) || !isValidUuid(patientId)) return false;
    const q = getDb()('appointments').where({ doctor_id: doctorId, user_id: patientId });
    if (activeOnly) q.andWhere({ cancelled: false });
    const row = await q.select('id').first();
    return Boolean(row);
};

export const getDoctorDashboardStats = async (docId) => {
    if (!isValidUuid(docId)) return null;
    const db = getDb();
    const appts = await db('appointments').where({ doctor_id: docId }).orderBy('booked_timestamp_ms', 'desc');
    const now = new Date();
    const todayKey = `${now.getDate()}_${now.getMonth() + 1}_${now.getFullYear()}`;
    const todayZeroKey = `${String(now.getDate()).padStart(2, '0')}_${String(now.getMonth() + 1).padStart(2, '0')}_${now.getFullYear()}`;

    let earnings = 0;
    let upcomingCount = 0;
    let completedCount = 0;
    let cancelledCount = 0;
    let todayAppointments = 0;
    const patientSet = new Set();

    for (const a of appts) {
        patientSet.add(a.user_id);
        if (a.cancelled) {
            cancelledCount += 1;
        } else {
            if (a.is_completed) completedCount += 1;
            else upcomingCount += 1;
            if (a.slot_date === todayKey || a.slot_date === todayZeroKey) todayAppointments += 1;
        }
        if (!a.cancelled && (a.is_completed || a.payment_completed)) {
            earnings += Number(a.amount || 0);
        }
    }

    return {
        earnings,
        appointments: appts.length,
        todayAppointments,
        upcomingCount,
        completedCount,
        cancelledCount,
        patients: patientSet.size,
        latestAppointments: appts.slice(0, 8).map(mapAppointmentRow)
    };
};

export const listAppointmentsAdmin = async ({ docId = '', slotDate = '', status = '', search = '', page = 1, limit = 20 }) => {
    const db = getDb();
    const q = db('appointments');
    if (docId && isValidUuid(docId)) q.where({ doctor_id: docId });
    if (slotDate && String(slotDate).trim()) q.where({ slot_date: String(slotDate).trim() });
    if (status === 'upcoming') q.where({ cancelled: false, is_completed: false });
    else if (status === 'completed') q.where({ cancelled: false, is_completed: true });
    else if (status === 'cancelled') q.where({ cancelled: true });

    if (search && String(search).trim()) {
        const term = `%${String(search).trim()}%`;
        q.andWhere(function () {
            this.whereRaw("user_snapshot->>'name' ILIKE ?", [term])
                .orWhereRaw("user_snapshot->>'email' ILIKE ?", [term])
                .orWhereRaw("doctor_snapshot->>'name' ILIKE ?", [term])
                .orWhereRaw("doctor_snapshot->>'speciality' ILIKE ?", [term])
                .orWhereILike('slot_date', term)
                .orWhereILike('slot_time', term);
        });
    }

    const [{ cnt }] = await q.clone().count('* as cnt');
    const total = Number(cnt || 0);
    const rows = await q
        .clone()
        .orderBy('booked_timestamp_ms', 'desc')
        .limit(limit)
        .offset((page - 1) * limit);

    return { appointments: rows.map(mapAppointmentRow), total };
};

export const getAdminDashboardAggregates = async ({ start = null, end = null } = {}) => {
    const db = getDb();
    const base = db('appointments');
    if (start) base.where('created_at', '>=', start);
    if (end) base.where('created_at', '<=', end);

    const rows = await base.clone().orderBy('booked_timestamp_ms', 'desc');
    let totalAppointments = rows.length;
    let upcomingAppointments = 0;
    let completedAppointments = 0;
    let cancelledAppointments = 0;
    let paidAppointments = 0;
    let verifiedRevenue = 0;
    const specCounts = new Map();

    for (const r of rows) {
        if (r.cancelled) cancelledAppointments += 1;
        else if (r.is_completed) completedAppointments += 1;
        else upcomingAppointments += 1;
        if (r.payment_completed) {
            paidAppointments += 1;
            verifiedRevenue += Number(r.amount || 0);
        }
        const spec = r.doctor_snapshot?.speciality || 'Unspecified';
        specCounts.set(spec, (specCounts.get(spec) || 0) + 1);
    }

    const specialtyDemand = Array.from(specCounts.entries())
        .map(([specialty, count]) => ({ specialty, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 8);

    return {
        totalAppointments,
        upcomingAppointments,
        completedAppointments,
        cancelledAppointments,
        paidAppointments,
        verifiedRevenue,
        specialtyDemand,
        latestAppointments: rows.slice(0, 8).map(mapAppointmentRow)
    };
};

export const countAppointmentsByUserIds = async (userIds = []) => {
    const validIds = (userIds || []).filter(isValidUuid);
    const map = new Map();
    if (!validIds.length) return map;
    const rows = await getDb()('appointments')
        .select('user_id')
        .count('* as cnt')
        .whereIn('user_id', validIds)
        .groupBy('user_id');
    for (const r of rows) {
        map.set(String(r.user_id), Number(r.cnt || 0));
    }
    return map;
};

export const getPatientAppointmentCounts = async (userId) => {
    if (!isValidUuid(userId)) {
        return { upcomingCount: 0, completedCount: 0, cancelledCount: 0, totalCount: 0, recent: [] };
    }
    const rows = await getDb()('appointments')
        .where({ user_id: userId })
        .orderBy('booked_timestamp_ms', 'desc');

    let upcomingCount = 0;
    let completedCount = 0;
    let cancelledCount = 0;
    for (const r of rows) {
        if (r.cancelled) cancelledCount += 1;
        else if (r.is_completed) completedCount += 1;
        else upcomingCount += 1;
    }

    return {
        upcomingCount,
        completedCount,
        cancelledCount,
        totalCount: rows.length,
        recent: rows.slice(0, 5).map(mapAppointmentRow)
    };
};

export const countAppointmentsForUser = async (userId) => {
    if (!isValidUuid(userId)) return 0;
    const [{ cnt }] = await getDb()('appointments').where({ user_id: userId }).count('* as cnt');
    return Number(cnt || 0);
};
