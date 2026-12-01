import mongoose from 'mongoose';

const messageSchema = new mongoose.Schema({
    role: {
        type: String,
        enum: ['user', 'assistant', 'system'],
        required: true
    },
    content: {
        type: String,
        required: true
    },
    timestamp: {
        type: Date,
        default: Date.now
    },
    metadata: {
        symptoms: [String],
        predictions: [Object],
        specialty: String,
        sources: [String]
    }
});

const conversationSchema = new mongoose.Schema({
    userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'user',
        required: true
    },
    messages: [messageSchema],
    title: {
        type: String,
        default: 'Health Consultation'
    },
    status: {
        type: String,
        enum: ['active', 'archived'],
        default: 'active'
    },
    metadata: {
        primarySymptoms: [String],
        recommendedSpecialty: String,
        urgencyLevel: String,
        appointmentBooked: Boolean
    }
}, { timestamps: true });

// Index for faster queries
conversationSchema.index({ userId: 1, createdAt: -1 });

const conversationModel = mongoose.models.conversation || mongoose.model('conversation', conversationSchema);

export default conversationModel;
