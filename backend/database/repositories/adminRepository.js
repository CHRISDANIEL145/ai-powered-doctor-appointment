import { getDb, isValidUuid } from '../connection.js';
import { mapAdminRow } from './mappers.js';

export const findByEmail = async (email) => {
    const normalized = String(email || '').trim().toLowerCase();
    const row = await getDb()('admins').where({ email: normalized }).first();
    return mapAdminRow(row);
};

export const findById = async (id) => {
    if (!isValidUuid(id)) return null;
    const row = await getDb()('admins').where({ id }).first();
    return mapAdminRow(row);
};

export const findAuthById = async (id) => {
    if (!isValidUuid(id)) return null;
    const row = await getDb()('admins')
        .select('id', 'status', 'permissions', 'password_changed_at', 'email')
        .where({ id })
        .first();
    return mapAdminRow(row);
};

export const createAdmin = async ({ name, email, passwordHash, permissions = undefined, status = 'active' }) => {
    const payload = {
        name,
        email: String(email).trim().toLowerCase(),
        password_hash: passwordHash,
        status
    };
    if (Array.isArray(permissions)) {
        payload.permissions = permissions;
    }
    const [row] = await getDb()('admins').insert(payload).returning('*');
    return mapAdminRow(row);
};

export const updateById = async (id, patch) => {
    if (!isValidUuid(id)) return null;
    const mapped = { updated_at: new Date() };
    if (patch.name !== undefined) mapped.name = patch.name;
    if (patch.status !== undefined) mapped.status = patch.status;
    if (patch.mfaEnabled !== undefined) mapped.mfa_enabled = Boolean(patch.mfaEnabled);
    if (patch.mfaSecretEncrypted !== undefined) mapped.mfa_secret_encrypted = patch.mfaSecretEncrypted;
    if (patch.failedLoginAttempts !== undefined) mapped.failed_login_attempts = patch.failedLoginAttempts;
    if (patch.lockUntil !== undefined) mapped.lock_until = patch.lockUntil;
    if (patch.lastLoginAt !== undefined) mapped.last_login_at = patch.lastLoginAt;
    if (patch.passwordChangedAt !== undefined) mapped.password_changed_at = patch.passwordChangedAt;

    const [row] = await getDb()('admins').where({ id }).update(mapped).returning('*');
    return mapAdminRow(row);
};
