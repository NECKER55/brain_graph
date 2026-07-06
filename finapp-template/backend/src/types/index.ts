// src/types/index.ts

import { Request } from 'express';

// ─── JWT Payload ───────────────────────────────────────────────
export interface JwtPayload {
  sub: string;        // id_credenziali (UUID)
  username: string;
  iat?: number;
  exp?: number;
}

// ─── Request autenticata ───────────────────────────────────────
export interface AuthRequest extends Request {
  user: JwtPayload;
}

// ─── Risposta errore standardizzata ───────────────────────────
export interface ApiError {
  error: string;      // codice errore machine-readable
  message: string;    // messaggio human-readable
}
