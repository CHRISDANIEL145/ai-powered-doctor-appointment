import { getDb, isValidUuid } from '../connection.js';

export const upsertPaymentOrder = async ({ appointmentId, userId, razorpayOrderId, amount, currency = 'INR' }) => {
    const now = new Date();
    return getDb().transaction(async (trx) => {
        await trx('appointments')
            .where({ id: appointmentId })
            .update({ razorpay_order_id: razorpayOrderId, updated_at: now });

        const existing = await trx('payments').where({ appointment_id: appointmentId }).first();
        if (!existing) {
            const [row] = await trx('payments')
                .insert({
                    appointment_id: appointmentId,
                    user_id: userId,
                    provider: 'razorpay',
                    razorpay_order_id: razorpayOrderId,
                    amount: Number(amount),
                    currency,
                    status: 'created',
                    created_at: now,
                    updated_at: now
                })
                .returning('*');
            return row;
        }
        const [row] = await trx('payments')
            .where({ id: existing.id })
            .update({
                razorpay_order_id: razorpayOrderId,
                amount: Number(amount),
                currency,
                updated_at: now
            })
            .returning('*');
        return row;
    });
};

export const findByPaymentId = async (razorpayPaymentId) => {
    if (!razorpayPaymentId) return null;
    return getDb()('payments').where({ razorpay_payment_id: razorpayPaymentId }).first();
};

export const settleAppointmentPayment = async ({ appointmentId, userId, razorpayOrderId, razorpayPaymentId, amount, currency = 'INR' }) => {
    const now = new Date();
    return getDb().transaction(async (trx) => {
        const appt = await trx('appointments').where({ id: appointmentId }).forUpdate().first();
        if (!appt) return { status: 404, success: false, message: 'Appointment not found' };
        if (String(appt.user_id) !== String(userId)) {
            return { status: 403, success: false, message: 'Unauthorized access to payment verification' };
        }
        if (appt.payment_completed) {
            return { status: 409, success: false, message: 'Payment already verified for this appointment' };
        }
        if (razorpayPaymentId) {
            const dupPay = await trx('appointments')
                .where({ razorpay_payment_id: razorpayPaymentId })
                .whereNot({ id: appointmentId })
                .first();
            if (dupPay) {
                return { status: 409, success: false, message: 'Duplicate payment ID detected' };
            }
        }

        await trx('appointments')
            .where({ id: appointmentId })
            .update({
                payment_completed: true,
                razorpay_order_id: razorpayOrderId,
                razorpay_payment_id: razorpayPaymentId,
                paid_at: now,
                updated_at: now
            });

        const existingPay = await trx('payments').where({ appointment_id: appointmentId }).first();
        if (!existingPay) {
            await trx('payments').insert({
                appointment_id: appointmentId,
                user_id: userId,
                provider: 'razorpay',
                razorpay_order_id: razorpayOrderId,
                razorpay_payment_id: razorpayPaymentId,
                amount: Number(amount ?? appt.amount),
                currency,
                status: 'paid',
                verified_at: now,
                created_at: now,
                updated_at: now
            });
        } else {
            await trx('payments')
                .where({ id: existingPay.id })
                .update({
                    razorpay_order_id: razorpayOrderId,
                    razorpay_payment_id: razorpayPaymentId,
                    status: 'paid',
                    verified_at: now,
                    updated_at: now
                });
        }

        return { status: 200, success: true, message: 'Payment Successful' };
    });
};

export const findByAppointmentId = async (appointmentId) => {
    if (!isValidUuid(appointmentId)) return null;
    return getDb()('payments').where({ appointment_id: appointmentId }).first();
};
