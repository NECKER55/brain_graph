// src/services/lang.ts
// Rilevazione "leggera" della lingua di un testo PDF, senza dipendenze né
// chiamate AI: conta le parole funzionali (stopword) tipiche dell'inglese e di
// altre lingue romanze (es. italiano). Serve solo a decidere se un PDF è il
// PRIMARIO in inglese o un SECONDARIO in altra lingua.

const EN_STOPWORDS = new Set([
  'the', 'and', 'of', 'to', 'in', 'is', 'that', 'for', 'with', 'as', 'are',
  'be', 'this', 'on', 'by', 'an', 'it', 'or', 'from', 'we', 'can', 'which',
  'these', 'has', 'have', 'was', 'were', 'will', 'not', 'at', 'but',
]);

const NON_EN_STOPWORDS = new Set([
  // Italiano / lingue romanze comuni.
  'di', 'che', 'il', 'la', 'le', 'lo', 'gli', 'un', 'una', 'per', 'con', 'non',
  'sono', 'come', 'più', 'anche', 'questo', 'questa', 'nel', 'nella', 'dei',
  'delle', 'degli', 'alla', 'allo', 'è', 'ed', 'se', 'ma', 'si', 'da', 'su',
  'el', 'los', 'las', 'y', 'de', 'que', 'en', 'es', 'por', 'con', 'una',
  'le', 'les', 'des', 'du', 'et', 'à', 'un', 'pour', 'dans', 'der', 'die',
  'das', 'und', 'ist', 'nicht',
]);

/**
 * Decide se il testo è verosimilmente in inglese.
 * @returns 'en' se l'inglese prevale, altrimenti 'other'. 'other' anche quando
 *          il testo è troppo corto per decidere (default conservativo: non-EN).
 */
export function detectPrimaryLang(text: string): 'en' | 'other' {
  const words = (text || '')
    .toLowerCase()
    .replace(/[^a-zàèéìòùáíóúâêîôûäëïöüç\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length < 20) return 'other';

  let en = 0;
  let nonEn = 0;
  for (const w of words) {
    if (EN_STOPWORDS.has(w)) en++;
    else if (NON_EN_STOPWORDS.has(w)) nonEn++;
  }
  // Inglese solo se chiaramente dominante (evita falsi positivi su testi misti).
  return en > nonEn * 1.2 && en >= 5 ? 'en' : 'other';
}
