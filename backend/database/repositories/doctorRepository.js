import { getDb, isValidUuid } from '../connection.js';
import { mapDoctorRow } from './mappers.js';

export const findByEmail = async (email) => {
    const normalized = String(email || '').trim().toLowerCase();
    const row = await getDb()('doctor_profiles').where({ email: normalized }).first();
    return mapDoctorRow(row);
};

export const findById = async (id) => {
    if (!isValidUuid(id)) return null;
    const row = await getDb()('doctor_profiles').where({ id }).first();
    return mapDoctorRow(row);
};

export const findAuthById = async (id) => {
    if (!isValidUuid(id)) return null;
    const row = await getDb()('doctor_profiles')
        .select('id', 'status', 'password_changed_at', 'email', 'verification_status')
        .where({ id })
        .first();
    return mapDoctorRow(row);
};

export const createDoctor = async ({
    name,
    email,
    passwordHash,
    image,
    speciality,
    degree,
    experience,
    about,
    fees,
    address,
    available = true,
    verificationStatus = 'pending',
    registrationNumber = '',
    issuingAuthority = '',
    verificationDate = null,
    licenseExpiryDate = null,
    date = Date.now()
}) => {
    const db = getDb();
    const normalized = String(email).trim().toLowerCase();
    const specRow = await db('specialties').where({ name: speciality }).first();

    const [row] = await db('doctor_profiles')
        .insert({
            specialty_id: specRow ? specRow.id : null,
            speciality,
            name,
            email: normalized,
            password_hash: passwordHash,
            image,
            degree,
            experience,
            about,
            available: Boolean(available),
            fees: Number(fees),
            address: JSON.stringify(address || {}),
            slots_booked: JSON.stringify({}),
            verification_status: verificationStatus,
            registration_number: registrationNumber,
            issuing_authority: issuingAuthority,
            verification_date: verificationDate,
            license_expiry_date: licenseExpiryDate,
            listed_at: Number(date)
        })
        .returning('*');

    return mapDoctorRow(row);
};

export const updateById = async (id, patch) => {
    if (!isValidUuid(id)) return null;
    const db = getDb();
    const mapped = { updated_at: new Date() };

    if (patch.name !== undefined) mapped.name = patch.name;
    if (patch.speciality !== undefined) {
        mapped.speciality = patch.speciality;
        const specRow = await db('specialties').where({ name: patch.speciality }).first();
        if (specRow) mapped.specialty_id = specRow.id;
    }
    if (patch.degree !== undefined) mapped.degree = patch.degree;
    if (patch.experience !== undefined) mapped.experience = patch.experience;
    if (patch.about !== undefined) mapped.about = patch.about;
    if (patch.available !== undefined) mapped.available = Boolean(patch.available);
    if (patch.fees !== undefined) mapped.fees = Number(patch.fees);
    if (patch.address !== undefined) mapped.address = JSON.stringify(patch.address);
    if (patch.slots_booked !== undefined) mapped.slots_booked = JSON.stringify(patch.slots_booked);
    if (patch.status !== undefined) mapped.status = patch.status;
    if (patch.verificationStatus !== undefined) mapped.verification_status = patch.verificationStatus;
    if (patch.registrationNumber !== undefined) mapped.registration_number = patch.registrationNumber;
    if (patch.issuingAuthority !== undefined) mapped.issuing_authority = patch.issuingAuthority;
    if (patch.verificationDate !== undefined) mapped.verification_date = patch.verificationDate;
    if (patch.licenseExpiryDate !== undefined) mapped.license_expiry_date = patch.licenseExpiryDate;
    if (patch.verificationNotes !== undefined) mapped.verification_notes = patch.verificationNotes;
    if (patch.verifiedBy !== undefined) mapped.verified_by_admin_id = patch.verifiedBy;
    if (patch.password !== undefined) mapped.password_hash = patch.password;
    if (patch.passwordResetTokenHash !== undefined) mapped.password_reset_token_hash = patch.passwordResetTokenHash;
    if (patch.passwordResetExpires !== undefined) mapped.password_reset_expires = patch.passwordResetExpires;
    if (patch.failedLoginAttempts !== undefined) mapped.failed_login_attempts = patch.failedLoginAttempts;
    if (patch.lockUntil !== undefined) mapped.lock_until = patch.lockUntil;
    if (patch.passwordChangedAt !== undefined) mapped.password_changed_at = patch.passwordChangedAt;

    const [row] = await db('doctor_profiles').where({ id }).update(mapped).returning('*');
    return mapDoctorRow(row);
};

export const recordVerificationEvent = async ({
    doctorId,
    reviewedByAdminId,
    previousStatus,
    newStatus,
    registrationNumber = '',
    issuingAuthority = '',
    licenseExpiryDate = null,
    notes = ''
}) => {
    const [row] = await getDb()('doctor_verifications')
        .insert({
            doctor_id: doctorId,
            reviewed_by_admin_id: isValidUuid(reviewedByAdminId) ? reviewedByAdminId : null,
            previous_status: previousStatus || null,
            new_status: newStatus,
            registration_number: registrationNumber,
            issuing_authority: issuingAuthority,
            license_expiry_date: licenseExpiryDate,
            notes
        })
        .returning('*');
    return row;
};

export const listPublicDoctors = async () => {
    const rows = await getDb()('doctor_profiles')
        .where({ status: 'active' })
        .orderBy('listed_at', 'desc');
    return rows.map((r) => {
        const mapped = mapDoctorRow(r);
        delete mapped.password;
        delete mapped.passwordResetTokenHash;
        delete mapped.passwordResetExpires;
        delete mapped.failedLoginAttempts;
        delete mapped.lockUntil;
        delete mapped.passwordChangedAt;
        return mapped;
    });
};

export const listVerifiedAvailableBySpecialty = async ({ specialty = null, minExperience = null, maxFees = null }) => {
    const q = getDb()('doctor_profiles')
        .where({ verification_status: 'verified', status: 'active', available: true });
    if (specialty) {
        q.andWhereILike('speciality', specialty);
    }
    if (maxFees !== undefined && maxFees !== null && Number.isFinite(Number(maxFees))) {
        q.andWhere('fees', '<=', Number(maxFees));
    }
    const rows = await q.orderBy('listed_at', 'desc');
    return rows.map(mapDoctorRow).filter((d) => {
        if (minExperience !== undefined && minExperience !== null) {
            const yrs = parseInt(String(d.experience || '0').split(/\s+/)[0], 10) || 0;
            return yrs >= Number(minExperience);
        }
        return true;
    });
};

export const listDoctorsAdmin = async ({ search = '', verificationStatus = '', status = '', page = null, limit = 50 }) => {
    const db = getDb();
    const base = db('doctor_profiles');
    if (verificationStatus) base.andWhere('verification_status', verificationStatus);
    if (status && ['active', 'suspended'].includes(status)) base.andWhere('status', status);
    if (search && String(search).trim()) {
        const term = `%${String(search).trim()}%`;
        base.andWhere(function () {
            this.whereILike('name', term)
                .orWhereILike('email', term)
                .orWhereILike('speciality', term)
                .orWhereILike('registration_number', term);
        });
    }

    const [{ cnt }] = await base.clone().count('* as cnt');
    const total = Number(cnt || 0);
    const q = base.clone().orderBy('listed_at', 'desc');
    if (page !== null && page !== undefined) {
        q.limit(limit).offset((page - 1) * limit);
    }
    const rows = await q;
    const doctors = rows.map((r) => {
        const d = mapDoctorRow(r);
        delete d.password;
        delete d.passwordResetTokenHash;
        delete d.passwordResetExpires;
        return d;
    });
    return { doctors, total };
};

export const countDoctors = async (filter = {}) => {
    const q = getDb()('doctor_profiles');
    if (filter.verificationStatus) q.where('verification_status', filter.verificationStatus);
    const [{ cnt }] = await q.count('* as cnt');
    return Number(cnt || 0);
};

export const findByResetTokenHash = async (tokenHash) => {
    const row = await getDb()('doctor_profiles')
        .where({ password_reset_token_hash: tokenHash })
        .andWhere('password_reset_expires', '>', new Date())
        .first();
    return mapDoctorRow(row);
};

export const consumeResetToken = async (tokenHash, newPasswordHash, now = new Date()) => {
    const [row] = await getDb()('doctor_profiles')
        .where({ password_reset_token_hash: tokenHash })
        .andWhere('password_reset_expires', '>', now)
        .update({
            password_hash: newPasswordHash,
            password_changed_at: now,
            password_reset_token_hash: null,
            password_reset_expires: null,
            failed_login_attempts: 0,
            lock_until: null,
            updated_at: now
        })
        .returning('*');
    return mapDoctorRow(row);
};

export const toggleAvailability = async (id) => {
    if (!isValidUuid(id)) return null;
    const db = getDb();
    const [row] = await db('doctor_profiles')
        .where({ id })
        .update({
            available: db.raw('NOT available'),
            updated_at: new Date()
        })
        .returning('*');
    return mapDoctorRow(row);
};
