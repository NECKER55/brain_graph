// src/Viewer.tsx — viewer pubblico di SOLA lettura del grafo.
// Stessa resa 2D/3D dell'app principale (riusa Graph, Graph3D, PdfViewer), ma senza
// login, upload, editing o connessioni: legge tutto da ./data.json (statico) e i media
// dalla cartella ./media/ accanto (enableViewerMode). Deployabile su hosting statico.
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  enableViewerMode, pdfStreamUrl,
  type CategoryPosition, type Connection, type GraphData, type GraphNode, type ViewerData,
} from './api';
import { Graph } from './Graph';

// 3D view e PdfViewer sono pesanti: caricati on demand come nell'app principale.
const Graph3D = lazy(() => import('./Graph3D').then((m) => ({ default: m.Graph3D })));
const PdfViewer = lazy(() => import('./PdfViewer').then((m) => ({ default: m.PdfViewer })));

type PdfView = { url: string; titolo: string; highlight: string };

// Sfondo atmosferico (nebulose con parallax), identico allo Shell dell'app.
function Shell({ children }: { children: React.ReactNode }) {
  const a = useRef<HTMLDivElement>(null);
  const b = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const onMove = (e: MouseEvent) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const x = e.clientX / window.innerWidth - 0.5;
        const y = e.clientY / window.innerHeight - 0.5;
        if (a.current) a.current.style.transform = `translate(${x * 40}px, ${y * 40}px)`;
        if (b.current) b.current.style.transform = `translate(${x * -70}px, ${y * -70}px)`;
      });
    };
    window.addEventListener('mousemove', onMove);
    return () => { window.removeEventListener('mousemove', onMove); cancelAnimationFrame(raf); };
  }, []);
  return (
    <div className="relative h-screen w-screen overflow-hidden">
      <div className="fixed inset-0 z-0 overflow-hidden pointer-events-none">
        <div ref={a} className="nebula-glow" style={{ top: '-12%', left: '12%' }} />
        <div ref={b} className="nebula-glow" style={{ bottom: '8%', right: '4%', width: 820, height: 820, background: 'radial-gradient(circle, rgba(3,181,211,0.12) 0%, transparent 70%)' }} />
      </div>
      {children}
    </div>
  );
}

// Pannello focus di sola lettura: come FocusPanel dell'app ma senza il tasto Delete.
function FocusPanel({ node, onClose }: { node: GraphNode; onClose: () => void }) {
  const top = Object.entries(node.categorie ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 5);
  return (
    <div className="absolute z-30 w-80" style={{ top: 24, left: 24 }}>
      <div className="glass-panel stellar-border rounded-[1.25rem] p-5 shadow-2xl anim-fadeUp">
        <div className="flex items-center justify-between mb-2">
          <span className="text-label-sm text-primary uppercase tracking-widest">Current focus</span>
          <span className="w-2 h-2 rounded-full bg-primary animate-pulse" />
        </div>
        <h3 className="text-[18px] font-semibold text-on-surface mb-3 leading-tight break-words">{node.titolo}</h3>
        {top.length > 0 && (
          <div className="flex flex-col gap-2 mb-4">
            {top.map(([name, w]) => (
              <div key={name} className="flex items-center gap-2 text-[12.5px]">
                <span className="truncate text-on-surface-variant flex-1" title={name}>{name}</span>
                <div className="w-16 h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div className="h-full rounded-full bg-gradient-to-r from-primary to-secondary" style={{ width: `${Math.round(w * 100)}%` }} />
                </div>
                <span className="text-on-surface-variant/70 w-8 text-right">{Math.round(w * 100)}%</span>
              </div>
            ))}
          </div>
        )}
        <div className="flex items-center gap-2">
          {node.url_pdf_en && (
            <a href={pdfStreamUrl(node.id, 'primary')} target="_blank" rel="noreferrer" className="flex-1 text-center text-[13px] text-on-primary bg-primary/90 hover:bg-primary rounded-lg py-2 transition flex items-center justify-center gap-1">
              <span className="material-symbols-outlined text-[18px]">open_in_new</span> Open EN
            </a>
          )}
          {node.url_pdf && (
            <a href={pdfStreamUrl(node.id, 'secondary')} target="_blank" rel="noreferrer" className={`flex-1 text-center text-[13px] rounded-lg py-2 transition flex items-center justify-center gap-1 ${node.url_pdf_en ? 'text-on-surface-variant bg-surface-container/60 hover:bg-surface-container' : 'text-on-primary bg-primary/90 hover:bg-primary'}`}>
              <span className="material-symbols-outlined text-[18px]">open_in_new</span> {node.url_pdf_en ? 'Original' : 'Open'}
            </a>
          )}
          <button type="button" onClick={onClose} className="text-[13px] text-on-surface-variant hover:text-on-surface rounded-lg py-2 px-3 transition">
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function Viewer() {
  const [graph, setGraph] = useState<GraphData>({ nodes: [] });
  const [categories, setCategories] = useState<CategoryPosition[]>([]);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [selected, setSelected] = useState<GraphNode | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [mode3d, setMode3d] = useState(true);
  const [showConnections, setShowConnections] = useState(false); // nascoste finché non le si mostra
  const [listOpen, setListOpen] = useState(false);
  const [pdfView, setPdfView] = useState<PdfView | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('./data.json', { cache: 'no-store' });
        if (!res.ok) throw new Error(`data.json non trovato (HTTP ${res.status}).`);
        const data = (await res.json()) as ViewerData;
        enableViewerMode(data.media ?? {});
        setGraph({ nodes: data.nodes ?? [] });
        setCategories(data.categories ?? []);
        setConnections(data.connections ?? []);
        setStatus('ready');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Errore nel caricamento dei dati.');
        setStatus('error');
      }
    })();
  }, []);

  const matches = query.trim()
    ? graph.nodes.filter((n) => n.titolo.toLowerCase().includes(query.trim().toLowerCase()))
    : [];
  const iconBtn = 'w-10 h-10 rounded-full glass-panel stellar-border flex items-center justify-center text-on-surface-variant hover:text-primary hover:bg-primary/10 transition active:scale-95';

  return (
    <Shell>
      <div className="relative z-10 flex flex-col h-full w-full">
        {/* Header */}
        <header className="h-16 shrink-0 flex justify-between items-center px-6 glass-panel border-b border-outline-variant/15 z-50">
          <div className="flex items-center gap-3 md:gap-5 flex-1 min-w-0">
            <div className="flex items-center gap-2 shrink-0">
              <div className="w-8 h-8 rounded-lg bg-primary-container flex items-center justify-center">
                <span className="material-symbols-outlined text-on-primary-container text-[20px]">hub</span>
              </div>
              <h1 className="hidden sm:block text-headline-lg font-bold text-primary">grafo</h1>
            </div>
            {/* Search pill (visibile anche su mobile, larghezza flessibile) */}
            <div className="flex flex-1 md:flex-none items-center bg-surface-container/50 px-4 py-1.5 rounded-full border border-outline-variant/30 min-w-0 md:min-w-[340px] relative">
              <span className="material-symbols-outlined text-on-surface-variant mr-2">search</span>
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="bg-transparent border-none focus:ring-0 text-sm w-full text-on-surface placeholder:text-on-surface-variant/50 outline-none"
                placeholder="Search the knowledge map…"
              />
              {matches.length > 0 && (
                <div className="absolute left-0 right-0 top-[calc(100%+8px)] glass-panel stellar-border rounded-xl overflow-hidden max-h-72 overflow-y-auto custom-scrollbar z-50">
                  {matches.slice(0, 10).map((n) => (
                    <button key={n.id} type="button" onClick={() => { setFocusId(n.id); setSelected(n); setQuery(''); }}
                      className="block w-full text-left px-4 py-2 text-sm text-on-surface hover:bg-primary/15 truncate">
                      {n.titolo}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button type="button" title={mode3d ? '2D map' : '3D sphere'} className={`${iconBtn} ${mode3d ? 'text-primary' : ''}`} onClick={() => setMode3d((v) => !v)}>
              <span className="material-symbols-outlined">{mode3d ? 'map' : 'deployed_code'}</span>
            </button>
            {/* Elenco di tutti i PDF: click su un titolo → mette a fuoco quel nodo. */}
            <div className="relative">
              <button type="button" title="All documents" className={`${iconBtn} ${listOpen ? 'text-primary' : ''}`} onClick={() => setListOpen((o) => !o)}>
                <span className="material-symbols-outlined">folder_open</span>
              </button>
              {listOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setListOpen(false)} />
                  <div className="absolute right-0 top-[calc(100%+8px)] w-80 max-w-[calc(100vw-2rem)] stellar-border rounded-2xl p-2 max-h-[60vh] overflow-y-auto custom-scrollbar z-50 anim-fadeUp" style={{ background: 'rgb(20, 18, 30)' }}>
                    <div className="px-2 py-1 text-label-sm text-on-surface-variant uppercase tracking-widest">{graph.nodes.length} documents</div>
                    {graph.nodes.length === 0 && <div className="px-3 py-3 text-sm text-on-surface-variant/70">No documents.</div>}
                    {[...graph.nodes].sort((a, b) => a.titolo.localeCompare(b.titolo, undefined, { sensitivity: 'base' })).map((n) => (
                      <button key={n.id} type="button" title={n.titolo}
                        className="w-full text-left px-3 py-2 rounded-lg hover:bg-primary/10 text-sm text-on-surface flex items-center gap-1.5"
                        onClick={() => { setFocusId(n.id); setSelected(n); setListOpen(false); }}>
                        {n.url_pdf_en && <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-primary/20 text-primary leading-none shrink-0" title="Has a primary English PDF">EN</span>}
                        <span className="truncate">{n.titolo}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        {/* Main */}
        <main className="flex-1 relative overflow-hidden">
          {status === 'loading' && (
            <div className="absolute inset-0 flex items-center justify-center text-on-surface-variant" style={{ zIndex: 1 }}>Loading…</div>
          )}
          {status === 'error' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center px-6" style={{ zIndex: 1 }}>
              <span className="material-symbols-outlined text-error text-[32px]">error</span>
              <p className="text-on-surface-variant max-w-md">{error}</p>
            </div>
          )}
          {status === 'ready' && (mode3d
            ? (
              <Suspense fallback={<div className="absolute inset-0 flex items-center justify-center text-on-surface-variant" style={{ zIndex: 1 }}>Loading 3D…</div>}>
                <Graph3D
                  data={graph}
                  categories={categories}
                  connections={connections}
                  showConnections={showConnections}
                  onToggleConnections={() => setShowConnections((v) => !v)}
                  onSetConnections={setShowConnections}
                  onSelect={setSelected}
                  selectedId={selected?.id}
                  onOpenPdf={(url, titolo, highlight) => setPdfView({ url, titolo, highlight })}
                />
              </Suspense>
            )
            : <Graph data={graph} categories={categories} onSelect={setSelected} onDeselect={() => setSelected(null)} selectedId={selected?.id} focusId={focusId} query={query} />)}

          {selected && <FocusPanel node={selected} onClose={() => setSelected(null)} />}
        </main>
      </div>

      {/* PDF viewer con la frase della connessione evidenziata */}
      {pdfView && (
        <Suspense fallback={null}>
          <PdfViewer url={pdfView.url} titolo={pdfView.titolo} highlight={pdfView.highlight} onClose={() => setPdfView(null)} />
        </Suspense>
      )}
    </Shell>
  );
}
