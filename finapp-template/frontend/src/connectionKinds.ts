// src/connectionKinds.ts — tipi di relazione tra due documenti.
// Il COLORE di una connessione dipende dal TIPO di relazione (non dal testo del
// concetto): un insieme piccolo e stabile di categorie, ognuna con un colore e un
// significato fissi → la legenda spiega la regola, non una mappa colore→concetto
// che cambierebbe coi dati.
// Colori molto accesi/saturi e ben separati per tonalità, così si distinguono a
// colpo d'occhio (e dal bianco del "fascio" multiplo).
// Vive in un modulo a parte perché serve sia alla scena 3D (Graph3D, caricata in
// lazy) sia ai pannelli della dashboard: importarlo da App non tira dentro Three.js.

export interface ConnectionKindInfo {
  key: string;
  label: string;
  color: string;
  desc: string;
}

export const CONNECTION_KINDS: ConnectionKindInfo[] = [
  { key: 'same_concept', label: 'Same concept', color: '#00ff6a', desc: 'Both notes cover the same specific concept' },
  { key: 'applies', label: 'Applies / uses', color: '#2b6bff', desc: 'One note applies a concept the other develops in depth' },
  { key: 'builds_on', label: 'Builds on', color: '#c43bff', desc: 'One extends, generalizes or is a prerequisite for the other' },
  { key: 'contrast', label: 'Contrast', color: '#ff7a00', desc: 'Different or competing approaches to the same problem' },
];

const KIND_COLOR = new Map(CONNECTION_KINDS.map((k) => [k.key, k.color]));
const KIND_LABEL = new Map(CONNECTION_KINDS.map((k) => [k.key, k.label]));
export const KIND_FALLBACK = '#9aa0c4';

export function colorByKind(kind: string | undefined): string {
  return (kind && KIND_COLOR.get(kind)) || KIND_FALLBACK;
}

export function labelByKind(kind: string | undefined): string {
  return (kind && KIND_LABEL.get(kind)) || 'Related';
}
