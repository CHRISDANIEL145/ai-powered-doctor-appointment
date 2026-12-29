import 'dotenv/config';
import bcrypt from 'bcrypt';
import validator from 'validator';
import { closeDatabase, initDatabase } from '../database/connection.js';
import * as adminRepo from '../database/repositories/adminRepository.js';
import { getBcryptRounds, validatePasswordStrength } from '../services/tokenService.js';

const getArg = (flag) => {
    const idx = process.argv.indexOf(flag);
    return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : null;
};

const email = (getArg('--email') || process.env.ADMIN_PROVISION_EMAIL || '').trim().toLowerCase();
const password = getArg('--password') || process.env.ADMIN_PROVISION_PASSWORD || '';
const name = (getArg('--name') || 'System Administrator').trim();

if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL environment variable is required.');
    process.exit(1);
}

if (!email || !validator.isEmail(email)) {
    console.error('Provide a valid admin email via --email or ADMIN_PROVISION_EMAIL.');
    process.exit(1);
}

const pwCheck = validatePasswordStrength(password, 'admin');
if (!pwCheck.valid) {
    console.error(`Invalid admin password: ${pwCheck.message}`);
    process.exit(1);
}

await initDatabase();

try {
    const existing = await adminRepo.findByEmail(email);
    if (existing) {
        console.error('An administrator account with this email exists already.');
        process.exit(1);
    }

    const passwordHash = await bcrypt.hash(password, getBcryptRounds());
    const created = await adminRepo.createAdmin({
        name,
        email,
        passwordHash,
        status: 'active'
    });

    console.log(`Admin provisioned successfully with id: ${created._id}`);
    process.exit(0);
} finally {
    await closeDatabase();
}
