import multer from 'multer';
import path from 'path';
import os from 'os';
import fs from 'fs';
import crypto from 'crypto';

const UPLOAD_TEMP_DIR = path.join(os.tmpdir(), 'prescripto-uploads');
const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

const ALLOWED_IMAGE_MIME_TYPES = {
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp'
};

// Ensure temp upload directory exists reliably regardless of process cwd
fs.mkdirSync(UPLOAD_TEMP_DIR, { recursive: true });

const storage = multer.diskStorage({
    destination: function (_req, _file, callback) {
        fs.mkdirSync(UPLOAD_TEMP_DIR, { recursive: true });
        callback(null, UPLOAD_TEMP_DIR);
    },
    filename: function (_req, file, callback) {
        const ext = ALLOWED_IMAGE_MIME_TYPES[file.mimetype];
        if (!ext) {
            return callback(new Error('Invalid file type. Only JPEG, PNG, and WebP images are allowed.'));
        }
        // Random filename prevents path traversal and collisions
        callback(null, `${crypto.randomUUID()}${ext}`);
    }
});

const fileFilter = (_req, file, callback) => {
    if (!ALLOWED_IMAGE_MIME_TYPES[file.mimetype]) {
        const err = new Error('Invalid file type. Only JPEG, PNG, and WebP images are allowed.');
        err.statusCode = 400;
        return callback(err, false);
    }
    callback(null, true);
};

const upload = multer({
    storage,
    fileFilter,
    limits: {
        fileSize: MAX_IMAGE_SIZE_BYTES,
        files: 1
    }
});

/**
 * Inspect magic bytes of an uploaded image to verify its signature matches JPEG, PNG, or WebP.
 * Prevents spoofed MIME headers on arbitrary non-image payloads.
 */
export const validateImageSignature = async (filePath) => {
    const fd = await fs.promises.open(filePath, 'r');
    try {
        const buffer = Buffer.alloc(12);
        const { bytesRead } = await fd.read(buffer, 0, 12, 0);
        if (bytesRead < 4) {
            return false;
        }

        // JPEG: FF D8 FF
        if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
            return true;
        }

        // PNG: 89 50 4E 47 0D 0A 1A 0A
        if (
            bytesRead >= 8 &&
            buffer[0] === 0x89 &&
            buffer[1] === 0x50 &&
            buffer[2] === 0x4e &&
            buffer[3] === 0x47 &&
            buffer[4] === 0x0d &&
            buffer[5] === 0x0a &&
            buffer[6] === 0x1a &&
            buffer[7] === 0x0a
        ) {
            return true;
        }

        // WebP: RIFF....WEBP
        if (
            bytesRead >= 12 &&
            buffer.toString('ascii', 0, 4) === 'RIFF' &&
            buffer.toString('ascii', 8, 12) === 'WEBP'
        ) {
            return true;
        }

        return false;
    } finally {
        await fd.close();
    }
};

/**
 * Safely delete a temporary uploaded file, ignoring missing-file errors.
 */
export const safeUnlink = async (filePath) => {
    if (!filePath) return;
    try {
        await fs.promises.unlink(filePath);
    } catch (err) {
        if (err.code !== 'ENOENT') {
            console.error('Failed to clean up temp upload:', err.message);
        }
    }
};

export { UPLOAD_TEMP_DIR, MAX_IMAGE_SIZE_BYTES };
export default upload;
