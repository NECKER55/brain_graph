// src/middleware/auth.ts
import { Request, Response, NextFunction } from 'express';
import { verifyAccessToken } from '../lib/jwt';
import { AuthRequest } from '../types';

/**
 * Middleware: verifica il Bearer token nell'header Authorization.
 * Se valido, inietta `req.user` con il payload decodificato.
 */
export function authenticate(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;

  if (!authHeader?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'Missing or malformed token.' });
    return;
  }

  const token = authHeader.slice(7);

  try {
    const payload = verifyAccessToken(token);
    (req as AuthRequest).user = payload;
    next();
  } catch {
    res.status(401).json({ error: 'TOKEN_INVALID', message: 'Invalid or expired token.' });
  }
}

/**
 * Variante per le risorse multimediali (es. <video src>): i tag media del
 * browser non possono impostare l'header Authorization, quindi accettiamo il
 * token anche come query param `?token=`. L'header resta preferito se presente.
 */
export function authenticateMedia(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ')
    ? authHeader.slice(7)
    : (typeof req.query.token === 'string' ? req.query.token : undefined);

  if (!token) {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'Missing token.' });
    return;
  }

  try {
    (req as AuthRequest).user = verifyAccessToken(token);
    next();
  } catch {
    res.status(401).json({ error: 'TOKEN_INVALID', message: 'Invalid or expired token.' });
  }
}
