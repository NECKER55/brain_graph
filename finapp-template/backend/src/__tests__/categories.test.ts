// src/__tests__/categories.test.ts
import { CATEGORY_POSITIONS, CATEGORY_NAMES, getCategoryPosition } from '../services/categories';
import { computePosition } from '../services/position';

function dist(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

const continents = [...new Set(CATEGORY_POSITIONS.map((c) => c.continent))];
const firstCont = continents[0];
const oppositeCont = continents[Math.floor(continents.length / 2)];

describe('Posizioni delle categorie (poli gravitazionali)', () => {
  it('carica tutte le categorie da fields.md (172)', () => {
    expect(CATEGORY_NAMES.length).toBe(172);
    expect(continents.length).toBe(20);
  });

  it('ogni categoria ha una posizione valida', () => {
    for (const name of CATEGORY_NAMES) {
      expect(getCategoryPosition(name)).toBeDefined();
    }
  });

  it('categorie dello stesso continente sono più vicine di continenti opposti', () => {
    const inFirst = CATEGORY_POSITIONS.filter((c) => c.continent === firstCont);
    const inOpp = CATEGORY_POSITIONS.filter((c) => c.continent === oppositeCont);
    const intra = dist(inFirst[0], inFirst[inFirst.length - 1]);
    const inter = dist(inFirst[0], inOpp[0]);
    expect(intra).toBeLessThan(inter);
  });

  it('un documento che mescola continenti opposti tende verso il centro', () => {
    const a = CATEGORY_POSITIONS.find((c) => c.continent === firstCont)!;
    const b = CATEGORY_POSITIONS.find((c) => c.continent === oppositeCont)!;
    const pos = computePosition({ [a.name]: 0.5, [b.name]: 0.5 })!;
    expect(Math.hypot(pos.x, pos.y)).toBeLessThan(3);
  });
});
