import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import * as appointmentRepo from '../database/repositories/appointmentRepository.js';
import * as medicalDocumentRepo from '../database/repositories/medicalDocumentRepository.js';
import { hasActiveConsent } from './consentService.js';

export const ALLOWED_DOCUMENT_MIMES = [
    'application/pdf',
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp'
];

export const MAX_DOCUMENT_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

export const getVaultDir = () => {
    const dir = path.resolve(
        process.env.DOCUMENT_VAULT_DIR || path.join(process.cwd(), 'private_vault')
    );
    fs.mkdirSync(dir, { recursive: true });
    return dir;
};

let customMalwareScanner = null;
export const setMalwareScanner = (fn) => {
    customMalwareScanner = fn;
};

/**
 * Derive 32-byte AES-256-GCM key from DOCUMENT_ENCRYPTION_KEY (or fail closed in production).
 */
const getVaultKey = () => {
    const raw = process.env.DOCUMENT_ENCRYPTION_KEY;
    if (!raw) {
        if (process.env.NODE_ENV === 'production') {
            throw new Error('DOCUMENT_ENCRYPTION_KEY must be set in production');
        }
        // Non-production deterministic derivation from JWT_SECRET only for local dev/testing
        const fallback = process.env.JWT_SECRET || 'dev_local_vault_key_not_for_prod';
        return crypto.createHash('sha256').update(`vault:${fallback}`).digest();
    }
    if (/^[0-9a-fA-F]{64}$/.test(raw)) {
        return Buffer.from(raw, 'hex');
    }
    return crypto.createHash('sha256').update(raw).digest();
};

export const validateDocumentSignature = (buffer, mimeType) => {
    if (!Buffer.isBuffer(buffer) || buffer.length < 5) return false;

    if (mimeType === 'application/pdf') {
        return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
    }
    if (mimeType === 'image/jpeg' || mimeType === 'image/jpg') {
        return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    }
    if (mimeType === 'image/png') {
        return (
            buffer.length >= 8 &&
            buffer[0] === 0x89 &&
            buffer[1] === 0x50 &&
            buffer[2] === 0x4e &&
            buffer[3] === 0x47 &&
            buffer[4] === 0x0d &&
            buffer[5] === 0x0a &&
            buffer[6] === 0x1a &&
            buffer[7] === 0x0a
        );
    }
    if (mimeType === 'image/webp') {
        return (
            buffer.length >= 12 &&
            buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
            buffer.subarray(8, 12).toString('ascii') === 'WEBP'
        );
    }
    return false;
};

/**
 * Malware scanning hook (blocks EICAR test virus, executable binaries, and active script payloads).
 * Designed to integrate with ClamAV daemon via setMalwareScanner().
 */
export const scanDocumentForMalware = async (buffer, mimeType) => {
    if (customMalwareScanner) {
        return customMalwareScanner(buffer, mimeType);
    }

    const asciiHead = buffer.subarray(0, Math.min(buffer.length, 4096)).toString('latin1');
    if (asciiHead.includes('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*')) {
        return { clean: false, threatName: 'EICAR-Test-Signature' };
    }
    // Reject PE/ELF executables disguised inside payloads
    if (
        (buffer[0] === 0x4d && buffer[1] === 0x5a) || // MZ
        (buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46) // ELF
    ) {
        return { clean: false, threatName: 'Executable-Binary-Blocked' };
    }
    if (/<script\b/i.test(asciiHead)) {
        return { clean: false, threatName: 'Embedded-Script-Blocked' };
    }

    return { clean: true };
};

export const sanitizeOriginalFilename = (name) => {
    const base = path.basename(String(name || 'document')).replace(/[^A-Za-z0-9._-]/g, '_');
    return base.slice(0, 120) || 'document';
};

export const encryptAndStoreDocument = async ({
    userId,
    fileBuffer,
    originalName,
    mimeType,
    reportType = 'general',
    linkedAppointmentId = null,
    aiSummary = null,
    processingStatus = null,
    processingError = null
}) => {
    const vaultDir = getVaultDir();
    const storageKey = `${crypto.randomUUID()}.enc`;
    const targetPath = path.resolve(vaultDir, storageKey);

    // Ensure resolved path remains strictly inside vaultDir
    if (!targetPath.startsWith(vaultDir + path.sep)) {
        throw new Error('Invalid vault target path');
    }

    const key = getVaultKey();
    const keyVersion = process.env.DOCUMENT_ENCRYPTION_KEY_VERSION || 'v1';
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(fileBuffer), cipher.final()]);
    const authTag = cipher.getAuthTag();
    const sha256Checksum = crypto.createHash('sha256').update(fileBuffer).digest('hex');

    await fs.promises.writeFile(targetPath, encrypted, { mode: 0o600 });

    try {
        const doc = await medicalDocumentRepo.createDocument({
            userId: String(userId),
            storageKey,
            originalName: sanitizeOriginalFilename(originalName),
            mimeType,
            sizeBytes: fileBuffer.length,
            sha256Checksum,
            encryption: {
                algorithm: 'aes-256-gcm',
                keyVersion,
                iv: iv.toString('hex'),
                authTag: authTag.toString('hex')
            },
            malwareScanStatus: 'clean',
            reportType: String(reportType || 'general').slice(0, 64),
            processingStatus: processingStatus || (aiSummary ? 'completed' : 'uploaded'),
            ...(processingError ? { processingError: String(processingError).slice(0, 300) } : {}),
            ...(linkedAppointmentId ? { linkedAppointmentIds: [String(linkedAppointmentId)] } : {}),
            ...(aiSummary ? { aiSummary: { ...aiSummary, unverified: true } } : {})
        });
        return doc;
    } catch (err) {
        await fs.promises.unlink(targetPath).catch(() => {});
        throw err;
    }
};

export const readDecryptedDocument = async (docRecord) => {
    const vaultDir = getVaultDir();
    const fileName = path.basename(String(docRecord.storageKey || ''));
    const targetPath = path.resolve(vaultDir, fileName);

    if (!targetPath.startsWith(vaultDir + path.sep)) {
        throw new Error('Invalid vault path');
    }

    const encrypted = await fs.promises.readFile(targetPath);
    const key = getVaultKey();
    const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        key,
        Buffer.from(docRecord.encryption.iv, 'hex')
    );
    decipher.setAuthTag(Buffer.from(docRecord.encryption.authTag, 'hex'));
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);

    const checksum = crypto.createHash('sha256').update(decrypted).digest('hex');
    if (checksum !== docRecord.sha256Checksum) {
        throw new Error('Document integrity check failed');
    }

    return decrypted;
};

export const unlinkVaultBlob = async (storageKey) => {
    if (!storageKey) return;
    const vaultDir = getVaultDir();
    const fileName = path.basename(String(storageKey));
    const targetPath = path.resolve(vaultDir, fileName);
    if (!targetPath.startsWith(vaultDir + path.sep)) return;
    await fs.promises.unlink(targetPath).catch((err) => {
        if (err.code !== 'ENOENT') {
            console.error('Failed to remove vault file:', err.message);
        }
    });
};

/**
 * Doctor access rule: requires active/completed (non-cancelled) appointment relationship
 * AND patient's active `share_reports_with_doctor` consent.
 */
export const canDoctorAccessPatientDocuments = async ({ doctorId, patientId }) => {
    const hasRelationship = await appointmentRepo.hasDoctorPatientRelationship(doctorId, patientId, { activeOnly: true });
    if (!hasRelationship) {
        return { allowed: false, reason: 'No active appointment relationship with patient' };
    }

    const hasConsent = await hasActiveConsent(patientId, 'share_reports_with_doctor');
    if (!hasConsent) {
        return { allowed: false, reason: 'Patient has not granted consent to share reports with doctors' };
    }

    return { allowed: true };
};
