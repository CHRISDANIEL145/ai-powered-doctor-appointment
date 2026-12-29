import express from 'express';
import authUser from '../middleware/authUser.js';
import { listMyConsents, updateMyConsents, withdrawMyConsent } from '../controllers/consentController.js';

const consentRouter = express.Router();

consentRouter.get('/', authUser, listMyConsents);
consentRouter.post('/', authUser, updateMyConsents);
consentRouter.post('/withdraw', authUser, withdrawMyConsent);

export default consentRouter;
