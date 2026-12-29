import 'dotenv/config';
import { initDatabase, closeDatabase } from './database/connection.js';
import connectCloudinary from './config/cloudinary.js';
import createApp from './app.js';

const app = createApp();
const port = process.env.PORT || 4000;

await initDatabase({ runPendingMigrations: false });
connectCloudinary();

const server = app.listen(port, () => console.log("server started (PostgreSQL 19)", port));
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

const shutdown = (signal) => {
    console.log(`Received ${signal}, shutting down gracefully...`);
    server.close(async () => {
        try {
            await closeDatabase();
            console.log('PostgreSQL pool closed.');
        } catch (err) {
            console.error('Error closing PostgreSQL:', err.message);
        } finally {
            process.exit(0);
        }
    });
    setTimeout(() => process.exit(1), 10000).unref();
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
