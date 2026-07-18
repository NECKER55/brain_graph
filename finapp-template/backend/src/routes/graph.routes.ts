import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import {
  getGraphPoints,
  getCategories,
  getConnections,
  rebuildConnections,
  previewConnections,
  commitConnections,
  clearConnections,
  deleteConnections,
} from '../controllers/graph.controller';
import { AuthRequest } from '../types';

const graphRouter = Router();

graphRouter.get('/points', authenticate, (req, res) => getGraphPoints(req as AuthRequest, res));
graphRouter.get('/categories', authenticate, (req, res) => getCategories(req as AuthRequest, res));
graphRouter.get('/connections', authenticate, (req, res) => getConnections(req as AuthRequest, res));
graphRouter.post('/connections/rebuild', authenticate, (req, res) => rebuildConnections(req as AuthRequest, res));
// Anteprima (nessuna scrittura) → l'utente sceglie → conferma (salva le scelte).
graphRouter.post('/connections/preview', authenticate, (req, res) => previewConnections(req as AuthRequest, res));
graphRouter.post('/connections/commit', authenticate, (req, res) => commitConnections(req as AuthRequest, res));
graphRouter.delete('/connections', authenticate, (req, res) => clearConnections(req as AuthRequest, res));
graphRouter.post('/connections/delete', authenticate, (req, res) => deleteConnections(req as AuthRequest, res));

export default graphRouter;
