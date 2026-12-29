import 'dotenv/config';
import { closeDatabase, getDb, initDatabase } from '../database/connection.js';
import { createBackup, verifyBackupIntegrity } from '../services/backupService.js';

if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL is required');
    process.exit(1);
}

await initDatabase();

try {
    const result = await createBackup({ db: getDb() });
    const check = await verifyBackupIntegrity(result.backupDir);
    if (!check.valid) {
        console.error('Backup integrity check failed:', check.errors);
        process.exit(1);
    }
    console.log(`Backup created and verified at: ${result.backupDir}`);
    console.log(`Total archived items: ${result.manifest.files.length}`);
} finally {
    await closeDatabase();
}
