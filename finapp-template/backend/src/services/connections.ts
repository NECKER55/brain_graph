// src/services/connections.ts
// Individuazione delle connessioni concettuali documento↔documento tramite
// Google Gemini (stessa API key usata per la categorizzazione dei PDF).
// In UNA SOLA chiamata il modello riceve tutti i documenti e restituisce le
// coppie che condividono un concetto/teorema/frase (anche implicitamente),
// citando per ciascuna la frase verbatim di entrambi i documenti. Si elabora in
// blocco, su richiesta dell'utente — non a ogni upload — perché ogni nodo ha in
// genere poche connessioni e ricalcolare tutto-a-tutti a ogni aggiunta sarebbe
// oneroso e quasi sempre inutile.
import { callGemini } from './gemini';

// Testo per documento inviato al modello. Gemini Flash ha un contesto enorme, ma
// limitiamo per restare nelle quote del tier gratuito anche con molti PDF.
const MAX_CHARS_PER_DOC = 9000;
// Tetto complessivo dei caratteri di testo inviati in un'unica richiesta: se i
// documenti sono tanti, riduciamo dinamicamente la quota per documento.
const MAX_TOTAL_CHARS = 180000;
// Forza minima (0..1) per tenere una connessione: scarta i legami deboli/dubbi
// che il modello potrebbe proporre con bassa confidenza. Regolabile via env.
const MIN_STRENGTH = Number(process.env.CONNECTIONS_MIN_STRENGTH ?? 0.5);

export interface ConnDoc {
  id: string;
  titolo: string;
  testo: string;
}

// Tipo di relazione tra i due documenti (determina il COLORE della linea).
export type ConnectionKind = 'same_concept' | 'applies' | 'builds_on' | 'contrast';
export const CONNECTION_KINDS: ConnectionKind[] = ['same_concept', 'applies', 'builds_on', 'contrast'];

export interface FoundConnection {
  fileAId: string;
  fileBId: string;
  concept: string;
  kind: ConnectionKind;
  explanation: string;
  snippetA: string;
  snippetB: string;
  strength: number; // 0..1
}

interface GeminiConn {
  a: number;
  b: number;
  concept: string;
  kind?: string;
  explanation?: string;
  snippetA?: string;
  snippetB?: string;
  strength?: number; // 0..100
}

/**
 * Chiede a Gemini di individuare le connessioni concettuali fra i documenti.
 * @returns Coppie di documenti con concetto condiviso e frasi di supporto.
 *          Array vuoto se i documenti sono meno di 2 o non emergono legami.
 */
export async function findConnections(docs: ConnDoc[]): Promise<FoundConnection[]> {
  if (docs.length < 2) return [];

  // Quota di caratteri per documento adattata al numero di documenti.
  const perDoc = Math.max(2000, Math.min(MAX_CHARS_PER_DOC, Math.floor(MAX_TOTAL_CHARS / docs.length)));

  const docBlocks = docs
    .map((d, i) => `[${i}] "${d.titolo}"\n${(d.testo || '').slice(0, perDoc)}`)
    .join('\n\n----------\n\n');

  const prompt =
    'You are analyzing a personal library of academic/technical notes (PDFs). ' +
    'Find connections between DIFFERENT documents that are genuinely related ' +
    'through ONE specific concept (a theorem, method, formula, model or idea), ' +
    'not merely because they sit in the same broad field.\n\n' +
    'For each connection also CLASSIFY the relationship into exactly one "kind":\n' +
    '- "same_concept": both documents are ABOUT the same specific concept (each ' +
    'states/defines/explains it). E.g. both documents explain the Central Limit Theorem.\n' +
    '- "applies": one document APPLIES or USES a concept that the other develops/' +
    'explains in depth. E.g. a robotics note applies a Kalman filter, the other note ' +
    'is the theory of the Kalman filter.\n' +
    '- "builds_on": one document EXTENDS, generalizes, or is a PREREQUISITE/foundation ' +
    'for the other (a clear direction from foundation → development).\n' +
    '- "contrast": the documents give DIFFERENT or competing approaches/methods to the ' +
    'SAME problem (e.g. two different sorting algorithms, two estimation methods).\n' +
    'Pick the single best-fitting kind. If unsure between "same_concept" and another, ' +
    'prefer "same_concept".\n\n' +
    'A valid connection means: I could point to a sentence in document A and a ' +
    'sentence in document B and say "these two are genuinely about / using the SAME ' +
    'specific concept". It is NOT enough that the two documents are in related fields ' +
    'or both use math/probability/statistics.\n\n' +
    'BAD example (DO NOT output): document A defines the intersection of two ' +
    'events in probability, and document B defines what a hash function is. Both ' +
    'are "mathematical", but they share no specific concept → NOT a connection.\n\n' +
    'Rules:\n' +
    '- Each connection links EXACTLY TWO documents, by their [index], and concerns ' +
    'ONE specific shared concept, with ONE "kind".\n' +
    '- A SINGLE PAIR of documents can share SEVERAL distinct concepts: output a ' +
    'SEPARATE connection for EACH distinct shared concept (the same pair may ' +
    'therefore appear multiple times, with different "concept" each time). Do not ' +
    'merge different concepts into one, and do not collapse a pair to a single ' +
    'link if they genuinely share more than one.\n' +
    '- A document may connect to MANY different documents — include every genuine ' +
    'link you find, do not stop at one per document.\n' +
    '- If a concept genuinely spans three or more documents, output each pair ' +
    'separately.\n' +
    '- "Implicit" is allowed ONLY when a document clearly USES the concept (e.g. ' +
    'applies the formula/method in a derivation), NOT when the topic is merely ' +
    'adjacent or in the same broad area.\n' +
    '- The two quoted sentences MUST both be about the shared concept. If you ' +
    'cannot quote a sentence from EACH document that is clearly about the SAME ' +
    'concept, DO NOT output that connection.\n' +
    '- Find ALL the genuine shared concepts — be thorough, not minimal — but keep ' +
    'precision: every link must be a real, specific shared concept (never invent a ' +
    'tenuous link, and never link two documents just because they are both ' +
    'mathematical / in the same field). Quality gates each link, not a quota.\n' +
    '- For each connection give: indices a and b (a != b); a short "concept" label ' +
    '(2-6 words) naming the shared concept; a "kind" (one of "same_concept", ' +
    '"applies", "builds_on", "contrast") classifying the relationship; a one-sentence ' +
    '"explanation" stating the SHARED concept (not "A is about X while B is about Y"); ' +
    'a VERBATIM short sentence quoted exactly from document a ("snippetA") and one ' +
    'from document b ("snippetB"), both clearly about that shared concept; and ' +
    '"strength" 0-100 = how confident you are it is the SAME concept truly present in ' +
    'both. Use a low strength (and prefer omitting it entirely) when in doubt.\n' +
    '- Do not output the same pair twice for the same concept.\n\n' +
    `DOCUMENTS:\n\n${docBlocks}`;

  const body = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            a: { type: 'INTEGER' },
            b: { type: 'INTEGER' },
            concept: { type: 'STRING' },
            kind: { type: 'STRING', enum: CONNECTION_KINDS as unknown as string[] },
            explanation: { type: 'STRING' },
            snippetA: { type: 'STRING' },
            snippetB: { type: 'STRING' },
            strength: { type: 'NUMBER' },
          },
          required: ['a', 'b', 'concept', 'kind'],
        },
      },
    },
  };

  // Le connessioni sono il task di ragionamento più difficile (e gira una sola
  // volta, col pulsante): usiamo il modello gratuito più "intelligente"
  // disponibile (famiglia pro), non il flash-lite veloce usato per l'upload.
  // Configurabile con GEMINI_CONNECTIONS_MODEL. callGemini gestisce chiave API,
  // URL ed eventuali rate limit (attende e ritenta).
  const model = process.env.GEMINI_CONNECTIONS_MODEL || 'gemini-2.5-flash';
  console.log(`[connections] prompt ~${Math.round(prompt.length / 1000)}k chars over ${docs.length} docs (perDoc=${perDoc}), model=${model}`);
  const raw = await callGemini(body, model);

  let items: GeminiConn[];
  try {
    items = JSON.parse(raw);
  } catch {
    console.error('[connections] JSON parse failed; first 200 chars:', raw.slice(0, 200));
    throw new Error('Could not parse Gemini JSON response.');
  }

  console.log(`[connections] model proposed ${items.length} raw link(s).`);
  return normalize(items, docs);
}

/**
 * Converte gli indici in id, scarta coppie non valide/duplicate e riporta la
 * forza in 0..1. Una coppia è identificata a meno dell'ordine (A-B == B-A) per
 * lo stesso concetto, così non si disegnano linee doppie.
 */
function normalize(items: GeminiConn[], docs: ConnDoc[]): FoundConnection[] {
  const out: FoundConnection[] = [];
  const seen = new Set<string>();

  for (const it of items || []) {
    if (!it || typeof it.a !== 'number' || typeof it.b !== 'number') continue;
    if (it.a === it.b) continue;
    if (it.a < 0 || it.a >= docs.length || it.b < 0 || it.b >= docs.length) continue;
    const concept = (it.concept || '').trim();
    if (!concept) continue;

    const snippetA = (it.snippetA || '').trim();
    const snippetB = (it.snippetB || '').trim();
    // Serve evidenza da ENTRAMBI i lati: senza una frase per ciascun documento
    // non possiamo affermare che il concetto è davvero presente in entrambi.
    if (!snippetA || !snippetB) continue;

    // strength mancante = dubbio → trattata come bassa (sotto soglia). Scartiamo i
    // legami deboli per evitare i falsi positivi (es. "matematica generica").
    const strengthPct = typeof it.strength === 'number' ? it.strength : 0;
    const strength = Math.max(0, Math.min(1, strengthPct / 100));
    if (strength < MIN_STRENGTH) continue;

    const lo = Math.min(it.a, it.b);
    const hi = Math.max(it.a, it.b);
    const key = `${lo}|${hi}|${concept.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    // Tipo di relazione: validato contro l'enum, con fallback prudente.
    const kind: ConnectionKind = CONNECTION_KINDS.includes(it.kind as ConnectionKind)
      ? (it.kind as ConnectionKind)
      : 'same_concept';

    // Manteniamo l'orientamento originale (a→A, b→B) per coerenza dei snippet.
    out.push({
      fileAId: docs[it.a].id,
      fileBId: docs[it.b].id,
      concept,
      kind,
      explanation: (it.explanation || '').trim(),
      snippetA,
      snippetB,
      strength,
    });
  }

  return out;
}
