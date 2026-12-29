import 'dotenv/config';
import knexLib from 'knex';
import { closeDatabase, getDb, initDatabase } from '../database/connection.js';

export const getTestConnectionString = () => {
    const uri = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
    if (!uri) {
        throw new Error('TEST_DATABASE_URL (or DATABASE_URL) must be set for PostgreSQL test runs');
    }
    return uri;
};

export const initTestPg = async () => {
    const uri = getTestConnectionString();
    process.env.DATABASE_URL = uri;
    return initDatabase({ connectionString: uri, poolMin: 2, poolMax: 15 });
};

export const closeTestPg = async () => {
    await closeDatabase();
};

export const resetTestDatabase = async () => {
    const db = getDb();
    await db.transaction(async (trx) => {
        await trx.raw('ALTER TABLE audit_logs DISABLE TRIGGER trg_audit_logs_immutable');
        const tables = [
            'audit_logs',
            'account_sessions',
            'feedback',
            'messages',
            'conversations',
            'medical_documents',
            'health_profile_medications',
            'health_profile_allergies',
            'health_profile_conditions',
            'health_profiles',
            'consent_history',
            'consent_records',
            'consultation_notes',
            'payments',
            'doctor_blocked_slots',
            'appointments',
            'doctor_verifications',
            'doctor_profiles',
            'users',
            'admins',
            'knowledge_sources'
        ];
        for (const tbl of tables) {
            await trx(tbl).del();
        }
        await trx.raw('ALTER TABLE audit_logs ENABLE TRIGGER trg_audit_logs_immutable');
    });
};

export const buildAdminDbHandle = (dbName = 'postgres') => {
    const parsed = new URL(getTestConnectionString());
    parsed.pathname = `/${dbName}`;
    return knexLib({ client: 'pg', connection: parsed.toString() });
};
