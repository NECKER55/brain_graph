import { Router } from 'express';
import multer from 'multer';
import { authenticate, authenticateMedia } from '../middleware/auth';
import {
  uploadFile,
  listFiles,
  getFile,
  deleteFile,
  renameFile,
  attachPdf,
  uploadVideo,
  deleteVideo,
  streamVideo,
  streamPdf,
} from '../controllers/files.controller';
import { AuthRequest } from '../types';

const filesRouter = Router();

// Configura multer per l'upload in memoria.
const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024 }, // 25MB: sufficiente per PDF di 50+ pagine
  fileFilter: (_req, file, cb) => {
    if (file.mimetype === 'application/pdf') cb(null, true);
    else cb(new Error('Only PDF files are allowed.'));
  },
});

// Upload video: limite più alto e filtro sui MIME video.
const uploadVideoMw = multer({
  storage,
  limits: { fileSize: 100 * 1024 * 1024 }, // 100MB
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('video/')) cb(null, true);
    else cb(new Error('Only video files are allowed.'));
  },
});

filesRouter.post('/upload', authenticate, upload.single('pdf'), (req, res) => {
  uploadFile(req as AuthRequest, res);
});

filesRouter.get('/', authenticate, (req, res) => listFiles(req as AuthRequest, res));
filesRouter.get('/:id', authenticate, (req, res) => getFile(req as AuthRequest, res));
filesRouter.patch('/:id', authenticate, (req, res) => renameFile(req as AuthRequest, res));
filesRouter.delete('/:id', authenticate, (req, res) => deleteFile(req as AuthRequest, res));

// Aggiunge un PDF (primario EN o secondario) a un nodo esistente.
filesRouter.post('/:id/pdf', authenticate, upload.single('pdf'), (req, res) => {
  attachPdf(req as AuthRequest, res);
});

// Video associato al PDF (uno solo).
filesRouter.post('/:id/video', authenticate, uploadVideoMw.single('video'), (req, res) => {
  uploadVideo(req as AuthRequest, res);
});
filesRouter.delete('/:id/video', authenticate, (req, res) => deleteVideo(req as AuthRequest, res));
// Streaming del video (auth via header o ?token= per i tag <video>).
filesRouter.get('/:id/video/stream', authenticateMedia, (req, res) => streamVideo(req as AuthRequest, res));
// Streaming del PDF (auth via header o ?token= per pdf.js e per l'apertura in scheda).
filesRouter.get('/:id/pdf/stream', authenticateMedia, (req, res) => streamPdf(req as AuthRequest, res));

export default filesRouter;
