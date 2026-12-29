# Phase 7 — Appointment & Payment Transactional Database Report

**Database Engine:** PostgreSQL 19.0  
**Primary Service:** `backend/services/appointmentService.js`  
**Repositories:** `backend/database/repositories/appointmentRepository.js`, `backend/database/repositories/paymentRepository.js`  
**Migrations:** `backend/database/migrations/20261202_001_initial_schema.js`

## 1. Relational Schema Guarantees

1. **Foreign Key Referential Integrity**:
   - `appointments.user_id` references `users(id)` (`ON DELETE RESTRICT`).
   - `appointments.doctor_id` references `doctor_profiles(id)` (`ON DELETE RESTRICT`).
   - `doctor_blocked_slots.appointment_id` references `appointments(id)` (`ON DELETE CASCADE`).
   - `payments.appointment_id` references `appointments(id)` (`ON DELETE CASCADE`, `UNIQUE`).
   - Verified in `backend/tests/phase7.postgresql.test.js`: inserting an appointment with a non-existent `user_id` rejects with PostgreSQL SQLSTATE `23503`.
2. **Partial Unique Active Slot Index (`unique_active_doctor_slot`)**:
   - Enforces `UNIQUE (doctor_id, slot_date, slot_time) WHERE cancelled = false`.
   - Allows only one active booking per doctor/date/time slot at the database engine level, while automatically permitting re-booking once `cancelled` transitions to `true`.
3. **Partial Unique Idempotency Index (`unique_user_idempotency_key`)**:
   - Enforces `UNIQUE (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL` for safe client retries without duplicate appointment creation.

## 2. Atomic Workflows Implemented

### A. Booking (`bookAppointmentAtomic`)
1. Normalizes date (`D_M_YYYY`) and time (`HH:MM` 24-hour canonical format + AM/PM alias detection), validating clinic hours (`10:00` to `20:30`, 30-minute intervals) and 30-day advance limit.
2. Checks existing `idempotency_key` for that user; returns `200 { idempotent: true }` if already created.
3. Acquires a pessimistic row lock (`SELECT ... FOR UPDATE`) on `doctor_profiles` inside a Knex ACID transaction.
4. Verifies doctor availability (`available = true`) and active account status.
5. Verifies no active booking exists on the normalized slot aliases, updates `doctor_profiles.slots_booked`, inserts the row into `appointments`, and inserts the corresponding slot lock row into `doctor_blocked_slots`.
6. Maps PostgreSQL unique violation SQLSTATE `23505` cleanly into `409 Conflict` (or returns idempotent `200` on concurrent retry of the same `idempotency_key`).
7. **Verified under concurrency:** 15 simultaneous booking requests in `backend/tests/phase2.test.js` yielded exactly `1` `201 Created` winner and `14` `409 Conflict` rejections, with `1` active row persisted.

### B. Cancellation (`cancelAppointmentAtomic`)
- Locks the `appointments` row with `FOR UPDATE`, validates actor permissions (`patient`, `doctor`, `admin`), prevents double cancellation (`409`), sets `cancelled = true`, `cancelled_by`, and `cancelled_at`, removes the corresponding `doctor_blocked_slots` record, and releases the time slot from `doctor_profiles.slots_booked` inside the same transaction.

### C. Rescheduling (`rescheduleAppointmentAtomic`)
- Implemented and verified in `backend/services/appointmentService.js` + `backend/tests/phase7.postgresql.test.js`.
- Validates the new slot, locks both the `appointments` row and `doctor_profiles` row (`FOR UPDATE`), verifies no active booking occupies the target slot (`409` rollback preserving the original slot), atomically swaps `doctor_blocked_slots` and `doctor_profiles.slots_booked` from old slot to new slot, and updates `slot_date`, `slot_time`, and `slot_at`.

### D. Payment Order & Settlement (`paymentRepository.js`)
- `upsertPaymentOrder` updates `appointments.razorpay_order_id` and upserts the `payments` row inside a transaction.
- `verifyRazorpay` validates HMAC-SHA256 using `crypto.timingSafeEqual`, checks ownership and order/amount/currency parity, and invokes `paymentRepo.settleAppointmentPayment`, which locks `appointments` with `FOR UPDATE`, prevents double payment (`409`) and duplicate `razorpay_payment_id` across appointments (`409`), and commits `payment_completed = true`, `paid_at`, and `payments.status = 'paid'` atomically.
