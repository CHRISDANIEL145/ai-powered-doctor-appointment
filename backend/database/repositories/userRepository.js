import { getDb, isValidUuid } from '../connection.js';
import { mapUserRow } from './mappers.js';

export const findByEmail = async (email) => {
    const normalized = String(email || '').trim().toLowerCase();
    const row = await getDb()('users').where({ email: normalized }).first();
    return mapUserRow(row);
};

export const findById = async (id) => {
    if (!isValidUuid(id)) return null;
    const row = await getDb()('users').where({ id }).first();
    return mapUserRow(row);
};

export const findAuthById = async (id) => {
    if (!isValidUuid(id)) return null;
    const row = await getDb()('users')
        .select('id', 'status', 'deleted_at', 'password_changed_at', 'email')
        .where({ id })
        .first();
    return mapUserRow(row);
};

export const createUser = async ({ name, email, passwordHash, emailVerificationTokenHash = null, emailVerificationExpires = null, image = undefined, address = undefined, gender = undefined, dob = undefined, phone = undefined }) => {
    const normalized = String(email).trim().toLowerCase();
    const payload = {
        name,
        email: normalized,
        password_hash: passwordHash,
        email_verification_token_hash: emailVerificationTokenHash,
        email_verification_expires: emailVerificationExpires
    };
    if (image !== undefined) payload.image = image;
    if (address !== undefined) payload.address = JSON.stringify(address);
    if (gender !== undefined) payload.gender = gender;
    if (dob !== undefined) payload.dob = dob;
    if (phone !== undefined) payload.phone = phone;

    const [row] = await getDb()('users').insert(payload).returning('*');
    return mapUserRow(row);
};

export const updateById = async (id, patch) => {
    if (!isValidUuid(id)) return null;
    const mapped = { updated_at: new Date() };
    if (patch.name !== undefined) mapped.name = patch.name;
    if (patch.phone !== undefined) mapped.phone = patch.phone;
    if (patch.address !== undefined) mapped.address = JSON.stringify(patch.address);
    if (patch.dob !== undefined) mapped.dob = patch.dob;
    if (patch.gender !== undefined) mapped.gender = patch.gender;
    if (patch.image !== undefined) mapped.image = patch.image;
    if (patch.status !== undefined) mapped.status = patch.status;
    if (patch.password !== undefined) mapped.password_hash = patch.password;
    if (patch.isEmailVerified !== undefined) mapped.is_email_verified = patch.isEmailVerified;
    if (patch.emailVerificationTokenHash !== undefined) mapped.email_verification_token_hash = patch.emailVerificationTokenHash;
    if (patch.emailVerificationExpires !== undefined) mapped.email_verification_expires = patch.emailVerificationExpires;
    if (patch.passwordResetTokenHash !== undefined) mapped.password_reset_token_hash = patch.passwordResetTokenHash;
    if (patch.passwordResetExpires !== undefined) mapped.password_reset_expires = patch.passwordResetExpires;
    if (patch.failedLoginAttempts !== undefined) mapped.failed_login_attempts = patch.failedLoginAttempts;
    if (patch.lockUntil !== undefined) mapped.lock_until = patch.lockUntil;
    if (patch.passwordChangedAt !== undefined) mapped.password_changed_at = patch.passwordChangedAt;
    if (patch.deletionRequestedAt !== undefined) mapped.deletion_requested_at = patch.deletionRequestedAt;
    if (patch.deletedAt !== undefined) mapped.deleted_at = patch.deletedAt;

    const [row] = await getDb()('users').where({ id }).update(mapped).returning('*');
    return mapUserRow(row);
};

export const findByVerificationTokenHash = async (tokenHash) => {
    const row = await getDb()('users')
        .where({ email_verification_token_hash: tokenHash })
        .andWhere('email_verification_expires', '>', new Date())
        .first();
    return mapUserRow(row);
};

export const findByResetTokenHash = async (tokenHash) => {
    const row = await getDb()('users')
        .where({ password_reset_token_hash: tokenHash })
        .andWhere('password_reset_expires', '>', new Date())
        .first();
    return mapUserRow(row);
};

export const consumeVerificationToken = async (tokenHash, now = new Date()) => {
    const [row] = await getDb()('users')
        .where({ email_verification_token_hash: tokenHash })
        .andWhere('email_verification_expires', '>', now)
        .update({
            is_email_verified: true,
            email_verification_token_hash: null,
            email_verification_expires: null,
            updated_at: now
        })
        .returning('*');
    return mapUserRow(row);
};

export const consumeResetToken = async (tokenHash, newPasswordHash, now = new Date()) => {
    const [row] = await getDb()('users')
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
    return mapUserRow(row);
};

export const listPatientsAdmin = async ({ search = '', status = '', page = 1, limit = 20 }) => {
    const db = getDb();
    const baseQuery = db('users').whereNull('deleted_at');
    if (status && ['active', 'suspended'].includes(status)) {
        baseQuery.andWhere('status', status);
    }
    if (search && String(search).trim()) {
        const term = `%${String(search).trim()}%`;
        baseQuery.andWhere(function () {
            this.whereILike('name', term).orWhereILike('email', term).orWhereILike('phone', term);
        });
    }

    const [{ cnt }] = await baseQuery.clone().count('* as cnt');
    const total = Number(cnt || 0);
    const rows = await baseQuery
        .clone()
        .select('id', 'name', 'email', 'phone', 'gender', 'dob', 'status', 'is_email_verified', 'created_at')
        .orderBy('created_at', 'desc')
        .limit(limit)
        .offset((page - 1) * limit);

    return {
        patients: rows.map((r) => ({
            _id: r.id,
            id: r.id,
            name: r.name,
            email: r.email,
            phone: r.phone,
            gender: r.gender,
            dob: r.dob,
            status: r.status,
            isEmailVerified: Boolean(r.is_email_verified),
            createdAt: r.created_at
        })),
        total
    };
};

export const countUsers = async (filter = {}) => {
    const q = getDb()('users');
    if (filter.deletedAt === null) q.whereNull('deleted_at');
    const [{ cnt }] = await q.count('* as cnt');
    return Number(cnt || 0);
};
