import mongoose from "mongoose";

const connectDB = async () => {
    try {
        // Set mongoose options
        mongoose.set('strictQuery', false);

        mongoose.connection.on('connected', () => console.log("Database connected"));
        mongoose.connection.on('error', (err) => console.error("MongoDB connection error:", err));
        mongoose.connection.on('disconnected', () => console.log("MongoDB disconnected"));

        const uri = process.env.MONGODB_URI;
        if (!uri) {
            throw new Error('MONGODB_URI environment variable is not set');
        }

        await mongoose.connect(`${uri}/prescripto`, {
            serverSelectionTimeoutMS: 15000,
            socketTimeoutMS: 45000,
            maxPoolSize: 10,
            retryWrites: true,
        });
    } catch (error) {
        console.error("Failed to connect to MongoDB:", error.message);
        console.log("Retrying connection in 5 seconds...");
        setTimeout(connectDB, 5000);
    }
};

export default connectDB;
