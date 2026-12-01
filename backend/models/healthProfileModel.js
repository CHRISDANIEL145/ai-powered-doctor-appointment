import mongoose from 'mongoose';

const reportSchema = new mongoose.Schema({
    url: { type: String, required: true },
    fileType: String,
    reportType: String,
    analysis: {
        summary: String,
        findings: [{
            parameter: String,
            value: String,
            normalRange: String,
            status: String,
            notes: String
        }],
        abnormalities: [String],
        recommendedSpecialty: String,
        urgencyLevel: String
    },
    uploadedAt: { type: Date, default: Date.now }
});

const healthProfileSchema = new mongoose.Schema({
    userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'user',
        required: true,
        unique: true
    },
    medicalHistory: [{
        condition: String,
        diagnosedDate: Date,
        status: {
            type: String,
            enum: ['active', 'resolved', 'managed'],
            default: 'active'
        }
    }],
    allergies: [{
        allergen: String,
        severity: {
            type: String,
            enum: ['mild', 'moderate', 'severe'],
            default: 'moderate'
        },
        reactions: [String]
    }],
    currentMedications: [{
        name: String,
        dosage: String,
        frequency: String,
        startDate: Date
    }],
    reports: [reportSchema],
    bloodGroup: String,
    height: Number, // in cm
    weight: Number, // in kg
    emergencyContact: {
        name: String,
        phone: String,
        relationship: String
    },
    preferences: {
        preferredLanguage: { type: String, default: 'en' },
        reminderEnabled: { type: Boolean, default: true },
        notificationSettings: {
            email: { type: Boolean, default: true },
            sms: { type: Boolean, default: false },
            push: { type: Boolean, default: true }
        }
    }
}, { timestamps: true });

// Index for faster queries
healthProfileSchema.index({ userId: 1 });

const healthProfileModel = mongoose.models.healthProfile || mongoose.model('healthProfile', healthProfileSchema);

export default healthProfileModel;
