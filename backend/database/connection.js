import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import knex from 'knex';
import knexConfig from './knexfile.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let dbInstance = null;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const isValidUuid = (val) => typeof val === 'string' && UUID_REGEX.test(val.trim());

export const generateUuid = () => crypto.randomUUID();

const resolveEnvKey = () => {
    if (process.env.NODE_ENV === 'test') return 'test';
    if (process.env.NODE_ENV === 'production') return 'production';
    return 'application';
};

export const getDb = () => {
    if (!dbInstance) {
        const envKey = resolveEnvKey();
        const cfg = knexConfig[envKey] || knexConfig.application;
        if (!cfg.connection) {
            throw new Error(`PostgreSQL connection string missing for environment "${envKey}"`);
        }
        dbInstance = knex({
            ...cfg,
            pool: {
                ...cfg.pool,
                afterCreate: (conn, done) => {
                    const stmtTimeout = Number(process.env.PG_STATEMENT_TIMEOUT_MS) || 15000;
                    conn.query(`SET TIME ZONE 'UTC'; SET statement_timeout = ${Math.max(1000, stmtTimeout)};`, (err) => {
                        done(err, conn);
                    });
                }
            }
        });
    }
    return dbInstance;
};

export const setDbInstanceForTest = (customKnex) => {
    dbInstance = customKnex;
};

export const initDatabase = async ({ runPendingMigrations = false, connectionString = null } = {}) => {
    if (connectionString && !dbInstance) {
        dbInstance = knex({
            client: 'pg',
            connection: connectionString,
            pool: {
                min: Number(process.env.PG_POOL_MIN) || 2,
                max: Number(process.env.PG_POOL_MAX) || 25,
                afterCreate: (conn, done) => {
                    const stmtTimeout = Number(process.env.PG_STATEMENT_TIMEOUT_MS) || 15000;
                    conn.query(`SET TIME ZONE 'UTC'; SET statement_timeout = ${Math.max(1000, stmtTimeout)};`, (err) => {
                        done(err, conn);
                    });
                }
            },
            migrations: {
                directory: path.join(__dirname, 'migrations'),
                tableName: 'knex_migrations'
            }
        });
    }
    const db = getDb();
    await db.raw('SELECT 1');
    if (runPendingMigrations) {
        await db.migrate.latest({
            directory: path.join(__dirname, 'migrations'),
            tableName: 'knex_migrations'
        });
    }
    return db;
};

export const closeDatabase = async () => {
    if (dbInstance) {
        await dbInstance.destroy();
        dbInstance = null;
    }
};

export const withTransaction = async (fn) => {
    const db = getDb();
    return db.transaction((trx) => fn(trx));
};

export const getDatabaseHealth = async () => {
    if (!dbInstance) {
        return { readyState: 0, status: 'disconnected', engine: 'postgresql' };
    }
    const t0 = Date.now();
    try {
        await dbInstance.raw('SELECT 1');
        return {
            readyState: 1,
            status: 'connected',
            engine: 'postgresql',
            latencyMs: Date.now() - t0
        };
    } catch (err) {
        return {
            readyState: 0,
            status: 'error',
            engine: 'postgresql',
            error: err.message
        };
    }
};

export const runMigrations = async (connectionString = null) => {
    const targetConn = connectionString || process.env.MIGRATION_DATABASE_URL || process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
    const migrator = knex({
        client: 'pg',
        connection: targetConn,
        migrations: {
            directory: path.join(__dirname, 'migrations'),
            tableName: 'knex_migrations'
        }
    });
    try {
        return await migrator.migrate.latest();
    } finally {
        await migrator.destroy();
    }
};

export const rollbackMigrations = async ({ all = false, connectionString = null } = {}) => {
    const targetConn = connectionString || process.env.MIGRATION_DATABASE_URL || process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
    const migrator = knex({
        client: 'pg',
        connection: targetConn,
        migrations: {
            directory: path.join(__dirname, 'migrations'),
            tableName: 'knex_migrations'
        }
    });
    try {
        return await migrator.migrate.rollback(undefined, all);
    } finally {
        await migrator.destroy();
    }
};
