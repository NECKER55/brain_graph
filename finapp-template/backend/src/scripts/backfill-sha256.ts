// src/scripts/backfill-sha256.ts
// Script una-tantum: calcola e salva l'hash SHA-256 dei PDF caricati PRIMA che
// la colonna `sha256` esistesse (migration 20260625190211_add_pdf_en_sha256).
// Quelle righe hanno sha256 = NULL, quindi la dedup in upload non le riconosce
// e un doppione "vecchio" non viene bloccato al primo tentativo.
//
// L'hash in upload è calcolato sui byte grezzi del file (files.controller.ts),
// e lo storage conserva proprio quei byte → ricalcolarlo qui produce lo stesso
// valore. Idempotente: tocca solo le righe con hash mancante.
//
// Uso:  npm run backfill:sha256   (oppure)  npx ts-node src/scripts/backfill-sha256.ts
import dotenv from 'dotenv';
import { expand } from 'dotenv-expand';
import path from 'path';
expand(dotenv.config({ path: path.resolve(__dirname, '../../prisma/.env') }));

import crypto from 'crypto';
import fs from 'fs';
import { prisma } from '../lib/prisma';
import { resolveLocalPath } from '../services/storage';
import { extractDriveFileId, streamDriveFile } from '../services/drive';

/** Come nel controller: Drive se il refresh token è presente, altrimenti locale. */
function useDrive(): boolean {
  return Boolean(process.env.GOOGLE_REFRESH_TOKEN);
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

/** Legge i byte del PDF originale dallo storage attivo. Null se non recuperabile. */
async function readPdfBytes(url: string): Promise<Buffer | null> {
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

async function main() {
  const files = await prisma.file.findMany({
    where: { sha256: null },
    select: { id: true, titolo: true, url_pdf: true, url_pdf_en: true },
  });

  console.log(`Trovati ${files.length} file senza hash.`);

  let updated = 0;
  let skipped = 0;
  for (const f of files) {
    const url = f.url_pdf ?? f.url_pdf_en;
    if (!url) {
      console.warn(`- ${f.titolo}: nessun PDF nello storage, salto.`);
      skipped++;
      continue;
    }
    try {
      const buffer = await readPdfBytes(url);
      if (!buffer) {
        console.warn(`- ${f.titolo}: file non trovato (${url}), salto.`);
        skipped++;
        continue;
      }
      const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
      await prisma.file.update({ where: { id: f.id }, data: { sha256 } });
      console.log(`✓ ${f.titolo} → ${sha256.slice(0, 12)}…`);
      updated++;
    } catch (err) {
      console.error(`✕ ${f.titolo}:`, err instanceof Error ? err.message : err);
      skipped++;
    }
  }

  await prisma.$disconnect();
  console.log(`Fatto. Aggiornati ${updated}, saltati ${skipped}.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
