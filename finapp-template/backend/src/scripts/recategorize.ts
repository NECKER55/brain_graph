// src/scripts/recategorize.ts
// Script una-tantum: ricategorizza i file che hanno già il testo estratto ma
// non hanno ancora le categorie/coordinate (es. documenti caricati prima del
// passaggio alla pipeline AI). Usa il testo salvato nel DB, quindi NON serve
// ri-caricare i PDF.
//
// Uso:  npx ts-node src/scripts/recategorize.ts
//   (oppure)  npm run recategorize
// Richiede GEMINI_API_KEY impostata in prisma/.env.
import dotenv from 'dotenv';
import { expand } from 'dotenv-expand';
import path from 'path';
expand(dotenv.config({ path: path.resolve(__dirname, '../../prisma/.env') }));

import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { categorizeText } from '../services/categorize';
import { computePosition, computePosition3D } from '../services/position';

async function main() {
  const files = await prisma.file.findMany({
    // Prisma.DbNull = colonna JSON a NULL nel DB (diverso dal valore JSON null).
    where: { categorie: { equals: Prisma.DbNull }, testo: { not: null } },
    select: { id: true, titolo: true, testo: true },
  });

  console.log(`Trovati ${files.length} file da ricategorizzare.`);

  for (const f of files) {
    try {
      const categorie = await categorizeText(f.testo ?? '');
      const pos = computePosition(categorie);
      const pos3 = computePosition3D(categorie);
      await prisma.file.update({
        where: { id: f.id },
        data: {
          categorie: categorie as any,
          pos_x: pos?.x ?? null, pos_y: pos?.y ?? null,
          pos_x3: pos3?.x ?? null, pos_y3: pos3?.y ?? null, pos_z3: pos3?.z ?? null,
        },
      });
      const top = Object.entries(categorie).sort((a, b) => b[1] - a[1])[0];
      console.log(`✓ ${f.titolo} → ${top ? `${top[0]} (${Math.round(top[1] * 100)}%)` : 'nessuna categoria'}`);
    } catch (err) {
      console.error(`✕ ${f.titolo}:`, err instanceof Error ? err.message : err);
    }
  }

  await prisma.$disconnect();
  console.log('Fatto.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
