// src/services/categorize.ts
// Categorizzazione dei documenti tramite Google Gemini (tier gratuito).
// Dato il testo di un PDF, il modello assegna una percentuale di pertinenza a
// ciascuna categoria pertinente (le altre sono implicitamente 0).
import { CATEGORY_NAMES } from './categories';
import { callGemini } from './gemini';

// Limita il testo inviato al modello per contenere i token (Flash gestisce
// contesti enormi, ma così restiamo entro le quote del tier gratuito).
const MAX_CHARS = 24000;

interface GeminiItem {
  categoria: string;
  percentuale: number;
}

/**
 * Chiede a Gemini di assegnare le percentuali di categoria al testo.
 * @returns Mappa { categoria: frazione 0..1 } normalizzata (somma = 1), con
 *          solo le categorie pertinenti. Mappa vuota se nessuna è pertinente.
 */
export async function categorizeText(text: string): Promise<Record<string, number>> {
  const snippet = text.slice(0, MAX_CHARS);

  const prompt =
    'You are a classifier of academic/technical documents. Analyze the text ' +
    'and assign a relevance percentage (0-100) ONLY to the categories actually ' +
    'covered by the document. Completely omit non-relevant categories (they count ' +
    'as 0). The percentages should sum to about 100. If the document is MAINLY about ' +
    'one topic, give that category a clearly dominant percentage over the others ' +
    '(be decisive, avoid flat distributions when there is a clear theme). Still, ' +
    'list ALL the relevant categories the document touches (usually 3-8 when ' +
    'applicable), not only the dominant one. Use exclusively the provided category names.\n\n' +
    `AVAILABLE CATEGORIES:\n${CATEGORY_NAMES.join('\n')}\n\n` +
    `DOCUMENT TEXT:\n${snippet}`;

  const body = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      // NB: niente `enum` qui. Gemini rifiuta (400) enum molto grandi (>~la
      // nostra lista di 170+ categorie). Imponiamo solo la struttura; i nomi di
      // categoria validi sono indicati nel prompt e validati in normalize().
      responseSchema: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            categoria: { type: 'STRING' },
            percentuale: { type: 'NUMBER' },
          },
          required: ['categoria', 'percentuale'],
        },
      },
    },
  };

  // callGemini gestisce chiave API, URL ed eventuali rate limit (attende e ritenta).
  const raw = await callGemini(body);

  let items: GeminiItem[];
  try {
    items = JSON.parse(raw);
  } catch {
    throw new Error('Could not parse Gemini JSON response.');
  }

  return normalize(items);
}

/** Filtra categorie valide/positive e normalizza i pesi a somma 1. */
function normalize(items: GeminiItem[]): Record<string, number> {
  const valid = new Set(CATEGORY_NAMES);
  const filtered = (items || []).filter(
    (it) => it && valid.has(it.categoria) && typeof it.percentuale === 'number' && it.percentuale > 0
  );

  const total = filtered.reduce((s, it) => s + it.percentuale, 0);
  if (total === 0) return {};

  const out: Record<string, number> = {};
  for (const it of filtered) {
    // Somma in caso di duplicati della stessa categoria.
    out[it.categoria] = (out[it.categoria] ?? 0) + it.percentuale / total;
  }
  return out;
}
