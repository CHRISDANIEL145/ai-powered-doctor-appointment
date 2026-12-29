import crypto from 'crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

const base32Encode = (buffer) => {
    let bits = 0;
    let value = 0;
    let output = '';
    for (const byte of buffer) {
        value = (value << 8) | byte;
        bits += 8;
        while (bits >= 5) {
            output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
            bits -= 5;
        }
    }
    if (bits > 0) {
        output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
    }
    return output;
};

const base32Decode = (str) => {
    const clean = String(str || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
    let bits = 0;
    let value = 0;
    const bytes = [];
    for (const char of clean) {
        value = (value << 5) | BASE32_ALPHABET.indexOf(char);
        bits += 5;
        if (bits >= 8) {
            bytes.push((value >>> (bits - 8)) & 255);
            bits -= 8;
        }
    }
    return Buffer.from(bytes);
};

const getSecretEncryptionKey = () => {
    const raw = process.env.MFA_ENCRYPTION_KEY || process.env.DOCUMENT_ENCRYPTION_KEY || process.env.JWT_SECRET;
    return crypto.createHash('sha256').update(String(raw)).digest();
};

export const encryptMfaSecret = (secretBase32) => {
    const key = getSecretEncryptionKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update(secretBase32, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
};

export const decryptMfaSecret = (packed) => {
    const [ivHex, tagHex, encHex] = String(packed || '').split(':');
    if (!ivHex || !tagHex || !encHex) return null;
    const key = getSecretEncryptionKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(encHex, 'hex')), decipher.final()]).toString('utf8');
};

export const generateTotpSecret = () => {
    return base32Encode(crypto.randomBytes(20));
};

export const generateTotpCode = (secretBase32, timestampMs = Date.now(), stepSeconds = 30) => {
    const key = base32Decode(secretBase32);
    const counter = Math.floor(timestampMs / 1000 / stepSeconds);
    const counterBuf = Buffer.alloc(8);
    counterBuf.writeBigUInt64BE(BigInt(counter));
    const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
    const offset = hmac[hmac.length - 1] & 0x0f;
    const code =
        ((hmac[offset] & 0x7f) << 24) |
        ((hmac[offset + 1] & 0xff) << 16) |
        ((hmac[offset + 2] & 0xff) << 8) |
        (hmac[offset + 3] & 0xff);
    return String(code % 1_000_000).padStart(6, '0');
};

export const verifyTotpCode = (secretBase32, code, windowSteps = 1) => {
    const cleanCode = String(code || '').trim();
    if (!/^\d{6}$/.test(cleanCode)) return false;
    const now = Date.now();
    for (let offset = -windowSteps; offset <= windowSteps; offset++) {
        const expected = generateTotpCode(secretBase32, now + offset * 30_000);
        if (crypto.timingSafeEqual(Buffer.from(cleanCode), Buffer.from(expected))) {
            return true;
        }
    }
    return false;
};
