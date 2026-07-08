// src/controllers/files.controller.ts
import { Response } from 'express';
import crypto from 'crypto';
import { AuthRequest } from '../types';
import { prisma } from '../lib/prisma';
import fs from 'fs';
import path from 'path';
import {
  getOrCreateFolder,
  uploadToDrive,
  deleteFromDrive,
  extractDriveFileId,
  streamDriveFile,
} from '../services/drive';
import { saveFileLocally, deleteLocalFile, resolveLocalPath } from '../services/storage';
import { extractTextFromPDF } from '../services/pdf';
import { categorizeText } from '../services/categorize';
import { detectPrimaryLang } from '../services/lang';
import { computePosition, computePosition3D } from '../services/position';

/** Salva un buffer PDF nello storage attivo (Drive o locale) e ne restituisce l'URL. */
async function savePdf(username: string, originalName: string, buffer: Buffer, mimetype?: string): Promise<{ url: string; onDrive: boolean }> {
  if (useDrive()) {
    const folderId = await getOrCreateFolder(username);
    const driveFileId = await uploadToDrive(originalName, buffer, folderId, mimetype || 'application/pdf');
    return { url: `https://drive.google.com/file/d/${driveFileId}/view`, onDrive: true };
  }
  return { url: saveFileLocally(username, originalName, buffer).url, onDrive: false };
}

/** Rimuove un PDF dallo storage (Drive o locale), ignorando valori nulli. */
async function removePdf(url: string | null | undefined): Promise<void> {
  if (!url) return;
  if (useDrive()) await deleteFromDrive(extractDriveFileId(url) ?? '');
  else deleteLocalFile(url);
}

/**
 * Indica se usare Google Drive come storage. Per ora (senza GOOGLE_REFRESH_TOKEN)
 * si usa lo storage locale; appena il token sarà presente in .env si passa a Drive
 * automaticamente, senza altre modifiche al codice.
 */
function useDrive(): boolean {
  return Boolean(process.env.GOOGLE_REFRESH_TOKEN);
}

/** Risolve la Persona a partire dal token (sub = credenzialiId). */
async function getPersona(credenzialiId: string) {
  return prisma.persona.findUnique({ where: { credenzialiId } });
}

// ─── POST /api/files/upload ───────────────────────────────────
export async function uploadFile(req: AuthRequest, res: Response): Promise<void> {
  if (!req.file) {
    res.status(400).json({ error: 'FILE_REQUIRED', message: 'No PDF file provided.' });
    return;
  }

  const { user } = req;
  const pdfBuffer = req.file.buffer;
  const originalName = req.file.originalname;
  // Slot opzionale forzato dal client: 'primary' (EN) | 'secondary'. Se assente,
  // lo decide la rilevazione automatica della lingua.
  const slotOverride = typeof req.body?.slot === 'string' ? req.body.slot : undefined;

  let savedUrl: string | null = null;

  try {
    const persona = await getPersona(user.sub);
    if (!persona) {
      res.status(404).json({ error: 'USER_NOT_FOUND', message: 'User not found.' });
      return;
    }

    // 1. Doppione? Confronta l'hash del contenuto con i file dell'utente PRIMA di
    //    spendere lavoro (testo/AI/storage).
    const sha256 = crypto.createHash('sha256').update(pdfBuffer).digest('hex');
    const dup = await prisma.file.findFirst({ where: { personaId: persona.id, sha256 } });
    if (dup) {
      res.status(409).json({
        error: 'DUPLICATE',
        message: `This PDF has already been uploaded as "${dup.titolo}".`,
        file: dup,
      });
      return;
    }

    // 2. Estrai il testo, categorizza, calcola le posizioni.
    const text = await extractTextFromPDF(pdfBuffer);
    const categorie = await categorizeText(text);
    const pos = computePosition(categorie);
    const pos3 = computePosition3D(categorie);

    // 3. Decidi lo slot: PRIMARIO (inglese) o SECONDARIO (altra lingua).
    const isPrimary = slotOverride ? slotOverride === 'primary' : detectPrimaryLang(text) === 'en';

    // 4. Salva il PDF nello storage attivo.
    const saved = await savePdf(user.username, originalName, pdfBuffer, req.file.mimetype);
    savedUrl = saved.url;

    // 5. Crea il record (PDF nello slot giusto, hash per i doppioni).
    const newFile = await prisma.file.create({
      data: {
        personaId: persona.id,
        titolo: originalName,
        url_pdf: isPrimary ? null : saved.url,
        url_pdf_en: isPrimary ? saved.url : null,
        sha256,
        testo: text,
        categorie: categorie as any,
        pos_x: pos?.x ?? null,
        pos_y: pos?.y ?? null,
        pos_x3: pos3?.x ?? null,
        pos_y3: pos3?.y ?? null,
        pos_z3: pos3?.z ?? null,
        metadata: {
          originalName,
          sizeBytes: pdfBuffer.length,
          numCategorie: Object.keys(categorie).length,
          lang: isPrimary ? 'en' : 'other',
        },
      },
    });

    res.status(201).json({ message: 'File uploaded and processed successfully.', file: newFile });
  } catch (error) {
    console.error("Errore durante l'upload del file:", error);
    await removePdf(savedUrl); // niente file orfani se un passo fallisce
    const errorMessage = error instanceof Error ? error.message : 'Errore sconosciuto';
    res.status(500).json({ error: 'UPLOAD_FAILED', message: errorMessage });
  }
}

// ─── PATCH /api/files/:id ─────────────────────────────────────
// Rinomina un documento (titolo) dopo il caricamento.
export async function renameFile(req: AuthRequest, res: Response): Promise<void> {
  const persona = await getPersona(req.user.sub);
  if (!persona) {
    res.status(404).json({ error: 'USER_NOT_FOUND', message: 'User not found.' });
    return;
  }
  const titolo = typeof req.body?.titolo === 'string' ? req.body.titolo.trim() : '';
  if (!titolo) {
    res.status(400).json({ error: 'TITLE_REQUIRED', message: 'A non-empty title is required.' });
    return;
  }
  const file = await prisma.file.findFirst({ where: { id: req.params.id, personaId: persona.id } });
  if (!file) {
    res.status(404).json({ error: 'FILE_NOT_FOUND', message: 'File not found.' });
    return;
  }
  const updated = await prisma.file.update({ where: { id: file.id }, data: { titolo } });
  res.json({ message: 'File renamed.', file: updated });
}

// ─── POST /api/files/:id/pdf ──────────────────────────────────
// Aggiunge (o sostituisce) un PDF a un nodo esistente nello slot indicato:
// 'primary' (inglese) o 'secondary' (altra lingua). Se lo slot non è indicato lo
// decide la rilevazione automatica della lingua.
export async function attachPdf(req: AuthRequest, res: Response): Promise<void> {
  if (!req.file) {
    res.status(400).json({ error: 'FILE_REQUIRED', message: 'No PDF file provided.' });
    return;
  }
  const { user } = req;
  const buffer = req.file.buffer;
  const originalName = req.file.originalname;
  const slotOverride = typeof req.body?.slot === 'string' ? req.body.slot : undefined;

  let savedUrl: string | null = null;
  try {
    const persona = await getPersona(user.sub);
    if (!persona) {
      res.status(404).json({ error: 'USER_NOT_FOUND', message: 'User not found.' });
      return;
    }
    const file = await prisma.file.findFirst({ where: { id: req.params.id, personaId: persona.id } });
    if (!file) {
      res.status(404).json({ error: 'FILE_NOT_FOUND', message: 'File not found.' });
      return;
    }

    // Lo slot: override esplicito, oppure rilevazione lingua sul testo del PDF.
    // Estraiamo comunque il testo se serve (per la rilevazione e/o per aggiornare
    // `testo` quando il PDF è il primario inglese).
    let isPrimary: boolean;
    let text: string | null = null;
    if (slotOverride) {
      isPrimary = slotOverride === 'primary';
    } else {
      text = await extractTextFromPDF(buffer).catch(() => '');
      isPrimary = detectPrimaryLang(text) === 'en';
    }

    const saved = await savePdf(user.username, originalName, buffer, req.file.mimetype);
    savedUrl = saved.url;

    // Rimuovi l'eventuale PDF già presente nello stesso slot (sostituzione).
    await removePdf(isPrimary ? file.url_pdf_en : file.url_pdf);

    // Allegando il PDF PRIMARIO (inglese) aggiorniamo `testo` al testo inglese:
    // così, ricalcolando le connessioni, queste passano automaticamente
    // all'inglese (analisi + frasi citate), senza chiedere conferma.
    if (isPrimary && text === null) text = await extractTextFromPDF(buffer).catch(() => null);

    const updated = await prisma.file.update({
      where: { id: file.id },
      data: isPrimary
        ? { url_pdf_en: saved.url, ...(text && text.trim() ? { testo: text } : {}) }
        : { url_pdf: saved.url },
    });
    res.status(201).json({ message: 'PDF attached.', file: updated, slot: isPrimary ? 'primary' : 'secondary' });
  } catch (error) {
    console.error('Errore durante attach del PDF:', error);
    await removePdf(savedUrl);
    const errorMessage = error instanceof Error ? error.message : 'Errore sconosciuto';
    res.status(500).json({ error: 'ATTACH_FAILED', message: errorMessage });
  }
}

// ─── GET /api/files ───────────────────────────────────────────
export async function listFiles(req: AuthRequest, res: Response): Promise<void> {
  const persona = await getPersona(req.user.sub);
  if (!persona) {
    res.status(404).json({ error: 'USER_NOT_FOUND', message: 'User not found.' });
    return;
  }

  const files = await prisma.file.findMany({
    where: { personaId: persona.id },
    select: {
      id: true,
      titolo: true,
      url_pdf: true,
      url_pdf_en: true,
      url_video: true,
      pos_x: true,
      pos_y: true,
      categorie: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'desc' },
  });

  res.json({ files });
}

// ─── GET /api/files/:id ───────────────────────────────────────
export async function getFile(req: AuthRequest, res: Response): Promise<void> {
  const persona = await getPersona(req.user.sub);
  if (!persona) {
    res.status(404).json({ error: 'USER_NOT_FOUND', message: 'User not found.' });
    return;
  }

  const file = await prisma.file.findFirst({
    where: { id: req.params.id, personaId: persona.id },
  });

  if (!file) {
    res.status(404).json({ error: 'FILE_NOT_FOUND', message: 'File not found.' });
    return;
  }

  res.json({ file });
}

// ─── DELETE /api/files/:id ────────────────────────────────────
export async function deleteFile(req: AuthRequest, res: Response): Promise<void> {
  const persona = await getPersona(req.user.sub);
  if (!persona) {
    res.status(404).json({ error: 'USER_NOT_FOUND', message: 'User not found.' });
    return;
  }

  const file = await prisma.file.findFirst({
    where: { id: req.params.id, personaId: persona.id },
  });

  if (!file) {
    res.status(404).json({ error: 'FILE_NOT_FOUND', message: 'File not found.' });
    return;
  }

  // Rimuovi i file (entrambi i PDF + eventuale video) dallo storage e dal DB.
  await removePdf(file.url_pdf);
  await removePdf(file.url_pdf_en);
  if (useDrive()) {
    if (file.url_video) await deleteFromDrive(extractDriveFileId(file.url_video) ?? '');
  } else {
    deleteLocalFile(file.url_video);
  }
  await prisma.file.delete({ where: { id: file.id } });

  res.json({ message: 'File deleted successfully.' });
}

// ─── POST /api/files/:id/video ────────────────────────────────
// Carica (o sostituisce) l'unico video associato a un PDF. Stessa logica di
// storage del PDF: Drive se configurato, altrimenti locale.
export async function uploadVideo(req: AuthRequest, res: Response): Promise<void> {
  if (!req.file) {
    res.status(400).json({ error: 'FILE_REQUIRED', message: 'No video file provided.' });
    return;
  }

  const { user } = req;
  const buffer = req.file.buffer;
  const originalName = req.file.originalname;

  let savedUrl: string | null = null;
  let savedOnDrive = false;
  try {
    const persona = await getPersona(user.sub);
    if (!persona) {
      res.status(404).json({ error: 'USER_NOT_FOUND', message: 'User not found.' });
      return;
    }

    const file = await prisma.file.findFirst({ where: { id: req.params.id, personaId: persona.id } });
    if (!file) {
      res.status(404).json({ error: 'FILE_NOT_FOUND', message: 'File not found.' });
      return;
    }

    // Salva il nuovo video.
    let url_video: string;
    if (useDrive()) {
      const folderId = await getOrCreateFolder(user.username);
      const driveFileId = await uploadToDrive(originalName, buffer, folderId, req.file.mimetype || 'video/mp4');
      url_video = `https://drive.google.com/file/d/${driveFileId}/view`;
      savedOnDrive = true;
    } else {
      url_video = saveFileLocally(user.username, originalName, buffer).url;
    }
    savedUrl = url_video;

    // Rimuovi l'eventuale video precedente (uno solo per PDF).
    if (file.url_video) {
      if (useDrive()) await deleteFromDrive(extractDriveFileId(file.url_video) ?? '');
      else deleteLocalFile(file.url_video);
    }

    const updated = await prisma.file.update({
      where: { id: file.id },
      data: { url_video },
    });

    res.status(201).json({ message: 'Video uploaded successfully.', file: updated });
  } catch (error) {
    console.error("Errore durante l'upload del video:", error);
    if (savedUrl) {
      if (savedOnDrive) await deleteFromDrive(extractDriveFileId(savedUrl) ?? '');
      else deleteLocalFile(savedUrl);
    }
    const errorMessage = error instanceof Error ? error.message : 'Errore sconosciuto';
    res.status(500).json({ error: 'VIDEO_UPLOAD_FAILED', message: errorMessage });
  }
}

// ─── DELETE /api/files/:id/video ──────────────────────────────
export async function deleteVideo(req: AuthRequest, res: Response): Promise<void> {
  const persona = await getPersona(req.user.sub);
  if (!persona) {
    res.status(404).json({ error: 'USER_NOT_FOUND', message: 'User not found.' });
    return;
  }

  const file = await prisma.file.findFirst({ where: { id: req.params.id, personaId: persona.id } });
  if (!file) {
    res.status(404).json({ error: 'FILE_NOT_FOUND', message: 'File not found.' });
    return;
  }

  if (file.url_video) {
    if (useDrive()) await deleteFromDrive(extractDriveFileId(file.url_video) ?? '');
    else deleteLocalFile(file.url_video);
    await prisma.file.update({ where: { id: file.id }, data: { url_video: null } });
  }

  res.json({ message: 'Video deleted successfully.' });
}

/** Inferisce il MIME video dall'estensione del file (per lo storage locale). */
function videoMimeFromPath(p: string): string {
  switch (path.extname(p).toLowerCase()) {
    case '.webm': return 'video/webm';
    case '.ogg': case '.ogv': return 'video/ogg';
    case '.mov': return 'video/quicktime';
    case '.m4v': return 'video/x-m4v';
    case '.avi': return 'video/x-msvideo';
    default: return 'video/mp4';
  }
}

// ─── GET /api/files/:id/video/stream ──────────────────────────
// Proxy di streaming del video, same-origin e con supporto Range (seek/loop).
// Funziona sia per lo storage locale sia per Google Drive, così il frontend usa
// sempre lo stesso URL indipendentemente da dove è salvato il file.
export async function streamVideo(req: AuthRequest, res: Response): Promise<void> {
  const persona = await getPersona(req.user.sub);
  if (!persona) {
    res.status(404).json({ error: 'USER_NOT_FOUND', message: 'User not found.' });
    return;
  }

  const file = await prisma.file.findFirst({ where: { id: req.params.id, personaId: persona.id } });
  if (!file?.url_video) {
    res.status(404).json({ error: 'VIDEO_NOT_FOUND', message: 'Video not found.' });
    return;
  }

  try {
    if (useDrive()) {
      const fileId = extractDriveFileId(file.url_video);
      if (!fileId) { res.status(404).json({ error: 'VIDEO_NOT_FOUND', message: 'Video not found.' }); return; }
      const driveRes = await streamDriveFile(fileId, req.headers.range);
      const h = driveRes.headers as Record<string, string>;
      if (h['content-type']) res.setHeader('Content-Type', h['content-type']);
      if (h['content-length']) res.setHeader('Content-Length', h['content-length']);
      if (h['content-range']) res.setHeader('Content-Range', h['content-range']);
      res.setHeader('Accept-Ranges', 'bytes');
      res.status(driveRes.status === 206 ? 206 : 200);
      driveRes.data.on('error', () => { if (!res.headersSent) res.sendStatus(502); else res.destroy(); });
      driveRes.data.pipe(res);
      return;
    }

    // Storage locale: streaming dal disco con supporto Range.
    const absPath = resolveLocalPath(file.url_video);
    if (!absPath || !fs.existsSync(absPath)) {
      res.status(404).json({ error: 'VIDEO_NOT_FOUND', message: 'Video not found.' });
      return;
    }
    const total = fs.statSync(absPath).size;
    const type = videoMimeFromPath(absPath);
    const range = req.headers.range;
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      const start = m && m[1] ? parseInt(m[1], 10) : 0;
      const end = m && m[2] ? parseInt(m[2], 10) : total - 1;
      if (start >= total || end >= total) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`);
        res.end();
        return;
      }
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': type,
      });
      fs.createReadStream(absPath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { 'Content-Length': total, 'Content-Type': type, 'Accept-Ranges': 'bytes' });
      fs.createReadStream(absPath).pipe(res);
    }
  } catch (error) {
    console.error('Errore durante lo streaming del video:', error);
    if (!res.headersSent) res.status(500).json({ error: 'STREAM_FAILED', message: 'Stream failed.' });
  }
}

// ─── GET /api/files/:id/pdf/stream ────────────────────────────
// Proxy di streaming del PDF, same-origin e con supporto Range. Come streamVideo,
// serve sia lo storage locale sia Google Drive dietro lo stesso URL, così il
// visore PDF integrato (pdf.js) e l'apertura in nuova scheda funzionano
// indipendentemente da dove è salvato il file. Necessario perché su Drive
// l'url_pdf è una pagina viewer di Google (non fetchabile same-origin).
// Query `slot`: 'primary' (inglese, url_pdf_en) | 'secondary' (url_pdf).
// Se assente, usa il primario se presente, altrimenti il secondario.
export async function streamPdf(req: AuthRequest, res: Response): Promise<void> {
  const persona = await getPersona(req.user.sub);
  if (!persona) {
    res.status(404).json({ error: 'USER_NOT_FOUND', message: 'User not found.' });
    return;
  }

  const file = await prisma.file.findFirst({ where: { id: req.params.id, personaId: persona.id } });
  if (!file) {
    res.status(404).json({ error: 'FILE_NOT_FOUND', message: 'File not found.' });
    return;
  }

  const slot = typeof req.query.slot === 'string' ? req.query.slot : undefined;
  const url =
    slot === 'secondary' ? file.url_pdf :
    slot === 'primary' ? file.url_pdf_en :
    (file.url_pdf_en ?? file.url_pdf);
  if (!url) {
    res.status(404).json({ error: 'PDF_NOT_FOUND', message: 'PDF not found.' });
    return;
  }

  try {
    if (useDrive()) {
      const fileId = extractDriveFileId(url);
      if (!fileId) { res.status(404).json({ error: 'PDF_NOT_FOUND', message: 'PDF not found.' }); return; }
      const driveRes = await streamDriveFile(fileId, req.headers.range);
      const h = driveRes.headers as Record<string, string>;
      res.setHeader('Content-Type', 'application/pdf');
      if (h['content-length']) res.setHeader('Content-Length', h['content-length']);
      if (h['content-range']) res.setHeader('Content-Range', h['content-range']);
      res.setHeader('Accept-Ranges', 'bytes');
      res.status(driveRes.status === 206 ? 206 : 200);
      driveRes.data.on('error', () => { if (!res.headersSent) res.sendStatus(502); else res.destroy(); });
      driveRes.data.pipe(res);
      return;
    }

    // Storage locale: streaming dal disco con supporto Range.
    const absPath = resolveLocalPath(url);
    if (!absPath || !fs.existsSync(absPath)) {
      res.status(404).json({ error: 'PDF_NOT_FOUND', message: 'PDF not found.' });
      return;
    }
    const total = fs.statSync(absPath).size;
    const range = req.headers.range;
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      const start = m && m[1] ? parseInt(m[1], 10) : 0;
      const end = m && m[2] ? parseInt(m[2], 10) : total - 1;
      if (start >= total || end >= total) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`);
        res.end();
        return;
      }
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': 'application/pdf',
      });
      fs.createReadStream(absPath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { 'Content-Length': total, 'Content-Type': 'application/pdf', 'Accept-Ranges': 'bytes' });
      fs.createReadStream(absPath).pipe(res);
    }
  } catch (error) {
    console.error('Errore durante lo streaming del PDF:', error);
    if (!res.headersSent) res.status(500).json({ error: 'STREAM_FAILED', message: 'Stream failed.' });
  }
}
