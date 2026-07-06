import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import {
  getGraphPoints,
  getCategories,
  getConnections,
  rebuildConnections,
  clearConnections,
  deleteConnections,
} from '../controllers/graph.controller';
import { AuthRequest } from '../types';

const graphRouter = Router();

graphRouter.get('/points', authenticate, (req, res) => getGraphPoints(req as AuthRequest, res));
graphRouter.get('/categories', authenticate, (req, res) => getCategories(req as AuthRequest, res));
graphRouter.get('/connections', authenticate, (req, res) => getConnections(req as AuthRequest, res));
graphRouter.post('/connections/rebuild', authenticate, (req, res) => rebuildConnections(req as AuthRequest, res));
graphRouter.delete('/connections', authenticate, (req, res) => clearConnections(req as AuthRequest, res));
graphRouter.post('/connections/delete', authenticate, (req, res) => deleteConnections(req as AuthRequest, res));

export default graphRouter;
