import mongoose from 'mongoose';

const feedbackSchema = new mongoose.Schema({
    userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'user',
        required: true
    },
    conversationId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'conversation',
        required: true
    },
    messageId: {
        type: String,
        required: true
    },
    rating: {
        type: Number,
        min: 1,
        max: 5,
        required: true
    },
    feedback: {
        type: String,
        maxlength: 1000
    },
    helpful: {
        type: Boolean,
        required: true
    },
    categories: [{
        type: String,
        enum: ['accurate', 'helpful', 'clear', 'relevant', 'inaccurate', 'confusing', 'irrelevant']
    }],
    usedForTraining: {
        type: Boolean,
        default: false
    }
}, { timestamps: true });

// Indexes
feedbackSchema.index({ userId: 1, createdAt: -1 });
feedbackSchema.index({ conversationId: 1 });
feedbackSchema.index({ rating: 1, usedForTraining: 1 });

const feedbackModel = mongoose.models.feedback || mongoose.model('feedback', feedbackSchema);

export default feedbackModel;
