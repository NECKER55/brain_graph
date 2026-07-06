// src/services/gemini.ts
// Client condiviso per le chiamate a Google Gemini (categorizzazione PDF e
// individuazione delle connessioni). Centralizza chiave API, costruzione URL,
// estrazione del testo e — soprattutto — un retry con attesa: se si raggiunge il
// rate limit (429) o si verifica un errore transitorio (5xx / rete), NON si
// rompe né si aborta, ma si aspetta e si riprova (backoff esponenziale,
// rispettando l'eventuale retryDelay suggerito da Gemini).

// Stati HTTP per cui ha senso ritentare (rate limit + errori temporanei).
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
const MAX_RETRIES = 6;          // tentativi aggiuntivi oltre al primo
const BASE_DELAY_MS = 2000;     // base del backoff esponenziale
const MAX_DELAY_MS = 60000;     // tetto per singola attesa

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Esegue una generateContent su Gemini con retry automatico.
 * @param body Corpo della richiesta (contents + generationConfig).
 * @returns Il testo della prima candidate (tipicamente JSON da fare il parse).
 * @throws Se la chiave manca, se l'errore non è ritentabile (es. 400) o se i
 *         tentativi si esauriscono.
 */
export async function callGemini(body: object, modelOverride?: string): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY missing in .env. Get a free one at https://aistudio.google.com/apikey'
    );
  }

  const model = modelOverride || process.env.GEMINI_MODEL || 'gemini-2.0-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

  const t0 = Date.now();
  console.log(`[gemini] call → model=${model}`);

  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    let res: Awaited<ReturnType<typeof fetch>>;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch (err) {
      // Errore di rete: ritenta con backoff finché restano tentativi.
      lastError = err instanceof Error ? err : new Error('Network error calling Gemini.');
      if (attempt === MAX_RETRIES) break;
      const delay = backoffDelay(attempt);
      console.warn(`[gemini] network error, retrying in ${Math.round(delay / 1000)}s (attempt ${attempt + 1}/${MAX_RETRIES}): ${lastError.message}`);
      await sleep(delay);
      continue;
    }

    if (res.ok) {
      const data = (await res.json()) as any;
      // Con i modelli "thinking" la risposta può contenere più parti (pensiero +
      // testo): prendiamo la prima parte che ha davvero del testo.
      const parts = data?.candidates?.[0]?.content?.parts;
      const raw = Array.isArray(parts) ? parts.map((p: any) => p?.text).find((t: any) => typeof t === 'string' && t.length) : undefined;
      const finishReason = data?.candidates?.[0]?.finishReason;
      if (!raw) {
        console.error(`[gemini] empty response (finishReason=${finishReason}) after ${Date.now() - t0}ms`, JSON.stringify(data?.promptFeedback ?? {}).slice(0, 200));
        throw new Error(`Empty response from Gemini (finishReason=${finishReason ?? 'unknown'}).`);
      }
      console.log(`[gemini] ok ← model=${model} in ${Date.now() - t0}ms (attempt ${attempt + 1}, ${raw.length} chars)`);
      return raw;
    }

    const detail = await res.text().catch(() => '');

    if (RETRYABLE_STATUS.has(res.status) && attempt < MAX_RETRIES) {
      // Preferisci l'attesa suggerita da Gemini (retryDelay nel body o header
      // Retry-After); altrimenti backoff esponenziale con jitter.
      const suggested = parseRetryDelayMs(detail) ?? retryAfterMs(res);
      const delay = Math.min(MAX_DELAY_MS, suggested ?? backoffDelay(attempt));
      console.warn(`[gemini] HTTP ${res.status} (rate limit / transient): waiting ${Math.round(delay / 1000)}s then retrying (attempt ${attempt + 1}/${MAX_RETRIES})`);
      lastError = new Error(`Gemini API error ${res.status}: ${detail.slice(0, 300)}`);
      await sleep(delay);
      continue;
    }

    // Errore non ritentabile (es. 400 prompt/schema) → fallisci subito.
    throw new Error(`Gemini API error ${res.status}: ${detail.slice(0, 300)}`);
  }

  throw lastError ?? new Error('Gemini API: retries exhausted.');
}

/** Backoff esponenziale (con jitter) per il tentativo n. */
function backoffDelay(attempt: number): number {
  const exp = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** attempt);
  return exp + Math.floor(Math.random() * 1000);
}

/** Estrae il retryDelay (es. "27s") dai details di un errore 429 di Gemini. */
function parseRetryDelayMs(bodyText: string): number | null {
  try {
    const j = JSON.parse(bodyText);
    const details = j?.error?.details;
    if (Array.isArray(details)) {
      for (const d of details) {
        if (typeof d?.retryDelay === 'string') {
          const m = /([\d.]+)s/.exec(d.retryDelay);
          if (m) return Math.ceil(parseFloat(m[1]) * 1000);
        }
      }
    }
  } catch {
    /* corpo non-JSON: ignora */
  }
  return null;
}

/** Header Retry-After (secondi) → millisecondi, se presente e valido. */
function retryAfterMs(res: Awaited<ReturnType<typeof fetch>>): number | null {
  const h = res.headers.get('retry-after');
  if (!h) return null;
  const secs = parseInt(h, 10);
  return Number.isFinite(secs) ? secs * 1000 : null;
}
