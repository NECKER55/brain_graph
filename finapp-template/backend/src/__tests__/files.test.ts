// src/__tests__/files.test.ts
import request from 'supertest';
import express from 'express';
import fs from 'fs';
import path from 'path';
import cookieParser from 'cookie-parser';
import filesRouter from '../routes/files.routes';
import authRouter from '../routes/auth.routes';
import { prisma } from '../lib/prisma';

// Mock del servizio AI: evitiamo chiamate reali a Gemini nei test e
// restituiamo categorie deterministiche (continenti opposti per verificare
// che la posizione risultante tenda verso il centro).
jest.mock('../services/categorize', () => ({
  categorizeText: jest.fn().mockResolvedValue({
    'Graph Theory': 0.6,
    'ROS and ROS2': 0.4,
  }),
}));

// Senza GOOGLE_REFRESH_TOKEN lo storage di default è quello locale.
const app = express();
app.use(express.json());
app.use(cookieParser());
app.use('/api/auth', authRouter);
app.use('/api/files', filesRouter);

describe('File Upload Endpoint', () => {
  let authToken = '';
  let userId = '';

  beforeAll(async () => {
    const userCredentials = {
      email: 'test.user@example.com',
      username: 'testuser',
      password: 'password123',
      confirm_password: 'password123',
    };
    await request(app).post('/api/auth/register').send(userCredentials);

    const loginRes = await request(app).post('/api/auth/login').send({
      email: userCredentials.email,
      password: userCredentials.password,
    });
    authToken = loginRes.body.access_token;
    const user = await prisma.persona.findUnique({ where: { username: 'testuser' } });
    if (user) userId = user.id;
  });

  it('carica un PDF, estrae il testo, categorizza e calcola la posizione', async () => {
    const pdfPath = path.join(__dirname, 'assets', 'ros2.pdf');
    const pdfBuffer = fs.readFileSync(pdfPath);

    const response = await request(app)
      .post('/api/files/upload')
      .set('Authorization', `Bearer ${authToken}`)
      .attach('pdf', pdfBuffer, 'ros2.pdf');

    expect(response.status).toBe(201);
    expect(response.body.message).toBe('File uploaded and processed successfully.');

    const { file } = response.body;
    expect(file.titolo).toBe('ros2.pdf');
    expect(file.personaId).toBe(userId);
    // Storage locale di default.
    expect(file.url_pdf).toContain('/uploads/');
    expect(file.testo.length).toBeGreaterThan(0);
    // Categorie assegnate dall'AND mock e posizione calcolata.
    expect(file.categorie).toHaveProperty('Graph Theory');
    expect(typeof file.pos_x).toBe('number');
    expect(typeof file.pos_y).toBe('number');

    const dbFile = await prisma.file.findUnique({ where: { id: file.id } });
    expect(dbFile).not.toBeNull();
    expect(dbFile?.testo).toContain('ROS 2');
  });

  it('elimina un file caricato (DELETE /api/files/:id)', async () => {
    const pdfBuffer = fs.readFileSync(path.join(__dirname, 'assets', 'ros2.pdf'));
    const up = await request(app)
      .post('/api/files/upload')
      .set('Authorization', `Bearer ${authToken}`)
      .attach('pdf', pdfBuffer, 'to-delete.pdf');
    expect(up.status).toBe(201);
    const id = up.body.file.id;

    const del = await request(app)
      .delete(`/api/files/${id}`)
      .set('Authorization', `Bearer ${authToken}`);
    expect(del.status).toBe(200);

    const dbFile = await prisma.file.findUnique({ where: { id } });
    expect(dbFile).toBeNull();
  });

  it('restituisce 400 se non viene fornito alcun file', async () => {
    const response = await request(app)
      .post('/api/files/upload')
      .set('Authorization', `Bearer ${authToken}`);

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('FILE_REQUIRED');
  });

  it('restituisce 401 se il token non è valido', async () => {
    const pdfPath = path.join(__dirname, 'assets', 'ros2.pdf');
    const pdfBuffer = fs.readFileSync(pdfPath);

    const response = await request(app)
      .post('/api/files/upload')
      .set('Authorization', 'Bearer invalidtoken')
      .attach('pdf', pdfBuffer, 'ros2.pdf');

    expect(response.status).toBe(401);
  });
});
