import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import {
	changeMyPassword,
	login,
	logout,
	me,
	refresh,
	register,
} from '../controllers/auth.controller';
import { googleAuthUrl, googleAuthCallback } from '../controllers/google.controller';

const authRouter = Router();

authRouter.post('/register', register);
authRouter.post('/login', login);
authRouter.post('/refresh', refresh);
authRouter.post('/logout', logout);
authRouter.get('/me', authenticate, me);
authRouter.put('/me/password', authenticate, changeMyPassword);

// Flusso OAuth Google per ottenere/aggiornare il refresh token usato dal Drive.
authRouter.get('/google', googleAuthUrl);
authRouter.get('/google/callback', googleAuthCallback);

export default authRouter;
