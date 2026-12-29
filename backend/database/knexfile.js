import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../.env') });

const buildConfig = (connectionString) => ({
  client: 'pg',
  connection: connectionString,
  pool: {
    min: Number(process.env.PG_POOL_MIN) || 2,
    max: Number(process.env.PG_POOL_MAX) || 25,
    acquireTimeoutMillis: 10000,
    idleTimeoutMillis: 30000
  },
  migrations: {
    directory: path.join(__dirname, 'migrations'),
    tableName: 'knex_migrations'
  },
  seeds: {
    directory: path.join(__dirname, 'seeds')
  }
});

const knexConfig = {
  development: buildConfig(process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL),
  application: buildConfig(process.env.DATABASE_URL),
  test: buildConfig(process.env.TEST_DATABASE_URL || process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL),
  production: buildConfig(process.env.DATABASE_URL)
};

export default knexConfig;
