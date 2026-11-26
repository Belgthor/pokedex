import express from 'express';
import * as trainerController from '../controllers/trainerController';
import { authMiddleware } from '../middleware/authMiddleware';

const router = express.Router();

router.post('/register', trainerController.registerTrainer);
router.post('/login', trainerController.loginTrainer);
router.post('/refresh', trainerController.refreshToken);
router.post('/logout', trainerController.logoutTrainer);
router.post('/change-password', authMiddleware, trainerController.changePassword);
router.put('/settings', authMiddleware, trainerController.updateSettings);
router.get('/', trainerController.getAllTrainers);

export default router;
