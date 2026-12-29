import 'dotenv/config';
import path from 'path';
import knexLib from 'knex';
import { restoreBackup } from '../services/backupService.js';

const getArg = (flag) => {
    const idx = process.argv.indexOf(flag);
    return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : null;
};

const backupDir = getArg('--dir');
const targetConnectionString = getArg('--target-url') || process.env.TEST_DATABASE_URL || '';
const targetVaultDir = getArg('--target-vault') || path.resolve(process.cwd(), '../backups/restored_vault_test');
const allowLiveOverwrite = process.argv.includes('--allow-live-overwrite');

if (!backupDir) {
    console.error('Usage: node scripts/restore.js --dir <backupDir> [--target-url <postgresUrl>] [--target-vault <dir>]');
    process.exit(1);
}

if (!targetConnectionString) {
    console.error('Target PostgreSQL URL (--target-url or TEST_DATABASE_URL) is required');
    process.exit(1);
}

const db = knexLib({ client: 'pg', connection: targetConnectionString });

try {
    const res = await restoreBackup({
        backupDir: path.resolve(backupDir),
        targetDb: db,
        targetVaultDir,
        allowLiveOverwrite
    });
    console.log('Restore completed successfully:', JSON.stringify(res, null, 2));
} finally {
    await db.destroy();
}
