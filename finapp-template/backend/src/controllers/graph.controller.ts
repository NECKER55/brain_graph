// src/controllers/graph.controller.ts
import { Response } from 'express';
import { AuthRequest } from '../types';
import { prisma } from '../lib/prisma';
import { CATEGORY_POSITIONS } from '../services/categories';
import { findConnections, CONNECTION_KINDS, type ConnectionKind } from '../services/connections';

async function getPersonaId(credenzialiId: string): Promise<string | null> {
  const persona = await prisma.persona.findUnique({ where: { credenzialiId } });
  return persona?.id ?? null;
}

// ─── GET /api/graph/points ────────────────────────────────────
// Returns the document nodes (with graph coordinates and categories).
// Document-to-document edges are intentionally NOT produced: the only
// connections drawn are between a document and its macro-categories, computed
// on demand in the frontend when a node is clicked/hovered.
export async function getGraphPoints(req: AuthRequest, res: Response): Promise<void> {
  const personaId = await getPersonaId(req.user.sub);
  if (!personaId) {
    res.status(404).json({ error: 'USER_NOT_FOUND', message: 'User not found.' });
    return;
  }

  const files = await prisma.file.findMany({
    where: { personaId },
    select: {
      id: true, titolo: true, url_pdf: true, url_pdf_en: true, url_video: true,
      pos_x: true, pos_y: true, pos_x3: true, pos_y3: true, pos_z3: true,
      categorie: true,
    },
    orderBy: { createdAt: 'asc' },
  });

  const nodes = files.map((f) => ({
    id: f.id,
    titolo: f.titolo,
    url_pdf: f.url_pdf,
    url_pdf_en: f.url_pdf_en,
    url_video: f.url_video,
    x: f.pos_x,
    y: f.pos_y,
    x3: f.pos_x3,
    y3: f.pos_y3,
    z3: f.pos_z3,
    categorie: f.categorie,
  }));

  res.json({ nodes });
}

// ─── GET /api/graph/categories ────────────────────────────────
// Fixed positions of the categories (poles), used to draw the map background.
export async function getCategories(_req: AuthRequest, res: Response): Promise<void> {
  res.json({ categories: CATEGORY_POSITIONS });
}

// ─── GET /api/graph/connections ───────────────────────────────
// Connessioni concettuali documento↔documento già calcolate per l'utente.
// Sempre disponibili al caricamento del grafo, così le linee restano visibili.
export async function getConnections(req: AuthRequest, res: Response): Promise<void> {
  const personaId = await getPersonaId(req.user.sub);
  if (!personaId) {
    res.status(404).json({ error: 'USER_NOT_FOUND', message: 'User not found.' });
    return;
  }

  const connections = await prisma.connection.findMany({
    where: { personaId },
    select: {
      id: true, fileAId: true, fileBId: true,
      // `kind` → colore della linea per tipo (legenda). Coerente con rebuild/export.
      concept: true, kind: true, explanation: true, snippetA: true, snippetB: true, strength: true,
    },
    orderBy: { strength: 'desc' },
  });

  res.json({ connections });
}

// Chiave di una connessione a meno dell'ordine dei due file, per concetto:
// così A-B e B-A con lo stesso concetto sono lo stesso legame.
function connKey(a: string, b: string, concept: string): string {
  const [lo, hi] = a < b ? [a, b] : [b, a];
  return `${lo}|${hi}|${concept.trim().toLowerCase()}`;
}

// Campi restituiti da tutte le rotte che elencano le connessioni.
const CONNECTION_SELECT = {
  id: true, fileAId: true, fileBId: true,
  // `kind` → colore della linea per tipo (legenda). Coerente con rebuild/export.
  concept: true, kind: true, explanation: true, snippetA: true, snippetB: true, strength: true,
} as const;

function listConnections(personaId: string) {
  return prisma.connection.findMany({
    where: { personaId },
    select: CONNECTION_SELECT,
    orderBy: { strength: 'desc' },
  });
}

// Contesto condiviso da anteprima, conferma e rebuild: quali file esistono,
// quali connessioni vanno rimosse (orfane, o superate dall'arrivo del PDF
// inglese) e le chiavi di quelle che restano — per non riproporre doppioni.
// NON scrive nulla: è solo il "piano".
async function connectionContext(personaId: string, replace: boolean) {
  const allFiles = await prisma.file.findMany({ where: { personaId }, select: { id: true, url_pdf_en: true } });
  const validIds = new Set(allFiles.map((f) => f.id));
  const englishIds = new Set(allFiles.filter((f) => f.url_pdf_en).map((f) => f.id));
  const isEnglishPair = (a: string, b: string) => englishIds.has(a) && englishIds.has(b);

  const existing = await prisma.connection.findMany({
    where: { personaId },
    select: { id: true, fileAId: true, fileBId: true, concept: true, english: true },
  });
  const isStale = (e: typeof existing[number]) =>
    !validIds.has(e.fileAId) || !validIds.has(e.fileBId) ||
    (isEnglishPair(e.fileAId, e.fileBId) && !e.english);

  const staleIds = replace ? existing.map((e) => e.id) : existing.filter(isStale).map((e) => e.id);
  const have = replace
    ? new Set<string>()
    : new Set(existing.filter((e) => !isStale(e)).map((e) => connKey(e.fileAId, e.fileBId, e.concept)));

  return { validIds, isEnglishPair, staleIds, have };
}

// Documenti con testo estratto, nel formato atteso da findConnections.
async function connectionDocs(personaId: string) {
  const files = await prisma.file.findMany({
    where: { personaId, testo: { not: null } },
    select: { id: true, titolo: true, testo: true },
    orderBy: { createdAt: 'asc' },
  });
  return files
    .filter((f) => (f.testo ?? '').trim().length > 0)
    .map((f) => ({ id: f.id, titolo: f.titolo, testo: f.testo as string }));
}

// ─── POST /api/graph/connections/preview ──────────────────────
// Interroga l'AI e restituisce le connessioni PROPOSTE senza salvarne alcuna:
// l'utente le vede sul grafo e sceglie quali tenere, poi conferma con /commit.
// Gli id sono provvisori (`p0`, `p1`, …): servono solo alla selezione nella UI.
export async function previewConnections(req: AuthRequest, res: Response): Promise<void> {
  const personaId = await getPersonaId(req.user.sub);
  if (!personaId) {
    res.status(404).json({ error: 'USER_NOT_FOUND', message: 'User not found.' });
    return;
  }

  try {
    const replace = req.body?.replace === true;
    const { validIds, isEnglishPair, staleIds, have } = await connectionContext(personaId, replace);
    const docs = await connectionDocs(personaId);

    let candidates: Array<{ id: string; english: boolean } & Awaited<ReturnType<typeof findConnections>>[number]> = [];
    if (docs.length >= 2) {
      console.log(`[connections] persona=${personaId}: preview over ${docs.length} documents…`);
      const found = await findConnections(docs);
      candidates = found
        .filter((c) => {
          if (!validIds.has(c.fileAId) || !validIds.has(c.fileBId)) return false;
          const k = connKey(c.fileAId, c.fileBId, c.concept);
          if (have.has(k)) return false;
          have.add(k); // dedup anche all'interno dello stesso run
          return true;
        })
        .map((c, i) => ({ ...c, id: `p${i}`, english: isEnglishPair(c.fileAId, c.fileBId) }));
      console.log(`[connections] persona=${personaId}: ${candidates.length} candidate(s) proposed.`);
    }

    res.json({ candidates, staleCount: staleIds.length, replace });
  } catch (error) {
    console.error('Errore durante l\'anteprima delle connessioni:', error);
    const message = error instanceof Error ? error.message : 'Errore sconosciuto';
    res.status(500).json({ error: 'CONNECTIONS_FAILED', message });
  }
}

// ─── POST /api/graph/connections/commit ───────────────────────
// Salva le connessioni scelte dall'utente in anteprima. Non richiama l'AI: i
// dati arrivano dal client, quindi vengono RIVALIDATI qui (file dell'utente,
// tipo noto, forza in 0..1, niente doppioni) prima di finire nel database.
// La rimozione delle connessioni superate viene ricalcolata lato server: il
// client non può indicare che cosa cancellare.
export async function commitConnections(req: AuthRequest, res: Response): Promise<void> {
  const personaId = await getPersonaId(req.user.sub);
  if (!personaId) {
    res.status(404).json({ error: 'USER_NOT_FOUND', message: 'User not found.' });
    return;
  }

  const replace = req.body?.replace === true;
  const { validIds, isEnglishPair, staleIds, have } = await connectionContext(personaId, replace);
  const incoming: unknown[] = Array.isArray(req.body?.connections) ? req.body.connections : [];

  const text = (v: unknown, max: number): string | null =>
    typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;

  const toInsert: Array<{
    fileAId: string; fileBId: string; concept: string; kind: ConnectionKind;
    explanation: string | null; snippetA: string | null; snippetB: string | null;
    strength: number; english: boolean;
  }> = [];

  for (const raw of incoming) {
    if (!raw || typeof raw !== 'object') continue;
    const c = raw as Record<string, unknown>;
    const fileAId = typeof c.fileAId === 'string' ? c.fileAId : '';
    const fileBId = typeof c.fileBId === 'string' ? c.fileBId : '';
    if (!fileAId || !fileBId || fileAId === fileBId) continue;
    // Solo file dell'utente autenticato: impedisce di legare documenti altrui.
    if (!validIds.has(fileAId) || !validIds.has(fileBId)) continue;

    const concept = text(c.concept, 300);
    if (!concept) continue;
    const key = connKey(fileAId, fileBId, concept);
    if (have.has(key)) continue; // già presente, o duplicato nel payload
    have.add(key);

    toInsert.push({
      fileAId,
      fileBId,
      concept,
      kind: CONNECTION_KINDS.includes(c.kind as ConnectionKind) ? (c.kind as ConnectionKind) : 'same_concept',
      explanation: text(c.explanation, 2000),
      snippetA: text(c.snippetA, 2000),
      snippetB: text(c.snippetB, 2000),
      strength: typeof c.strength === 'number' && Number.isFinite(c.strength)
        ? Math.max(0, Math.min(1, c.strength))
        : 0.5,
      english: isEnglishPair(fileAId, fileBId),
    });
  }

  const ops = [];
  if (staleIds.length) ops.push(prisma.connection.deleteMany({ where: { personaId, id: { in: staleIds } } }));
  if (toInsert.length) ops.push(prisma.connection.createMany({ data: toInsert.map((c) => ({ personaId, ...c })) }));
  if (ops.length) await prisma.$transaction(ops);
  console.log(`[connections] persona=${personaId}: committed +${toInsert.length}, -${staleIds.length}.`);

  const connections = await listConnections(personaId);
  res.json({ connections, count: connections.length, added: toInsert.length, removed: staleIds.length });
}

// ─── POST /api/graph/connections/rebuild ──────────────────────
// Calcola le connessioni concettuali tra i PDF dell'utente con una chiamata
// all'AI e le UNISCE a quelle esistenti (dedup per coppia+concetto): i legami
// già trovati non spariscono se un nuovo run del modello non li ripropone.
// Rimuove solo le connessioni verso file non più esistenti. Per ripartire da
// zero usare il pulsante "Clear" (DELETE /api/graph/connections).
export async function rebuildConnections(req: AuthRequest, res: Response): Promise<void> {
  const personaId = await getPersonaId(req.user.sub);
  if (!personaId) {
    res.status(404).json({ error: 'USER_NOT_FOUND', message: 'User not found.' });
    return;
  }

  try {
    // replace=true → ripartire da zero (rimpiazza tutto); altrimenti UNISCE i
    // nuovi legami a quelli esistenti senza perderli.
    const replace = req.body?.replace === true;
    const { validIds, isEnglishPair, staleIds, have } = await connectionContext(personaId, replace);
    const docs = await connectionDocs(personaId);

    type ToInsert = Awaited<ReturnType<typeof findConnections>>[number] & { english: boolean };
    let toInsert: ToInsert[] = [];
    if (docs.length >= 2) {
      console.log(`[connections] persona=${personaId}: analyzing ${docs.length} documents…`);
      const found = await findConnections(docs);
      console.log(`[connections] persona=${personaId}: model returned ${found.length} link(s) (after filtering).`);
      // Solo i legami nuovi (non già presenti) e tra file esistenti.
      toInsert = found
        .filter((c) => {
          if (!validIds.has(c.fileAId) || !validIds.has(c.fileBId)) return false;
          const k = connKey(c.fileAId, c.fileBId, c.concept);
          if (have.has(k)) return false;
          have.add(k); // dedup anche all'interno dello stesso run
          return true;
        })
        .map((c) => ({ ...c, english: isEnglishPair(c.fileAId, c.fileBId) }));
    } else {
      console.log(`[connections] persona=${personaId}: only ${docs.length} doc(s), merge skipped.`);
    }

    const ops = [];
    if (staleIds.length) ops.push(prisma.connection.deleteMany({ where: { personaId, id: { in: staleIds } } }));
    if (toInsert.length) ops.push(prisma.connection.createMany({ data: toInsert.map((c) => ({ personaId, ...c })) }));
    if (ops.length) await prisma.$transaction(ops);
    console.log(`[connections] persona=${personaId}: +${toInsert.length} new, -${staleIds.length} stale.`);

    const connections = await listConnections(personaId);
    res.json({ connections, count: connections.length, added: toInsert.length });
  } catch (error) {
    console.error('Errore durante il calcolo delle connessioni:', error);
    const message = error instanceof Error ? error.message : 'Errore sconosciuto';
    res.status(500).json({ error: 'CONNECTIONS_FAILED', message });
  }
}

// ─── DELETE /api/graph/connections ────────────────────────────
// Azzera tutte le connessioni dell'utente (per ricalcolarle da zero).
export async function clearConnections(req: AuthRequest, res: Response): Promise<void> {
  const personaId = await getPersonaId(req.user.sub);
  if (!personaId) {
    res.status(404).json({ error: 'USER_NOT_FOUND', message: 'User not found.' });
    return;
  }
  await prisma.connection.deleteMany({ where: { personaId } });
  res.json({ connections: [], count: 0 });
}

// ─── POST /api/graph/connections/delete ───────────────────────
// Elimina le connessioni indicate per id (selezione manuale di legami inutili).
export async function deleteConnections(req: AuthRequest, res: Response): Promise<void> {
  const personaId = await getPersonaId(req.user.sub);
  if (!personaId) {
    res.status(404).json({ error: 'USER_NOT_FOUND', message: 'User not found.' });
    return;
  }
  const ids: string[] = Array.isArray(req.body?.ids)
    ? req.body.ids.filter((x: unknown): x is string => typeof x === 'string')
    : [];
  if (ids.length) {
    await prisma.connection.deleteMany({ where: { personaId, id: { in: ids } } });
  }
  const connections = await prisma.connection.findMany({
    where: { personaId },
    select: {
      id: true, fileAId: true, fileBId: true,
      // `kind` → colore della linea per tipo (legenda). Coerente con rebuild/export.
      concept: true, kind: true, explanation: true, snippetA: true, snippetB: true, strength: true,
    },
    orderBy: { strength: 'desc' },
  });
  res.json({ connections, count: connections.length });
}
