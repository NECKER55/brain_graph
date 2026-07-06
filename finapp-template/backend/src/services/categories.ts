// src/services/categories.ts
// Sorgente unica delle categorie: il file fields.md. Da esso ricaviamo
// l'elenco delle categorie (raggruppate per "continente") e assegniamo a
// ciascuna una posizione fissa su un cerchio ("poli gravitazionali").
//
// L'ordine dei continenti sul cerchio è scelto in modo che categorie simili
// siano vicine e categorie diverse opposte. In particolare Matematica e
// Filosofia risultano ~diametralmente opposte, mentre Matematica e Statistica
// (stesso continente) sono adiacenti.
import fs from 'fs';
import path from 'path';

export interface CategoryPosition {
  name: string;
  continent: string;
  // Posizione 2D sul cerchio (vista 2D).
  x: number;
  y: number;
  // Posizione 3D sulla sfera unitaria (vista 3D).
  x3: number;
  y3: number;
  z3: number;
}

interface Continent {
  title: string;
  categories: string[];
}

/** Trova e legge fields.md provando i percorsi di dev, test e build. */
function readFieldsFile(): string {
  const candidates = [
    path.resolve(__dirname, '../fields.md'), // dev/test: src/fields.md
    path.resolve(__dirname, '../../src/fields.md'), // build: dist/services → src
    path.resolve(process.cwd(), 'src/fields.md'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8');
  }
  throw new Error('fields.md non trovato nei percorsi attesi.');
}

/** Parsa fields.md in continenti con le rispettive categorie. */
function parseContinents(md: string): Continent[] {
  const continents: Continent[] = [];
  let current: Continent | null = null;

  for (const raw of md.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('## ')) {
      // Rimuove il prefisso "CONTINENT[E] [#]n:" (IT/EN) e le note tra parentesi.
      const title = line
        .replace(/^##\s*/, '')
        .replace(/^CONTINENT[EI]?\s*#?\s*\d+\s*:\s*/i, '')
        .replace(/\s*\(.*\)\s*$/, '')
        .trim();
      current = { title, categories: [] };
      continents.push(current);
    } else if (line.startsWith('- ') && current) {
      current.categories.push(line.replace(/^-\s*/, '').trim());
    }
  }
  return continents;
}

const RADIUS = 10;
// Frazione dello spicchio di ogni continente usata per distribuire le
// sotto-categorie (lascia un piccolo gap tra continenti adiacenti).
const ARC_FILL = 0.75;

// ─── 3D: distribuzione sulla sfera ────────────────────────────
// I continenti sono punti ben distribuiti sulla sfera (Fibonacci sphere); le
// loro sotto-categorie sono raggruppate "a macchia d'olio" in una calotta
// attorno alla direzione del continente.
interface Vec3 { x: number; y: number; z: number; }
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
// Ampiezza angolare della macchia di un continente. Le sotto-categorie restano
// raggruppate attorno al centro del continente (macchia d'olio) ma con un po' di
// respiro tra loro; i centri dei continenti sono distribuiti su tutta la sfera,
// quindi molto distanti tra loro.
const CAP_RADIUS = 0.5;

function norm(v: Vec3): Vec3 {
  const l = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}
function cross(a: Vec3, b: Vec3): Vec3 {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}
function fibDir(i: number, n: number): Vec3 {
  const y = n <= 1 ? 0 : 1 - (i / (n - 1)) * 2;
  const r = Math.sqrt(Math.max(0, 1 - y * y));
  const th = i * GOLDEN;
  return { x: Math.cos(th) * r, y, z: Math.sin(th) * r };
}

// I continenti sono disposti attorno al cerchio (2D) e sulla sfera (3D)
// nell'ordine in cui compaiono in fields.md.
function buildPositions(): CategoryPosition[] {
  const continents = parseContinents(readFieldsFile());
  const nCont = continents.length;
  const slotAngle = (2 * Math.PI) / nCont;
  const positions: CategoryPosition[] = [];

  continents.forEach((cont, slot) => {
    const base = slot * slotAngle;
    const m = cont.categories.length;
    const arc = slotAngle * ARC_FILL;

    // Base 3D del continente + tangenti per la calotta.
    const dir = fibDir(slot, nCont);
    let t1 = cross(dir, Math.abs(dir.y) > 0.95 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 });
    t1 = norm(t1);
    const t2 = norm(cross(dir, t1));

    cont.categories.forEach((name, j) => {
      // 2D: distribuisce nell'arco del continente.
      const offset = m > 1 ? (j / (m - 1) - 0.5) * arc : 0;
      const angle = base + offset;

      // 3D: riempie in modo uniforme la calotta attorno a `dir` (macchia d'olio).
      const t = (j + 0.5) / m;
      const phi = Math.acos(1 - t * (1 - Math.cos(CAP_RADIUS)));
      const theta = j * GOLDEN;
      const p = norm({
        x: dir.x * Math.cos(phi) + (t1.x * Math.cos(theta) + t2.x * Math.sin(theta)) * Math.sin(phi),
        y: dir.y * Math.cos(phi) + (t1.y * Math.cos(theta) + t2.y * Math.sin(theta)) * Math.sin(phi),
        z: dir.z * Math.cos(phi) + (t1.z * Math.cos(theta) + t2.z * Math.sin(theta)) * Math.sin(phi),
      });

      positions.push({
        name,
        continent: cont.title,
        x: RADIUS * Math.cos(angle),
        y: RADIUS * Math.sin(angle),
        x3: p.x,
        y3: p.y,
        z3: p.z,
      });
    });
  });

  return positions;
}

// Calcolato una sola volta all'avvio.
export const CATEGORY_POSITIONS: CategoryPosition[] = buildPositions();

export const CATEGORY_NAMES: string[] = CATEGORY_POSITIONS.map((c) => c.name);

const POSITION_BY_NAME = new Map(CATEGORY_POSITIONS.map((c) => [c.name, c]));

export function getCategoryPosition(name: string): CategoryPosition | undefined {
  return POSITION_BY_NAME.get(name);
}
