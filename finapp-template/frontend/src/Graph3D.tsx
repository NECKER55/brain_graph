// src/Graph3D.tsx — 3D view of the knowledge sphere.
// Huge sphere: macro-categories (continents) are spread far apart, each with its
// sub-categories tightly clustered around it. Documents float inside.
// Controls: WASD to move, hold the MIDDLE mouse button and drag to look around.
// The mouse cursor stays visible — hover documents / categories / connections to
// see details, click a document to open it.
import { Component, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Text, Billboard, Stars, Line, useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { pdfStreamUrl, videoStreamUrl, type CategoryPosition, type Connection, type GraphData, type GraphNode } from './api';
import { CONNECTION_KINDS, colorByKind } from './connectionKinds';

const R = 9000; // sphere radius (raddoppiato: sfera e distanze fra i nodi ×2).
// I pallini (PDF_DOT/CAT_DOT) restano in unità assolute, così i nodi risultano il
// doppio più distanziati senza rimpicciolire. Le posizioni sono normalizzate (sfera
// unitaria) e scalate qui per R: i nuovi PDF si collocano da soli col nuovo R.
// Velocità di base FISSA (unità/sec, NON proporzionale al raggio): così una
// sfera più grande richiede davvero più tempo da attraversare → ci si sente
// piccoli. SHIFT accelera; la rotellina regola un moltiplicatore di velocità.
const BASE_SPEED = 240;
const SPRINT = 4;
const SPEED_MIN = 0.25;
const SPEED_MAX = 16;
const CAT_DOT = 16; // raggio dei pallini delle sotto-categorie (opachi, sobri)
const PDF_DOT = 58; // raggio dei pallini dei PDF (×2: più grandi e luminosi)
const PDF_COLOR = new THREE.Color('#2b7bff'); // PDF dots are blue
const DOC_FONT = PDF_DOT * 0.47; // etichetta titolo PDF, legata al pallino (non a R)
// così resta proporzionata al nodo anche con la sfera raddoppiata.
// BASE_URL così il path funziona sia all'root del sito (app principale) sia sotto una
// sottocartella (viewer statico deployato in /grafo/): niente 404 sul modello.
const PDF_MODEL_URL = `${import.meta.env.BASE_URL}models/decoration-sfera/source/untitled.glb`; // modello 3D Sketchfab usato al posto del pallino azzurro

// Sfera "classica" di fallback: identica all'aspetto storico dei nodi PDF.
// Usata mentre il modello carica o se il file .glb non è disponibile.
function NodeSphere({ hi }: { hi: boolean }) {
  return (
    <mesh>
      <sphereGeometry args={[PDF_DOT, 18, 18]} />
      <meshStandardMaterial color={hi ? '#ffffff' : PDF_COLOR} emissive={PDF_COLOR} emissiveIntensity={hi ? 2.2 : 0.9} toneMapped={false} />
    </mesh>
  );
}

// Modello 3D (Sketchfab "sfera") al posto del pallino azzurro del PDF.
// Viene normalizzato a un diametro pari a 2·PDF_DOT, ricentrato sull'origine
// del nodo e clonato per ogni documento (la geometria resta condivisa in cache).
function PdfModel() {
  const { scene } = useGLTF(PDF_MODEL_URL);
  const model = useMemo(() => {
    const clone = scene.clone(true);
    // clone.scene condivide i materiali tra le istanze: li duplichiamo così
    // ogni nodo può variare la propria opacità senza toccare gli altri.
    clone.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.material = Array.isArray(m.material) ? m.material.map((x) => x.clone()) : m.material.clone();
      }
    });
    const box = new THREE.Box3().setFromObject(clone);
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    const s = (PDF_DOT * 2) / maxDim;
    clone.scale.setScalar(s);
    const center = box.getCenter(new THREE.Vector3()).multiplyScalar(s);
    clone.position.sub(center);
    return clone;
  }, [scene]);
  return <primitive object={model} />;
}

// Se il file .glb manca (o fallisce il caricamento) si ricade sulla sfera classica
// invece di far crashare l'intera scena 3D.
class ModelErrorBoundary extends Component<{ fallback: React.ReactNode; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

// Nodo PDF: incapsula scala e opacità ANIMATE (servono useFrame, quindi dev'essere
// un figlio del Canvas). `active` → ingrandito (hover o connessione in focus);
// `dimmed` → spinto in secondo piano (connessione in focus ma nodo non coinvolto).
function PdfNode({ d, active, dimmed, onHover, onUnhover, onMove, onClick }: {
  d: { node: GraphNode; pos: THREE.Vector3 };
  active: boolean;
  dimmed: boolean;
  onHover: (e: { nativeEvent: PointerEvent }) => void;
  onUnhover: () => void;
  onMove: (e: { nativeEvent: PointerEvent }) => void;
  onClick: () => void;
}) {
  const scaleRef = useRef<THREE.Group>(null);
  const visualRef = useRef<THREE.Group>(null);
  const opRef = useRef(1);

  useFrame((_, dt) => {
    const g = scaleRef.current;
    if (g) {
      const target = active ? 1.45 : 1;
      const s = THREE.MathUtils.damp(g.scale.x, target, 10, dt);
      g.scale.setScalar(s);
    }
    const v = visualRef.current;
    if (v) {
      const targetOp = dimmed ? 0.16 : 1;
      opRef.current = THREE.MathUtils.damp(opRef.current, targetOp, 8, dt);
      const op = opRef.current;
      const transparent = op < 0.995;
      v.traverse((o) => {
        const mat = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (!mat) return;
        const apply = (x: THREE.Material) => { x.transparent = transparent; x.opacity = op; x.depthWrite = !transparent; };
        if (Array.isArray(mat)) mat.forEach(apply); else apply(mat);
      });
    }
  });

  return (
    <group position={d.pos}>
      <group
        ref={scaleRef}
        onPointerOver={(e) => { e.stopPropagation(); onHover(e); }}
        onPointerMove={(e) => { e.stopPropagation(); onMove(e); }}
        onPointerOut={() => onUnhover()}
        onClick={(e) => { e.stopPropagation(); onClick(); }}
      >
        <group ref={visualRef}>
          <ModelErrorBoundary fallback={<NodeSphere hi={active} />}>
            <Suspense fallback={<NodeSphere hi={active} />}>
              <PdfModel />
            </Suspense>
          </ModelErrorBoundary>
        </group>
        {/* Etichetta DENTRO il gruppo che scala: cresce e si sposta insieme al
            modello come un unico oggetto. Posizionata sopra la cima del modello
            (raggio ≈ PDF_DOT) così non resta inglobata. */}
        <Billboard position={[0, PDF_DOT * 1.3, 0]}>
          <Text fontSize={DOC_FONT} maxWidth={DOC_FONT * 14} anchorX="center" anchorY="bottom" color="#eef" outlineWidth={DOC_FONT * 0.05} outlineColor="#000">
            {d.node.titolo}
          </Text>
        </Billboard>
      </group>
      {d.node.url_video && <VideoBillboard id={d.node.id} url={videoStreamUrl(d.node.id)} width={PDF_DOT * 9} nodePos={d.pos} />}
    </group>
  );
}

// ─── Video LOD (level of detail) ──────────────────────────────
// Riprodurre tutti i video insieme fa laggare e il browser ne "droppa" alcuni
// (limite di decoder hardware). Strategia:
// • Il numero di video VERI è un budget ADATTIVO all'FPS (vedi VideoRealController):
//   tra MIN_REAL_VIDEOS e MAX_REAL_VIDEOS. Se la scena rallenta si riduce e si
//   tengono solo i più vicini DAVANTI alla camera; il nodo selezionato è sempre vero.
// • Tutti gli altri mostrano alcuni fotogrammi catturati una volta sola che si
//   alternano (illusione di movimento, nessun decoder). Così si vede SEMPRE
//   qualcosa e non si superano mai i decoder disponibili.
const VIDEO_REAL_DIST = R * 0.88;   // distanza entro cui un video è candidabile a "vero" (×4)
const MAX_REAL_VIDEOS = 8;          // decoder video simultanei al massimo (evita i drop del browser)
const MIN_REAL_VIDEOS = 2;          // minimo quando la scena rallenta (più il selezionato)
const THUMB_COUNT = 6;              // quanti fotogrammi catturare per l'anteprima
const THUMB_WIDTH = 64;             // risoluzione bassissima dei fotogrammi
const THUMB_INTERVAL = 0.2;         // secondi tra un fotogramma e l'altro
const MAX_THUMB_CONCURRENCY = 2;    // catture di anteprime in parallelo al massimo
// Soglie FPS per il budget adattivo dei video: sotto FPS_SLOW si riduce il numero
// di decoder attivi (uno alla volta), sopra FPS_OK lo si lascia risalire.
const FPS_SLOW = 38;
const FPS_OK = 52;
// Quando il budget è ridotto, si SCARTANO i video dietro la camera: coseno minimo
// tra la direzione camera→nodo e lo sguardo (≈ entro ~78° dal centro).
const FRONT_DOT_MIN = 0.2;
// La scelta dei video veri usa SEMPRE una "distanza efficace" che penalizza ciò
// che è di lato/dietro, così quello che si sta guardando ha la priorità anche a
// budget pieno. facing∈[-1,1]: davanti→penalità 0, dietro→penalità massima.
const FACING_PENALTY = 2.0;
// Piccolo bonus ai video già attivi: riduce il churn dei decoder (un candidato
// nettamente migliore lo soppianta comunque).
const STICKY_FACTOR = 0.8;
// Registro distanze (id documento → distanza dalla camera), posizioni dei nodi
// video, e insieme dei video scelti come "veri" dal controller.
const videoDist = new Map<string, number>();
const videoPos = new Map<string, THREE.Vector3>();
const realVideos = new Set<string>();
// Re-clustering delle sotto-categorie: ogni continente è disposto su una sfera
// di Fibonacci (vicini ~0.79 rad). Con una calotta troppo larga le calotte di
// continenti adiacenti si sovrappongono e non si distingue più a quale gruppo
// appartiene una sotto-categoria. Con FRONT_CAP ~0.30 ogni gruppo resta ben
// compatto e distinto (diametro ~0.60 < 0.79), ma con sotto-categorie comunque
// ben spaziate tra loro (sunflower area-uniforme dentro la calotta).
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const FRONT_CAP = 0.3; // raggio angolare (rad) del gruppo di ogni continente

// Ridistribuisce le sotto-categorie in una calotta compatta attorno al centro
// del loro continente. Restituisce una mappa nome → direzione unitaria.
function clusterPositions(categories: CategoryPosition[]): Map<string, THREE.Vector3> {
  const byCont = new Map<string, CategoryPosition[]>();
  for (const c of categories) {
    const arr = byCont.get(c.continent) ?? [];
    arr.push(c);
    byCont.set(c.continent, arr);
  }
  const out = new Map<string, THREE.Vector3>();
  for (const members of byCont.values()) {
    const center = new THREE.Vector3();
    for (const m of members) center.add(new THREE.Vector3(m.x3, m.y3, m.z3));
    if (center.lengthSq() < 1e-9) center.set(0, 1, 0);
    center.normalize();
    const up = Math.abs(center.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const t1 = new THREE.Vector3().crossVectors(center, up).normalize();
    const t2 = new THREE.Vector3().crossVectors(center, t1).normalize();
    const m = members.length;
    members.forEach((cat, j) => {
      const t = m > 1 ? (j + 0.5) / m : 0;
      const phi = Math.acos(1 - t * (1 - Math.cos(FRONT_CAP)));
      const theta = j * GOLDEN;
      const p = center.clone().multiplyScalar(Math.cos(phi))
        .addScaledVector(t1, Math.cos(theta) * Math.sin(phi))
        .addScaledVector(t2, Math.sin(theta) * Math.sin(phi))
        .normalize();
      out.set(cat.name, p);
    });
  }
  return out;
}

// Posizione 3D di un documento: media pesata delle posizioni delle sue
// categorie con bias verso la macro-area dominante (più monotematico → più
// vicino al suo gruppo). Coerente con il re-clustering dei pallini.
function docPosition(
  categorie: Record<string, number> | null,
  catPos: Map<string, THREE.Vector3>,
  contOf: Map<string, string>,
): THREE.Vector3 | null {
  if (!categorie) return null;
  let sumW = 0;
  const avg = new THREE.Vector3();
  const contW = new Map<string, number>();
  const contPos = new Map<string, { v: THREE.Vector3; w: number }>();
  for (const [name, w] of Object.entries(categorie)) {
    if (!w || w <= 0) continue;
    const p = catPos.get(name);
    if (!p) continue;
    avg.addScaledVector(p, w);
    sumW += w;
    const cont = contOf.get(name) ?? '';
    contW.set(cont, (contW.get(cont) ?? 0) + w);
    const cp = contPos.get(cont) ?? { v: new THREE.Vector3(), w: 0 };
    cp.v.addScaledVector(p, w);
    cp.w += w;
    contPos.set(cont, cp);
  }
  if (sumW === 0) return null;
  avg.multiplyScalar(1 / sumW);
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
  const bias = Math.max(0, Math.min(0.85, (topShare - secondShare) / 0.25));
  const cp = contPos.get(domCont);
  const anchor = cp && cp.w > 0 ? cp.v.clone().multiplyScalar(1 / cp.w) : avg.clone();
  return avg.multiplyScalar(1 - bias).addScaledVector(anchor, bias);
}

interface Props {
  data: GraphData;
  categories: CategoryPosition[];
  connections?: Connection[];
  // Mostra/nasconde le connessioni doc↔doc. Quando passa a true, appaiono con
  // un'animazione "a ponte" una alla volta; a false si ritirano. Default true (viewer).
  showConnections?: boolean;
  // Callback del pulsante toggle (mostrato nel pannello in-scena, come la legenda).
  onToggleConnections?: () => void;
  // Imposta esplicitamente la visibilità delle connessioni (usata dal tour, che
  // le accende nel momento in cui le spiega e le rispegne al restart).
  onSetConnections?: (v: boolean) => void;
  // ─── Anteprima delle connessioni proposte dall'AI ───────────
  // Legami NON ancora salvati: si disegnano tratteggiati e pulsanti accanto a
  // quelli reali, così si vede subito dove atterrerebbero prima di accettarli.
  previewConnections?: Connection[];
  // Id dei candidati attualmente accettati (gli altri restano visibili, spenti).
  previewAccepted?: ReadonlySet<string>;
  // Click su un candidato nel grafo → lo accetta/scarta.
  onTogglePreview?: (id: string) => void;
  // Candidato evidenziato dalla lista (hover su una riga del pannello).
  previewFocusId?: string | null;
  onSelect: (node: GraphNode) => void;
  selectedId?: string | null;
  // Apre il PDF di un documento evidenziando la frase della connessione.
  onOpenPdf?: (url: string, titolo: string, highlight: string) => void;
}

interface Tip { x: number; y: number; title: string; lines: string[] }

// Connessione doc↔doc risolta con le posizioni 3D dei due nodi e i metadati.
// arcIndex/arcCount servono ad "aprire a ventaglio" più archi tra la stessa
// coppia di documenti (più concetti condivisi), così non si sovrappongono.
interface DocEdge {
  conn: Connection;
  from: THREE.Vector3;
  to: THREE.Vector3;
  titoloA: string;
  titoloB: string;
  urlA: string | null;
  urlB: string | null;
  pairKey: string;
  arcIndex: number;
  arcCount: number;
}

const DOC_LINK_COLOR = '#f0a830'; // accento ambra per il pannello connessione


function hueColor(hue: number, l = 62, s = 75) {
  return new THREE.Color().setHSL((((hue % 360) + 360) % 360) / 360, s / 100, l / 100);
}
// Toglie l'eventuale prefisso "CONTINENT[E] [#]n:" lasciando solo il nome.
function cleanContinent(name: string): string {
  return name.replace(/^CONTINENT[EI]?\s*#?\s*\d+\s*:\s*/i, '').trim();
}
const LINK_COLOR = '#9aa0c4'; // Obsidian-style: thin, neutral, subtle
// Spessore delle connessioni in UNITÀ DEL MONDO (prop `worldUnits` di <Line>): così
// hanno una dimensione fisica costante e rimpiccioliscono con la distanza in
// prospettiva, invece di restare larghe in pixel quando la camera è lontana.
// LW converte i vecchi valori "in pixel" in unità mondo; alza/abbassa per regolare.
const LW = 5;
// Dispositivo touch (mobile): mostra i suggerimenti dei gesti invece di mouse/tastiera.
const IS_TOUCH = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
// Animazione di comparsa delle connessioni: ognuna si "costruisce" come un ponte
// dal PDF A al PDF B, scaglionate una dopo l'altra.
const CONN_REVEAL_STAGGER = 0.1; // secondi di ritardo tra una connessione e la successiva
const CONN_HIDE_MS = 3600;       // finestra per animare il RITIRO prima di smontare

// ─── Tour guidato ─────────────────────────────────────────────
// All'ingresso nella pagina la camera compie un breve "viaggio" automatico che
// mostra le parti della mappa: sfera → continenti → documento → connessioni →
// singolo legame. Poche parole per tappa: si guarda, non si legge.
const UP_AXIS = new THREE.Vector3(0, 1, 0);
interface TourStep {
  title: string;
  body: string;
  pos: THREE.Vector3;       // dove arriva la camera
  look: THREE.Vector3;      // cosa guarda
  travel: number;           // secondi di volo fino a pos
  hold: number;             // secondi di sosta (con lenta deriva orbitale)
  orbit: number;            // rad/sec di deriva attorno a `look` durante la sosta
  connections?: boolean;    // visibilità delle connessioni da imporre alla tappa
  snap?: boolean;           // salta il volo e posiziona la camera di colpo (tappa iniziale)
}
const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
// Il tour parte da solo una volta per SESSIONE del browser: chi entra la prima
// volta lo vede, chi ricarica la pagina dieci volte di fila no. Il pulsante di
// riavvio resta sempre disponibile.
const TOUR_SEEN_KEY = 'grafo.tour.seen';
function tourAlreadySeen(): boolean {
  // sessionStorage può lanciare (Safari in navigazione privata): in quel caso
  // il tour parte comunque, meglio che non partire mai.
  try { return sessionStorage.getItem(TOUR_SEEN_KEY) === '1'; } catch { return false; }
}
function markTourSeen(): void {
  try { sessionStorage.setItem(TOUR_SEEN_KEY, '1'); } catch { /* storage non disponibile */ }
}

export function Graph3D({
  data, categories, connections = [], showConnections = true, onToggleConnections, onSetConnections,
  previewConnections = [], previewAccepted, onTogglePreview, previewFocusId = null,
  onSelect, selectedId, onOpenPdf,
}: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  // Legenda richiudibile: chiusa di default su mobile per non invadere lo schermo.
  const [legendOpen, setLegendOpen] = useState(!IS_TOUCH);
  const [hoveredDoc, setHoveredDoc] = useState<string | null>(null);
  const [hoveredLink, setHoveredLink] = useState<string | null>(null);
  const [hoveredEdge, setHoveredEdge] = useState<string | null>(null);
  const [openEdge, setOpenEdge] = useState<DocEdge | null>(null);
  // Coppia di nodi (PDF) coinvolti dalla connessione/fascio attualmente sotto al
  // mouse, da evidenziare nel grafo.
  const [hoverNodes, setHoverNodes] = useState<readonly [string, string] | null>(null);
  // Coppia di documenti il cui "fascio" è "fissato" aperto da un click. L'apertura
  // all'hover è gestita internamente dal componente Bundle (con animazione);
  // questo stato la tiene aperta finché non si clicca fuori dalle linee.
  const [pinnedPair, setPinnedPair] = useState<string | null>(null);
  // Click fuori dalle linee (sfondo o un nodo) → chiude il fascio fissato.
  function closePinned() { setPinnedPair(null); setOpenEdge(null); }
  // Nascondendo le connessioni, chiude eventuali pannelli/hover aperti.
  useEffect(() => {
    if (!showConnections) { setOpenEdge(null); setPinnedPair(null); setHoveredEdge(null); }
  }, [showConnections]);
  // Le connessioni restano MONTATE finché l'animazione (comparsa o ritiro) non è
  // finita: così il ritiro si vede prima di rimuoverle dalla scena.
  const [connMounted, setConnMounted] = useState(showConnections);
  useEffect(() => {
    if (showConnections) { setConnMounted(true); return; }
    const t = setTimeout(() => setConnMounted(false), CONN_HIDE_MS);
    return () => clearTimeout(t);
  }, [showConnections]);
  const speedMult = useRef(1);
  const [speedLabel, setSpeedLabel] = useState(1);

  function onWheelSpeed(e: React.WheelEvent) {
    const f = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    const next = Math.max(SPEED_MIN, Math.min(SPEED_MAX, speedMult.current * f));
    speedMult.current = next;
    setSpeedLabel(next);
  }

  const continents = useMemo(() => [...new Set(categories.map((c) => c.continent))], [categories]);
  const hueOf = useMemo(() => {
    const m = new Map<string, number>();
    continents.forEach((c, i) => m.set(c, Math.round((i / Math.max(1, continents.length)) * 360)));
    return m;
  }, [continents]);

  // Posizioni unitarie ricalcolate (cluster compatti per continente) — usate da
  // pallini, connessioni e documenti, così tutto resta coerente.
  const catPos = useMemo(() => clusterPositions(categories), [categories]);
  const contOf = useMemo(() => new Map(categories.map((c) => [c.name, c.continent])), [categories]);

  const cats3 = useMemo(() => categories.map((c) => ({
    name: c.name, continent: c.continent,
    pos: (catPos.get(c.name) ?? new THREE.Vector3(c.x3, c.y3, c.z3)).clone().multiplyScalar(R),
    // Muted/desaturated: plain dots, less vivid than the PDF "stars".
    color: hueColor(hueOf.get(c.continent) ?? 262, 58, 40),
  })), [categories, hueOf, catPos]);

  const conts3 = useMemo(() => {
    const acc = new Map<string, THREE.Vector3>();
    for (const c of categories) {
      const v = acc.get(c.continent) ?? new THREE.Vector3();
      v.add(new THREE.Vector3(c.x3, c.y3, c.z3));
      acc.set(c.continent, v);
    }
    return [...acc.entries()].map(([name, v]) => ({
      name, pos: v.normalize().multiplyScalar(R),
      color: hueColor(hueOf.get(name) ?? 262, 80),
    }));
  }, [categories, hueOf]);

  // Posizioni dei documenti con de-collisione: la posizione "base" (media pesata
  // delle categorie) può generare PDF troppo vicini — soprattutto se condividono
  // la categoria prevalente — facendo sovrapporre pallini e video sottostanti.
  // Una breve rilassazione a forze li allontana fino a una distanza minima,
  // tenendoli però vicini al loro cluster di categoria (drift massimo limitato),
  // così resta chiaro a quale area appartengono. Vale per tutti i PDF, attuali e
  // nuovi, perché le posizioni sono calcolate qui in tempo reale.
  const nodes3 = useMemo(() => {
    const MIN_SEP = PDF_DOT * 20; // separazione minima raddoppiata (coerente con R×2):
    // anche i nodi "a grappolo" (categorie simili) restano il doppio più distanti.
    const MAX_DRIFT = MIN_SEP * 1.8; // quanto un PDF può allontanarsi dalla base
    const maxLen = R * 0.97;

    const items = data.nodes.map((n, i) => {
      const base = docPosition(n.categorie, catPos, contOf)
        ?? (n.x3 != null && n.y3 != null && n.z3 != null
          ? new THREE.Vector3(n.x3, n.y3, n.z3)
          : null);
      if (!base) return null;
      base.multiplyScalar(R);
      // Perturbazione deterministica minima: rompe eventuali sovrapposizioni
      // esatte senza introdurre jitter casuale tra un refresh e l'altro.
      const pos = base.clone().add(new THREE.Vector3(
        Math.cos(i * GOLDEN), Math.sin(i * 1.7), Math.cos(i * 2.3),
      ).multiplyScalar(2));
      return { node: n, base, pos };
    }).filter(Boolean) as { node: GraphNode; base: THREE.Vector3; pos: THREE.Vector3 }[];

    const tmp = new THREE.Vector3();
    // La rilassazione è O(N²) per iterazione: con molti documenti riduciamo il
    // numero di iterazioni per non bloccare il caricamento (la qualità della
    // separazione resta più che sufficiente).
    const ITER = items.length > 200 ? 30 : items.length > 100 ? 70 : 140;
    for (let it = 0; it < ITER; it++) {
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          const a = items[i].pos;
          const b = items[j].pos;
          tmp.subVectors(a, b);
          let dist = tmp.length();
          if (dist < 1e-3) { tmp.set(1, 0, 0); dist = 1; }
          if (dist < MIN_SEP) {
            const push = (MIN_SEP - dist) * 0.5;
            tmp.multiplyScalar(1 / dist);
            a.addScaledVector(tmp, push);
            b.addScaledVector(tmp, -push);
          }
        }
      }
      for (const item of items) {
        tmp.subVectors(item.pos, item.base);
        const len = tmp.length();
        if (len > MAX_DRIFT) item.pos.copy(item.base).addScaledVector(tmp, MAX_DRIFT / len);
        if (item.pos.length() > maxLen) item.pos.setLength(maxLen);
      }
    }

    return items.map((item) => ({ node: item.node, pos: item.pos, color: PDF_COLOR }));
  }, [data.nodes, catPos, contOf]);

  const posOfNode = useMemo(() => new Map(nodes3.map((d) => [d.node.id, d.pos])), [nodes3]);
  // Posizione del PDF selezionato: il "bersaglio" della camera (fly-to + orbita).
  const selectedPos = selectedId ? posOfNode.get(selectedId) ?? null : null;

  // Connessioni concettuali doc↔doc: risolvo le posizioni 3D dei due nodi e i
  // metadati (titolo/url) per disegnarle SEMPRE e popolare il pannello al click.
  const nodeInfo = useMemo(
    () => new Map(data.nodes.map((n) => [n.id, {
      titolo: n.titolo,
      // URL same-origin via proxy: pdf.js e l'apertura funzionano sia in locale sia
      // su Drive. Preferisce il PDF primario (inglese) se presente.
      url: n.url_pdf_en ? pdfStreamUrl(n.id, 'primary')
        : n.url_pdf ? pdfStreamUrl(n.id, 'secondary')
        : null,
    }])),
    [data.nodes],
  );
  const docEdges = useMemo<DocEdge[]>(() => {
    type Partial = Omit<DocEdge, 'arcIndex' | 'arcCount'>;
    const partials: Partial[] = [];
    for (const c of connections) {
      const from = posOfNode.get(c.fileAId);
      const to = posOfNode.get(c.fileBId);
      const a = nodeInfo.get(c.fileAId);
      const b = nodeInfo.get(c.fileBId);
      if (!from || !to || !a || !b) continue; // un nodo potrebbe essere stato eliminato
      const pairKey = [c.fileAId, c.fileBId].sort().join('|');
      partials.push({ conn: c, from, to, titoloA: a.titolo, titoloB: b.titolo, urlA: a.url, urlB: b.url, pairKey });
    }
    // Quante connessioni per ciascuna coppia → indice progressivo per il ventaglio.
    const total = new Map<string, number>();
    for (const p of partials) total.set(p.pairKey, (total.get(p.pairKey) ?? 0) + 1);
    const seen = new Map<string, number>();
    return partials.map((e) => {
      const idx = seen.get(e.pairKey) ?? 0;
      seen.set(e.pairKey, idx + 1);
      return { ...e, arcIndex: idx, arcCount: total.get(e.pairKey) ?? 1 };
    });
  }, [connections, posOfNode, nodeInfo]);

  // Candidati in anteprima risolti alle posizioni 3D. Stesso "ventaglio" degli
  // archi reali, così più proposte tra la stessa coppia non si sovrappongono.
  const previewEdges = useMemo<DocEdge[]>(() => {
    type Partial = Omit<DocEdge, 'arcIndex' | 'arcCount'>;
    const partials: Partial[] = [];
    for (const c of previewConnections) {
      const from = posOfNode.get(c.fileAId);
      const to = posOfNode.get(c.fileBId);
      const a = nodeInfo.get(c.fileAId);
      const b = nodeInfo.get(c.fileBId);
      if (!from || !to || !a || !b) continue;
      const pairKey = [c.fileAId, c.fileBId].sort().join('|');
      partials.push({ conn: c, from, to, titoloA: a.titolo, titoloB: b.titolo, urlA: a.url, urlB: b.url, pairKey });
    }
    const total = new Map<string, number>();
    for (const p of partials) total.set(p.pairKey, (total.get(p.pairKey) ?? 0) + 1);
    const seen = new Map<string, number>();
    return partials.map((e) => {
      const idx = seen.get(e.pairKey) ?? 0;
      seen.set(e.pairKey, idx + 1);
      return { ...e, arcIndex: idx, arcCount: total.get(e.pairKey) ?? 1 };
    });
  }, [previewConnections, posOfNode, nodeInfo]);

  // Connessioni raggruppate per coppia di documenti: una coppia con più
  // connessioni si mostra come UN solo "fascio" che all'hover si apre a ventaglio.
  const edgeGroups = useMemo(() => {
    const m = new Map<string, DocEdge[]>();
    for (const e of docEdges) {
      const arr = m.get(e.pairKey) ?? [];
      arr.push(e);
      m.set(e.pairKey, arr);
    }
    return [...m.entries()];
  }, [docEdges]);

  // Connections shown for the active document (hovered or selected): document → its top topics.
  const activeId = hoveredDoc ?? selectedId ?? null;
  const links = useMemo(() => {
    const node = data.nodes.find((n) => n.id === activeId);
    const from = activeId ? posOfNode.get(activeId) : undefined;
    if (!node?.categorie || !from) return [];
    return Object.entries(node.categorie)
      .filter(([, w]) => w > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([name, w]) => {
        const cat = catPos.get(name);
        if (!cat) return null;
        return { name, w, from, to: cat.clone().multiplyScalar(R) };
      })
      .filter(Boolean) as { name: string; w: number; from: THREE.Vector3; to: THREE.Vector3 }[];
  }, [activeId, data.nodes, posOfNode, catPos]);

  function tipAt(e: { nativeEvent: PointerEvent }, title: string, lines: string[]) {
    const rect = wrapRef.current?.getBoundingClientRect();
    setTip({ x: e.nativeEvent.clientX - (rect?.left ?? 0), y: e.nativeEvent.clientY - (rect?.top ?? 0), title, lines });
  }

  const CONT_FONT = R * 0.014;

  // Connessione "in focus" (sotto al mouse o col pannello aperto): le altre vanno
  // sbiadite per non perdere il focus su quella evidenziata.
  const focusedId = hoveredEdge ?? openEdge?.conn.id ?? null;
  // Nodi (PDF) da evidenziare: quelli della connessione sotto al mouse, del
  // pannello aperto e del fascio fissato.
  const hiNodes = useMemo(() => {
    const s = new Set<string>();
    if (hoverNodes) { s.add(hoverNodes[0]); s.add(hoverNodes[1]); }
    if (openEdge) { s.add(openEdge.conn.fileAId); s.add(openEdge.conn.fileBId); }
    if (pinnedPair) { const [a, b] = pinnedPair.split('|'); s.add(a); s.add(b); }
    return s;
  }, [hoverNodes, openEdge, pinnedPair]);

  // ─── Tour guidato ───────────────────────────────────────────
  // Le tappe si costruiscono dai DATI (documento più connesso, suo continente,
  // sua connessione più forte): il viaggio funziona con qualsiasi libreria e
  // non punta mai a un nodo che non esiste.
  const tourSteps = useMemo<TourStep[]>(() => {
    if (nodes3.length === 0) return [];
    // Documento "protagonista": quello con più connessioni (o il primo).
    const degree = new Map<string, number>();
    for (const c of connections) {
      degree.set(c.fileAId, (degree.get(c.fileAId) ?? 0) + 1);
      degree.set(c.fileBId, (degree.get(c.fileBId) ?? 0) + 1);
    }
    const hero = nodes3.reduce((best, d) =>
      (degree.get(d.node.id) ?? 0) > (degree.get(best.node.id) ?? 0) ? d : best, nodes3[0]);
    const heroPos = hero.pos;
    // Direzione "verso l'esterno" della sfera: da lì il nodo si stacca dallo sfondo.
    const outward = heroPos.lengthSq() > 1e-6 ? heroPos.clone().normalize() : new THREE.Vector3(0, 0, 1);
    // Continente più vicino al protagonista: il gruppo di cui fa parte.
    const cont = conts3.length
      ? conts3.reduce((best, c) => (c.pos.distanceToSquared(heroPos) < best.pos.distanceToSquared(heroPos) ? c : best), conts3[0])
      : null;
    // Connessione più forte che tocca il protagonista (o la più forte in assoluto).
    const heroEdge = docEdges.length
      ? docEdges.reduce((best, e) => {
        const touches = (x: DocEdge) => (x.conn.fileAId === hero.node.id || x.conn.fileBId === hero.node.id ? 1 : 0);
        const score = (x: DocEdge) => touches(x) * 10 + (x.conn.strength ?? 0);
        return score(e) > score(best) ? e : best;
      }, docEdges[0])
      : null;

    const steps: TourStep[] = [
      {
        title: 'Your knowledge sphere',
        body: 'Every PDF you upload becomes a star in here.',
        pos: new THREE.Vector3(0, 0, R * 2.4),
        look: new THREE.Vector3(0, 0, 0),
        travel: 0, hold: 4, orbit: 0.05, connections: false, snap: true,
      },
    ];
    if (cont) {
      steps.push({
        title: 'Topics form continents',
        body: 'Related subjects cluster together on the surface.',
        pos: cont.pos.clone().multiplyScalar(1.35),
        look: cont.pos.clone(),
        travel: 2.8, hold: 3.4, orbit: 0.06,
      });
    }
    steps.push({
      title: 'Each star is a document',
      body: 'Its position comes from the topics it talks about.',
      pos: heroPos.clone().addScaledVector(outward, PDF_DOT * 16),
      look: heroPos.clone(),
      travel: 2.6, hold: 3.2, orbit: 0.12,
    });
    if (heroEdge) {
      steps.push({
        title: 'Connections, on',
        body: 'The AI links notes that share a concept. Watch them bridge.',
        pos: heroPos.clone().addScaledVector(outward, R * 0.5),
        look: heroPos.clone(),
        travel: 2.6, hold: 5.2, orbit: 0.05, connections: true,
      });
      // Primo piano su un singolo legame: a metà arco, scostato di lato così si
      // vede la curva per intero invece che di punta.
      const mid = curveOf(heroEdge.from, heroEdge.to).getPoint(0.5);
      const span = heroEdge.from.distanceTo(heroEdge.to) || PDF_DOT * 20;
      const side = mid.lengthSq() > 1e-6 ? mid.clone().normalize() : new THREE.Vector3(0, 0, 1);
      steps.push({
        title: 'Colour tells you how',
        body: 'Hover a link for the concept, click it for the sentences.',
        pos: mid.clone().addScaledVector(side, Math.max(span * 0.55, PDF_DOT * 14)),
        look: mid,
        travel: 2.4, hold: 4.4, orbit: 0.09,
      });
    }
    steps.push({
      title: 'Your turn',
      body: IS_TOUCH
        ? 'One finger to rotate · pinch to zoom · tap a star to open it.'
        : 'WASD to fly · hold the right button and drag to look around.',
      pos: new THREE.Vector3(0.55, 0.35, 0.75).normalize().multiplyScalar(R * 1.7),
      look: new THREE.Vector3(0, 0, 0),
      travel: 2.8, hold: 3.6, orbit: 0.04,
    });
    return steps;
  }, [nodes3, conts3, docEdges, connections]);

  // Indice della tappa corrente; null = tour non attivo (movimento libero).
  const [tourStep, setTourStep] = useState<number | null>(null);
  const tourActive = tourStep !== null && tourStep < tourSteps.length;
  const step = tourActive ? tourSteps[tourStep] : null;
  const autoStarted = useRef(false);

  // Avvio automatico all'ingresso nella pagina, appena i dati ci sono (una volta
  // per sessione del browser).
  useEffect(() => {
    if (autoStarted.current || tourSteps.length === 0) return;
    autoStarted.current = true;
    if (tourAlreadySeen()) return;
    markTourSeen();
    setTourStep(0);
  }, [tourSteps.length]);

  // Ogni tappa può imporre la visibilità delle connessioni (le accende quando
  // le spiega): è così che l'utente le vede "spargersi" mentre gliene parliamo.
  useEffect(() => {
    if (!step || step.connections === undefined) return;
    if (step.connections !== showConnections) onSetConnections?.(step.connections);
  }, [step, showConnections, onSetConnections]);

  // Avanza di una tappa (o chiude, se era l'ultima). Usata dall'auto-avanzamento,
  // dal pulsante "avanti" e — su touch — dal tap sulla scena.
  function advanceTour() {
    setTourStep((i) => (i === null ? null : i + 1 < tourSteps.length ? i + 1 : null));
  }
  function endTour() { setTourStep(null); }
  // Restart: connessioni di nuovo spente e camera riportata di colpo lontano
  // (la prima tappa ha `snap`), così il viaggio riparte davvero dall'inizio.
  function restartTour() {
    onSetConnections?.(false);
    setOpenEdge(null);
    setPinnedPair(null);
    setTip(null);
    setTourStep(0);
  }

  return (
    <div
      ref={wrapRef}
      className="absolute inset-0 w-full h-full"
      style={{
        zIndex: 1,
        backgroundImage: `linear-gradient(rgba(6,8,20,0.62), rgba(6,8,20,0.62)), url(${import.meta.env.BASE_URL}sfondo_notes.jpg)`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
        backgroundRepeat: 'no-repeat',
      }}
      onWheel={onWheelSpeed}
    >
      {/* La camera parte FUORI dal contenitore (z = 2·R) e guarda verso il centro. */}
      <Canvas gl={{ alpha: true }} camera={{ position: [0, 0, R * 2], fov: 75, near: 0.1, far: R * 6 }} onPointerMissed={() => closePinned()}>
        <fog attach="fog" args={['#000000', R * 1.5, R * 5]} />
        <ambientLight intensity={0.75} />
        <pointLight position={[0, 0, 0]} intensity={1.3} distance={R * 3} />
        <Stars radius={R * 8} depth={80} count={4000} factor={6} saturation={0} fade />

        <mesh>
          <sphereGeometry args={[R, 48, 48]} />
          <meshBasicMaterial color="#28335e" side={THREE.BackSide} wireframe transparent opacity={0.08} />
        </mesh>

        {/* Category dots (topics) — plain, muted; brighten the one whose
            connection is currently hovered, so it's clear where the link lands. */}
        {cats3.map((c) => {
          const lit = hoveredLink === c.name;
          return (
            <mesh
              key={c.name}
              position={c.pos}
              scale={lit ? 1.6 : 1}
              onPointerOver={(e) => { e.stopPropagation(); tipAt(e, c.name, [cleanContinent(c.continent)]); }}
              onPointerMove={(e) => { e.stopPropagation(); tipAt(e, c.name, [cleanContinent(c.continent)]); }}
              onPointerOut={() => setTip(null)}
            >
              <sphereGeometry args={[CAT_DOT, 14, 14]} />
              <meshStandardMaterial
                color={lit ? '#8fd0ff' : c.color}
                emissive={lit ? '#3a78b0' : '#000000'}
                emissiveIntensity={lit ? 0.8 : 0}
                roughness={0.85}
                metalness={0}
              />
            </mesh>
          );
        })}

        {/* Continent (macro-area) labels — scaled so they're readable from afar */}
        {conts3.map((c) => (
          <Billboard key={c.name} position={c.pos}>
            <Text fontSize={CONT_FONT} maxWidth={CONT_FONT * 9} textAlign="center" anchorX="center" anchorY="middle" color={`#${c.color.getHexString()}`} outlineWidth={CONT_FONT * 0.04} outlineColor="#000000">
              {cleanContinent(c.name)}
            </Text>
          </Billboard>
        ))}

        {/* Connections: active document → its topics. Hovering one highlights it. */}
        {links.map((g) => (
          <Connection
            key={g.name}
            w={g.w}
            from={g.from}
            to={g.to}
            highlighted={hoveredLink === g.name}
            onOver={(e) => { setHoveredLink(g.name); tipAt(e, 'Connection', [`${g.name} · ${Math.round(g.w * 100)}%`]); }}
            onMove={(e) => tipAt(e, 'Connection', [`${g.name} · ${Math.round(g.w * 100)}%`])}
            onOut={() => { setHoveredLink(null); setTip(null); }}
          />
        ))}

        {/* Concept connections between documents — ALWAYS visible. Una coppia con
            più connessioni si mostra come un solo "fascio" (DocBundle) con il
            conteggio; passandoci sopra si apre a ventaglio nelle singole
            connessioni (hover per i dettagli, click per le frasi). */}
        {connMounted && edgeGroups.map(([pairKey, edges], edgeIndex) => {
          // Ritardo di comparsa scaglionato: le connessioni si "costruiscono" una
          // alla volta (effetto ponte). Lo stagger si comprime se sono tante, così
          // la sequenza totale resta di pochi secondi.
          const stagger = Math.min(CONN_REVEAL_STAGGER, 2.5 / Math.max(1, edgeGroups.length));
          const revealDelay = edgeIndex * stagger;
          // Coppia con una sola connessione: arco singolo, come sempre.
          if (edges.length === 1) {
            const e = edges[0];
            return (
              <DocConnection
                key={e.conn.id}
                from={e.from}
                to={e.to}
                arcIndex={0}
                arcCount={1}
                revealDelay={revealDelay}
                show={showConnections}
                color={colorByKind(e.conn.kind)}
                strength={e.conn.strength}
                highlighted={hoveredEdge === e.conn.id || openEdge?.conn.id === e.conn.id}
                dimmed={focusedId !== null && focusedId !== e.conn.id}
                onOver={(ev) => { setHoveredEdge(e.conn.id); setHoverNodes([e.conn.fileAId, e.conn.fileBId]); tipAt(ev, e.conn.concept, [`${e.titoloA} ↔ ${e.titoloB}`, 'Click to see the sentences']); }}
                onMove={(ev) => tipAt(ev, e.conn.concept, [`${e.titoloA} ↔ ${e.titoloB}`, 'Click to see the sentences'])}
                onOut={() => { setHoveredEdge(null); setHoverNodes(null); setTip(null); }}
                onClick={() => { setOpenEdge(e); setPinnedPair(pairKey); setTip(null); }}
              />
            );
          }
          // Più connessioni → fascio animato: una linea che si APRE a ventaglio
          // (interpolazione) all'hover; click per fissarla aperta.
          return (
            <Bundle
              key={pairKey}
              edges={edges}
              revealDelay={revealDelay}
              show={showConnections}
              pinned={pinnedPair === pairKey}
              highlightedId={hoveredEdge}
              openId={openEdge?.conn.id ?? null}
              focusedId={focusedId}
              onPin={() => setPinnedPair(pairKey)}
              tip={tipAt}
              clearTip={() => setTip(null)}
              setHoverNodes={setHoverNodes}
              onArcEnter={(id) => setHoveredEdge(id)}
              onArcLeave={() => setHoveredEdge(null)}
              onArcClick={(e) => { setOpenEdge(e); setPinnedPair(pairKey); setTip(null); }}
            />
          );
        })}

        {/* Connessioni PROPOSTE (anteprima): tratteggiate e pulsanti, in attesa
            di un sì o di un no. Un click sull'arco accetta/scarta. */}
        {previewEdges.map((e) => {
          const accepted = previewAccepted?.has(e.conn.id) ?? true;
          return (
            <PreviewConnection
              key={e.conn.id}
              from={e.from}
              to={e.to}
              arcIndex={e.arcIndex}
              arcCount={e.arcCount}
              color={colorByKind(e.conn.kind)}
              strength={e.conn.strength}
              accepted={accepted}
              focused={previewFocusId === e.conn.id}
              onOver={(ev) => {
                setHoverNodes([e.conn.fileAId, e.conn.fileBId]);
                tipAt(ev, e.conn.concept, [`${e.titoloA} ↔ ${e.titoloB}`, accepted ? 'Click to discard' : 'Click to keep']);
              }}
              onMove={(ev) => tipAt(ev, e.conn.concept, [`${e.titoloA} ↔ ${e.titoloB}`, accepted ? 'Click to discard' : 'Click to keep'])}
              onOut={() => { setHoverNodes(null); setTip(null); }}
              onClick={() => onTogglePreview?.(e.conn.id)}
            />
          );
        })}

        {/* Documents */}
        {nodes3.map((d) => {
          const nodeHi = hiNodes.has(d.node.id);          // coinvolto dalla connessione in focus
          const hovered = hoveredDoc === d.node.id;         // sotto il mouse
          const active = nodeHi || hovered;                 // → ingrandito (animato)
          const dimmed = focusedId !== null && !nodeHi && !hovered; // → secondo piano
          return (
            <PdfNode
              key={d.node.id}
              d={d}
              active={active}
              dimmed={dimmed}
              onHover={(e) => { setHoveredDoc(d.node.id); tipAt(e, d.node.titolo, topCats(d.node)); }}
              onMove={(e) => tipAt(e, d.node.titolo, topCats(d.node))}
              onUnhover={() => { setHoveredDoc(null); setTip(null); }}
              onClick={() => { closePinned(); onSelect(d.node); }}
            />
          );
        })}

        <CameraController speedRef={speedMult} target={selectedPos} targetKey={selectedId ?? null} frozen={tourActive} />
        <TourController step={step} stepIndex={tourStep ?? -1} onDone={advanceTour} />
        <VideoRealController selectedId={selectedId ?? null} />
      </Canvas>

      {/* Tooltip (mouse is visible) */}
      {tip && (
        <div className="glass-panel stellar-border anim-fadeUp" style={{ position: 'absolute', left: tip.x + 16, top: tip.y + 16, zIndex: 30, maxWidth: 280, padding: '8px 12px', borderRadius: 12, pointerEvents: 'none', fontSize: 13, color: '#e8ecff' }}>
          <strong>{tip.title}</strong>
          {tip.lines.length > 0 && (
            <div style={{ marginTop: 4, color: '#cbc3d7', fontSize: 12, display: 'flex', flexDirection: 'column', gap: 2 }}>
              {tip.lines.map((l, i) => <span key={i}>{l}</span>)}
            </div>
          )}
        </div>
      )}

      {/* Connection panel: the shared concept + the verbatim sentence from each
          PDF, with a button to open that PDF with the sentence highlighted. */}
      {openEdge && (
        <div className="glass-panel stellar-border anim-fadeUp" style={{ position: 'absolute', top: 16, right: 16, zIndex: 35, width: 340, maxHeight: 'calc(100% - 32px)', overflowY: 'auto', padding: 16, borderRadius: 16, color: '#e8ecff' }}>
          <div className="flex items-center justify-between mb-2">
            <span className="text-label-sm uppercase tracking-widest" style={{ color: DOC_LINK_COLOR }}>Connection</span>
            <button type="button" onClick={() => setOpenEdge(null)} className="text-on-surface-variant hover:text-on-surface">
              <span className="material-symbols-outlined text-[18px]">close</span>
            </button>
          </div>
          <h3 className="text-[17px] font-semibold mb-1 leading-tight flex items-center gap-2">
            <span style={{ width: 10, height: 10, borderRadius: 9999, background: colorByKind(openEdge.conn.kind), flexShrink: 0 }} />
            {openEdge.conn.concept}
          </h3>
          {openEdge.conn.explanation && (
            <p className="text-[12.5px] text-on-surface-variant mb-3 leading-snug">{openEdge.conn.explanation}</p>
          )}
          <EdgeSide titolo={openEdge.titoloA} url={openEdge.urlA} snippet={openEdge.conn.snippetA} onOpenPdf={onOpenPdf} />
          <div className="my-2 flex items-center gap-2 text-on-surface-variant/50 text-[11px]">
            <div className="h-px flex-1 bg-outline-variant/30" /> linked to <div className="h-px flex-1 bg-outline-variant/30" />
          </div>
          <EdgeSide titolo={openEdge.titoloB} url={openEdge.urlB} snippet={openEdge.conn.snippetB} onOpenPdf={onOpenPdf} />
        </div>
      )}

      {/* Pannello connessioni: pulsante Mostra/Nascondi (stile "legenda") + la
          legenda dei colori, che appare con animazione SOLO quando sono visibili.
          Compare quando esistono connessioni (così il toggle è sempre a portata). */}
      {connections.length > 0 && (showConnections || onToggleConnections) && (
        <div className="glass-panel stellar-border" style={{ position: 'absolute', left: 16, top: 16, width: IS_TOUCH ? 186 : 240, display: 'flex', flexDirection: 'column', borderRadius: 14, zIndex: 25, color: '#e8ecff', overflow: 'hidden' }}>
          {onToggleConnections && (
            <button
              type="button"
              onClick={onToggleConnections}
              title={showConnections ? 'Hide connections' : 'Show connections'}
              style={{ display: 'flex', alignItems: 'center', gap: 8, padding: IS_TOUCH ? '8px 10px' : '10px 12px', width: '100%', background: showConnections ? 'rgba(208,188,255,0.14)' : 'transparent', border: 'none', color: 'inherit', cursor: 'pointer', textAlign: 'left' }}
            >
              <span className="material-symbols-outlined" style={{ fontSize: 20, color: showConnections ? '#d0bcff' : '#a8aec8' }}>{showConnections ? 'hub' : 'polyline'}</span>
              <span style={{ flex: 1, fontWeight: 600, fontSize: 13 }}>Connections</span>
              <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.04em', padding: '2px 8px', borderRadius: 999, background: showConnections ? '#d0bcff' : 'rgba(255,255,255,0.12)', color: showConnections ? '#3c0091' : '#cbc3d7' }}>
                {showConnections ? 'ON' : 'OFF'}
              </span>
            </button>
          )}
          {showConnections && (
            <div className="anim-fadeUp" style={{ borderTop: onToggleConnections ? '1px solid rgba(255,255,255,0.08)' : 'none' }}>
              {/* Header legenda: tap per aprire/chiudere (compatta, non invadente). */}
              <button
                type="button"
                onClick={() => setLegendOpen((o) => !o)}
                title={legendOpen ? 'Hide legend' : 'Show legend'}
                style={{ display: 'flex', alignItems: 'center', gap: 8, padding: IS_TOUCH ? '8px 10px' : '9px 12px', width: '100%', background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer', textAlign: 'left' }}
              >
                <span className="text-label-sm uppercase tracking-widest" style={{ color: DOC_LINK_COLOR, fontSize: 11, flex: 1 }}>Connection colours</span>
                <span className="material-symbols-outlined" style={{ fontSize: 18 }}>{legendOpen ? 'expand_less' : 'expand_more'}</span>
              </button>
              {legendOpen && (
                <div style={{ padding: IS_TOUCH ? '0 10px 10px' : '0 12px 12px', display: 'flex', flexDirection: 'column', gap: IS_TOUCH ? 6 : 8 }}>
                  {!IS_TOUCH && (
                    <div style={{ fontSize: 11.5, color: '#cbc3d7', lineHeight: 1.35 }}>
                      A line's colour shows <strong style={{ color: '#e8ecff' }}>how</strong> the two notes are related (hover a line for the concept):
                    </div>
                  )}
                  {CONNECTION_KINDS.map((k) => (
                    <div key={k.key} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: IS_TOUCH ? 11.5 : 12 }}>
                      <span style={{ width: 11, height: 11, borderRadius: 3, background: k.color, flexShrink: 0, marginTop: 2, boxShadow: `0 0 6px ${k.color}` }} />
                      <span style={{ lineHeight: 1.3 }}>
                        <span style={{ color: '#e8ecff', fontWeight: 600 }}>{k.label}</span>
                        {!IS_TOUCH && <span style={{ color: '#a8aec8' }}> — {k.desc}</span>}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Tour: scudo trasparente sopra la scena — durante il viaggio i click e
          l'hover non devono selezionare nodi o aprire tooltip. Su TOUCH il tap
          sulla scena fa avanzare: è il gesto che ci si aspetta da un tutorial su
          telefono (niente pulsanti da centrare mentre la camera si muove). */}
      {tourActive && (
        <div
          style={{ position: 'absolute', inset: 0, zIndex: 28, cursor: IS_TOUCH ? 'pointer' : 'default' }}
          onClick={IS_TOUCH ? advanceTour : undefined}
        />
      )}

      {/* Tour: scheda della tappa corrente (poche parole, avanza da sola).
          Su mobile occupa la larghezza dello schermo, sta sopra la barra di
          sistema (safe-area) e ha bersagli grandi da toccare col pollice. */}
      {step && (
        <div
          className="glass-panel stellar-border anim-fadeUp"
          key={tourStep}
          style={{
            position: 'absolute', zIndex: 40, color: '#e8ecff',
            ...(IS_TOUCH
              ? { left: 12, right: 12, bottom: 'calc(12px + env(safe-area-inset-bottom, 0px))', padding: '16px 18px', borderRadius: 20 }
              : { left: '50%', transform: 'translateX(-50%)', bottom: 24, width: 380, padding: '14px 18px', borderRadius: 16 }),
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: IS_TOUCH ? 8 : 6 }}>
            <span style={{ display: 'flex', gap: 5, flex: 1 }}>
              {tourSteps.map((_, i) => (
                <span key={i} style={{ width: i === tourStep ? (IS_TOUCH ? 20 : 16) : (IS_TOUCH ? 8 : 6), height: IS_TOUCH ? 8 : 6, borderRadius: 999, background: i <= (tourStep ?? 0) ? '#d0bcff' : 'rgba(255,255,255,0.18)', transition: 'width .3s, background .3s' }} />
              ))}
            </span>
            <button
              type="button"
              onClick={endTour}
              style={{ background: 'none', border: 'none', color: '#a8aec8', cursor: 'pointer', fontSize: IS_TOUCH ? 14 : 12, padding: IS_TOUCH ? '6px 4px' : 0, minHeight: IS_TOUCH ? 32 : undefined }}
            >
              Skip
            </button>
          </div>
          <h3 style={{ fontSize: IS_TOUCH ? 18 : 16, fontWeight: 600, lineHeight: 1.2, marginBottom: IS_TOUCH ? 5 : 3 }}>{step.title}</h3>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12 }}>
            <p style={{ flex: 1, fontSize: IS_TOUCH ? 14 : 12.5, color: '#cbc3d7', lineHeight: 1.4 }}>{step.body}</p>
            {/* Avanti: su mobile è un bersaglio pieno da 44px (la scena è comunque
                tappabile), su desktop una freccia discreta. */}
            <button
              type="button"
              onClick={advanceTour}
              title="Next"
              style={{
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, flexShrink: 0,
                border: 'none', cursor: 'pointer', borderRadius: 999,
                background: IS_TOUCH ? '#d0bcff' : 'rgba(255,255,255,0.08)',
                color: IS_TOUCH ? '#3c0091' : '#cbc3d7',
                ...(IS_TOUCH
                  ? { minWidth: 44, minHeight: 44, padding: '0 16px', fontSize: 14, fontWeight: 600 }
                  : { width: 30, height: 30 }),
              }}
            >
              {IS_TOUCH && 'Next'}
              <span className="material-symbols-outlined" style={{ fontSize: IS_TOUCH ? 20 : 18 }}>arrow_forward</span>
            </button>
          </div>
        </div>
      )}

      {/* Tour: riavvio, disponibile appena il viaggio è finito o saltato.
          Su touch: bersaglio da 44px sopra la safe-area. */}
      {!tourActive && tourSteps.length > 0 && (
        <button
          type="button"
          onClick={restartTour}
          title="Replay the guided tour"
          className="glass-panel stellar-border"
          style={{
            position: 'absolute', zIndex: 20, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
            border: 'none', color: '#cbc3d7', cursor: 'pointer', borderRadius: 999,
            ...(IS_TOUCH
              ? { right: 12, bottom: 'calc(12px + env(safe-area-inset-bottom, 0px))', minWidth: 44, minHeight: 44, padding: '0 16px', fontSize: 14 }
              : { right: 16, bottom: 16, padding: '8px 12px', fontSize: 12 }),
          }}
        >
          <span className="material-symbols-outlined" style={{ fontSize: IS_TOUCH ? 20 : 18 }}>replay</span>
          Tour
        </button>
      )}

      {/* Controls hint */}
      <div className="glass-panel stellar-border" style={{ position: 'absolute', left: 16, bottom: 16, padding: '10px 14px', borderRadius: 12, fontSize: 12, zIndex: 20, color: '#cbc3d7', display: tourActive ? 'none' : undefined }}>
        {selectedId ? (
          IS_TOUCH ? (
            <>
              <strong className="text-primary">One finger</strong> orbit · <strong className="text-primary">Pinch</strong> to zoom · close the panel to go back
            </>
          ) : (
            <>
              <strong className="text-primary">Focus on document</strong> · <strong className="text-primary">Hold middle/right mouse</strong> + drag to orbit · <strong className="text-primary">Wheel</strong> zoom · close the panel to free roam
            </>
          )
        ) : (
          IS_TOUCH ? (
            <>
              <strong className="text-primary">One finger</strong> rotate · <strong className="text-primary">Pinch</strong> to zoom · <strong className="text-primary">Tap</strong> a node to open
            </>
          ) : (
            <>
              <strong className="text-primary">WASD</strong> move · <strong className="text-primary">Hold middle/right mouse</strong> + drag to look · <strong className="text-primary">Space/C</strong> up/down · <strong className="text-primary">Shift</strong> sprint · <strong className="text-primary">Wheel</strong> speed (×{speedLabel.toFixed(1)}) · <strong className="text-primary">Hover</strong> for details · <strong className="text-primary">Click</strong> to open
            </>
          )
        )}
      </div>
    </div>
  );
}

// Camera unificata con due modalità:
//  • FREE: WASD per muoversi (si può uscire dalla sfera) + tasto centrale
//    trascinato per guardarsi intorno.
//  • FOCUS: quando si seleziona un PDF la camera ci vola sopra con
//    un'animazione fluida (easeInOutCubic), poi resta "agganciata" orbitando
//    attorno ad esso (tasto centrale = ruota, rotellina = zoom) come se fosse
//    bloccata su una sfera invisibile centrata sul PDF. Si esce dal focus
//    quando la selezione cambia o viene chiusa.
function CameraController({ speedRef, target, targetKey, frozen = false }: {
  speedRef: React.MutableRefObject<number>;
  target: THREE.Vector3 | null;
  targetKey: string | null;
  // Durante il tour la camera è guidata da TourController: qui non tocchiamo nulla.
  frozen?: boolean;
}) {
  const { camera, gl } = useThree();
  const keys = useRef<Record<string, boolean>>({});
  const mode = useRef<'free' | 'flying' | 'orbit' | 'toFree'>('free');
  const euler = useRef(new THREE.Euler(0, 0, 0, 'YXZ'));
  const orbit = useRef({ radius: 0, theta: 0, phi: Math.PI / 2 });
  // Mobile/touch: in FREE mode si orbita attorno al CENTRO del grafo (origine)
  // invece del fly WASD (che su touch non ha senso). freeOrbit tiene raggio/angoli
  // di questa orbita; usingTouch si attiva al primo tocco.
  const freeOrbit = useRef({ radius: R * 2, theta: 0, phi: Math.PI / 2, target: new THREE.Vector3() });
  const usingTouch = useRef(false);
  const touch = useRef<{ x: number; y: number; dist: number; moved: boolean } | null>(null);
  const flight = useRef({
    t: 0, dur: 1.2,
    fromPos: new THREE.Vector3(), toPos: new THREE.Vector3(),
    fromQuat: new THREE.Quaternion(), toQuat: new THREE.Quaternion(),
  });
  const drag = useRef<{ x: number; y: number } | null>(null);
  const prevKey = useRef<string | null>(null);

  useEffect(() => { euler.current.setFromQuaternion(camera.quaternion); }, [camera]);

  // Tastiera (solo in FREE mode).
  useEffect(() => {
    const d = (e: KeyboardEvent) => { keys.current[e.code] = true; };
    const u = (e: KeyboardEvent) => { keys.current[e.code] = false; };
    window.addEventListener('keydown', d);
    window.addEventListener('keyup', u);
    return () => { window.removeEventListener('keydown', d); window.removeEventListener('keyup', u); };
  }, []);

  // Tasto centrale O destro: guardarsi intorno (FREE) oppure orbitare (FOCUS).
  // Rotellina in FOCUS: zoom (avvicina/allontana dall'orbita).
  const isLookBtn = (b: number) => b === 1 || b === 2; // 1 = centrale, 2 = destro
  useEffect(() => {
    const el = gl.domElement;
    const onDown = (e: PointerEvent) => { if (isLookBtn(e.button)) { e.preventDefault(); drag.current = { x: e.clientX, y: e.clientY }; } };
    const onMove = (e: PointerEvent) => {
      if (!drag.current) return;
      const dx = e.clientX - drag.current.x;
      const dy = e.clientY - drag.current.y;
      drag.current = { x: e.clientX, y: e.clientY };
      if (mode.current === 'orbit') {
        orbit.current.theta -= dx * 0.005;
        orbit.current.phi -= dy * 0.005;
        const eps = 0.06;
        orbit.current.phi = Math.max(eps, Math.min(Math.PI - eps, orbit.current.phi));
      } else {
        euler.current.y -= dx * 0.0026;
        euler.current.x -= dy * 0.0026;
        euler.current.x = Math.max(-1.5, Math.min(1.5, euler.current.x));
        camera.quaternion.setFromEuler(euler.current);
      }
    };
    const onUp = (e: PointerEvent) => { if (isLookBtn(e.button)) drag.current = null; };
    const onWheel = (e: WheelEvent) => {
      if (mode.current !== 'free') {
        e.preventDefault();
        const f = e.deltaY < 0 ? 0.9 : 1 / 0.9;
        orbit.current.radius = Math.max(PDF_DOT * 2.2, Math.min(R * 0.6, orbit.current.radius * f));
      }
    };
    const prevent = (e: MouseEvent) => { if (isLookBtn(e.button)) e.preventDefault(); };
    // Evita il menu contestuale così il trascinamento col tasto destro ruota.
    const onCtx = (e: Event) => e.preventDefault();
    el.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('mousedown', prevent);
    el.addEventListener('auxclick', prevent);
    el.addEventListener('contextmenu', onCtx);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('mousedown', prevent);
      el.removeEventListener('auxclick', prevent);
      el.removeEventListener('contextmenu', onCtx);
    };
  }, [camera, gl]);

  // ─── Touch (mobile) ───────────────────────────────────────────
  // 1 dito = ruota (orbita attorno al grafo in FREE, attorno al nodo in FOCUS);
  // 2 dita = pinch per lo zoom; il TAP (senza trascinamento) resta un click sul
  // nodo (non facciamo preventDefault se il dito non si è mosso).
  useEffect(() => {
    // freeOrbit parte dalla posizione iniziale della camera (fuori dalla sfera).
    const s0 = new THREE.Spherical().setFromVector3(camera.position.clone().sub(freeOrbit.current.target));
    freeOrbit.current.radius = s0.radius;
    freeOrbit.current.theta = s0.theta;
    freeOrbit.current.phi = Math.max(0.06, Math.min(Math.PI - 0.06, s0.phi));

    const el = gl.domElement;
    el.style.touchAction = 'none'; // niente scroll/zoom del browser sul canvas
    const dist2 = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const begin = (e: TouchEvent) => {
      usingTouch.current = true;
      if (e.touches.length >= 2) {
        touch.current = { x: (e.touches[0].clientX + e.touches[1].clientX) / 2, y: (e.touches[0].clientY + e.touches[1].clientY) / 2, dist: dist2(e.touches), moved: false };
      } else if (e.touches.length === 1) {
        touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, dist: 0, moved: false };
      }
    };
    const move = (e: TouchEvent) => {
      if (!touch.current) return;
      // Durante le transizioni animate non intercettare i gesti (niente scatti).
      if (mode.current === 'flying' || mode.current === 'toFree') { e.preventDefault(); return; }
      if (e.touches.length >= 2) {
        e.preventDefault();
        const d = dist2(e.touches);
        const f = touch.current.dist > 0 ? touch.current.dist / d : 1; // allarga = avvicina
        touch.current.dist = d;
        if (mode.current === 'orbit') {
          orbit.current.radius = Math.max(PDF_DOT * 2.2, Math.min(R * 0.6, orbit.current.radius * f));
        } else {
          freeOrbit.current.radius = Math.max(PDF_DOT * 4, Math.min(R * 3, freeOrbit.current.radius * f));
        }
      } else if (e.touches.length === 1) {
        const dx = e.touches[0].clientX - touch.current.x;
        const dy = e.touches[0].clientY - touch.current.y;
        touch.current.x = e.touches[0].clientX;
        touch.current.y = e.touches[0].clientY;
        if (!touch.current.moved && Math.abs(dx) + Math.abs(dy) < 3) return; // resta un tap
        touch.current.moved = true;
        e.preventDefault();
        const orb = mode.current === 'orbit' ? orbit.current : freeOrbit.current;
        orb.theta -= dx * 0.005;
        orb.phi -= dy * 0.005;
        const eps = 0.06;
        orb.phi = Math.max(eps, Math.min(Math.PI - eps, orb.phi));
      }
    };
    const end = (e: TouchEvent) => { if (e.touches.length === 0) touch.current = null; else begin(e); };
    el.addEventListener('touchstart', begin, { passive: false });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return () => {
      el.removeEventListener('touchstart', begin);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  }, [camera, gl]);

  // Fine del tour: la camera è altrove rispetto a quando siamo stati congelati.
  // Risincronizziamo orientamento (free look) e orbita libera (touch), altrimenti
  // il primo trascinamento farebbe uno scatto verso lo stato vecchio.
  useEffect(() => {
    if (frozen) return;
    euler.current.setFromQuaternion(camera.quaternion);
    const s = new THREE.Spherical().setFromVector3(camera.position.clone().sub(freeOrbit.current.target));
    freeOrbit.current.radius = s.radius;
    freeOrbit.current.theta = s.theta;
    freeOrbit.current.phi = Math.max(0.06, Math.min(Math.PI - 0.06, s.phi));
  }, [frozen, camera]);

  useFrame((_, dt) => {
    // Tour in corso: guida TourController. Allineiamo prevKey così l'uscita dal
    // tour non innesca un fly-to fantasma.
    if (frozen) { prevKey.current = targetKey; mode.current = 'free'; return; }

    // Cambio di bersaglio: entra/esce dal focus.
    if (targetKey !== prevKey.current) {
      prevKey.current = targetKey;
      if (target && targetKey) {
        const radius = PDF_DOT * 14; // distanza di visione attorno al PDF
        const dirToCam = new THREE.Vector3().subVectors(camera.position, target);
        if (dirToCam.lengthSq() < 1e-6) dirToCam.set(0, 0, 1);
        const sph = new THREE.Spherical().setFromVector3(dirToCam);
        orbit.current.radius = radius;
        orbit.current.theta = sph.theta;
        orbit.current.phi = Math.max(0.06, Math.min(Math.PI - 0.06, sph.phi));
        const toPos = new THREE.Vector3()
          .setFromSpherical(new THREE.Spherical(radius, orbit.current.phi, orbit.current.theta))
          .add(target);
        const m = new THREE.Matrix4().lookAt(toPos, target, camera.up);
        flight.current.t = 0;
        flight.current.fromPos.copy(camera.position);
        flight.current.toPos.copy(toPos);
        flight.current.fromQuat.copy(camera.quaternion);
        flight.current.toQuat.setFromRotationMatrix(m);
        mode.current = 'flying';
      } else {
        // Riparti l'orbita libera da dove si trova la camera (rispetto al centro).
        const s = new THREE.Spherical().setFromVector3(camera.position.clone().sub(freeOrbit.current.target));
        freeOrbit.current.radius = s.radius;
        freeOrbit.current.theta = s.theta;
        freeOrbit.current.phi = Math.max(0.06, Math.min(Math.PI - 0.06, s.phi));
        if (usingTouch.current) {
          // Su TOUCH: transizione ANIMATA (come l'entrata nel focus) invece dello
          // scatto. La camera resta dov'è e ruota dolcemente a guardare il centro,
          // poi passa alla modalità libera (orbita attorno all'origine).
          const toPos = new THREE.Vector3()
            .setFromSpherical(new THREE.Spherical(freeOrbit.current.radius, freeOrbit.current.phi, freeOrbit.current.theta))
            .add(freeOrbit.current.target);
          const m = new THREE.Matrix4().lookAt(toPos, freeOrbit.current.target, camera.up);
          flight.current.t = 0;
          flight.current.fromPos.copy(camera.position);
          flight.current.toPos.copy(toPos);
          flight.current.fromQuat.copy(camera.quaternion);
          flight.current.toQuat.setFromRotationMatrix(m);
          mode.current = 'toFree';
        } else {
          mode.current = 'free';
          euler.current.setFromQuaternion(camera.quaternion);
        }
      }
    }

    if (mode.current === 'flying' && target) {
      const f = flight.current;
      f.t += dt;
      const x = Math.min(1, f.t / f.dur);
      const a = easeInOut(x);
      camera.position.lerpVectors(f.fromPos, f.toPos, a);
      camera.quaternion.slerpQuaternions(f.fromQuat, f.toQuat, a);
      if (f.t >= f.dur) mode.current = 'orbit';
      return;
    }

    // Uscita animata dal focus verso la vista libera (touch): stessa easing.
    if (mode.current === 'toFree') {
      const f = flight.current;
      f.t += dt;
      const x = Math.min(1, f.t / f.dur);
      const a = easeInOut(x);
      camera.position.lerpVectors(f.fromPos, f.toPos, a);
      camera.quaternion.slerpQuaternions(f.fromQuat, f.toQuat, a);
      if (f.t >= f.dur) mode.current = 'free';
      return;
    }

    if (mode.current === 'orbit' && target) {
      const o = orbit.current;
      camera.position.setFromSpherical(new THREE.Spherical(o.radius, o.phi, o.theta)).add(target);
      camera.lookAt(target);
      return;
    }

    // FREE mode su TOUCH: orbita attorno al centro del grafo (UX mobile naturale),
    // invece del fly WASD. Raggio/angoli guidati dai gesti (1 dito ruota, pinch zoom).
    if (usingTouch.current) {
      const o = freeOrbit.current;
      camera.position.setFromSpherical(new THREE.Spherical(o.radius, o.phi, o.theta)).add(o.target);
      camera.lookAt(o.target);
      return;
    }

    // FREE mode: movimento WASD (nessun vincolo di raggio → si può uscire).
    const k = keys.current;
    const sprint = (k['ShiftLeft'] || k['ShiftRight']) ? SPRINT : 1;
    const speed = BASE_SPEED * speedRef.current * sprint * Math.min(dt, 0.05);
    const fwd = new THREE.Vector3();
    camera.getWorldDirection(fwd);
    const right = new THREE.Vector3().crossVectors(fwd, camera.up).normalize();
    const move = new THREE.Vector3();
    if (k['KeyW']) move.add(fwd);
    if (k['KeyS']) move.sub(fwd);
    if (k['KeyD']) move.add(right);
    if (k['KeyA']) move.sub(right);
    if (k['Space']) move.y += 1;
    if (k['KeyC']) move.y -= 1;
    if (move.lengthSq() > 0) {
      move.normalize().multiplyScalar(speed);
      camera.position.add(move);
    }
  });
  return null;
}

// Distanza di ripresa adattata alla forma dello schermo. La `fov` di three.js è
// VERTICALE: su uno schermo in verticale (telefono) quella orizzontale si
// stringe di molto e un'inquadratura pensata per il desktop taglierebbe i lati
// (la sfera non ci starebbe). Qui la camera arretra lungo la stessa direzione
// finché l'inquadratura torna piena — così il tour è composto per il telefono,
// non semplicemente adattato.
function framedPos(step: TourStep, camera: THREE.Camera, out: THREE.Vector3): THREE.Vector3 {
  const aspect = (camera as THREE.PerspectiveCamera).aspect || 1;
  out.subVectors(step.pos, step.look);
  if (aspect < 1) out.multiplyScalar(Math.min(1 / aspect, 2.2)); // tetto: niente riprese lunarissime
  return out.add(step.look);
}

// Camera del tour guidato: per ogni tappa vola dalla posizione corrente a quella
// della tappa (stessa easing del fly-to sul documento), poi sosta con una lenta
// deriva orbitale attorno al punto guardato — l'inquadratura non resta mai
// immobile. A sosta finita chiama onDone (una volta sola) e si passa alla tappa
// successiva.
function TourController({ step, stepIndex, onDone }: {
  step: TourStep | null;
  stepIndex: number;
  onDone: () => void;
}) {
  const { camera } = useThree();
  const t = useRef(0);
  const fired = useRef(false);
  const started = useRef(-1);
  const fromPos = useRef(new THREE.Vector3());
  const fromQuat = useRef(new THREE.Quaternion());
  const toQuat = useRef(new THREE.Quaternion());
  const target = useRef(new THREE.Vector3());
  const offset = useRef(new THREE.Vector3());
  const mat = useRef(new THREE.Matrix4());

  useFrame((_, dt) => {
    if (!step) { started.current = -1; return; }

    // Ricalcolata a ogni frame: se il telefono ruota a metà tappa l'inquadratura
    // si riadatta invece di restare tagliata.
    const tp = framedPos(step, camera, target.current);
    toQuat.current.setFromRotationMatrix(mat.current.lookAt(tp, step.look, camera.up));

    if (started.current !== stepIndex) {
      started.current = stepIndex;
      t.current = 0;
      fired.current = false;
      if (step.snap) { camera.position.copy(tp); camera.quaternion.copy(toQuat.current); }
      fromPos.current.copy(camera.position);
      fromQuat.current.copy(camera.quaternion);
    }

    t.current += dt;
    const travel = step.snap ? 0 : step.travel;
    if (t.current < travel) {
      const a = easeInOut(t.current / travel);
      camera.position.lerpVectors(fromPos.current, tp, a);
      camera.quaternion.slerpQuaternions(fromQuat.current, toQuat.current, a);
      return;
    }

    // Sosta: orbita lentissima attorno al punto guardato (respiro dell'inquadratura).
    const held = t.current - travel;
    offset.current.subVectors(tp, step.look).applyAxisAngle(UP_AXIS, step.orbit * held);
    camera.position.copy(step.look).add(offset.current);
    camera.lookAt(step.look);

    if (held >= step.hold && !fired.current) { fired.current = true; onDone(); }
  });
  return null;
}

// Controller del budget dei video VERI (decoder attivi). Ogni ~0.2s:
// • misura l'FPS (media mobile) e ADATTA il budget: se la scena rallenta lo
//   riduce di 1 (fino a MIN_REAL_VIDEOS), se è fluida lo lascia risalire (fino a
//   MAX_REAL_VIDEOS). Così converge da solo al massimo che l'hardware regge.
// • quando il budget è ridotto (scena affollata/lenta) tiene solo i video
//   DAVANTI alla camera (non dietro) ed entro VIDEO_REAL_DIST → visione pulita.
// • il video del nodo SELEZIONATO è sempre "vero" finché resta selezionato.
// • "sticky" sui già-veri per ridurre il churn dei decoder.
function VideoRealController({ selectedId }: { selectedId: string | null }) {
  const last = useRef(0);
  const fps = useRef(60);
  const budget = useRef(MAX_REAL_VIDEOS);
  const fwd = useRef(new THREE.Vector3());
  const dir = useRef(new THREE.Vector3());

  useFrame((state, dt) => {
    // Media mobile dell'FPS istantaneo: assorbe i singoli spike.
    if (dt > 0) fps.current += (1 / dt - fps.current) * 0.1;

    if (state.clock.elapsedTime - last.current < 0.2) return;
    last.current = state.clock.elapsedTime;

    // Budget adattivo (±1 alla volta → si stabilizza, niente oscillazioni brusche).
    if (fps.current < FPS_SLOW) budget.current = Math.max(MIN_REAL_VIDEOS, budget.current - 1);
    else if (fps.current > FPS_OK) budget.current = Math.min(MAX_REAL_VIDEOS, budget.current + 1);
    const constrained = budget.current < MAX_REAL_VIDEOS;

    const cam = state.camera;
    cam.getWorldDirection(fwd.current);

    const cand: { id: string; score: number }[] = [];
    for (const [id, dist] of videoDist) {
      if (id === selectedId) continue;       // selezionato: forzato a parte, sempre vero
      if (dist > VIDEO_REAL_DIST) continue;
      // facing = quanto il nodo è davanti allo sguardo (1 davanti, -1 dietro).
      let facing = 1;
      const pos = videoPos.get(id);
      if (pos) {
        dir.current.subVectors(pos, cam.position);
        const len = dir.current.length() || 1;
        facing = dir.current.dot(fwd.current) / len;
      }
      // A budget ridotto i video dietro non si caricano proprio.
      if (constrained && facing < FRONT_DOT_MIN) continue;
      // Distanza efficace: chi è davanti vince anche se un po' più lontano.
      let score = dist * (1 + FACING_PENALTY * (1 - facing));
      if (realVideos.has(id)) score *= STICKY_FACTOR; // leggera persistenza
      cand.push({ id, score });
    }
    cand.sort((a, b) => a.score - b.score);
    const chosen = cand.slice(0, budget.current);

    realVideos.clear();
    // Il video del nodo selezionato resta sempre attivo finché è selezionato.
    if (selectedId && videoDist.has(selectedId)) realVideos.add(selectedId);
    for (const c of chosen) realVideos.add(c.id);
  });
  return null;
}

// Gate del video: aggiorna la propria distanza nel registro e mostra il video
// VERO solo se è tra quelli scelti dal controller (vicino + entro il tetto di
// decoder); altrimenti l'anteprima a fotogrammi (nessun decoder).
function VideoBillboard({ id, url, width, nodePos }: { id: string; url: string; width: number; nodePos: THREE.Vector3 }) {
  const { camera } = useThree();
  const [real, setReal] = useState(false);
  // Se il decoder del video vero fallisce/non parte, ripieghiamo sull'anteprima
  // (così non resta nulla a schermo). Si azzera quando il nodo smette di essere
  // scelto, per ritentare il video alla prossima selezione/avvicinamento.
  const [realFailed, setRealFailed] = useState(false);

  useEffect(() => {
    videoPos.set(id, nodePos);
    return () => { videoDist.delete(id); videoPos.delete(id); realVideos.delete(id); };
  }, [id, nodePos]);

  useEffect(() => { if (!real) setRealFailed(false); }, [real]);

  useFrame(() => {
    videoDist.set(id, camera.position.distanceTo(nodePos));
    const r = realVideos.has(id);
    setReal((prev) => (prev === r ? prev : r));
  });

  return real && !realFailed
    ? <VideoScreen url={url} width={width} onError={() => setRealFailed(true)} />
    : <VideoThumbs url={url} width={width} />;
}

// ─── Cattura fotogrammi per l'anteprima dei video lontani ─────
// Una sola volta per URL: carica il video, fa "seek" su THUMB_COUNT istanti e
// cattura ciascun fotogramma in un canvas piccolissimo → texture statiche. Poi
// rilascia il video (nessun decoder resta attivo). Catture limitate in parallelo.
const thumbPromises = new Map<string, Promise<THREE.Texture[]>>();
const thumbQueue: (() => void)[] = [];
let thumbInFlight = 0;
// Texture 1×1 trasparente: valore iniziale del sampler dell'anteprima (evita un
// sampler nullo finché i fotogrammi non sono pronti).
const DUMMY_TEX = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat);
DUMMY_TEX.needsUpdate = true;

// Shader della vignetta radiale (uguale ai video): sfuma a trasparente ai bordi.
const VIGNETTE_VERT = `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const VIGNETTE_FRAG = `
  uniform sampler2D map;
  uniform float uOpacity;
  varying vec2 vUv;
  void main() {
    vec4 c = texture2D(map, vUv);
    vec2 d = vUv - 0.5;
    float dist = length(d) * 1.41421356;
    float alpha = 1.0 - smoothstep(0.35, 0.85, dist);
    gl_FragColor = vec4(c.rgb, c.a * alpha * uOpacity);
  }
`;

function pumpThumbQueue() {
  while (thumbInFlight < MAX_THUMB_CONCURRENCY && thumbQueue.length > 0) {
    thumbInFlight++;
    thumbQueue.shift()!();
  }
}

function captureThumbs(url: string): Promise<THREE.Texture[]> {
  return new Promise<THREE.Texture[]>((resolve, reject) => {
    const task = () => {
      const v = document.createElement('video');
      v.src = url;
      v.crossOrigin = 'anonymous';
      v.muted = true;
      v.playsInline = true;
      v.preload = 'auto';
      const textures: THREE.Texture[] = [];
      let times: number[] = [];
      let idx = 0;
      let settled = false;

      const cleanup = () => { v.pause(); v.removeAttribute('src'); v.load(); thumbInFlight--; pumpThumbQueue(); };
      const succeed = () => { if (settled) return; settled = true; cleanup(); resolve(textures); };
      const fail = () => { if (settled) return; settled = true; cleanup(); reject(new Error('thumb capture failed')); };
      // Salvagente: se i seek non rispondono, esci con ciò che si è catturato.
      const guard = setTimeout(() => (textures.length ? succeed() : fail()), 12000);
      const done = (fn: () => void) => { clearTimeout(guard); fn(); };

      const drawCurrent = () => {
        const ar = v.videoWidth && v.videoHeight ? v.videoHeight / v.videoWidth : 9 / 16;
        const w = THUMB_WIDTH;
        const h = Math.max(1, Math.round(w * ar));
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(v, 0, 0, w, h);
        const t = new THREE.CanvasTexture(canvas);
        t.minFilter = THREE.LinearFilter;
        t.magFilter = THREE.LinearFilter;
        t.userData.aspect = v.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : 16 / 9;
        textures.push(t);
      };
      const seekNext = () => {
        if (idx >= times.length) { done(succeed); return; }
        v.currentTime = times[idx++];
      };

      v.addEventListener('error', () => done(fail));
      v.addEventListener('loadedmetadata', () => {
        const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 1;
        // Istanti distribuiti (evita primo/ultimo frame spesso neri).
        times = Array.from({ length: THUMB_COUNT }, (_, i) => dur * ((i + 1) / (THUMB_COUNT + 1)));
        seekNext();
      });
      v.addEventListener('seeked', () => {
        try { drawCurrent(); } catch { /* ignora un frame illeggibile */ }
        seekNext();
      });
      v.load();
    };
    thumbQueue.push(task);
    pumpThumbQueue();
  });
}

function getThumbs(url: string): Promise<THREE.Texture[]> {
  let p = thumbPromises.get(url);
  if (!p) {
    // In caso di errore rimuoviamo dalla cache così un futuro re-mount può
    // ritentare (altrimenti un fallimento singolo lascerebbe il video "vuoto").
    p = captureThumbs(url).catch((e) => { thumbPromises.delete(url); throw e; });
    thumbPromises.set(url, p);
  }
  return p;
}

// Anteprima dei video lontani: alterna i fotogrammi catturati (illusione di
// movimento) a costo quasi nullo — nessun decoder. Lo scambio di texture è
// imperativo (no re-render). Mostra un placeholder finché i fotogrammi non sono
// pronti.
function VideoThumbs({ url, width }: { url: string; width: number }) {
  const thumbsRef = useRef<THREE.Texture[]>([]);
  const acc = useRef(0);
  const idx = useRef(0);
  const [aspect, setAspect] = useState(16 / 9);

  // Stesso materiale a vignetta dei video: il fotogramma corrente è nell'uniform
  // `map`, lo scambiamo imperativamente; `uOpacity` resta 0 finché non è pronto.
  const material = useMemo(() => new THREE.ShaderMaterial({
    uniforms: { map: { value: DUMMY_TEX }, uOpacity: { value: 0 } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    vertexShader: VIGNETTE_VERT,
    fragmentShader: VIGNETTE_FRAG,
  }), []);

  useEffect(() => {
    let alive = true;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout>;
    // Ritenta qualche volta: una cattura fallita (seek non risponde, decoder
    // occupato) lascerebbe altrimenti il nodo invisibile per sempre.
    const load = () => {
      getThumbs(url).then((ts) => {
        if (!alive || ts.length === 0) return;
        thumbsRef.current = ts;
        const a = (ts[0].userData as { aspect?: number }).aspect;
        if (a) setAspect(a);
        material.uniforms.map.value = ts[0];
        material.uniforms.uOpacity.value = 1;
      }).catch(() => {
        if (alive && attempt < 3) { attempt++; timer = setTimeout(load, 2000); }
      });
    };
    load();
    return () => { alive = false; clearTimeout(timer); };
  }, [url, material]);

  useFrame((_, dt) => {
    const ts = thumbsRef.current;
    if (ts.length < 2) return;
    acc.current += dt;
    if (acc.current < THUMB_INTERVAL) return;
    acc.current = 0;
    idx.current = (idx.current + 1) % ts.length;
    material.uniforms.map.value = ts[idx.current];
  });

  useEffect(() => () => { material.dispose(); }, [material]);

  const h = width / aspect;
  return (
    <Billboard position={[0, -(PDF_DOT * 1.6 + h / 2), 0]}>
      <mesh material={material}>
        <planeGeometry args={[width, h]} />
      </mesh>
    </Billboard>
  );
}

// Schermo video VERO (decoder attivo): piano 2D che guarda sempre la camera,
// video in loop continuo senza audio, con vignetta radiale ai bordi. Montato solo
// da vicino, quindi pochi alla volta.
function VideoScreen({ url, width, onError }: { url: string; width: number; onError?: () => void }) {
  const [aspect, setAspect] = useState(16 / 9);

  const video = useMemo(() => {
    const v = document.createElement('video');
    v.src = url;
    v.crossOrigin = 'anonymous';
    v.loop = true;
    v.muted = true;
    v.defaultMuted = true;
    v.playsInline = true;
    v.autoplay = true;
    v.preload = 'auto';
    v.addEventListener('loadedmetadata', () => {
      if (v.videoWidth && v.videoHeight) setAspect(v.videoWidth / v.videoHeight);
    });
    v.addEventListener('error', () => onError?.());
    v.play().catch(() => { /* autoplay muted: ignora eventuali blocchi */ });
    return v;
    // onError è stabile (deriva da setState): non serve tra le dipendenze.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  // Salvagente: se il decoder non raggiunge dati riproducibili (il browser ne
  // "droppa" alcuni quando sono troppi), ripieghiamo sull'anteprima.
  useEffect(() => {
    if (video.readyState >= 2) return;
    const t = setTimeout(() => { if (video.readyState < 2) onError?.(); }, 6000);
    return () => clearTimeout(t);
  }, [video, onError]);

  const texture = useMemo(() => {
    const t = new THREE.VideoTexture(video);
    t.minFilter = THREE.LinearFilter;
    t.magFilter = THREE.LinearFilter;
    return t;
  }, [video]);

  const material = useMemo(() => new THREE.ShaderMaterial({
    uniforms: { map: { value: texture }, uOpacity: { value: 1 } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    vertexShader: VIGNETTE_VERT,
    fragmentShader: VIGNETTE_FRAG,
  }), [texture]);

  useFrame(() => { if (video.readyState >= 2) texture.needsUpdate = true; });

  useEffect(() => () => {
    video.pause();
    video.removeAttribute('src');
    video.load();
    texture.dispose();
    material.dispose();
  }, [video, texture, material]);

  const h = width / aspect;
  return (
    <Billboard position={[0, -(PDF_DOT * 1.6 + h / 2), 0]}>
      <mesh material={material}>
        <planeGeometry args={[width, h]} />
      </mesh>
    </Billboard>
  );
}

// Curved 3D connection: quadratic Bézier with a perpendicular bulge.
function curveOf(from: THREE.Vector3, to: THREE.Vector3): THREE.QuadraticBezierCurve3 {
  const dir = to.clone().sub(from);
  const len = dir.length() || 1;
  const ndir = dir.clone().multiplyScalar(1 / len);
  let up = new THREE.Vector3(0, 1, 0);
  if (Math.abs(ndir.dot(up)) > 0.9) up = new THREE.Vector3(1, 0, 0);
  const perp = ndir.clone().cross(up).normalize();
  const ctrl = from.clone().add(to).multiplyScalar(0.5).add(perp.multiplyScalar(len * 0.22));
  return new THREE.QuadraticBezierCurve3(from, ctrl, to);
}

// Come curveOf, ma "apre a ventaglio" più archi tra la stessa coppia: ruota la
// direzione del rigonfiamento attorno all'asse from→to in base a index/count,
// così N connessioni diverse tra due documenti non si sovrappongono.
function curveOfFan(from: THREE.Vector3, to: THREE.Vector3, index: number, count: number): THREE.QuadraticBezierCurve3 {
  if (count <= 1) return curveOf(from, to);
  const dir = to.clone().sub(from);
  const len = dir.length() || 1;
  const ndir = dir.clone().multiplyScalar(1 / len);
  let up = new THREE.Vector3(0, 1, 0);
  if (Math.abs(ndir.dot(up)) > 0.9) up = new THREE.Vector3(1, 0, 0);
  const perp = ndir.clone().cross(up).normalize();
  // Distribuisce gli archi su un arco angolare attorno all'asse (±120°).
  const angle = (index / (count - 1) - 0.5) * (Math.PI * 1.33);
  perp.applyAxisAngle(ndir, angle);
  // Rigonfiamento leggermente variabile per separare anche in profondità.
  const bulge = len * (0.2 + 0.05 * (index % 3));
  const ctrl = from.clone().add(to).multiplyScalar(0.5).add(perp.multiplyScalar(bulge));
  return new THREE.QuadraticBezierCurve3(from, ctrl, to);
}

// Singola connessione documento → categoria. Una "tube" invisibile e spessa fa
// da bersaglio facile per il mouse (user-friendly), mentre la linea visibile si
// illumina finché ci passi sopra.
function Connection({ w, from, to, highlighted, onOver, onMove, onOut }: {
  w: number; from: THREE.Vector3; to: THREE.Vector3; highlighted: boolean;
  onOver: (e: { nativeEvent: PointerEvent }) => void;
  onMove: (e: { nativeEvent: PointerEvent }) => void;
  onOut: () => void;
}) {
  const curve = useMemo(() => curveOf(from, to), [from, to]);
  const points = useMemo(() => curve.getPoints(28), [curve]);
  return (
    <group
      onPointerOver={(e) => { e.stopPropagation(); onOver(e); }}
      onPointerMove={(e) => { e.stopPropagation(); onMove(e); }}
      onPointerOut={() => onOut()}
    >
      {/* Bersaglio di hover: invisibile ma spesso, così è facile passarci sopra. */}
      <mesh>
        <tubeGeometry args={[curve, 24, 40, 6, false]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      <Line
        points={points}
        worldUnits
        color={highlighted ? '#8fd0ff' : LINK_COLOR}
        lineWidth={(highlighted ? 3.5 + w * 3 : 1 + w * 1.2) * LW}
        transparent
        opacity={highlighted ? 1 : 0.5}
      />
    </group>
  );
}

// Un lato del pannello connessione: titolo del documento, frase verbatim e
// pulsante per aprire quel PDF con la frase evidenziata.
function EdgeSide({ titolo, url, snippet, onOpenPdf }: {
  titolo: string; url: string | null; snippet: string | null;
  onOpenPdf?: (url: string, titolo: string, highlight: string) => void;
}) {
  return (
    <div className="rounded-xl p-3" style={{ background: 'rgba(255,255,255,0.04)' }}>
      <div className="flex items-center gap-2 mb-1">
        <span className="material-symbols-outlined text-[16px]" style={{ color: DOC_LINK_COLOR }}>description</span>
        <span className="text-[13px] font-semibold truncate" title={titolo}>{titolo}</span>
      </div>
      {snippet
        ? <p className="text-[12.5px] leading-snug text-on-surface-variant" style={{ fontStyle: 'italic' }}>“{snippet}”</p>
        : <p className="text-[12px] text-on-surface-variant/60">No sentence quoted.</p>}
      {url && onOpenPdf && (
        <button
          type="button"
          onClick={() => onOpenPdf(url, titolo, snippet ?? '')}
          className="mt-2 text-[12px] text-on-primary bg-primary/90 hover:bg-primary rounded-lg py-1.5 px-3 transition flex items-center gap-1"
        >
          <span className="material-symbols-outlined text-[16px]">find_in_page</span> Open in PDF
        </button>
      )}
    </div>
  );
}

// Connessione concettuale doc↔doc: sempre visibile (sottile, ambra, opacità ∝
// forza), con una "tube" invisibile spessa come bersaglio facile per il mouse;
// si illumina all'hover e all'apertura del pannello.
// Connessione PROPOSTA dall'AI, non ancora salvata. Si distingue a colpo
// d'occhio da quelle reali: tratteggiata e con un respiro luminoso se accettata,
// spenta e grigia se scartata — così l'anteprima si legge senza leggenda. Il
// click sull'arco cambia la scelta.
const PREVIEW_OFF_COLOR = new THREE.Color('#6b7090');
function PreviewConnection({ from, to, arcIndex, arcCount, color, strength, accepted, focused, onOver, onMove, onOut, onClick }: {
  from: THREE.Vector3; to: THREE.Vector3; arcIndex: number; arcCount: number;
  color: string; strength: number; accepted: boolean; focused: boolean;
  onOver: (e: { nativeEvent: PointerEvent }) => void;
  onMove: (e: { nativeEvent: PointerEvent }) => void;
  onOut: () => void;
  onClick: () => void;
}) {
  const curve = useMemo(() => curveOfFan(from, to, arcIndex, arcCount), [from, to, arcIndex, arcCount]);
  const points = useMemo(() => curve.getPoints(32), [curve]);
  // Stesso bersaglio "generoso" degli archi reali: tratto centrale, estremi
  // liberi così l'hover dei nodi PDF continua a vincere.
  const hoverCurve = useMemo(() => {
    const N = 22;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= N; i++) pts.push(curve.getPoint(0.16 + 0.68 * (i / N)));
    return new THREE.CatmullRomCurve3(pts);
  }, [curve]);
  const onColor = useMemo(() => new THREE.Color(color), [color]);
  const hiColor = useMemo(() => new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.35), [color]);
  const w = Math.max(0, Math.min(1, strength));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const lineRef = useRef<any>(null);
  // Comparsa morbida: la proposta "sboccia" invece di apparire di scatto.
  const grow = useRef(0);

  useFrame((state, dt) => {
    const ln = lineRef.current;
    if (!ln) return;
    grow.current = THREE.MathUtils.damp(grow.current, 1, 6, dt);
    // Respiro: solo le proposte ACCETTATE pulsano — le scartate restano ferme e
    // opache appena quel tanto che basta a ricordare che si possono recuperare.
    const pulse = 0.62 + 0.3 * Math.sin(state.clock.elapsedTime * 2.6);
    const fade = Math.min(1, grow.current * 1.5);
    ln.material.opacity = (accepted ? (focused ? 1 : pulse) : focused ? 0.5 : 0.2) * fade;
    ln.material.linewidth = (accepted ? (focused ? 3.4 : 1.5 + w * 1.6) : 0.9) * LW;
    ln.material.color.copy(accepted ? (focused ? hiColor : onColor) : PREVIEW_OFF_COLOR);
  });

  return (
    <group
      onPointerOver={(e) => { e.stopPropagation(); onOver(e); }}
      onPointerMove={(e) => { e.stopPropagation(); onMove(e); }}
      onPointerOut={() => onOut()}
      onClick={(e) => { e.stopPropagation(); onClick(); }}
    >
      <mesh>
        <tubeGeometry args={[hoverCurve, 20, 52, 6, false]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      <Line
        ref={lineRef}
        points={points}
        worldUnits
        dashed
        dashSize={PDF_DOT * 1.6}
        gapSize={PDF_DOT * 1.1}
        color={color}
        lineWidth={(1.5 + w * 1.6) * LW}
        transparent
        opacity={0}
        toneMapped={false}
      />
    </group>
  );
}

function DocConnection({ from, to, arcIndex, arcCount, revealDelay, show, color, strength, highlighted, dimmed, onOver, onMove, onOut, onClick }: {
  from: THREE.Vector3; to: THREE.Vector3; arcIndex: number; arcCount: number; revealDelay: number; show: boolean; color: string; strength: number; highlighted: boolean; dimmed: boolean;
  onOver: (e: { nativeEvent: PointerEvent }) => void;
  onMove: (e: { nativeEvent: PointerEvent }) => void;
  onOut: () => void;
  onClick: () => void;
}) {
  const curve = useMemo(() => curveOfFan(from, to, arcIndex, arcCount), [from, to, arcIndex, arcCount]);
  const initPoints = useMemo(() => curve.getPoints(32), [curve]);
  // Bersaglio di hover GENEROSO: una "tube" invisibile spessa sul TRATTO CENTRALE
  // della curva (lascia liberi gli estremi vicino ai nodi, così l'hover del nodo
  // PDF vince comunque). Non serve essere esattamente sopra la linea.
  const hoverCurve = useMemo(() => {
    const N = 22;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= N; i++) pts.push(curve.getPoint(0.16 + 0.68 * (i / N)));
    return new THREE.CatmullRomCurve3(pts);
  }, [curve]);
  // All'hover schiariamo leggermente lo stesso colore (più brillante).
  const baseColor = useMemo(() => new THREE.Color(color), [color]);
  const hiColor = useMemo(() => new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.2), [color]);
  const w = Math.max(0, Math.min(1, strength));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const lineRef = useRef<any>(null);
  const p = useRef(0);                         // 0 = ritirata, 1 = costruita
  const prevShow = useRef<boolean | null>(null);
  const transStart = useRef(0);

  // Comparsa/ritiro "a ponte": la linea CRESCE dal nodo A verso B (show) o si
  // RITIRA verso A (hide), con opacità in dissolvenza, ritardata di revealDelay
  // così le connessioni appaiono/spariscono una alla volta.
  useFrame((state, dt) => {
    const ln = lineRef.current;
    if (!ln) return;
    if (prevShow.current !== show) { prevShow.current = show; transStart.current = state.clock.elapsedTime; }
    const gate = state.clock.elapsedTime - transStart.current - revealDelay;
    const target = show ? 1 : 0;
    if (gate >= 0 && p.current !== target) {
      p.current = THREE.MathUtils.damp(p.current, target, 7, dt);
      if (Math.abs(p.current - target) < 0.003) p.current = target;
    }
    const pv = p.current;
    const arr = new Float32Array(33 * 3);
    for (let i = 0; i <= 32; i++) {
      const pt = curve.getPoint((i / 32) * pv);
      arr[i * 3] = pt.x; arr[i * 3 + 1] = pt.y; arr[i * 3 + 2] = pt.z;
    }
    ln.geometry.setPositions(arr);
    const fade = Math.min(1, pv * 4);
    const base = dimmed ? 0.12 : highlighted ? 1 : 0.7 + w * 0.3;
    ln.material.opacity = base * fade;
    ln.material.linewidth = (highlighted ? 3.6 + w * 2.7 : 1.25 + w * 1.8) * LW;
    ln.material.color.copy(highlighted ? hiColor : baseColor);
  });

  return (
    <group
      onPointerOver={(e) => { e.stopPropagation(); onOver(e); }}
      onPointerMove={(e) => { e.stopPropagation(); onMove(e); }}
      onPointerOut={() => onOut()}
      onClick={(e) => { e.stopPropagation(); onClick(); }}
    >
      <mesh>
        <tubeGeometry args={[hoverCurve, 20, 52, 6, false]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      <Line
        ref={lineRef}
        points={initPoints}
        worldUnits
        color={color}
        lineWidth={(1.25 + w * 1.8) * LW}
        transparent
        opacity={0}
        toneMapped={false}
      />
    </group>
  );
}

const BUNDLE_COLOR = '#ffffff'; // bianco: indica un "fascio" di più connessioni
const BADGE_FONT = PDF_DOT * 0.93; // badge ×N dei fasci, legato al pallino (non a R)

// Punto di controllo della Bézier di un arco, interpolato per "apertura" t∈[0,1]:
// t=0 → curva-base (tutti gli archi coincidono = una linea sola); t=1 → ventaglio.
function fanControlPoint(from: THREE.Vector3, to: THREE.Vector3, index: number, count: number, t: number): THREE.Vector3 {
  const dir = new THREE.Vector3().subVectors(to, from);
  const len = dir.length() || 1;
  const ndir = dir.multiplyScalar(1 / len);
  let up = new THREE.Vector3(0, 1, 0);
  if (Math.abs(ndir.dot(up)) > 0.9) up = new THREE.Vector3(1, 0, 0);
  const perp = new THREE.Vector3().crossVectors(ndir, up).normalize();
  const angle = count > 1 ? (index / (count - 1) - 0.5) * (Math.PI * 1.33) : 0;
  perp.applyAxisAngle(ndir, angle * t);
  const bulge = len * (0.22 * (1 - t) + (0.2 + 0.05 * (index % 3)) * t);
  return new THREE.Vector3().addVectors(from, to).multiplyScalar(0.5).addScaledVector(perp, bulge);
}
// Campiona la Bézier quadratica in Vector3[] (per il prop iniziale di <Line>).
function fanPointsAt(from: THREE.Vector3, to: THREE.Vector3, index: number, count: number, t: number, n: number): THREE.Vector3[] {
  const c = fanControlPoint(from, to, index, count, t);
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n; const a = (1 - u) * (1 - u); const b = 2 * (1 - u) * u; const d = u * u;
    pts.push(new THREE.Vector3(a * from.x + b * c.x + d * to.x, a * from.y + b * c.y + d * to.y, a * from.z + b * c.z + d * to.z));
  }
  return pts;
}
// Campiona la stessa Bézier come Float32Array piatto (per setPositions ogni frame).
function fanPositionsFlat(from: THREE.Vector3, to: THREE.Vector3, index: number, count: number, t: number, n: number): Float32Array {
  const c = fanControlPoint(from, to, index, count, t);
  const arr = new Float32Array((n + 1) * 3);
  for (let i = 0; i <= n; i++) {
    const u = i / n; const a = (1 - u) * (1 - u); const b = 2 * (1 - u) * u; const d = u * u;
    arr[i * 3] = a * from.x + b * c.x + d * to.x;
    arr[i * 3 + 1] = a * from.y + b * c.y + d * to.y;
    arr[i * 3 + 2] = a * from.z + b * c.z + d * to.z;
  }
  return arr;
}

const ARC_SEGMENTS = 24;

// Singolo arco animato dentro un fascio: la sua linea si morfa dalla curva-base
// (t=0, sovrapposta alle altre) al ventaglio (t=1), apparendo in dissolvenza.
// Il bersaglio di hover (tube) è fisso sulla posizione "aperta" e si attiva solo
// quando il fascio è abbastanza aperto.
function AnimArc({ edge, openRef, highlighted, dimmed, onOver, onMove, onOut, onClick }: {
  edge: DocEdge; openRef: React.MutableRefObject<number>; highlighted: boolean; dimmed: boolean;
  onOver: (e: { nativeEvent: PointerEvent }) => void;
  onMove: (e: { nativeEvent: PointerEvent }) => void;
  onOut: () => void;
  onClick: () => void;
}) {
  const { from, to, arcIndex, arcCount, conn } = edge;
  const color = colorByKind(conn.kind);
  const w = Math.max(0, Math.min(1, conn.strength));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const lineRef = useRef<any>(null);
  const tubeRef = useRef<THREE.Mesh>(null);
  const lastT = useRef(-1);
  const baseColor = useMemo(() => new THREE.Color(color), [color]);
  const hiColor = useMemo(() => new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.2), [color]);
  const initPoints = useMemo(() => fanPointsAt(from, to, arcIndex, arcCount, 0, ARC_SEGMENTS), [from, to, arcIndex, arcCount]);
  const tubeGeom = useMemo(() => {
    const fan = curveOfFan(from, to, arcIndex, arcCount);
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 22; i++) pts.push(fan.getPoint(0.18 + 0.64 * (i / 22)));
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 20, 26, 6, false);
  }, [from, to, arcIndex, arcCount]);
  useEffect(() => () => tubeGeom.dispose(), [tubeGeom]);

  useFrame(() => {
    const t = openRef.current;
    if (tubeRef.current) tubeRef.current.visible = t > 0.4;
    const ln = lineRef.current;
    if (!ln) return;
    const fade = Math.min(1, Math.max(0, (t - 0.04) / 0.5));
    const base = dimmed ? 0.12 : highlighted ? 1 : 0.7 + w * 0.3;
    ln.material.opacity = base * fade;
    ln.material.linewidth = (highlighted ? 3.6 + w * 2.7 : 1.25 + w * 1.8) * LW;
    ln.material.color.copy(highlighted ? hiColor : baseColor);
    if (Math.abs(t - lastT.current) > 0.002) {
      lastT.current = t;
      ln.geometry.setPositions(fanPositionsFlat(from, to, arcIndex, arcCount, t, ARC_SEGMENTS));
    }
  });

  return (
    <group
      onPointerOver={(e) => { e.stopPropagation(); onOver(e); }}
      onPointerMove={(e) => { e.stopPropagation(); onMove(e); }}
      onPointerOut={() => onOut()}
      onClick={(e) => { e.stopPropagation(); onClick(); }}
    >
      <mesh ref={tubeRef} geometry={tubeGeom} visible={false}>
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      <Line ref={lineRef} points={initPoints} worldUnits color={color} lineWidth={1.5 * LW} transparent opacity={0} toneMapped={false} />
    </group>
  );
}

// Fascio di connessioni tra due documenti: una linea neutra con badge "×N" che,
// all'hover, si APRE con animazione nei singoli archi (e si richiude allontanando
// il mouse). Un click la "fissa" aperta (pinned); il click fuori la richiude
// (gestito dal genitore via onPointerMissed).
function Bundle({ edges, revealDelay, show, pinned, highlightedId, openId, focusedId, onPin, tip, clearTip, setHoverNodes, onArcEnter, onArcLeave, onArcClick }: {
  edges: DocEdge[]; revealDelay: number; show: boolean; pinned: boolean; highlightedId: string | null; openId: string | null; focusedId: string | null;
  onPin: () => void;
  tip: (e: { nativeEvent: PointerEvent }, title: string, lines: string[]) => void;
  clearTip: () => void;
  setHoverNodes: (n: readonly [string, string] | null) => void;
  onArcEnter: (id: string) => void;
  onArcLeave: () => void;
  onArcClick: (e: DocEdge) => void;
}) {
  const e0 = edges[0];
  const count = edges.length;
  const { from, to } = e0;
  const pairNodes: readonly [string, string] = [e0.conn.fileAId, e0.conn.fileBId];
  // Il fascio è "sbiadito" se il focus è su una connessione di un'altra coppia.
  const bundleDimmed = focusedId !== null && !edges.some((e) => e.conn.id === focusedId);
  const openRef = useRef(0);
  const [hovered, setHovered] = useState(false);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const markOver = () => { if (hoverTimer.current) { clearTimeout(hoverTimer.current); hoverTimer.current = null; } setHovered(true); };
  const markOut = () => { if (hoverTimer.current) clearTimeout(hoverTimer.current); hoverTimer.current = setTimeout(() => setHovered(false), 130); };
  useEffect(() => () => { if (hoverTimer.current) clearTimeout(hoverTimer.current); }, []);

  const target = (hovered || pinned) ? 1 : 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const baseRef = useRef<any>(null);
  const badgeRef = useRef<THREE.Group>(null);
  const rpv = useRef(0);                        // reveal 0→1 (comparsa/ritiro)
  const prevShow = useRef<boolean | null>(null);
  const transStart = useRef(0);

  const curve = useMemo(() => curveOf(from, to), [from, to]);
  const basePoints = useMemo(() => curve.getPoints(32), [curve]);
  const mid = useMemo(() => curve.getPoint(0.5), [curve]);
  // Bersaglio di hover GENEROSO per la riga chiusa: tube spessa, così basta
  // passarci vicino (non esattamente sopra) per aprire il fascio.
  const anchorGeom = useMemo(() => {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 22; i++) pts.push(curve.getPoint(0.16 + 0.68 * (i / 22)));
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 20, 70, 6, false);
  }, [curve]);
  useEffect(() => () => anchorGeom.dispose(), [anchorGeom]);
  const wMax = Math.max(...edges.map((e) => Math.max(0, Math.min(1, e.conn.strength))));
  const titles = `${e0.titoloA} ↔ ${e0.titoloB}`;

  useFrame((state, dt) => {
    // Comparsa/ritiro "a ponte" della linea-base del fascio (gli archi restano
    // chiusi finché non ci passi sopra), ritardata di revealDelay.
    if (prevShow.current !== show) { prevShow.current = show; transStart.current = state.clock.elapsedTime; }
    const gate = state.clock.elapsedTime - transStart.current - revealDelay;
    const revTarget = show ? 1 : 0;
    if (gate >= 0 && rpv.current !== revTarget) {
      rpv.current = THREE.MathUtils.damp(rpv.current, revTarget, 7, dt);
      if (Math.abs(rpv.current - revTarget) < 0.003) rpv.current = revTarget;
    }
    const rp = rpv.current;
    if (baseRef.current) {
      const arr = new Float32Array(33 * 3);
      for (let i = 0; i <= 32; i++) {
        const pt = curve.getPoint((i / 32) * rp);
        arr[i * 3] = pt.x; arr[i * 3 + 1] = pt.y; arr[i * 3 + 2] = pt.z;
      }
      baseRef.current.geometry.setPositions(arr);
    }
    const revFade = Math.min(1, rp * 4);

    const cur = openRef.current;
    let next = cur + (target - cur) * Math.min(1, dt * 8); // ease esponenziale
    if (Math.abs(next - target) < 0.002) next = target;
    openRef.current = next;
    const t = next;
    const dim = bundleDimmed ? 0.22 : 1;
    if (baseRef.current) baseRef.current.material.opacity = (0.55 + wMax * 0.3) * Math.max(0, 1 - t * 1.4) * dim * revFade;
    if (badgeRef.current) badgeRef.current.visible = t < 0.6 && !bundleDimmed && rp >= 1;
  });

  return (
    <group>
      {/* Bersaglio di hover invisibile sulla curva-base: tiene aperto il fascio
          finché il mouse vi resta sopra, e col click lo fissa. */}
      <mesh
        geometry={anchorGeom}
        onPointerOver={(e) => { e.stopPropagation(); markOver(); setHoverNodes(pairNodes); if (openRef.current < 0.5) tip(e, `${count} connections`, [titles, 'Click to keep open']); }}
        onPointerMove={(e) => { e.stopPropagation(); markOver(); if (openRef.current < 0.5) tip(e, `${count} connections`, [titles, 'Click to keep open']); }}
        onPointerOut={() => { markOut(); setHoverNodes(null); clearTip(); }}
        onClick={(e) => { e.stopPropagation(); onPin(); }}
      >
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      {/* Linea neutra del fascio: sfuma man mano che si apre. */}
      <Line ref={baseRef} points={basePoints} worldUnits color={BUNDLE_COLOR} lineWidth={(2.6 + wMax * 2.6) * LW} transparent opacity={0} toneMapped={false} />
      {/* Badge col conteggio: visibile quando il fascio è chiuso. */}
      <group ref={badgeRef}>
        <Billboard position={mid}>
          <Text fontSize={BADGE_FONT} anchorX="center" anchorY="middle" color="#0b1020" outlineWidth={BADGE_FONT * 0.16} outlineColor={BUNDLE_COLOR}>
            {`×${count}`}
          </Text>
        </Billboard>
      </group>
      {/* Archi animati che si aprono a ventaglio. */}
      {edges.map((e) => (
        <AnimArc
          key={e.conn.id}
          edge={e}
          openRef={openRef}
          highlighted={highlightedId === e.conn.id || openId === e.conn.id}
          dimmed={focusedId !== null && focusedId !== e.conn.id}
          onOver={(ev) => { markOver(); onArcEnter(e.conn.id); setHoverNodes(pairNodes); tip(ev, e.conn.concept, [`${e.titoloA} ↔ ${e.titoloB}`, 'Click to see the sentences']); }}
          onMove={(ev) => { markOver(); tip(ev, e.conn.concept, [`${e.titoloA} ↔ ${e.titoloB}`, 'Click to see the sentences']); }}
          onOut={() => { markOut(); onArcLeave(); setHoverNodes(null); clearTip(); }}
          onClick={() => onArcClick(e)}
        />
      ))}
    </group>
  );
}

function topCats(n: GraphNode): string[] {
  if (!n.categorie) return [];
  return Object.entries(n.categorie).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, w]) => `${name} · ${Math.round(w * 100)}%`);
}
