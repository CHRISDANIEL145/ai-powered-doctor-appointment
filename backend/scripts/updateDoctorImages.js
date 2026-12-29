import 'dotenv/config';
import { closeDatabase, initDatabase, isValidUuid } from '../database/connection.js';
import * as doctorRepo from '../database/repositories/doctorRepository.js';

if (process.env.NODE_ENV === 'production') {
    console.error('Refusing to run bulk doctor image update script in production.');
    process.exit(1);
}

if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL environment variable is not set.');
    process.exit(1);
}

const args = process.argv.slice(2);
if (!args.includes('--confirm')) {
    console.error('Refusing to run updateDoctorImages without explicit --confirm flag.');
    process.exit(1);
}

console.log('Target database: PostgreSQL (DATABASE_URL)');

const updateDoctorImages = async () => {
    try {
        await initDatabase();

        const updates = [
            {
                id: 'doc1', // Replace with actual valid UUID from doctor_profiles table
                image: 'https://res.cloudinary.com/dh0xmhba9/image/upload/v1757739781/doc1a_rts5ny.png'
            },
            {
                id: 'doc2',
                image: 'https://res.cloudinary.com/dh0xmhba9/image/upload/v1757739781/doc2a_placeholder.png'
            },
            {
                id: 'doc3',
                image: 'https://res.cloudinary.com/dh0xmhba9/image/upload/v1757739781/doc3a_placeholder.png'
            }
        ];

        for (const update of updates) {
            if (!isValidUuid(update.id)) {
                console.log(`Skipping placeholder/invalid UUID: ${update.id}`);
                continue;
            }
            const result = await doctorRepo.updateById(update.id, { image: update.image });
            if (result) {
                console.log(`Updated image for doctor ${update.id}`);
            } else {
                console.log(`Doctor with id ${update.id} not found`);
            }
        }

        console.log('Doctor images update completed.');
    } catch (error) {
        console.error('Error updating doctor images:', error);
        process.exit(1);
    } finally {
        await closeDatabase();
    }
};

updateDoctorImages();
