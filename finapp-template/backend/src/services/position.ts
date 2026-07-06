// src/services/position.ts
import { getCategoryPosition } from './categories';

export interface Point {
  x: number;
  y: number;
}

/**
 * Calcola la posizione di un documento nel grafo.
 *
 * Parte dalla media pesata delle posizioni delle categorie, poi applica un
 * "bias verso la macro-area dominante": se un documento ha un campo chiaramente
 * principale (es. 40% contro 30%), viene avvicinato a quella macro-area così che
 * si capisca a quale categoria principale appartiene. Se invece mescola in modo
 * equilibrato più aree, resta verso il centro.
 *
 * @param categorie Mappa { categoria: peso } (pesi non necessariamente normalizzati).
 * @returns Coordinate { x, y }, oppure null se non ci sono categorie valide.
 */
export function computePosition(categorie: Record<string, number>): Point | null {
  let sumW = 0;
  let ax = 0;
  let ay = 0;

  // Pesi aggregati per continente (macro-area) e contributi per il baricentro
  // della sola area dominante.
  const contW = new Map<string, number>();
  const contPos = new Map<string, { x: number; y: number; w: number }>();

  for (const [name, weight] of Object.entries(categorie)) {
    if (!weight || weight <= 0) continue;
    const pos = getCategoryPosition(name);
    if (!pos) continue;
    ax += pos.x * weight;
    ay += pos.y * weight;
    sumW += weight;
    contW.set(pos.continent, (contW.get(pos.continent) ?? 0) + weight);
    const cp = contPos.get(pos.continent) ?? { x: 0, y: 0, w: 0 };
    cp.x += pos.x * weight;
    cp.y += pos.y * weight;
    cp.w += weight;
    contPos.set(pos.continent, cp);
  }

  if (sumW === 0) return null;
  const avg = { x: ax / sumW, y: ay / sumW };

  // Macro-area dominante e distacco dalla seconda.
  let domCont = '';
  let domW = -1;
  let secondW = 0;
  let total = 0;
  for (const [c, w] of contW) {
    total += w;
    if (w > domW) {
      secondW = domW > 0 ? domW : secondW;
      domW = w;
      domCont = c;
    } else if (w > secondW) {
      secondW = w;
    }
  }

  const topShare = domW / total;
  const secondShare = secondW > 0 ? secondW / total : 0;

  // Bias proporzionale a quanto la macro-area principale stacca le altre.
  // Mix equilibrato (gap ~0) → 0 (resta al centro); leader netto → fino a 0.85.
  const bias = clamp((topShare - secondShare) / 0.25, 0, 0.85);

  // Ancora = baricentro delle SOLE categorie della macro-area dominante
  // (mantiene la posizione angolare corretta dentro l'area).
  const cp = contPos.get(domCont);
  const anchor = cp && cp.w > 0 ? { x: cp.x / cp.w, y: cp.y / cp.w } : avg;

  return {
    x: avg.x * (1 - bias) + anchor.x * bias,
    y: avg.y * (1 - bias) + anchor.y * bias,
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export interface Point3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Versione 3D di computePosition: media pesata delle posizioni delle categorie
 * sulla sfera (x3,y3,z3) con lo stesso bias verso la macro-area dominante. Il
 * risultato cade DENTRO la sfera (i punti delle categorie stanno sulla
 * superficie), tanto più vicino alla parete quanto più il documento è
 * monotematico.
 */
export function computePosition3D(categorie: Record<string, number>): Point3 | null {
  let sumW = 0;
  let ax = 0;
  let ay = 0;
  let az = 0;
  const contW = new Map<string, number>();
  const contPos = new Map<string, { x: number; y: number; z: number; w: number }>();

  for (const [name, weight] of Object.entries(categorie)) {
    if (!weight || weight <= 0) continue;
    const pos = getCategoryPosition(name);
    if (!pos) continue;
    ax += pos.x3 * weight;
    ay += pos.y3 * weight;
    az += pos.z3 * weight;
    sumW += weight;
    contW.set(pos.continent, (contW.get(pos.continent) ?? 0) + weight);
    const cp = contPos.get(pos.continent) ?? { x: 0, y: 0, z: 0, w: 0 };
    cp.x += pos.x3 * weight;
    cp.y += pos.y3 * weight;
    cp.z += pos.z3 * weight;
    cp.w += weight;
    contPos.set(pos.continent, cp);
  }

  if (sumW === 0) return null;
  const avg = { x: ax / sumW, y: ay / sumW, z: az / sumW };

  let domCont = '';
  let domW = -1;
  let secondW = 0;
  let total = 0;
  for (const [c, w] of contW) {
    total += w;
    if (w > domW) { secondW = domW > 0 ? domW : secondW; domW = w; domCont = c; }
    else if (w > secondW) { secondW = w; }
  }
  const topShare = domW / total;
  const secondShare = secondW > 0 ? secondW / total : 0;
  const bias = clamp((topShare - secondShare) / 0.25, 0, 0.85);

  const cp = contPos.get(domCont);
  const anchor = cp && cp.w > 0 ? { x: cp.x / cp.w, y: cp.y / cp.w, z: cp.z / cp.w } : avg;

  return {
    x: avg.x * (1 - bias) + anchor.x * bias,
    y: avg.y * (1 - bias) + anchor.y * bias,
    z: avg.z * (1 - bias) + anchor.z * bias,
  };
}
