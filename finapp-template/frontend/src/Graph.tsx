// src/Graph.tsx — knowledge map.
// Documents have a CONSTANT on-screen size (they don't scale with zoom): the
// space grows, the documents stay small → a large area to place them.
// The only connections drawn are between a document and its MACRO-categories
// (continents), shown on demand when a node is clicked or hovered.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CategoryPosition, GraphData, GraphNode } from './api';

interface Props {
  data: GraphData;
  categories: CategoryPosition[];
  onSelect: (node: GraphNode) => void;
  onDeselect?: () => void;
  selectedId?: string | null;
  focusId?: string | null;
  query?: string;
}

interface View { zoom: number; tx: number; ty: number; }

const WORLD_R = 6800;     // internal units (do not affect on-screen element size)

export function Graph({ data, categories, onSelect, onDeselect, selectedId, focusId, query = '' }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 1200, h: 800 });
  const [view, setView] = useState<View>({ zoom: 0.05, tx: 0, ty: 0 });
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; node: GraphNode } | null>(null);
  const [poleTip, setPoleTip] = useState<{ x: number; y: number; name: string } | null>(null);
  // Pan attivo: posizione iniziale (per capire se è un tap) + flag "spostato".
  const drag = useRef<{ sx: number; sy: number; moved: boolean } | null>(null);
  // Multi-touch: puntatori attivi e stato del pinch (due dita → zoom).
  const pointers = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinch = useRef<{ dist: number } | null>(null);
  const gestureMoved = useRef(false);
  const didFit = useRef(false);
  const centered = useRef(false);

  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver((e) => setSize({ w: e[0].contentRect.width, h: e[0].contentRect.height }));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);

  const continents = useMemo(() => [...new Set(categories.map((c) => c.continent))], [categories]);
  const hueOf = useMemo(() => {
    const m = new Map<string, number>();
    continents.forEach((c, i) => m.set(c, Math.round((i / Math.max(1, continents.length)) * 360)));
    return m;
  }, [continents]);
  const color = (continent: string, l = 72, s = 78) => `hsl(${hueOf.get(continent) ?? 262} ${s}% ${l}%)`;

  const catMap = useMemo(() => {
    const m = new Map<string, CategoryPosition>();
    for (const c of categories) m.set(c.name, c);
    return m;
  }, [categories]);

  const dataR = useMemo(() => {
    let r = 1;
    for (const c of categories) r = Math.max(r, Math.hypot(c.x, c.y));
    return r;
  }, [categories]);
  const scale = WORLD_R / dataR;
  const px = (v: number) => v * scale;

  const nodePts = useMemo(() => {
    const m = new Map<string, { x: number; y: number }>();
    for (const n of data.nodes) if (n.x != null && n.y != null) m.set(n.id, { x: px(n.x), y: px(n.y) });
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.nodes, scale]);

  // Continent label position (mean angle) + anchor (centroid of its categories).
  const macro = useMemo(() => {
    const acc = new Map<string, { sx: number; sy: number; n: number }>();
    for (const c of categories) {
      const a = acc.get(c.continent) ?? { sx: 0, sy: 0, n: 0 };
      a.sx += c.x; a.sy += c.y; a.n += 1;
      acc.set(c.continent, a);
    }
    return [...acc.entries()].map(([continent, a]) => {
      const ang = Math.atan2(a.sy, a.sx);
      return {
        continent,
        lx: Math.cos(ang) * WORLD_R * 1.04,
        ly: Math.sin(ang) * WORLD_R * 1.04,
        anchor: (Math.cos(ang) > 0.25 ? 'start' : Math.cos(ang) < -0.25 ? 'end' : 'middle') as 'start' | 'middle' | 'end',
      };
    });
  }, [categories]);

  const continentOfNode = (n: GraphNode): string => {
    if (!n.categorie) return continents[0] ?? '';
    let best = '';
    let bestW = -1;
    for (const [name, w] of Object.entries(n.categorie)) {
      if (w > bestW) { bestW = w; best = catMap.get(name)?.continent ?? best; }
    }
    return best || continents[0] || '';
  };

  const extent = WORLD_R * 1.15;
  const fitZoom = Math.max(0.0001, (Math.min(size.w, size.h) * 0.92) / (2 * extent));

  function clampView(v: View): View {
    const zoom = clamp(Number.isFinite(v.zoom) ? v.zoom : fitZoom, fitZoom * 0.85, fitZoom * 60);
    const lim = WORLD_R * zoom * 1.05;
    return {
      zoom,
      tx: clamp(Number.isFinite(v.tx) ? v.tx : 0, -lim, lim),
      ty: clamp(Number.isFinite(v.ty) ? v.ty : 0, -lim, lim),
    };
  }
  function fitView() { setView(clampView({ zoom: fitZoom, tx: 0, ty: 0 })); }

  function centroid() {
    const pts = [...nodePts.values()];
    if (!pts.length) return { x: 0, y: 0 };
    return { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
  }
  function initialView() {
    // Vista globale all'avvio: si parte dallo zoom che fa entrare tutto (fit),
    // non da una porzione ingrandita.
    const z = data.nodes.length ? fitZoom : fitZoom * 2.2;
    const c = centroid();
    setView(clampView({ zoom: z, tx: -c.x * z, ty: -c.y * z }));
  }
  useEffect(() => {
    if (size.w > 1 && !didFit.current) { didFit.current = true; initialView(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size]);
  useEffect(() => {
    if (size.w > 1 && data.nodes.length > 0 && !centered.current) { centered.current = true; initialView(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.nodes, size]);

  useEffect(() => {
    if (!focusId) return;
    const p = nodePts.get(focusId);
    if (!p) return;
    const z = Math.max(view.zoom, fitZoom * 9);
    setView(clampView({ zoom: z, tx: -p.x * z, ty: -p.y * z }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId]);

  const cx = size.w / 2;
  const cy = size.h / 2;

  function zoomAt(mx: number, my: number, factor: number) {
    setView((v) => {
      const z2 = clamp(v.zoom * factor, fitZoom * 0.85, fitZoom * 60);
      const wx = (mx - cx - v.tx) / v.zoom;
      const wy = (my - cy - v.ty) / v.zoom;
      return clampView({ zoom: z2, tx: mx - cx - wx * z2, ty: my - cy - wy * z2 });
    });
  }
  function onWheel(e: React.WheelEvent) {
    const r = ref.current!.getBoundingClientRect();
    zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.13 : 0.88);
  }
  function onPointerDown(e: React.PointerEvent) {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size >= 2) {
      // Due dita → pinch: niente pan, memorizza la distanza iniziale.
      const [a, b] = [...pointers.current.values()];
      pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
      drag.current = null;
    } else {
      drag.current = { sx: e.clientX, sy: e.clientY, moved: false };
      gestureMoved.current = false;
    }
    try { (e.currentTarget as Element).setPointerCapture(e.pointerId); } catch { /* noop */ }
  }
  function onPointerMove(e: React.PointerEvent) {
    // Delta INCREMENTALE dal punto precedente di QUESTO puntatore: pan fluido e
    // immune a stati stantii (nessuna baseline che può disallinearsi).
    const prev = pointers.current.get(e.pointerId);
    if (prev) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    // Pinch a due dita: zoom attorno al punto medio.
    if (pointers.current.size >= 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const factor = dist / pinch.current.dist;
      pinch.current.dist = dist;
      gestureMoved.current = true;
      if (Number.isFinite(factor) && factor > 0) {
        const r = ref.current!.getBoundingClientRect();
        zoomAt((a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top, factor);
      }
      return;
    }
    // Pan a un dito/mouse: sposta la vista del delta del puntatore.
    const d = drag.current;
    if (!d || !prev) return;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    if (!d.moved && Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) > 3) { d.moved = true; gestureMoved.current = true; }
    if (dx || dy) setView((v) => clampView({ ...v, tx: v.tx + dx, ty: v.ty + dy }));
  }
  // Fine di un puntatore (up/cancel/capture persa): ripulisce lo stato.
  function endPointer(e: React.PointerEvent) {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (pointers.current.size === 0) drag.current = null;
    // Se resta un solo dito dopo un pinch, riabilita il pan da quel dito.
    else if (pointers.current.size === 1 && !drag.current) drag.current = { sx: e.clientX, sy: e.clientY, moved: true };
  }
  function onPointerUp(e: React.PointerEvent) {
    try { (e.currentTarget as Element).releasePointerCapture(e.pointerId); } catch { /* noop */ }
    endPointer(e);
  }

  function focusOnNode(n: GraphNode) {
    const p = nodePts.get(n.id);
    if (p) {
      const z = fitZoom * 12;
      setView(clampView({ zoom: z, tx: -p.x * z, ty: -p.y * z }));
    }
    onSelect(n);
  }
  function onBackground() {
    if (gestureMoved.current) return;
    if (selectedId != null) { onDeselect?.(); initialView(); }
  }

  const activeId = hoveredId ?? selectedId ?? null;
  const q = query.trim().toLowerCase();
  const isMatch = (n: GraphNode) => !q || n.titolo.toLowerCase().includes(q);

  const activeNode = data.nodes.find((n) => n.id === activeId) ?? null;
  // Connections drawn on demand: document → its main topics (categories).
  const links = useMemo(() => {
    if (!activeNode?.categorie) return [];
    const p = nodePts.get(activeNode.id);
    if (!p) return [];
    return Object.entries(activeNode.categorie)
      .filter(([, w]) => w > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([name, w]) => {
        const cat = catMap.get(name);
        return cat ? { from: p, to: { x: px(cat.x), y: px(cat.y) }, w, name, continent: cat.continent } : null;
      })
      .filter(Boolean) as { from: { x: number; y: number }; to: { x: number; y: number }; w: number; name: string; continent: string }[];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeNode, nodePts, catMap, scale]);

  // LOD.
  const ratio = view.zoom / fitZoom;
  const contLabelOpacity = clamp(mapRange(ratio, 1, 4, 0.7, 0.12), 0.12, 0.7);
  const showPoles = ratio > 1.4;
  const poleOpacity = clamp(mapRange(ratio, 1.4, 3, 0, 0.5), 0, 0.5);
  const showCatLabels = ratio > 4;
  const showNodeLabels = ratio > 2.2;
  // Scala delle etichette: da lontano (ratio basso) le scritte rimpiccioliscono
  // così non restano enormi e non si sovrappongono; da vicino tornano a piena size.
  const labelScale = clamp(mapRange(ratio, 1, 3.5, 0.5, 1), 0.5, 1);

  const iz = 1 / view.zoom; // counter-scale → constant on-screen sizes
  const transform = `translate(${cx + view.tx}px, ${cy + view.ty}px) scale(${view.zoom})`;
  const empty = data.nodes.length === 0;

  const NODE = 8;
  const POLE = 3;
  const NLABEL = 12;
  const CLABEL = 9;
  const CONTLABEL = 17;

  return (
    <div
      ref={ref}
      className="absolute inset-0 w-full h-full"
      style={{
        touchAction: 'none',
        cursor: drag.current?.moved ? 'grabbing' : 'grab',
        zIndex: 1,
        backgroundImage: `linear-gradient(rgba(6,8,20,0.62), rgba(6,8,20,0.62)), url(${import.meta.env.BASE_URL}sfondo_notes.jpg)`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
        backgroundRepeat: 'no-repeat',
      }}
      onWheel={onWheel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onLostPointerCapture={endPointer}
      onPointerLeave={() => setTip(null)}
      onClick={onBackground}
    >
      <svg width={size.w} height={size.h} className="block">
        <g style={{ transform, transformOrigin: '0 0', transition: drag.current ? 'none' : 'transform .14s ease-out' }}>
          {/* Guide ring of the category circle */}
          <circle cx={0} cy={0} r={WORLD_R} fill="none" stroke="rgba(208,188,255,0.12)" strokeWidth={1} vectorEffect="non-scaling-stroke" />

          {/* Category poles (topics). Hover shows the topic name. */}
          {showPoles && categories.map((c) => {
            const cxp = px(c.x);
            const cyp = px(c.y);
            return (
              <g key={c.name}
                style={{ cursor: 'pointer' }}
                onPointerEnter={(e) => {
                  const rect = ref.current!.getBoundingClientRect();
                  setPoleTip({ x: e.clientX - rect.left, y: e.clientY - rect.top, name: c.name });
                }}
                onPointerMove={(e) => {
                  const rect = ref.current!.getBoundingClientRect();
                  setPoleTip((prev) => (prev ? { ...prev, x: e.clientX - rect.left, y: e.clientY - rect.top } : prev));
                }}
                onPointerLeave={() => setPoleTip(null)}
              >
                {/* Larger transparent hit area */}
                <circle cx={cxp} cy={cyp} r={11 * iz} fill="transparent" style={{ pointerEvents: 'all' }} />
                <circle cx={cxp} cy={cyp} r={POLE * iz} fill={color(c.continent)} className="pole" style={{ opacity: poleOpacity }} />
              </g>
            );
          })}

          {/* Category labels (fine detail) — wrapped on multiple lines */}
          {showCatLabels && categories.map((c) => (
            <text key={c.name} x={px(c.x)} y={px(c.y) - POLE * 2.4 * iz} fontSize={CLABEL * iz * labelScale} fill={color(c.continent, 82)} textAnchor="middle" className="cat-label">
              {tspans(stripParens(c.name), px(c.x), 18)}
            </text>
          ))}

          {/* Connections: document → its main topics (only when active) */}
          {links.map((g, i) => (
            <g key={i}>
              <path className="gravity" d={curve(g.from, g.to)} fill="none" stroke={color(g.continent, 80)}
                strokeWidth={2 + g.w * 5} vectorEffect="non-scaling-stroke" style={{ opacity: 0.85 }} />
              <text x={g.to.x} y={g.to.y - POLE * 2.4 * iz} fontSize={CLABEL * 1.2 * iz * labelScale} fontWeight={700} fill={color(g.continent, 88)} textAnchor="middle" className="macro-label">
                {tspans(`${stripParens(g.name)} (${Math.round(g.w * 100)}%)`, g.to.x, 18)}
              </text>
            </g>
          ))}

          {/* Continent labels (neutral text) — wrapped + spaced */}
          {macro.map((m) => (
            <text key={m.continent} x={m.lx} y={m.ly} fontSize={CONTLABEL * iz * labelScale} fontWeight={700} fill="#cbc3d7"
              textAnchor={m.anchor} className="macro-label" style={{ opacity: contLabelOpacity }}>
              {tspans(m.continent.replace(/^CONTINENT[EI]?\s*#?\s*\d+\s*:\s*/i, '').trim(), m.lx, 14)}
            </text>
          ))}

          {/* Documents (constant on-screen size) */}
          {data.nodes.map((n) => {
            const p = nodePts.get(n.id);
            if (!p) return null;
            const col = color(continentOfNode(n));
            const isActive = activeId === n.id;
            const dim = (activeId != null && activeId !== n.id) || !isMatch(n);
            const r = (isActive ? NODE * 1.5 : NODE) * iz;
            return (
              <g key={n.id} transform={`translate(${p.x},${p.y})`} className="node" style={{ opacity: dim ? 0.14 : 1 }}
                onClick={(e) => { e.stopPropagation(); focusOnNode(n); }}
                onPointerDown={(e) => e.stopPropagation()}
                onPointerEnter={(e) => {
                  setHoveredId(n.id);
                  const rect = ref.current!.getBoundingClientRect();
                  setTip({ x: e.clientX - rect.left, y: e.clientY - rect.top, node: n });
                }}
                onPointerLeave={() => { setHoveredId(null); setTip(null); }}
              >
                <g className="enter">
                  <circle r={r * 2.6} fill={col} opacity={isActive ? 0.28 : 0.14} />
                  {isActive && <circle r={r * 1.5} className="pulse-ring" stroke={col} strokeWidth={2} vectorEffect="non-scaling-stroke" />}
                  <circle r={r} fill={col} stroke="#fff" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
                  <circle r={r * 0.4} fill="#fff" opacity={0.92} />
                  {(isActive || showNodeLabels || q) && (
                    <text x={r + 6 * iz} y={4 * iz} fontSize={NLABEL * iz * labelScale} fill="#eef" className="node-label">
                      {n.titolo}
                    </text>
                  )}
                </g>
              </g>
            );
          })}
        </g>
      </svg>

      {empty && (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center text-on-surface-variant/70 pointer-events-none gap-2" style={{ zIndex: 2 }}>
          <span className="material-symbols-outlined text-primary" style={{ fontSize: 48 }}>bubble_chart</span>
          <p className="text-[15px] leading-relaxed">Your map is empty.<br />Upload some PDFs: they will appear as stars in this space.</p>
        </div>
      )}

      {tip && (
        <div className="glass-panel rounded-xl px-3 py-2 text-[13px] pointer-events-none anim-fadeUp" style={{ position: 'absolute', left: tip.x + 16, top: tip.y + 16, zIndex: 40, maxWidth: 260 }}>
          <strong className="text-on-surface">{tip.node.titolo}</strong>
          {tip.node.categorie && (
            <div className="flex flex-col gap-0.5 mt-1 text-on-surface-variant text-[12px]">
              {Object.entries(tip.node.categorie).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, w]) => (
                <span key={name}>{name} · {Math.round(w * 100)}%</span>
              ))}
            </div>
          )}
        </div>
      )}

      {poleTip && !tip && (
        <div className="glass-panel rounded-xl px-3 py-2 text-[13px] text-on-surface pointer-events-none anim-fadeUp" style={{ position: 'absolute', left: poleTip.x + 16, top: poleTip.y + 16, zIndex: 40, maxWidth: 280 }}>
          {poleTip.name}
        </div>
      )}

      {/* Zoom controls */}
      <div className="absolute z-30 flex flex-col space-y-sm" style={{ bottom: 24, right: 24 }} onPointerDown={(e) => e.stopPropagation()}>
        <div className="glass-panel p-2 rounded-full flex flex-col items-center space-y-2 stellar-border">
          <button type="button" title="Zoom in" onClick={() => zoomAt(cx, cy, 1.3)} className="w-10 h-10 rounded-full hover:bg-primary/20 transition-colors flex items-center justify-center text-on-surface">
            <span className="material-symbols-outlined">zoom_in</span>
          </button>
          <div className="h-[1px] w-6 bg-outline-variant/30" />
          <button type="button" title="Zoom out" onClick={() => zoomAt(cx, cy, 0.77)} className="w-10 h-10 rounded-full hover:bg-primary/20 transition-colors flex items-center justify-center text-on-surface">
            <span className="material-symbols-outlined">zoom_out</span>
          </button>
        </div>
        <button type="button" onClick={fitView} title="Overview" className="glass-panel w-12 h-12 rounded-full flex items-center justify-center stellar-border hover:bg-primary/20 transition-all text-primary">
          <span className="material-symbols-outlined">center_focus_strong</span>
        </button>
      </div>
    </div>
  );
}

// Wraps a label onto multiple lines and returns centered <tspan> elements.
function tspans(text: string, x: number, max: number) {
  const lines = wrapLabel(text, max);
  return lines.map((ln, k) => (
    <tspan key={k} x={x} dy={k === 0 ? `${-(lines.length - 1) * 0.55}em` : '1.12em'}>{ln}</tspan>
  ));
}
function wrapLabel(text: string, max: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if (cur && (cur + ' ' + w).length > max) { lines.push(cur); cur = w; }
    else cur = cur ? cur + ' ' + w : w;
  }
  if (cur) lines.push(cur);
  return lines;
}
function stripParens(s: string): string { return s.replace(/\s*\([^)]*\)/g, '').trim(); }

// Smooth quadratic Bézier curve between two points.
function curve(a: { x: number; y: number }, b: { x: number; y: number }): string {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const off = len * 0.14;
  const mx = (a.x + b.x) / 2 + (-dy / len) * off;
  const my = (a.y + b.y) / 2 + (dx / len) * off;
  return `M ${a.x} ${a.y} Q ${mx} ${my} ${b.x} ${b.y}`;
}

function clamp(v: number, lo: number, hi: number): number { return Math.max(lo, Math.min(hi, v)); }
function mapRange(v: number, a: number, b: number, c: number, d: number): number {
  if (b === a) return c;
  return c + ((v - a) / (b - a)) * (d - c);
}
