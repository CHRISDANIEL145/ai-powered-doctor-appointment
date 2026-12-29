import express from 'express';
import multer from 'multer';
import authUser from '../middleware/authUser.js';
import authDoctor from '../middleware/authDoctor.js';
import { authorize } from '../middleware/authorize.js';
import { uploadLimiter } from '../middleware/security.js';
import {
    analyzeStoredMedicalDocument,
    deleteMedicalDocument,
    downloadMedicalDocument,
    listMyDocuments,
    listPatientDocumentsForDoctor,
    reviewDocumentByDoctor,
    uploadMedicalDocument
} from '../controllers/documentController.js';
import { ALLOWED_DOCUMENT_MIMES, MAX_DOCUMENT_SIZE_BYTES } from '../services/documentService.js';

const documentRouter = express.Router();

const documentUpload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: MAX_DOCUMENT_SIZE_BYTES,
        files: 1
    },
    fileFilter: (_req, file, callback) => {
        if (!ALLOWED_DOCUMENT_MIMES.includes(file.mimetype)) {
            const err = new Error('Unsupported file type. Only PDF, JPEG, PNG, and WebP are allowed.');
            err.statusCode = 400;
            return callback(err, false);
        }
        callback(null, true);
    }
});

documentRouter.post(
    '/upload',
    authUser,
    uploadLimiter,
    documentUpload.single('file'),
    uploadMedicalDocument
);
documentRouter.get('/my', authUser, listMyDocuments);
documentRouter.post('/:documentId/analyze', authUser, analyzeStoredMedicalDocument);
documentRouter.get('/patient/:patientId', authDoctor, listPatientDocumentsForDoctor);
documentRouter.patch('/:documentId/review', authDoctor, reviewDocumentByDoctor);
documentRouter.get('/:documentId/download', authorize('patient', 'doctor'), downloadMedicalDocument);
documentRouter.delete('/:documentId', authUser, deleteMedicalDocument);

export default documentRouter;
