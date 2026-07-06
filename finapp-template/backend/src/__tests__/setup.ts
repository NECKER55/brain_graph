// src/__tests__/setup.ts
import dotenv from 'dotenv';
import { expand } from 'dotenv-expand';
import path from 'path';
// Carica DB/credenziali da prisma/.env (con espansione delle variabili).
expand(dotenv.config({ path: path.resolve(__dirname, '../../prisma/.env') }));

// IMPORTANTE: i test girano su un database DEDICATO (<DB_NAME>_test), così non
// toccano mai i dati reali nel database di sviluppo. Sovrascriviamo
// DATABASE_URL PRIMA che venga istanziato qualsiasi PrismaClient.
import { testDatabaseUrl } from './globalSetup';
process.env.DATABASE_URL = testDatabaseUrl();

import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

beforeAll(async () => {
  // Pulisci il database di test prima di tutti i test.
  await prisma.file.deleteMany({});
  await prisma.persona.deleteMany({});
  await prisma.credenziali.deleteMany({});
});

afterAll(async () => {
  await prisma.$disconnect();
});
