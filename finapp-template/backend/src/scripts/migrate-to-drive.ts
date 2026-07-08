// src/scripts/migrate-to-drive.ts
// Script una-tantum: sposta su Google Drive i file (PDF primario, PDF secondario e
// video) ancora salvati in locale (URL /uploads/...) e riscrive gli URL nel DB con
// il link Drive. Il DB resta l'indice; su Drive finiscono solo i byte.
//
// Prerequisito: GOOGLE_REFRESH_TOKEN presente in prisma/.env (altrimenti Drive non
// è autenticato e non ha senso migrare). Da quel momento anche i NUOVI upload vanno
// già su Drive (vedi useDrive() in files.controller.ts): questo script serve solo
// per i file caricati PRIMA dell'attivazione.
//
// Idempotente: salta gli URL già su Drive, quindi può essere rilanciato senza danni.
// Per default CONSERVA i file locali come backup; imposta DELETE_LOCAL=1 per
// eliminarli dopo una migrazione riuscita.
//
// Uso:  npm run migrate:drive            (conserva i file locali)
//       DELETE_LOCAL=1 npm run migrate:drive   (elimina i locali dopo l'upload)
import dotenv from 'dotenv';
import { expand } from 'dotenv-expand';
import path from 'path';
expand(dotenv.config({ path: path.resolve(__dirname, '../../prisma/.env') }));

import fs from 'fs';
import { prisma } from '../lib/prisma';
import { resolveLocalPath, deleteLocalFile } from '../services/storage';
import { getOrCreateFolder, uploadToDrive } from '../services/drive';

const DELETE_LOCAL = process.env.DELETE_LOCAL === '1';

/** Un URL è "locale" (da migrare) se punta allo storage su disco. */
function isLocal(url: string | null | undefined): url is string {
  return typeof url === 'string' && url.startsWith('/uploads/');
}

/** MIME dall'estensione: PDF per i .pdf, altrimenti il tipo video corrispondente. */
function mimeFromPath(p: string): string {
  switch (path.extname(p).toLowerCase()) {
    case '.pdf': return 'application/pdf';
    case '.webm': return 'video/webm';
    case '.ogg': case '.ogv': return 'video/ogg';
    case '.mov': return 'video/quicktime';
    case '.m4v': return 'video/x-m4v';
    case '.avi': return 'video/x-msvideo';
    default: return 'video/mp4';
  }
}

// Cache degli ID cartella per username: getOrCreateFolder fa una ricerca su Drive a
// ogni chiamata, così la evitiamo per i file successivi dello stesso utente.
const folderCache = new Map<string, string>();
async function folderFor(username: string): Promise<string> {
  const cached = folderCache.get(username);
  if (cached) return cached;
  const id = await getOrCreateFolder(username);
  folderCache.set(username, id);
  return id;
}

/**
 * Carica su Drive il file locale indicato da `url` e ne restituisce l'URL Drive.
 * Restituisce null se il file locale non è recuperabile (già segnalato dal chiamante).
 */
async function migrateOne(url: string, username: string): Promise<string | null> {
  const absPath = resolveLocalPath(url);
  if (!absPath || !fs.existsSync(absPath)) return null;
  const buffer = fs.readFileSync(absPath);
  const folderId = await folderFor(username);
  const name = path.basename(absPath);
  const driveFileId = await uploadToDrive(name, buffer, folderId, mimeFromPath(absPath));
  return `https://drive.google.com/file/d/${driveFileId}/view`;
}

async function main() {
  if (!process.env.GOOGLE_REFRESH_TOKEN) {
    console.error(
      'GOOGLE_REFRESH_TOKEN mancante in prisma/.env: Google Drive non è autenticato.\n' +
        'Autorizza l\'app (GET /api/auth/google), incolla il token in .env e rilancia.'
    );
    process.exit(1);
  }

  // Carica i file che hanno almeno un URL locale, con lo username (per la cartella Drive).
  const files = await prisma.file.findMany({
    where: {
      OR: [
        { url_pdf: { startsWith: '/uploads/' } },
        { url_pdf_en: { startsWith: '/uploads/' } },
        { url_video: { startsWith: '/uploads/' } },
      ],
    },
    select: {
      id: true, titolo: true, url_pdf: true, url_pdf_en: true, url_video: true,
      persona: { select: { username: true } },
    },
  });

  console.log(`Trovati ${files.length} file con almeno un allegato locale.` +
    (DELETE_LOCAL ? ' (i locali verranno ELIMINATI dopo l\'upload)' : ' (i locali verranno CONSERVATI)'));

  let migratedFiles = 0;
  let migratedAttachments = 0;
  let skipped = 0;
  let errors = 0;

  for (const f of files) {
    const username = f.persona?.username;
    if (!username) {
      console.warn(`- ${f.titolo}: persona/username assente, salto.`);
      skipped++;
      continue;
    }

    // Migra i tre slot indipendentemente; raccoglie solo i campi cambiati.
    const updates: { url_pdf?: string; url_pdf_en?: string; url_video?: string } = {};
    const migratedLocalPaths: string[] = [];
    let fileHadError = false;

    for (const field of ['url_pdf', 'url_pdf_en', 'url_video'] as const) {
      const url = f[field];
      if (!isLocal(url)) continue; // già su Drive o assente → idempotente
      try {
        const driveUrl = await migrateOne(url, username);
        if (!driveUrl) {
          console.warn(`- ${f.titolo} [${field}]: file locale non trovato (${url}), salto.`);
          skipped++;
          continue;
        }
        updates[field] = driveUrl;
        migratedLocalPaths.push(url);
        migratedAttachments++;
        console.log(`✓ ${f.titolo} [${field}] → ${driveUrl}`);
      } catch (err) {
        fileHadError = true;
        errors++;
        console.error(`✕ ${f.titolo} [${field}]:`, err instanceof Error ? err.message : err);
      }
    }

    if (Object.keys(updates).length === 0) continue;

    try {
      await prisma.file.update({ where: { id: f.id }, data: updates });
      migratedFiles++;
      // Elimina i locali solo se richiesto e solo per gli slot migrati con successo.
      if (DELETE_LOCAL && !fileHadError) {
        for (const p of migratedLocalPaths) deleteLocalFile(p);
      }
    } catch (err) {
      errors++;
      console.error(`✕ ${f.titolo}: update DB fallito, i file sono su Drive ma gli URL non aggiornati:`, err instanceof Error ? err.message : err);
    }
  }

  await prisma.$disconnect();
  console.log(
    `\nFatto. File aggiornati: ${migratedFiles}, allegati caricati: ${migratedAttachments}, ` +
    `saltati: ${skipped}, errori: ${errors}.`
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
