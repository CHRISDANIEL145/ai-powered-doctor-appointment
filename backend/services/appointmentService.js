import { getDb, isValidUuid } from '../database/connection.js';
import { mapAppointmentRow, mapDoctorRow, mapUserRow } from '../database/repositories/mappers.js';

const appointmentFieldsCheck = (dateStr) => {
    const match = /^(\d{1,2})_(\d{1,2})_(\d{4})$/.exec(String(dateStr || '').trim());
    if (!match) return null;
    const day = Number(match[1]);
    const month = Number(match[2]);
    const year = Number(match[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;

    const parsed = new Date(year, month - 1, day);
    if (
        parsed.getFullYear() !== year ||
        parsed.getMonth() !== month - 1 ||
        parsed.getDate() !== day
    ) {
        return null;
    }
    return { day, month, year, canonicalDate: `${day}_${month}_${year}` };
};

export const normalizeSlotTime = (timeStr) => {
    const raw = String(timeStr || '').trim();
    const match24 = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(raw);
    if (match24) {
        const hour = Number(match24[1]);
        const minute = Number(match24[2]);
        return {
            hour,
            minute,
            canonicalTime: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
        };
    }

    const match12 = /^(0?[1-9]|1[0-2]):([0-5]\d)\s*(AM|PM)$/i.exec(raw);
    if (match12) {
        let hour = Number(match12[1]);
        const minute = Number(match12[2]);
        const meridiem = match12[3].toUpperCase();
        if (meridiem === 'AM' && hour === 12) hour = 0;
        if (meridiem === 'PM' && hour !== 12) hour += 12;
        return {
            hour,
            minute,
            canonicalTime: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
        };
    }

    return null;
};

export const getSlotTimeAliases = (canonicalTime) => {
    const parsed = normalizeSlotTime(canonicalTime);
    if (!parsed) return [canonicalTime];
    const { hour, minute } = parsed;
    const hh24 = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    const period = hour >= 12 ? 'PM' : 'AM';
    const hour12 = hour % 12 === 0 ? 12 : hour % 12;
    const hh12Padded = `${String(hour12).padStart(2, '0')}:${String(minute).padStart(2, '0')} ${period}`;
    const hh12Unpadded = `${hour12}:${String(minute).padStart(2, '0')} ${period}`;
    return Array.from(new Set([hh24, hh12Padded, hh12Unpadded, hh12Padded.toLowerCase(), hh12Unpadded.toLowerCase()]));
};

export const validateBookingSlot = (slotDate, slotTime, now = new Date()) => {
    const parsedDate = appointmentFieldsCheck(slotDate);
    if (!parsedDate) {
        return { valid: false, message: 'Invalid slot date format' };
    }

    const parsedTime = normalizeSlotTime(slotTime);
    if (!parsedTime) {
        return { valid: false, message: 'Invalid slot time format' };
    }

    const { hour, minute, canonicalTime } = parsedTime;
    const totalMinutes = hour * 60 + minute;
    if (totalMinutes < 10 * 60 || totalMinutes >= 21 * 60 || minute % 30 !== 0) {
        return { valid: false, message: 'Selected time is outside clinic booking hours' };
    }

    const slotDateTime = new Date(parsedDate.year, parsedDate.month - 1, parsedDate.day, hour, minute, 0, 0);
    if (slotDateTime.getTime() <= now.getTime()) {
        return { valid: false, message: 'Cannot book a past or expired time slot' };
    }

    const maxAdvanceMs = 30 * 24 * 60 * 60 * 1000;
    if (slotDateTime.getTime() - now.getTime() > maxAdvanceMs) {
        return { valid: false, message: 'Cannot book more than 30 days in advance' };
    }

    return {
        valid: true,
        canonicalDate: parsedDate.canonicalDate,
        canonicalTime,
        slotDateTime,
        aliases: getSlotTimeAliases(canonicalTime)
    };
};

/**
 * Transactional PostgreSQL booking engine:
 * - Row-level lock (`FOR UPDATE`) on `doctor_profiles`
 * - Enforces `unique_active_doctor_slot` & `doctor_blocked_slots` uniqueness
 * - Enforces `unique_user_idempotency_key` for safe retries
 */
export const bookAppointmentAtomic = async ({
    userId,
    docId,
    slotDate,
    slotTime,
    idempotencyKey = null
}) => {
    if (!isValidUuid(docId)) {
        return { status: 400, success: false, message: 'Invalid doctor ID' };
    }
    if (!isValidUuid(userId)) {
        return { status: 400, success: false, message: 'Invalid user ID' };
    }

    const validation = validateBookingSlot(slotDate, slotTime);
    if (!validation.valid) {
        return { status: 400, success: false, message: validation.message };
    }

    const { canonicalDate, canonicalTime, slotDateTime, aliases } = validation;
    const cleanIdempotencyKey =
        typeof idempotencyKey === 'string' && idempotencyKey.trim()
            ? idempotencyKey.trim().slice(0, 128)
            : null;

    const db = getDb();
    try {
        return await db.transaction(async (trx) => {
            if (cleanIdempotencyKey) {
                const existingIdem = await trx('appointments')
                    .where({ user_id: userId, idempotency_key: cleanIdempotencyKey })
                    .first();
                if (existingIdem) {
                    return {
                        status: 200,
                        success: true,
                        idempotent: true,
                        message: 'Appointment Booked',
                        appointment: mapAppointmentRow(existingIdem)
                    };
                }
            }

            // Lock doctor row to serialize concurrent slot reservations
            const doctorRow = await trx('doctor_profiles')
                .where({ id: docId })
                .forUpdate()
                .first();

            if (!doctorRow) {
                return { status: 404, success: false, message: 'Doctor not found' };
            }
            if (!doctorRow.available) {
                return { status: 400, success: false, message: 'Doctor Not Available' };
            }
            if (doctorRow.status === 'suspended') {
                return { status: 403, success: false, message: 'Doctor account is suspended' };
            }

            const userRow = await trx('users').where({ id: userId }).first();
            if (!userRow) {
                return { status: 404, success: false, message: 'User not found' };
            }

            const activeOnSlot = await trx('appointments')
                .where({ doctor_id: docId, slot_date: canonicalDate, cancelled: false })
                .whereIn('slot_time', aliases)
                .first();

            if (activeOnSlot) {
                if (String(activeOnSlot.user_id) === String(userId)) {
                    return {
                        status: 409,
                        success: false,
                        message: 'You already have an appointment with this doctor at the same time'
                    };
                }
                return { status: 409, success: false, message: 'Slot Not Available' };
            }

            const slotsBooked = { ...(doctorRow.slots_booked || {}) };
            const daySlots = Array.isArray(slotsBooked[canonicalDate]) ? [...slotsBooked[canonicalDate]] : [];
            if (daySlots.some((s) => aliases.includes(s))) {
                return { status: 409, success: false, message: 'Slot Not Available' };
            }

            daySlots.push(canonicalTime);
            slotsBooked[canonicalDate] = Array.from(new Set(daySlots));

            await trx('doctor_profiles')
                .where({ id: docId })
                .update({ slots_booked: JSON.stringify(slotsBooked), updated_at: new Date() });

            const userDto = mapUserRow(userRow);
            delete userDto.password;
            delete userDto.passwordResetTokenHash;
            delete userDto.emailVerificationTokenHash;

            const docDto = mapDoctorRow(doctorRow);
            delete docDto.password;
            delete docDto.slots_booked;
            delete docDto.passwordResetTokenHash;

            const [createdRow] = await trx('appointments')
                .insert({
                    user_id: userId,
                    doctor_id: docId,
                    slot_date: canonicalDate,
                    slot_time: canonicalTime,
                    slot_at: slotDateTime,
                    user_snapshot: JSON.stringify(userDto),
                    doctor_snapshot: JSON.stringify(docDto),
                    amount: Number(doctorRow.fees),
                    booked_timestamp_ms: Date.now(),
                    idempotency_key: cleanIdempotencyKey
                })
                .returning('*');

            await trx('doctor_blocked_slots').insert({
                doctor_id: docId,
                appointment_id: createdRow.id,
                slot_date: canonicalDate,
                slot_time: canonicalTime,
                reason: 'booked'
            });

            return {
                status: 201,
                success: true,
                message: 'Appointment Booked',
                appointment: mapAppointmentRow(createdRow)
            };
        });
    } catch (error) {
        if (error?.code === '23505') {
            if (cleanIdempotencyKey) {
                const existingIdem = await db('appointments')
                    .where({ user_id: userId, idempotency_key: cleanIdempotencyKey })
                    .first();
                if (existingIdem) {
                    return {
                        status: 200,
                        success: true,
                        idempotent: true,
                        message: 'Appointment Booked',
                        appointment: mapAppointmentRow(existingIdem)
                    };
                }
            }
            return { status: 409, success: false, message: 'Slot Not Available' };
        }
        throw error;
    }
};

/**
 * Transactional appointment cancellation + availability release for Patient, Doctor, and Admin.
 */
export const cancelAppointmentAtomic = async ({
    appointmentId,
    actorRole,
    actorId = null
}) => {
    if (!isValidUuid(appointmentId)) {
        return { status: 400, success: false, message: 'Invalid appointment ID' };
    }

    return getDb().transaction(async (trx) => {
        const existing = await trx('appointments')
            .where({ id: appointmentId })
            .forUpdate()
            .first();

        if (!existing) {
            return { status: 404, success: false, message: 'Appointment not found' };
        }
        if (actorRole === 'patient' && String(existing.user_id) !== String(actorId)) {
            return { status: 403, success: false, message: 'Unauthorized action' };
        }
        if (actorRole === 'doctor' && String(existing.doctor_id) !== String(actorId)) {
            return { status: 403, success: false, message: 'Unauthorized action' };
        }
        if (existing.is_completed) {
            return { status: 400, success: false, message: 'Cannot cancel a completed appointment' };
        }
        if (existing.cancelled) {
            return { status: 409, success: false, message: 'Appointment is already cancelled' };
        }

        const [updated] = await trx('appointments')
            .where({ id: appointmentId })
            .update({
                cancelled: true,
                cancelled_by: actorRole,
                cancelled_at: new Date(),
                updated_at: new Date()
            })
            .returning('*');

        await trx('doctor_blocked_slots').where({ appointment_id: appointmentId }).del();

        const aliases = getSlotTimeAliases(existing.slot_time);
        const anotherActive = await trx('appointments')
            .where({ doctor_id: existing.doctor_id, slot_date: existing.slot_date, cancelled: false })
            .whereNot({ id: appointmentId })
            .whereIn('slot_time', aliases)
            .first();

        if (!anotherActive) {
            const docRow = await trx('doctor_profiles').where({ id: existing.doctor_id }).forUpdate().first();
            if (docRow) {
                const slotsBooked = { ...(docRow.slots_booked || {}) };
                if (Array.isArray(slotsBooked[existing.slot_date])) {
                    slotsBooked[existing.slot_date] = slotsBooked[existing.slot_date].filter((s) => !aliases.includes(s));
                    if (slotsBooked[existing.slot_date].length === 0) {
                        delete slotsBooked[existing.slot_date];
                    }
                    await trx('doctor_profiles')
                        .where({ id: existing.doctor_id })
                        .update({ slots_booked: JSON.stringify(slotsBooked), updated_at: new Date() });
                }
            }
        }

        return {
            status: 200,
            success: true,
            message: 'Appointment Cancelled',
            appointment: mapAppointmentRow(updated)
        };
    });
};

/**
 * Transactional appointment rescheduling releasing old slot and locking new slot atomically.
 */
export const rescheduleAppointmentAtomic = async ({
    appointmentId,
    userId,
    newSlotDate,
    newSlotTime
}) => {
    if (!isValidUuid(appointmentId)) {
        return { status: 400, success: false, message: 'Invalid appointment ID' };
    }
    const validation = validateBookingSlot(newSlotDate, newSlotTime);
    if (!validation.valid) {
        return { status: 400, success: false, message: validation.message };
    }

    const { canonicalDate, canonicalTime, slotDateTime, aliases } = validation;

    try {
        return await getDb().transaction(async (trx) => {
            const existing = await trx('appointments').where({ id: appointmentId }).forUpdate().first();
            if (!existing) return { status: 404, success: false, message: 'Appointment not found' };
            if (String(existing.user_id) !== String(userId)) return { status: 403, success: false, message: 'Unauthorized action' };
            if (existing.cancelled || existing.is_completed) {
                return { status: 400, success: false, message: 'Only active appointments can be rescheduled' };
            }

            const docRow = await trx('doctor_profiles').where({ id: existing.doctor_id }).forUpdate().first();
            if (!docRow || !docRow.available) return { status: 400, success: false, message: 'Doctor Not Available' };

            const clash = await trx('appointments')
                .where({ doctor_id: existing.doctor_id, slot_date: canonicalDate, cancelled: false })
                .whereNot({ id: appointmentId })
                .whereIn('slot_time', aliases)
                .first();
            if (clash) return { status: 409, success: false, message: 'New slot is not available' };

            const slotsBooked = { ...(docRow.slots_booked || {}) };
            const oldAliases = getSlotTimeAliases(existing.slot_time);
            if (Array.isArray(slotsBooked[existing.slot_date])) {
                slotsBooked[existing.slot_date] = slotsBooked[existing.slot_date].filter((s) => !oldAliases.includes(s));
            }
            const nextList = Array.isArray(slotsBooked[canonicalDate]) ? [...slotsBooked[canonicalDate]] : [];
            nextList.push(canonicalTime);
            slotsBooked[canonicalDate] = Array.from(new Set(nextList));

            await trx('doctor_profiles')
                .where({ id: existing.doctor_id })
                .update({ slots_booked: JSON.stringify(slotsBooked), updated_at: new Date() });

            await trx('doctor_blocked_slots').where({ appointment_id: appointmentId }).del();
            await trx('doctor_blocked_slots').insert({
                doctor_id: existing.doctor_id,
                appointment_id: appointmentId,
                slot_date: canonicalDate,
                slot_time: canonicalTime,
                reason: 'booked'
            });

            const [updated] = await trx('appointments')
                .where({ id: appointmentId })
                .update({
                    slot_date: canonicalDate,
                    slot_time: canonicalTime,
                    slot_at: slotDateTime,
                    updated_at: new Date()
                })
                .returning('*');

            return {
                status: 200,
                success: true,
                message: 'Appointment Rescheduled',
                appointment: mapAppointmentRow(updated)
            };
        });
    } catch (error) {
        if (error?.code === '23505') {
            return { status: 409, success: false, message: 'New slot is not available' };
        }
        throw error;
    }
};
