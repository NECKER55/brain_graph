// Carica le variabili d'ambiente dal file prisma/.env (DB, JWT, Google Drive).
// dotenv-expand è necessario perché DATABASE_URL interpola ${DB_USER} ecc.
import dotenv from 'dotenv';
import { expand } from 'dotenv-expand';
import path from 'path';
expand(dotenv.config({ path: path.resolve(__dirname, '../prisma/.env') }));

import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import authRouter from './routes/auth.routes';
import filesRouter from './routes/files.routes';
import graphRouter from './routes/graph.routes';
import { authenticate } from './middleware/auth';
import { exportViewer } from './controllers/export.controller';
import { AuthRequest } from './types';
import { UPLOADS_DIR } from './services/storage';

const app = express();
const port = process.env.PORT || 4001;

// CORS: consente al frontend (Vite, default :5173) di chiamare l'API con cookie.
const corsOrigin = process.env.FRONTEND_ORIGIN || 'http://localhost:5173';
app.use(cors({ origin: corsOrigin, credentials: true }));

app.use(express.json());
app.use(cookieParser());

// Serve i PDF salvati localmente (storage di fallback quando Drive non è configurato).
app.use('/uploads', express.static(UPLOADS_DIR));

app.get('/', (_req, res) => res.send('FinApp template backend (grafo)'));
app.use('/api/auth', authRouter);
app.use('/api/files', filesRouter);
app.use('/api/graph', graphRouter);
// Export del viewer statico (zip pronto per Netlify). Solo il proprietario autenticato.
app.get('/api/export', authenticate, (req, res) => exportViewer(req as AuthRequest, res));

app.listen(port, () => console.log(`Server running on http://localhost:${port}`));
