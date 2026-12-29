import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import knexLib from 'knex';
import { getDb } from '../database/connection.js';
import { getVaultDir } from './documentService.js';

const getBackupEncryptionKey = () => {
    const raw = process.env.BACKUP_ENCRYPTION_KEY || process.env.DOCUMENT_ENCRYPTION_KEY;
    if (!raw) {
        if (process.env.NODE_ENV === 'production') {
            throw new Error('BACKUP_ENCRYPTION_KEY must be set in production');
        }
        const fallback = process.env.JWT_SECRET || 'dev_local_backup_key_not_for_prod';
        return crypto.createHash('sha256').update(`backup:${fallback}`).digest();
    }
    if (/^[0-9a-fA-F]{64}$/.test(raw)) {
        return Buffer.from(raw, 'hex');
    }
    return crypto.createHash('sha256').update(raw).digest();
};

const encryptPayload = (plainBuffer) => {
    const key = getBackupEncryptionKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(plainBuffer), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return Buffer.concat([iv, authTag, encrypted]);
};

const decryptPayload = (packedBuffer) => {
    if (!Buffer.isBuffer(packedBuffer) || packedBuffer.length < 28) {
        throw new Error('Corrupted encrypted backup payload');
    }
    const iv = packedBuffer.subarray(0, 12);
    const authTag = packedBuffer.subarray(12, 28);
    const encrypted = packedBuffer.subarray(28);
    const key = getBackupEncryptionKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]);
};

const sha256Buffer = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

const EXPORT_TABLES_ORDER = [
    'users',
    'admins',
    'specialties',
    'doctor_profiles',
    'doctor_verifications',
    'account_sessions',
    'appointments',
    'doctor_blocked_slots',
    'payments',
    'consultation_notes',
    'health_profiles',
    'health_profile_conditions',
    'health_profile_allergies',
    'health_profile_medications',
    'medical_documents',
    'conversations',
    'messages',
    'feedback',
    'knowledge_sources',
    'consent_records',
    'consent_history',
    'audit_logs'
];

/**
 * Create a timestamped, AES-256-GCM encrypted, SHA-256 verified snapshot of PostgreSQL tables + vault blobs.
 */
export const createBackup = async ({
    db = getDb(),
    vaultDir = getVaultDir(),
    backupRootDir = process.env.BACKUP_DIR || path.resolve(process.cwd(), '../backups')
} = {}) => {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupDir = path.resolve(backupRootDir, `pg-backup-${timestamp}`);
    const dbOutDir = path.join(backupDir, 'database');
    const vaultOutDir = path.join(backupDir, 'vault');
    const configOutDir = path.join(backupDir, 'config');

    fs.mkdirSync(dbOutDir, { recursive: true });
    fs.mkdirSync(vaultOutDir, { recursive: true });
    fs.mkdirSync(configOutDir, { recursive: true });

    const manifestFiles = [];
    const [{ db_name: sourceDatabase }] = (await db.raw('SELECT current_database() AS db_name')).rows;

    for (const table of EXPORT_TABLES_ORDER) {
        const rows = await db(table).select('*');
        const serialized = Buffer.from(JSON.stringify(rows), 'utf8');
        const encrypted = encryptPayload(serialized);
        const relPath = path.join('database', `${table}.json.enc`);
        await fs.promises.writeFile(path.join(backupDir, relPath), encrypted, { mode: 0o600 });
        manifestFiles.push({
            type: 'table',
            table,
            rowCount: rows.length,
            relativePath: relPath,
            sizeBytes: encrypted.length,
            sha256: sha256Buffer(encrypted)
        });
    }

    if (fs.existsSync(vaultDir)) {
        const vaultFiles = await fs.promises.readdir(vaultDir);
        for (const fileName of vaultFiles) {
            const srcPath = path.join(vaultDir, fileName);
            const stat = await fs.promises.stat(srcPath);
            if (!stat.isFile()) continue;
            const buf = await fs.promises.readFile(srcPath);
            const relPath = path.join('vault', fileName);
            await fs.promises.writeFile(path.join(backupDir, relPath), buf, { mode: 0o600 });
            manifestFiles.push({
                type: 'vault_blob',
                fileName,
                relativePath: relPath,
                sizeBytes: buf.length,
                sha256: sha256Buffer(buf)
            });
        }
    }

    const expectedKeys = [
        'DATABASE_URL',
        'MIGRATION_DATABASE_URL',
        'JWT_SECRET',
        'JWT_ISSUER',
        'JWT_AUDIENCE',
        'DOCUMENT_ENCRYPTION_KEY',
        'BACKUP_ENCRYPTION_KEY',
        'INTERNAL_AI_SERVICE_TOKEN',
        'CORS_ALLOWED_ORIGINS',
        'CLOUDINARY_NAME',
        'RAZORPAY_KEY_ID',
        'CURRENCY',
        'AI_SERVICE_URL'
    ];
    const sanitizedConfig = {
        capturedAt: new Date().toISOString(),
        nodeEnv: process.env.NODE_ENV || 'development',
        databaseEngine: 'postgresql',
        databaseName: sourceDatabase,
        configuredEnvKeys: Object.fromEntries(expectedKeys.map((k) => [k, Boolean(process.env[k])]))
    };
    const configBuf = Buffer.from(JSON.stringify(sanitizedConfig, null, 2), 'utf8');
    const configRelPath = path.join('config', 'env-inventory.json');
    await fs.promises.writeFile(path.join(backupDir, configRelPath), configBuf);
    manifestFiles.push({
        type: 'config',
        relativePath: configRelPath,
        sizeBytes: configBuf.length,
        sha256: sha256Buffer(configBuf)
    });

    const manifest = {
        version: '2.0-pg',
        createdAt: new Date().toISOString(),
        sourceDatabase,
        encryption: 'aes-256-gcm',
        files: manifestFiles
    };

    const manifestPath = path.join(backupDir, 'backup-manifest.json');
    await fs.promises.writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

    return { backupDir, manifestPath, manifest };
};

export const verifyBackupIntegrity = async (backupDir) => {
    const manifestPath = path.join(backupDir, 'backup-manifest.json');
    const manifest = JSON.parse(await fs.promises.readFile(manifestPath, 'utf8'));
    const errors = [];

    for (const entry of manifest.files) {
        const filePath = path.resolve(backupDir, entry.relativePath);
        if (!filePath.startsWith(path.resolve(backupDir) + path.sep)) {
            errors.push(`Path escape detected: ${entry.relativePath}`);
            continue;
        }
        if (!fs.existsSync(filePath)) {
            errors.push(`Missing backup file: ${entry.relativePath}`);
            continue;
        }
        const buf = await fs.promises.readFile(filePath);
        const actualSha = sha256Buffer(buf);
        if (actualSha !== entry.sha256) {
            errors.push(`Checksum mismatch for ${entry.relativePath}`);
        }
    }

    return { valid: errors.length === 0, errors, manifest };
};

/**
 * Restore verified PostgreSQL backup into an isolated target database (or schema/Knex handle).
 */
export const restoreBackup = async ({
    backupDir,
    targetDb = null,
    targetConnectionString = null,
    targetVaultDir = null,
    allowLiveOverwrite = false
}) => {
    const integrity = await verifyBackupIntegrity(backupDir);
    if (!integrity.valid) {
        throw new Error(`Backup integrity check failed: ${integrity.errors.join('; ')}`);
    }

    let ownedDb = null;
    const db = targetDb || (ownedDb = knexLib({ client: 'pg', connection: targetConnectionString }));

    try {
        const [{ db_name: targetDatabase }] = (await db.raw('SELECT current_database() AS db_name')).rows;
        if (['doctor_appointment_dev', 'prescripto'].includes(targetDatabase) && !allowLiveOverwrite) {
            throw new Error(`Refusing to restore directly over primary database "${targetDatabase}" without explicit override`);
        }

        const restoredCounts = {};
        await db.transaction(async (trx) => {
            await trx.raw('ALTER TABLE audit_logs DISABLE TRIGGER trg_audit_logs_immutable');
            const reverseTables = [...EXPORT_TABLES_ORDER].reverse();
            for (const tbl of reverseTables) {
                await trx(tbl).del();
            }
            for (const entry of integrity.manifest.files) {
                if (entry.type !== 'table') continue;
                const fullPath = path.resolve(backupDir, entry.relativePath);
                const plainBuf = decryptPayload(await fs.promises.readFile(fullPath));
                const rows = JSON.parse(plainBuf.toString('utf8'));
                if (Array.isArray(rows) && rows.length > 0) {
                    const serializedRows = rows.map((row) => {
                        const out = { ...row };
                        for (const k of ['address', 'slots_booked', 'user_snapshot', 'doctor_snapshot', 'encryption_meta', 'ai_summary', 'metadata', 'emergency_contact', 'preferences', 'legacy_reports']) {
                            if (out[k] !== null && out[k] !== undefined && typeof out[k] === 'object') {
                                out[k] = JSON.stringify(out[k]);
                            }
                        }
                        return out;
                    });
                    await trx.batchInsert(entry.table, serializedRows, 200);
                }
                restoredCounts[entry.table] = Array.isArray(rows) ? rows.length : 0;
            }
            await trx.raw('ALTER TABLE audit_logs ENABLE TRIGGER trg_audit_logs_immutable');
        });

        if (targetVaultDir) {
            fs.mkdirSync(targetVaultDir, { recursive: true });
            for (const entry of integrity.manifest.files) {
                if (entry.type !== 'vault_blob') continue;
                const fullPath = path.resolve(backupDir, entry.relativePath);
                const buf = await fs.promises.readFile(fullPath);
                await fs.promises.writeFile(path.join(targetVaultDir, path.basename(entry.fileName)), buf, { mode: 0o600 });
            }
        }

        return { success: true, targetDatabase, restoredCounts };
    } finally {
        if (ownedDb) {
            await ownedDb.destroy();
        }
    }
};
