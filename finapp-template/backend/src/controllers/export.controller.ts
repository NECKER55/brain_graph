// src/controllers/export.controller.ts
// GET /api/export — confeziona lo ZIP del VIEWER pubblico statico pronto per Netlify:
// gli asset buildati di frontend/dist-viewer/ + data.json (nodi/categorie/connessioni)
// + i media (PDF e video) in media/. Il viewer legge questi file same-origin, senza
// backend. Solo il proprietario (autenticato) genera il bundle.
import { Response } from 'express';
import fs from 'fs';
import path from 'path';
import type { Archiver, ArchiverOptions } from 'archiver';
// archiver v8: il modulo a runtime è una factory `archiver(format, options)`, ma i
// @types espongono solo le classi. Importiamo la factory via require e la tipizziamo.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const archiver = require('archiver') as (format: string, options?: ArchiverOptions) => Archiver;
import { AuthRequest } from '../types';
import { prisma } from '../lib/prisma';
import { CATEGORY_POSITIONS } from '../services/categories';
import { resolveLocalPath } from '../services/storage';
import { extractDriveFileId, streamDriveFile } from '../services/drive';

/** Come nei controller: Drive se il refresh token è presente, altrimenti locale. */
function useDrive(): boolean {
  return Boolean(process.env.GOOGLE_REFRESH_TOKEN);
}

/** Cartella con la build del viewer. Override con VIEWER_DIST_DIR, altrimenti
 *  frontend/dist-viewer relativa alla root del backend (vale sia in dev sia in dist). */
function viewerDistDir(): string {
  return process.env.VIEWER_DIST_DIR
    ? path.resolve(process.env.VIEWER_DIST_DIR)
    : path.resolve(__dirname, '../../../frontend/dist-viewer');
}

/** Raccoglie uno stream leggibile in un Buffer. */
function streamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    stream.on('data', (c: Buffer) => chunks.push(Buffer.from(c)));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}

/** Legge i byte di un media dallo storage attivo. Null se non recuperabile. */
async function readBytes(url: string): Promise<Buffer | null> {
  if (useDrive()) {
    const fileId = extractDriveFileId(url);
    if (!fileId) return null;
    const res = await streamDriveFile(fileId);
    return streamToBuffer(res.data as NodeJS.ReadableStream);
  }
  const absPath = resolveLocalPath(url);
  if (!absPath || !fs.existsSync(absPath)) return null;
  return fs.readFileSync(absPath);
}

/** Estensione del media: dall'URL locale se possibile, altrimenti default per tipo. */
function extFor(url: string, fallback: string): string {
  const ext = path.extname(url.split('?')[0]);
  return ext || fallback;
}

export async function exportViewer(req: AuthRequest, res: Response): Promise<void> {
  const persona = await prisma.persona.findUnique({ where: { credenzialiId: req.user.sub } });
  if (!persona) {
    res.status(404).json({ error: 'USER_NOT_FOUND', message: 'User not found.' });
    return;
  }

  const distDir = viewerDistDir();
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    res.status(409).json({
      error: 'VIEWER_NOT_BUILT',
      message: `Build del viewer assente in ${distDir}. Esegui prima "npm run build:viewer" nel frontend.`,
    });
    return;
  }

  const [files, connections] = await Promise.all([
    prisma.file.findMany({
      where: { personaId: persona.id },
      select: {
        id: true, titolo: true, url_pdf: true, url_pdf_en: true, url_video: true,
        pos_x: true, pos_y: true, pos_x3: true, pos_y3: true, pos_z3: true, categorie: true,
      },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.connection.findMany({
      where: { personaId: persona.id },
      select: {
        id: true, fileAId: true, fileBId: true,
        // `kind` determina il colore della linea nella legenda: indispensabile nel viewer.
        concept: true, kind: true, explanation: true, snippetA: true, snippetB: true, strength: true,
      },
      orderBy: { strength: 'desc' },
    }),
  ]);

  // Nodi (stessa shape di /api/graph/points) + manifest media id→nomi file.
  const nodes = files.map((f) => ({
    id: f.id, titolo: f.titolo,
    url_pdf: f.url_pdf, url_pdf_en: f.url_pdf_en, url_video: f.url_video,
    x: f.pos_x, y: f.pos_y, x3: f.pos_x3, y3: f.pos_y3, z3: f.pos_z3,
    categorie: f.categorie,
  }));

  // Elenco dei media da leggere e includere: (url, nome-file-nello-zip).
  type MediaJob = { id: string; slot: 'pdf' | 'pdfen' | 'video'; url: string; name: string };
  const jobs: MediaJob[] = [];
  const media: Record<string, { pdf?: string; pdfen?: string; video?: string }> = {};
  for (const f of files) {
    const entry: { pdf?: string; pdfen?: string; video?: string } = {};
    if (f.url_pdf) { const name = `${f.id}-pdf${extFor(f.url_pdf, '.pdf')}`; entry.pdf = name; jobs.push({ id: f.id, slot: 'pdf', url: f.url_pdf, name }); }
    if (f.url_pdf_en) { const name = `${f.id}-en${extFor(f.url_pdf_en, '.pdf')}`; entry.pdfen = name; jobs.push({ id: f.id, slot: 'pdfen', url: f.url_pdf_en, name }); }
    if (f.url_video) { const name = `${f.id}-video${extFor(f.url_video, '.mp4')}`; entry.video = name; jobs.push({ id: f.id, slot: 'video', url: f.url_video, name }); }
    if (Object.keys(entry).length) media[f.id] = entry;
  }

  const data = { nodes, categories: CATEGORY_POSITIONS, connections, media };

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename="grafo-viewer.zip"');

  const archive = archiver('zip', { zlib: { level: 9 } });
  archive.on('error', (err) => {
    console.error('Errore durante la creazione dello zip:', err);
    if (!res.headersSent) res.status(500).json({ error: 'EXPORT_FAILED', message: err.message });
    else res.destroy();
  });
  archive.pipe(res);

  // 1. App del viewer (contenuto di dist-viewer/ alla radice dello zip).
  archive.directory(distDir, false);
  // 2. Dati del grafo.
  archive.append(JSON.stringify(data), { name: 'data.json' });
  // 3. Media (letti in sequenza per non aprire troppi stream Drive insieme).
  for (const job of jobs) {
    try {
      const buffer = await readBytes(job.url);
      if (buffer) archive.append(buffer, { name: `media/${job.name}` });
      else console.warn(`[export] media non trovato, salto: ${job.url}`);
    } catch (err) {
      console.error(`[export] errore leggendo ${job.url}:`, err instanceof Error ? err.message : err);
    }
  }

  await archive.finalize();
}
