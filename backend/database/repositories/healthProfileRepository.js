import { getDb, isValidUuid } from '../connection.js';

const loadNormalizedHealthProfile = async (trx, profileRow) => {
    if (!profileRow) return null;
    const [conditions, allergies, medications] = await Promise.all([
        trx('health_profile_conditions').where({ health_profile_id: profileRow.id }),
        trx('health_profile_allergies').where({ health_profile_id: profileRow.id }),
        trx('health_profile_medications').where({ health_profile_id: profileRow.id })
    ]);

    return {
        _id: profileRow.id,
        id: profileRow.id,
        userId: profileRow.user_id,
        bloodGroup: profileRow.blood_group,
        height: profileRow.height_cm !== null ? Number(profileRow.height_cm) : null,
        weight: profileRow.weight_kg !== null ? Number(profileRow.weight_kg) : null,
        medicalHistory: conditions.map((c) => ({
            condition: c.condition_name,
            diagnosedDate: c.diagnosed_date,
            status: c.status,
            notes: c.notes || ''
        })),
        allergies: allergies.map((a) => ({
            allergen: a.allergen,
            severity: a.severity,
            reactions: a.reactions || []
        })),
        currentMedications: medications.map((m) => ({
            name: m.medication_name,
            dosage: m.dosage,
            frequency: m.frequency,
            startDate: m.start_date
        })),
        reports: profileRow.legacy_reports || [],
        emergencyContact: profileRow.emergency_contact || {},
        preferences: profileRow.preferences || {},
        createdAt: profileRow.created_at,
        updatedAt: profileRow.updated_at
    };
};

export const findByUserId = async (userId) => {
    if (!isValidUuid(userId)) return null;
    const db = getDb();
    const row = await db('health_profiles').where({ user_id: userId }).first();
    return loadNormalizedHealthProfile(db, row);
};

export const upsertForUser = async (userId, payload) => {
    if (!isValidUuid(userId)) return null;
    const now = new Date();
    return getDb().transaction(async (trx) => {
        let profile = await trx('health_profiles').where({ user_id: userId }).first();
        const baseFields = {
            updated_at: now,
            ...(payload.bloodGroup !== undefined ? { blood_group: payload.bloodGroup } : {}),
            ...(payload.height !== undefined ? { height_cm: payload.height === null || payload.height === '' ? null : Number(payload.height) } : {}),
            ...(payload.weight !== undefined ? { weight_kg: payload.weight === null || payload.weight === '' ? null : Number(payload.weight) } : {}),
            ...(payload.emergencyContact !== undefined ? { emergency_contact: JSON.stringify(payload.emergencyContact || {}) } : {}),
            ...(payload.preferences !== undefined ? { preferences: JSON.stringify(payload.preferences || {}) } : {})
        };

        if (!profile) {
            [profile] = await trx('health_profiles')
                .insert({
                    user_id: userId,
                    blood_group: payload.bloodGroup || null,
                    height_cm: payload.height !== undefined && payload.height !== '' ? Number(payload.height) : null,
                    weight_kg: payload.weight !== undefined && payload.weight !== '' ? Number(payload.weight) : null,
                    emergency_contact: JSON.stringify(payload.emergencyContact || {}),
                    preferences: JSON.stringify(payload.preferences || {}),
                    created_at: now,
                    updated_at: now
                })
                .returning('*');
        } else {
            [profile] = await trx('health_profiles').where({ id: profile.id }).update(baseFields).returning('*');
        }

        if (Array.isArray(payload.medicalHistory)) {
            await trx('health_profile_conditions').where({ health_profile_id: profile.id }).del();
            if (payload.medicalHistory.length > 0) {
                await trx('health_profile_conditions').insert(
                    payload.medicalHistory.map((item) => ({
                        health_profile_id: profile.id,
                        condition_name: String(item.condition || '').slice(0, 200),
                        diagnosed_date: item.diagnosedDate || null,
                        status: ['active', 'resolved', 'managed'].includes(item.status) ? item.status : 'active',
                        notes: String(item.notes || '').slice(0, 500)
                    }))
                );
            }
        }

        if (Array.isArray(payload.allergies)) {
            await trx('health_profile_allergies').where({ health_profile_id: profile.id }).del();
            if (payload.allergies.length > 0) {
                await trx('health_profile_allergies').insert(
                    payload.allergies.map((item) => ({
                        health_profile_id: profile.id,
                        allergen: String(item.allergen || '').slice(0, 200),
                        severity: ['mild', 'moderate', 'severe'].includes(item.severity) ? item.severity : 'moderate',
                        reactions: Array.isArray(item.reactions)
                            ? item.reactions.map((r) => String(r).slice(0, 100))
                            : item.severity ? [] : []
                    }))
                );
            }
        }

        if (Array.isArray(payload.currentMedications)) {
            await trx('health_profile_medications').where({ health_profile_id: profile.id }).del();
            if (payload.currentMedications.length > 0) {
                await trx('health_profile_medications').insert(
                    payload.currentMedications.map((item) => ({
                        health_profile_id: profile.id,
                        medication_name: String(item.name || '').slice(0, 200),
                        dosage: String(item.dosage || '').slice(0, 100),
                        frequency: String(item.frequency || '').slice(0, 100),
                        start_date: item.startDate || null
                    }))
                );
            }
        }

        return loadNormalizedHealthProfile(trx, profile);
    });
};

export const deleteForUser = async (userId) => {
    if (!isValidUuid(userId)) return;
    await getDb()('health_profiles').where({ user_id: userId }).del();
};
