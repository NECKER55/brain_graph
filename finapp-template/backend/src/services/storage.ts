// src/services/storage.ts
// Storage locale dei PDF: salva i file in backend/uploads/<username>/ e li
// rende accessibili tramite l'URL statico /uploads/...
//
// Usato come fallback finché Google Drive non è configurato (manca il
// GOOGLE_REFRESH_TOKEN in .env). Quando il token sarà presente, il controller
// userà automaticamente Drive al posto di questo modulo.
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

// Cartella radice degli upload: <backend>/uploads
export const UPLOADS_DIR = path.resolve(__dirname, '../../uploads');

/** Rende sicuro un nome (cartella o file) per il filesystem. */
function sanitize(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_');
}

export interface SavedFile {
  url: string; // URL pubblico relativo, es. /uploads/<user>/<file>.pdf
  path: string; // percorso assoluto su disco
}

/**
 * Salva un PDF nella cartella locale dell'utente.
 * @param username Nome utente (usato come sottocartella).
 * @param originalName Nome originale del file.
 * @param buffer Contenuto del PDF.
 */
export function saveFileLocally(username: string, originalName: string, buffer: Buffer): SavedFile {
  const userDir = path.join(UPLOADS_DIR, sanitize(username));
  fs.mkdirSync(userDir, { recursive: true });

  const unique = `${crypto.randomUUID()}-${sanitize(originalName)}`;
  const absPath = path.join(userDir, unique);
  fs.writeFileSync(absPath, buffer);

  return {
    url: `/uploads/${sanitize(username)}/${unique}`,
    path: absPath,
  };
}

/**
 * Risolve l'URL pubblico (/uploads/...) nel percorso assoluto su disco,
 * difendendosi dal path traversal. Restituisce null se l'URL non è locale o
 * esce dalla cartella degli upload.
 */
export function resolveLocalPath(url: string | null | undefined): string | null {
  if (!url || !url.startsWith('/uploads/')) return null;
  const relative = url.replace(/^\/uploads\//, '');
  const absPath = path.join(UPLOADS_DIR, relative);
  if (!absPath.startsWith(UPLOADS_DIR)) return null;
  return absPath;
}

/**
 * Elimina un file locale dato il suo URL pubblico (/uploads/...).
 * Idempotente: non lancia se il file non esiste.
 */
export function deleteLocalFile(url: string | null | undefined): void {
  const absPath = resolveLocalPath(url);
  if (!absPath) return;
  try {
    fs.unlinkSync(absPath);
  } catch {
    // file già assente: ignora
  }
}
