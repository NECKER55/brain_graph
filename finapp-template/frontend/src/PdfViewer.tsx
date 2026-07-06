// src/PdfViewer.tsx — visore PDF integrato con evidenziazione della frase.
// Aperto dal pannello di una connessione: carica il PDF e usa il find controller
// di pdf.js per evidenziare (e scrollare a) la frase verbatim che motiva il
// legame, così l'utente la vede direttamente sul documento. Caricato in modo
// lazy da App.tsx, così pdf.js entra nel bundle solo quando serve davvero.
import { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import { EventBus, PDFFindController, PDFLinkService, PDFViewer } from 'pdfjs-dist/web/pdf_viewer.mjs';
import 'pdfjs-dist/web/pdf_viewer.css';
// Vite restituisce l'URL del worker come asset: niente CDN, tutto same-origin.
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

interface Props {
  url: string;
  titolo: string;
  highlight: string;
  onClose: () => void;
}

// Il testo estratto dal PDF può differire dalla frase citata (spazi, sillabazione,
// punteggiatura). Cerchiamo un sotto-insieme dei primi token significativi: più
// robusto di una ricerca dell'intera frase, e quasi sempre univoco nel documento.
function toQuery(snippet: string): string {
  const words = snippet
    .replace(/\s+/g, ' ')
    .replace(/[“”"«»]/g, '')
    .trim()
    .split(' ')
    .filter((w) => w.length > 1);
  return words.slice(0, 10).join(' ');
}

// I PDF su Google Drive non sono fetchabili same-origin: in quel caso apriamo in
// una nuova scheda invece del visore.
function isExternal(url: string): boolean {
  return /^https?:\/\//i.test(url) && !url.startsWith(window.location.origin);
}

export function PdfViewer({ url, titolo, highlight, onClose }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [matched, setMatched] = useState<boolean | null>(null);

  // Chiusura con Esc.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (isExternal(url)) {
      window.open(url, '_blank', 'noopener');
      onClose();
      return;
    }
    const container = containerRef.current;
    const viewerDiv = viewerRef.current;
    if (!container || !viewerDiv) return;

    let destroyed = false;
    const eventBus = new EventBus();
    const linkService = new PDFLinkService({ eventBus });
    const findController = new PDFFindController({ eventBus, linkService });
    const viewer = new PDFViewer({ container, viewer: viewerDiv, eventBus, linkService, findController });
    linkService.setViewer(viewer);

    const query = toQuery(highlight);

    eventBus.on('pagesinit', () => {
      viewer.currentScaleValue = 'page-width';
      if (query) {
        // type:'' avvia una nuova ricerca; il find controller evidenzia tutti i
        // match e scrolla al primo.
        eventBus.dispatch('find', {
          source: null, type: '', query,
          caseSensitive: false, entireWord: false, highlightAll: true,
          findPrevious: false, matchDiacritics: false,
        });
      }
    });

    // Sapere se la frase è stata trovata, per mostrare un avviso in caso contrario.
    eventBus.on('updatefindmatchescount', (e: { matchesCount?: { total?: number } }) => {
      setMatched((e?.matchesCount?.total ?? 0) > 0);
    });
    eventBus.on('updatefindcontrolstate', (e: { matchesCount?: { total?: number }; state?: number }) => {
      if (e?.matchesCount?.total != null) setMatched(e.matchesCount.total > 0);
      else if (e?.state === 3) setMatched(false); // FOUND=0, NOT_FOUND=3
    });

    const loadingTask = pdfjsLib.getDocument({ url, isEvalSupported: false });
    loadingTask.promise.then(
      (pdf) => {
        if (destroyed) { pdf.destroy(); return; }
        viewer.setDocument(pdf);
        linkService.setDocument(pdf, null);
        setStatus('ready');
      },
      (err) => {
        if (destroyed) return;
        console.error('PDF load error:', err);
        setStatus('error');
      },
    );

    return () => {
      destroyed = true;
      loadingTask.destroy().catch(() => { /* noop */ });
      viewer.setDocument(null as never);
    };
  }, [url, highlight, onClose]);

  return (
    <div className="fixed inset-0 z-[100] flex flex-col" style={{ background: 'rgba(6,8,20,0.86)', backdropFilter: 'blur(6px)' }}>
      {/* Top bar */}
      <div className="shrink-0 flex items-center gap-3 px-5 h-14 glass-panel border-b border-outline-variant/20">
        <span className="material-symbols-outlined text-primary">find_in_page</span>
        <span className="text-sm font-semibold text-on-surface truncate flex-1" title={titolo}>{titolo}</span>
        {highlight && (
          <span className="hidden md:block text-[12px] text-on-surface-variant max-w-[40%] truncate" title={highlight}>
            highlighting: “{highlight}”
          </span>
        )}
        <a href={url} target="_blank" rel="noreferrer" title="Open in a new tab" className="text-on-surface-variant hover:text-primary">
          <span className="material-symbols-outlined">open_in_new</span>
        </a>
        <button type="button" onClick={onClose} title="Close (Esc)" className="text-on-surface-variant hover:text-on-surface">
          <span className="material-symbols-outlined">close</span>
        </button>
      </div>

      {/* "Not found" banner: il PDF si apre comunque, mostriamo la frase citata. */}
      {status === 'ready' && matched === false && highlight && (
        <div className="shrink-0 px-5 py-2 text-[12.5px] text-on-surface-variant bg-primary/10 border-b border-primary/20">
          Couldn't auto-locate the exact sentence in the PDF. Quoted sentence: <em>“{highlight}”</em>
        </div>
      )}

      {/* Viewer (pdf.js richiede container posizionato + scroll + .pdfViewer interno) */}
      <div className="relative flex-1 overflow-hidden">
        <div ref={containerRef} className="custom-scrollbar" style={{ position: 'absolute', inset: 0, overflow: 'auto' }}>
          <div ref={viewerRef} className="pdfViewer" />
        </div>
        {status === 'loading' && (
          <div className="absolute inset-0 flex items-center justify-center text-on-surface-variant">Loading PDF…</div>
        )}
        {status === 'error' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-on-surface-variant">
            <span className="material-symbols-outlined text-error" style={{ fontSize: 40 }}>error</span>
            Couldn't load this PDF.
            <a href={url} target="_blank" rel="noreferrer" className="text-primary underline text-sm">Open in a new tab</a>
          </div>
        )}
      </div>
    </div>
  );
}
