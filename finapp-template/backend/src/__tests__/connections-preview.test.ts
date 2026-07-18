// src/__tests__/connections-preview.test.ts
// Flusso anteprima → conferma delle connessioni: /preview non deve scrivere
// nulla, /commit deve salvare SOLO i candidati scelti e rivalidarli (niente
// legami verso file altrui, niente doppioni, forza sempre in 0..1).
// L'AI è sostituita da uno stub: qui si verifica la logica del controller, non
// la qualità del modello.

const mockFindConnections = jest.fn();
jest.mock('../services/connections', () => ({
  ...jest.requireActual('../services/connections'),
  findConnections: (...args: unknown[]) => mockFindConnections(...args),
}));

import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import app from '../index';

const prisma = new PrismaClient();

let token: string;
let personaId: string;
let fileA: string;
let fileB: string;
// File di un ALTRO utente: /commit non deve accettarlo.
let foreignFile: string;

async function makeUser(email: string, username: string) {
  const res = await request(app).post('/api/auth/register').send({
    email, username, password: 'password123', confirm_password: 'password123',
  });
  expect(res.status).toBe(201);
  return res.body.access_token as string;
}

async function makeFile(persona: string, titolo: string) {
  const f = await prisma.file.create({
    data: { personaId: persona, titolo, url_pdf: `/uploads/${titolo}.pdf`, testo: `Testo di ${titolo}`.repeat(20) },
  });
  return f.id;
}

beforeAll(async () => {
  await prisma.connection.deleteMany({});
  await prisma.file.deleteMany({});
  await prisma.persona.deleteMany({});
  await prisma.credenziali.deleteMany({});

  token = await makeUser('owner@test.com', 'owner');
  const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
  const persona = await prisma.persona.findUnique({ where: { credenzialiId: me.body.id } });
  personaId = persona!.id;

  fileA = await makeFile(personaId, 'Doc A');
  fileB = await makeFile(personaId, 'Doc B');

  const otherToken = await makeUser('other@test.com', 'other');
  const otherMe = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${otherToken}`);
  const otherPersona = await prisma.persona.findUnique({ where: { credenzialiId: otherMe.body.id } });
  foreignFile = await makeFile(otherPersona!.id, 'Doc altrui');
});

beforeEach(async () => {
  await prisma.connection.deleteMany({ where: { personaId } });
  mockFindConnections.mockReset();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const candidate = (over: Record<string, unknown> = {}) => ({
  fileAId: fileA, fileBId: fileB,
  concept: 'Teorema del limite centrale',
  kind: 'same_concept',
  explanation: 'Entrambi lo usano.',
  snippetA: 'frase A', snippetB: 'frase B',
  strength: 0.8,
  ...over,
});

describe('POST /api/graph/connections/preview', () => {
  it('restituisce i candidati SENZA salvarli', async () => {
    mockFindConnections.mockResolvedValue([candidate()]);

    const res = await request(app)
      .post('/api/graph/connections/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({ replace: false });

    expect(res.status).toBe(200);
    expect(res.body.candidates).toHaveLength(1);
    expect(res.body.candidates[0].id).toBe('p0');
    expect(res.body.candidates[0].concept).toBe('Teorema del limite centrale');

    // Il database deve essere ancora vuoto: l'anteprima non scrive.
    expect(await prisma.connection.count({ where: { personaId } })).toBe(0);
  });

  it('non ripropone un legame già presente', async () => {
    await prisma.connection.create({
      data: { personaId, fileAId: fileA, fileBId: fileB, concept: 'Teorema del limite centrale', kind: 'same_concept', strength: 0.9 },
    });
    mockFindConnections.mockResolvedValue([candidate()]);

    const res = await request(app)
      .post('/api/graph/connections/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({ replace: false });

    expect(res.status).toBe(200);
    expect(res.body.candidates).toHaveLength(0);
  });
});

describe('POST /api/graph/connections/commit', () => {
  it('salva solo i candidati inviati', async () => {
    const res = await request(app)
      .post('/api/graph/connections/commit')
      .set('Authorization', `Bearer ${token}`)
      .send({ replace: false, connections: [candidate({ concept: 'Tenuto' })] });

    expect(res.status).toBe(200);
    expect(res.body.added).toBe(1);
    const saved = await prisma.connection.findMany({ where: { personaId } });
    expect(saved).toHaveLength(1);
    expect(saved[0].concept).toBe('Tenuto');
    // Non richiama l'AI: i dati arrivano dall'anteprima già mostrata.
    expect(mockFindConnections).not.toHaveBeenCalled();
  });

  it('scarta i legami verso file di un altro utente', async () => {
    const res = await request(app)
      .post('/api/graph/connections/commit')
      .set('Authorization', `Bearer ${token}`)
      .send({ replace: false, connections: [candidate({ fileBId: foreignFile })] });

    expect(res.status).toBe(200);
    expect(res.body.added).toBe(0);
    expect(await prisma.connection.count({ where: { personaId } })).toBe(0);
  });

  it('normalizza kind sconosciuto e forza fuori scala, e scarta i doppioni', async () => {
    const res = await request(app)
      .post('/api/graph/connections/commit')
      .set('Authorization', `Bearer ${token}`)
      .send({
        replace: false,
        connections: [
          candidate({ kind: 'inventato', strength: 42 }),
          candidate(), // stesso concetto/coppia → doppione
        ],
      });

    expect(res.status).toBe(200);
    expect(res.body.added).toBe(1);
    const saved = await prisma.connection.findMany({ where: { personaId } });
    expect(saved).toHaveLength(1);
    expect(saved[0].kind).toBe('same_concept');
    expect(saved[0].strength).toBe(1); // 42 → clamp a 1
  });

  it('con replace=true sostituisce le connessioni esistenti', async () => {
    await prisma.connection.create({
      data: { personaId, fileAId: fileA, fileBId: fileB, concept: 'Vecchio', kind: 'applies', strength: 0.7 },
    });

    const res = await request(app)
      .post('/api/graph/connections/commit')
      .set('Authorization', `Bearer ${token}`)
      .send({ replace: true, connections: [candidate({ concept: 'Nuovo' })] });

    expect(res.status).toBe(200);
    expect(res.body.removed).toBe(1);
    const saved = await prisma.connection.findMany({ where: { personaId } });
    expect(saved).toHaveLength(1);
    expect(saved[0].concept).toBe('Nuovo');
  });

  it('senza replace non tocca le connessioni già salvate', async () => {
    await prisma.connection.create({
      data: { personaId, fileAId: fileA, fileBId: fileB, concept: 'Vecchio', kind: 'applies', strength: 0.7 },
    });

    const res = await request(app)
      .post('/api/graph/connections/commit')
      .set('Authorization', `Bearer ${token}`)
      .send({ replace: false, connections: [candidate({ concept: 'Nuovo' })] });

    expect(res.status).toBe(200);
    expect(res.body.removed).toBe(0);
    const concepts = (await prisma.connection.findMany({ where: { personaId } })).map((c) => c.concept).sort();
    expect(concepts).toEqual(['Nuovo', 'Vecchio']);
  });
});
