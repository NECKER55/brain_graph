// src/__tests__/globalSetup.ts
// Esegue UNA volta prima di tutti i test: crea (se serve) un database di test
// separato `<DB_NAME>_test` e vi applica lo schema Prisma. Questo evita che i
// test cancellino i dati reali nel database di sviluppo.
import { execSync } from 'child_process';
import dotenv from 'dotenv';
import { expand } from 'dotenv-expand';
import path from 'path';
import { PrismaClient } from '@prisma/client';

export function testDatabaseUrl(): string {
  const { DB_USER, DB_PASSWORD, DB_HOST, DB_PORT, DB_NAME } = process.env;
  return `postgresql://${DB_USER}:${DB_PASSWORD}@${DB_HOST}:${DB_PORT}/${DB_NAME}_test?schema=public`;
}

export default async function globalSetup() {
  expand(dotenv.config({ path: path.resolve(__dirname, '../../prisma/.env') }));

  const { DB_USER, DB_PASSWORD, DB_HOST, DB_PORT, DB_NAME } = process.env;
  const adminUrl = `postgresql://${DB_USER}:${DB_PASSWORD}@${DB_HOST}:${DB_PORT}/postgres`;
  const testUrl = testDatabaseUrl();

  // Crea il database di test se non esiste (CREATE DATABASE non è transazionale).
  const admin = new PrismaClient({ datasources: { db: { url: adminUrl } } });
  try {
    await admin.$executeRawUnsafe(`CREATE DATABASE "${DB_NAME}_test"`);
  } catch {
    // già esistente: ignora
  } finally {
    await admin.$disconnect();
  }

  // Applica lo schema al database di test.
  execSync('npx prisma db push --skip-generate --accept-data-loss', {
    cwd: path.resolve(__dirname, '../..'),
    env: { ...process.env, DATABASE_URL: testUrl },
    stdio: 'ignore',
  });
}
