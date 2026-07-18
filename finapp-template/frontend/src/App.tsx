// src/App.tsx
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  api, ApiError, getToken, setToken, pdfStreamUrl,
  type CategoryPosition, type Connection, type FileItem, type GraphData, type GraphNode,
} from './api';
import { Graph } from './Graph';
import { colorByKind, labelByKind } from './connectionKinds';

// 3D view is heavy (Three.js): load it only when the user switches to 3D.
const Graph3D = lazy(() => import('./Graph3D').then((m) => ({ default: m.Graph3D })));
// PDF viewer pulls in pdf.js (~1-2MB): load it only when a PDF is opened.
const PdfViewer = lazy(() => import('./PdfViewer').then((m) => ({ default: m.PdfViewer })));

// Frase da evidenziare in un PDF aperto dal pannello di una connessione.
type PdfView = { url: string; titolo: string; highlight: string };

type User = { id: string; username: string; email: string };

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      if (getToken()) {
        try { setUser(await api.me()); } catch { setToken(null); }
      }
      setLoading(false);
    })();
  }, []);

  if (loading) return <Shell><div className="text-on-surface-variant">Loading…</div></Shell>;
  if (!user) return <Auth onAuth={setUser} />;
  return <Dashboard user={user} onLogout={() => { setToken(null); setUser(null); }} />;
}

// Sfondo atmosferico (nebulose con parallax) condiviso.
function Shell({ children, center = true }: { children: React.ReactNode; center?: boolean }) {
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
      {center ? <div className="relative z-10 h-full w-full flex items-center justify-center p-6">{children}</div> : children}
    </div>
  );
}

// ─── Login / Registrazione ────────────────────────────────────
function Auth({ onAuth }: { onAuth: (u: User) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [form, setForm] = useState({ email: '', username: '', password: '', confirm_password: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showPwd, setShowPwd] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = mode === 'login'
        ? await api.login({ email: form.email, password: form.password })
        : await api.register(form);
      setToken(res.access_token);
      onAuth(await api.me());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error');
    } finally {
      setBusy(false);
    }
  }

  const field = 'w-full bg-surface-container/50 border border-outline-variant/30 rounded-xl px-4 py-3 text-sm text-on-surface placeholder:text-on-surface-variant/50 focus:ring-2 focus:ring-primary/40 focus:border-primary outline-none transition';

  return (
    <Shell>
      <form onSubmit={submit} className="glass-panel stellar-border rounded-[1.25rem] p-8 w-[360px] flex flex-col gap-3 shadow-2xl anim-fadeUp">
        <div className="flex items-center gap-3 mb-2">
          <div className="w-10 h-10 rounded-xl bg-primary-container flex items-center justify-center">
            <span className="material-symbols-outlined text-on-primary-container">hub</span>
          </div>
          <div>
            <h1 className="text-headline-lg font-bold text-primary leading-none">grafo</h1>
            <p className="text-label-sm text-on-surface-variant opacity-70 mt-1">Personal Knowledge Graph</p>
          </div>
        </div>
        <input className={field} placeholder="Email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        {mode === 'register' && <input className={field} placeholder="Username" required minLength={3} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />}
        <input className={field} placeholder="Password" type={showPwd ? 'text' : 'password'} required minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        {mode === 'register' && <input className={field} placeholder="Confirm password" type={showPwd ? 'text' : 'password'} required value={form.confirm_password} onChange={(e) => setForm({ ...form, confirm_password: e.target.value })} />}
        <label className="flex items-center gap-2 text-[13px] text-on-surface-variant cursor-pointer select-none">
          <input type="checkbox" checked={showPwd} onChange={(e) => setShowPwd(e.target.checked)} className="rounded text-primary focus:ring-primary/40" />
          Show password
        </label>
        {error && <div className="text-error text-[13px]">{error}</div>}
        <button disabled={busy} type="submit" className="bg-primary text-on-primary font-bold rounded-xl py-3 flex items-center justify-center gap-2 hover:opacity-90 active:scale-[0.99] transition disabled:opacity-50 shadow-lg shadow-primary/20">
          {busy ? '…' : mode === 'login' ? 'Sign in' : 'Sign up'}
        </button>
        <button type="button" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(null); }} className="text-on-surface-variant hover:text-primary text-[13px] py-1 transition">
          {mode === 'login' ? 'No account? Sign up' : 'Already have an account? Sign in'}
        </button>
      </form>
    </Shell>
  );
}

interface UploadItem { file: File; status: 'pending' | 'uploading' | 'done' | 'error' | 'duplicate'; error?: string; }

// ─── Dashboard ────────────────────────────────────────────────
function Dashboard({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [graph, setGraph] = useState<GraphData>({ nodes: [] });
  const [categories, setCategories] = useState<CategoryPosition[]>([]);
  const [files, setFiles] = useState<FileItem[]>([]);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [linking, setLinking] = useState(false);
  // Anteprima dei legami proposti dall'AI: si vedono sul grafo (tratteggiati) e
  // nel pannello di revisione, e nulla viene salvato finché non si conferma.
  const [preview, setPreview] = useState<{ replace: boolean; candidates: Connection[] } | null>(null);
  const [accepted, setAccepted] = useState<Set<string>>(new Set());
  const [previewFocus, setPreviewFocus] = useState<string | null>(null);
  const [committing, setCommitting] = useState(false);
  const [connMenuOpen, setConnMenuOpen] = useState(false);
  const [manageConnsOpen, setManageConnsOpen] = useState(false);
  const [selectedConnIds, setSelectedConnIds] = useState<Set<string>>(new Set());
  const nodeTitleById = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n.titolo])), [graph.nodes]);
  const [pdfView, setPdfView] = useState<PdfView | null>(null);
  const [selected, setSelected] = useState<GraphNode | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [queue, setQueue] = useState<UploadItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [mode3d, setMode3d] = useState(true); // vista 3D come schermata principale; 2D secondaria
  const [showConnections, setShowConnections] = useState(false); // connessioni nascoste finché non le si mostra
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const videoTargetId = useRef<string | null>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const pdfTarget = useRef<{ id: string; slot?: 'primary' | 'secondary' } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [dropRowId, setDropRowId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [g, l, c] = await Promise.all([api.graph(), api.listFiles(), api.connections()]);
      setGraph(g);
      setFiles(l.files);
      setConnections(c.connections);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error loading data');
    }
  }, []);

  // Cerca in blocco le connessioni concettuali tra tutti i PDF con una sola
  // chiamata all'AI. Si attiva col pulsante dedicato, non a ogni upload.
  // NON salva nulla: apre l'anteprima, dove i legami proposti si vedono sul
  // grafo e si accettano o scartano uno per uno.
  async function buildConnections(replace = false) {
    setConnMenuOpen(false);
    setLinking(true);
    setError(null);
    try {
      const res = await api.previewConnections(replace);
      setPreview({ replace, candidates: res.candidates });
      setAccepted(new Set(res.candidates.map((c) => c.id))); // proposte tutte attive
      setPreviewFocus(null);
      setShowConnections(true); // le proposte si vedono insieme alle esistenti
      if (!mode3d) setMode3d(true); // l'anteprima vive nella vista 3D
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error while linking notes');
    } finally {
      setLinking(false);
    }
  }

  // Salva SOLO i legami accettati (il server li rivalida comunque).
  async function commitPreview() {
    if (!preview) return;
    const chosen = preview.candidates.filter((c) => accepted.has(c.id));
    if (chosen.length === 0) return;
    setCommitting(true);
    setError(null);
    try {
      const res = await api.commitConnections(preview.replace, chosen);
      setConnections(res.connections);
      setPreview(null);
      setAccepted(new Set());
      setPreviewFocus(null);
      setShowConnections(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error while saving connections');
    } finally {
      setCommitting(false);
    }
  }

  // Chiude l'anteprima senza scrivere niente: il grafo resta com'era.
  function cancelPreview() {
    setPreview(null);
    setAccepted(new Set());
    setPreviewFocus(null);
  }

  function toggleCandidate(id: string) {
    setAccepted((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  async function clearConnections() {
    setConnMenuOpen(false);
    if (!window.confirm('Clear all connections? You can rebuild them afterwards.')) return;
    setLinking(true);
    setError(null);
    try {
      const res = await api.clearConnections();
      setConnections(res.connections);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error while clearing connections');
    } finally {
      setLinking(false);
    }
  }

  async function deleteSelectedConnections() {
    if (selectedConnIds.size === 0) return;
    setLinking(true);
    setError(null);
    try {
      const res = await api.deleteConnections([...selectedConnIds]);
      setConnections(res.connections);
      setSelectedConnIds(new Set());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error while deleting connections');
    } finally {
      setLinking(false);
    }
  }

  // Scarica lo zip del viewer statico (app + data.json + media) pronto per Netlify.
  async function handleExportViewer() {
    setExporting(true);
    setError(null);
    try {
      const blob = await api.exportViewer();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'grafo-viewer.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error while exporting the viewer');
    } finally {
      setExporting(false);
    }
  }

  useEffect(() => {
    api.categories().then((c) => setCategories(c.categories)).catch(() => {});
    refresh();
  }, [refresh]);

  function addToQueue(list: FileList | File[]) {
    // Accetta sia per MIME type sia per estensione (alcuni browser/OS non
    // impostano file.type su 'application/pdf').
    const pdfs = Array.from(list).filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    );
    if (pdfs.length) setQueue((qq) => [...qq, ...pdfs.map((file) => ({ file, status: 'pending' as const }))]);
  }

  async function uploadAll() {
    setUploading(true);
    setError(null);
    for (let i = 0; i < queue.length; i++) {
      if (queue[i].status === 'done') continue;
      setQueue((qq) => qq.map((it, idx) => (idx === i ? { ...it, status: 'uploading' } : it)));
      try {
        await api.uploadPdf(queue[i].file);
        setQueue((qq) => qq.map((it, idx) => (idx === i ? { ...it, status: 'done' } : it)));
      } catch (err) {
        // Un doppione non è un errore: lo segnaliamo a parte con il suo messaggio.
        const isDup = err instanceof ApiError && err.code === 'DUPLICATE';
        const message = err instanceof Error ? err.message : 'Error';
        setQueue((qq) => qq.map((it, idx) => (idx === i ? { ...it, status: isDup ? 'duplicate' : 'error', error: message } : it)));
      }
    }
    setUploading(false);
    await refresh();
  }

  async function handleDelete(id: string, titolo: string) {
    if (!confirm(`Delete "${titolo}"?`)) return;
    try {
      await api.deleteFile(id);
      if (selected?.id === id) setSelected(null);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error while deleting');
    }
  }

  function pickVideo(id: string) {
    videoTargetId.current = id;
    videoInputRef.current?.click();
  }

  // Apre il file picker per aggiungere un PDF a un nodo (slot opzionale).
  function pickPdf(id: string, slot?: 'primary' | 'secondary') {
    pdfTarget.current = { id, slot };
    pdfInputRef.current?.click();
  }

  async function handleVideoUpload(id: string, file: File) {
    setBusyId(id);
    setError(null);
    try {
      await api.uploadVideo(id, file);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error while uploading the video');
    } finally {
      setBusyId(null);
    }
  }

  async function handleVideoDelete(id: string) {
    if (!confirm('Remove the video from this document?')) return;
    setBusyId(id);
    setError(null);
    try {
      await api.deleteVideo(id);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error while removing the video');
    } finally {
      setBusyId(null);
    }
  }

  // Aggiunge un PDF (lingua → slot automatico, o slot forzato) a un nodo esistente.
  async function handleAttachPdf(id: string, file: File, slot?: 'primary' | 'secondary') {
    setBusyId(id);
    setError(null);
    try {
      await api.attachPdf(id, file, slot);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error while attaching the PDF');
    } finally {
      setBusyId(null);
    }
  }

  // Salva il nuovo titolo (rename inline).
  async function commitRename(id: string) {
    const titolo = renameText.trim();
    setRenamingId(null);
    if (!titolo) return;
    setBusyId(id);
    try {
      await api.renameFile(id, titolo);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error while renaming');
    } finally {
      setBusyId(null);
    }
  }

  // Drop di un file su una riga della lista: video → allega video, PDF → allega PDF.
  function handleRowDrop(id: string, files: FileList) {
    const arr = Array.from(files);
    const video = arr.find((f) => f.type.startsWith('video/'));
    if (video) { handleVideoUpload(id, video); return; }
    const pdf = arr.find((f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'));
    if (pdf) handleAttachPdf(id, pdf);
  }

  const pending = queue.filter((it) => it.status !== 'done').length;
  const matches = query.trim() ? graph.nodes.filter((n) => n.titolo.toLowerCase().includes(query.trim().toLowerCase())) : [];
  const iconBtn = 'w-10 h-10 rounded-full glass-panel stellar-border flex items-center justify-center text-on-surface-variant hover:text-primary hover:bg-primary/10 transition active:scale-95';

  return (
    <Shell center={false}>
      <div className="relative z-10 flex flex-col h-full w-full">
        {/* Header */}
        <header className="h-16 shrink-0 flex justify-between items-center px-6 glass-panel border-b border-outline-variant/15 z-50">
          <div className="flex items-center gap-5">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-primary-container flex items-center justify-center">
                <span className="material-symbols-outlined text-on-primary-container text-[20px]">hub</span>
              </div>
              <h1 className="text-headline-lg font-bold text-primary">grafo</h1>
            </div>
            {/* Search pill */}
            <div className="hidden md:flex items-center bg-surface-container/50 px-4 py-1.5 rounded-full border border-outline-variant/30 min-w-[340px] relative">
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

          <div className="flex items-center gap-2">
            <span className="hidden sm:block text-label-sm text-on-surface-variant opacity-70 mr-1">{user.username}</span>
            <div className="relative">
              <button
                type="button"
                title={graph.nodes.length < 2 ? 'Upload at least 2 PDFs to link them' : 'Connections: generate, manage and clear'}
                disabled={linking || graph.nodes.length < 2}
                className={`${iconBtn} ${linking ? 'text-primary animate-pulse' : connMenuOpen ? 'text-primary' : ''} disabled:opacity-40`}
                onClick={() => setConnMenuOpen((o) => !o)}
              >
                <span className="material-symbols-outlined">{linking ? 'hourglass_top' : 'graph_3'}</span>
              </button>
              {connMenuOpen && (
                <>
                  {/* click-fuori per chiudere */}
                  <div className="fixed inset-0 z-40" onClick={() => setConnMenuOpen(false)} />
                  <div className="absolute right-0 top-[calc(100%+8px)] w-72 stellar-border rounded-2xl p-1.5 z-50 anim-fadeUp" style={{ background: 'rgb(20, 18, 30)' }}>
                    <div className="px-3 pt-2 pb-1 text-label-sm text-on-surface-variant uppercase tracking-widest">Generate</div>
                    <button type="button" className="w-full text-left px-3 py-2 rounded-lg hover:bg-primary/10 text-sm text-on-surface flex items-center gap-2"
                      onClick={() => buildConnections(false)}>
                      <span className="material-symbols-outlined text-[18px] text-primary">add_link</span>
                      <span><span className="font-medium">Find new — add</span><br /><span className="text-xs text-on-surface-variant/70">Review the proposals, then add the ones you keep</span></span>
                    </button>
                    <button type="button" className="w-full text-left px-3 py-2 rounded-lg hover:bg-primary/10 text-sm text-on-surface flex items-center gap-2"
                      onClick={() => buildConnections(true)}>
                      <span className="material-symbols-outlined text-[18px] text-primary">refresh</span>
                      <span><span className="font-medium">Find new — replace all</span><br /><span className="text-xs text-on-surface-variant/70">Recompute from scratch, review before saving</span></span>
                    </button>
                    <div className="my-1 h-px bg-outline-variant/20" />
                    <div className="px-3 pt-1 pb-1 text-label-sm text-on-surface-variant uppercase tracking-widest">Edit</div>
                    <button type="button" disabled={connections.length === 0} className="w-full text-left px-3 py-2 rounded-lg hover:bg-primary/10 disabled:opacity-40 text-sm text-on-surface flex items-center gap-2"
                      onClick={() => { setConnMenuOpen(false); setSelectedConnIds(new Set()); setManageConnsOpen(true); }}>
                      <span className="material-symbols-outlined text-[18px]">checklist</span>
                      <span><span className="font-medium">Select &amp; delete…</span><br /><span className="text-xs text-on-surface-variant/70">Remove useless links one by one</span></span>
                    </button>
                    <button type="button" disabled={connections.length === 0} className="w-full text-left px-3 py-2 rounded-lg hover:bg-error/10 disabled:opacity-40 text-sm text-error flex items-center gap-2"
                      onClick={clearConnections}>
                      <span className="material-symbols-outlined text-[18px]">delete_sweep</span>
                      <span className="font-medium">Clear all</span>
                    </button>
                  </div>
                </>
              )}
            </div>
            <button type="button" title={mode3d ? '2D map' : '3D sphere'} className={`${iconBtn} ${mode3d ? 'text-primary' : ''}`} onClick={() => setMode3d((v) => !v)}>
              <span className="material-symbols-outlined">{mode3d ? 'map' : 'deployed_code'}</span>
            </button>
            <button type="button" title="Export public viewer (zip for Netlify)" disabled={exporting} className={`${iconBtn} ${exporting ? 'text-primary animate-pulse' : ''} disabled:opacity-40`} onClick={handleExportViewer}>
              <span className="material-symbols-outlined">{exporting ? 'hourglass_top' : 'ios_share'}</span>
            </button>
            <button type="button" onClick={() => inputRef.current?.click()}
              className="flex items-center gap-2 bg-primary text-on-primary font-semibold rounded-full px-4 py-2 hover:opacity-90 active:scale-95 transition shadow-lg shadow-primary/20">
              <span className="material-symbols-outlined text-[20px]">upload_file</span>
              <span className="text-sm">Upload PDF</span>
            </button>
            <input ref={inputRef} type="file" accept="application/pdf,.pdf" multiple hidden onChange={(e) => { if (e.target.files) addToQueue(e.target.files); e.target.value = ''; }} />
            <input ref={videoInputRef} type="file" accept="video/*" hidden onChange={(e) => { const file = e.target.files?.[0]; const id = videoTargetId.current; if (file && id) handleVideoUpload(id, file); e.target.value = ''; }} />
            <input ref={pdfInputRef} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => { const file = e.target.files?.[0]; const t = pdfTarget.current; if (file && t) handleAttachPdf(t.id, file, t.slot); e.target.value = ''; }} />

            <div className="relative">
              <button type="button" title="Uploaded PDFs" className={iconBtn} onClick={() => setListOpen((o) => !o)}>
                <span className="material-symbols-outlined">folder_open</span>
              </button>
              {listOpen && (
                <div className="absolute right-0 top-[calc(100%+8px)] w-80 stellar-border rounded-2xl p-2 max-h-[60vh] overflow-y-auto custom-scrollbar z-50 anim-fadeUp" style={{ background: 'rgb(20, 18, 30)' }}>
                  <div className="px-2 py-1 text-label-sm text-on-surface-variant uppercase tracking-widest">{files.length} documents</div>
                  {files.length === 0 && <div className="px-3 py-3 text-sm text-on-surface-variant/70">No PDFs.</div>}
                  {[...files].sort((a, b) => a.titolo.localeCompare(b.titolo, undefined, { sensitivity: 'base' })).map((f) => (
                    <div
                      key={f.id}
                      className={`flex items-center justify-between gap-1 px-3 py-2 rounded-lg transition ${dropRowId === f.id ? 'bg-primary/20 ring-1 ring-primary/50' : 'hover:bg-primary/10'}`}
                      onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setDropRowId(f.id); }}
                      onDragLeave={() => setDropRowId((cur) => (cur === f.id ? null : cur))}
                      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setDropRowId(null); if (e.dataTransfer.files.length) handleRowDrop(f.id, e.dataTransfer.files); }}
                    >
                      {renamingId === f.id ? (
                        <input
                          autoFocus
                          defaultValue={f.titolo}
                          onChange={(e) => setRenameText(e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') commitRename(f.id); if (e.key === 'Escape') setRenamingId(null); }}
                          onBlur={() => commitRename(f.id)}
                          className="flex-1 min-w-0 bg-surface-container/60 border border-primary/40 rounded px-2 py-1 text-sm text-on-surface outline-none"
                        />
                      ) : (
                        <button type="button" className="truncate text-left text-sm text-on-surface flex-1 min-w-0 flex items-center gap-1.5" title={f.titolo}
                          onClick={() => { setFocusId(f.id); const node = graph.nodes.find((n) => n.id === f.id); if (node) setSelected(node); setListOpen(false); }}>
                          {f.url_pdf_en && <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-primary/20 text-primary leading-none shrink-0" title="Has a primary English PDF">EN</span>}
                          <span className="truncate">{f.titolo}</span>
                        </button>
                      )}
                      {busyId === f.id ? (
                        <span className="material-symbols-outlined text-[18px] text-primary animate-pulse px-1" title="Working…">hourglass_top</span>
                      ) : (
                        <>
                          <button type="button" title="Rename" className="text-on-surface-variant/70 hover:text-primary px-1" onClick={(e) => { e.stopPropagation(); setRenameText(f.titolo); setRenamingId(f.id); }}>
                            <span className="material-symbols-outlined text-[18px]">edit</span>
                          </button>
                          <button type="button" title={f.url_pdf_en ? 'Replace the primary English PDF' : 'Add a primary English PDF'} className={`px-1 ${f.url_pdf_en ? 'text-primary' : 'text-on-surface-variant/70 hover:text-primary'}`} onClick={(e) => { e.stopPropagation(); pickPdf(f.id, 'primary'); }}>
                            <span className="material-symbols-outlined text-[18px]">translate</span>
                          </button>
                          {f.url_video ? (
                            <button type="button" title="Remove video" className="text-primary hover:text-error px-1" onClick={(e) => { e.stopPropagation(); handleVideoDelete(f.id); }}>
                              <span className="material-symbols-outlined text-[18px]">smart_display</span>
                            </button>
                          ) : (
                            <button type="button" title="Add a video (or drag it here)" className="text-on-surface-variant/70 hover:text-primary px-1" onClick={(e) => { e.stopPropagation(); pickVideo(f.id); }}>
                              <span className="material-symbols-outlined text-[18px]">video_call</span>
                            </button>
                          )}
                          <button type="button" title="Remove" className="text-error/80 hover:text-error px-1" onClick={(e) => { e.stopPropagation(); handleDelete(f.id, f.titolo); }}>
                            <span className="material-symbols-outlined text-[18px]">delete</span>
                          </button>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <button type="button" title="Log out" className={iconBtn} onClick={onLogout}>
              <span className="material-symbols-outlined">logout</span>
            </button>
          </div>
        </header>

        {error && <div className="px-6 py-2 text-error text-[13px] bg-error/10 border-b border-error/20 z-40">{error}</div>}

        {/* Canvas */}
        <main
          className="flex-1 relative overflow-hidden"
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setDragOver(false); addToQueue(e.dataTransfer.files); }}
        >
          {mode3d
            ? (
              <Suspense fallback={<div className="absolute inset-0 flex items-center justify-center text-on-surface-variant" style={{ zIndex: 1 }}>Loading 3D…</div>}>
                <Graph3D
                  data={graph}
                  categories={categories}
                  connections={connections}
                  showConnections={showConnections}
                  onToggleConnections={() => setShowConnections((v) => !v)}
                  onSetConnections={setShowConnections}
                  previewConnections={preview?.candidates}
                  previewAccepted={accepted}
                  onTogglePreview={toggleCandidate}
                  previewFocusId={previewFocus}
                  onSelect={setSelected}
                  selectedId={selected?.id}
                  onOpenPdf={(url, titolo, highlight) => setPdfView({ url, titolo, highlight })}
                />
              </Suspense>
            )
            : <Graph data={graph} categories={categories} onSelect={setSelected} onDeselect={() => setSelected(null)} selectedId={selected?.id} focusId={focusId} query={query} />}

          {/* Info overlay "Focus Corrente" */}
          {selected && (
            <FocusPanel
              // Nodo sempre aggiornato: dopo un refresh() `selected` sarebbe stale,
              // così il pannello riflette subito i PDF sostituiti.
              node={graph.nodes.find((n) => n.id === selected.id) ?? selected}
              busy={busyId === selected.id}
              onReplacePdf={(slot, file) => handleAttachPdf(selected.id, file, slot)}
              onPickPdf={(slot) => pickPdf(selected.id, slot)}
              onClose={() => setSelected(null)}
              onDelete={() => handleDelete(selected.id, selected.titolo)}
            />
          )}

          {/* Anteprima delle connessioni proposte: pannello laterale (NON modale,
              così il grafo dietro resta visibile e cliccabile). */}
          {preview && (
            <ConnectionReview
              candidates={preview.candidates}
              accepted={accepted}
              busy={committing}
              replace={preview.replace}
              existingCount={connections.length}
              titleOf={(id) => nodeTitleById.get(id) ?? '?'}
              onToggle={toggleCandidate}
              onSetAll={(on) => setAccepted(on ? new Set(preview.candidates.map((c) => c.id)) : new Set())}
              onFocus={setPreviewFocus}
              onConfirm={commitPreview}
              onCancel={cancelPreview}
            />
          )}

          {/* Manage connections: select & delete useless links */}
          {manageConnsOpen && (
            <div className="absolute inset-0 z-[60] flex items-center justify-center p-6" style={{ background: 'rgba(6,8,20,0.6)', backdropFilter: 'blur(4px)' }}
              onClick={() => setManageConnsOpen(false)}>
              <div className="w-full max-w-lg max-h-[80vh] flex flex-col stellar-border rounded-2xl anim-fadeUp" style={{ background: 'rgb(20, 18, 30)' }}
                onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-between px-4 py-3 border-b border-outline-variant/20">
                  <div>
                    <h3 className="text-sm font-semibold text-on-surface">Manage connections</h3>
                    <p className="text-xs text-on-surface-variant/70">{connections.length} links · {selectedConnIds.size} selected</p>
                  </div>
                  <button type="button" className="text-on-surface-variant hover:text-on-surface" onClick={() => setManageConnsOpen(false)}>
                    <span className="material-symbols-outlined text-[20px]">close</span>
                  </button>
                </div>
                <div className="px-4 py-2 flex items-center gap-3 border-b border-outline-variant/20">
                  <button type="button" className="text-xs text-primary hover:underline"
                    onClick={() => setSelectedConnIds(new Set(connections.map((c) => c.id)))}>Select all</button>
                  <button type="button" className="text-xs text-on-surface-variant hover:underline"
                    onClick={() => setSelectedConnIds(new Set())}>Clear selection</button>
                </div>
                <div className="flex-1 overflow-y-auto custom-scrollbar p-2">
                  {connections.length === 0 && <div className="px-3 py-4 text-sm text-on-surface-variant/70">No connections.</div>}
                  {connections.map((c) => {
                    const sel = selectedConnIds.has(c.id);
                    return (
                      <button key={c.id} type="button"
                        className={`w-full text-left px-3 py-2 rounded-lg flex items-start gap-2 transition ${sel ? 'bg-error/15 ring-1 ring-error/40' : 'hover:bg-primary/10'}`}
                        onClick={() => setSelectedConnIds((prev) => { const n = new Set(prev); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); return n; })}>
                        <span className="material-symbols-outlined text-[18px] mt-0.5" style={{ color: sel ? '#ff7a7a' : 'rgba(255,255,255,0.4)' }}>
                          {sel ? 'check_box' : 'check_box_outline_blank'}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm text-on-surface font-medium truncate">{c.concept}</span>
                          <span className="block text-xs text-on-surface-variant/70 truncate">
                            {(nodeTitleById.get(c.fileAId) ?? '?')} ↔ {(nodeTitleById.get(c.fileBId) ?? '?')}
                          </span>
                        </span>
                        <span className="text-[10px] text-on-surface-variant/50 mt-0.5 shrink-0">{Math.round((c.strength ?? 0) * 100)}%</span>
                      </button>
                    );
                  })}
                </div>
                <div className="px-4 py-3 border-t border-outline-variant/20 flex items-center justify-end gap-2">
                  <button type="button" className="px-3 py-2 rounded-lg text-sm text-on-surface-variant hover:bg-primary/10"
                    onClick={() => setManageConnsOpen(false)}>Cancel</button>
                  <button type="button" disabled={selectedConnIds.size === 0 || linking}
                    className="px-3 py-2 rounded-lg text-sm font-semibold bg-error/90 text-white hover:bg-error disabled:opacity-40 flex items-center gap-2"
                    onClick={deleteSelectedConnections}>
                    <span className="material-symbols-outlined text-[18px]">delete</span>
                    Delete selected ({selectedConnIds.size})
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Coda di upload */}
          {queue.length > 0 && (
            <div className="absolute z-30 w-80 glass-panel stellar-border rounded-2xl p-4 anim-fadeUp" style={{ bottom: 24, left: 24 }}>
              <div className="flex items-center justify-between mb-2">
                <span className="text-label-sm text-primary uppercase tracking-widest">Upload queue</span>
                <button type="button" className="text-on-surface-variant hover:text-on-surface text-[12px]" disabled={uploading} onClick={() => setQueue([])}>Clear</button>
              </div>
              <div className="flex flex-wrap gap-2 mb-3 max-h-28 overflow-y-auto custom-scrollbar">
                {queue.map((it, i) => (
                  <span key={i} title={it.status === 'duplicate' ? (it.error || 'Already uploaded') : it.error}
                    className={`text-[11px] px-2 py-1 rounded-full border ${it.status === 'done' ? 'border-secondary/60 text-secondary' : it.status === 'error' ? 'border-error/60 text-error' : it.status === 'duplicate' ? 'border-amber-400/60 text-amber-400' : it.status === 'uploading' ? 'border-primary/60 text-primary animate-pulse' : 'border-outline-variant/40 text-on-surface-variant'}`}>
                    {it.status === 'done' ? '✓' : it.status === 'error' ? '✕' : it.status === 'duplicate' ? 'dup' : it.status === 'uploading' ? '…' : '•'} {it.file.name}
                  </span>
                ))}
              </div>
              <button type="button" disabled={uploading || pending === 0} onClick={uploadAll}
                className="w-full bg-primary text-on-primary font-bold rounded-xl py-2.5 flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-50 transition">
                <span className="material-symbols-outlined text-[20px]">rocket_launch</span>
                {uploading ? 'Loading…' : `Upload all (${pending})`}
              </button>
            </div>
          )}

          {/* Footer mini */}
          <div className="absolute z-20 text-label-sm text-on-surface-variant/60 pointer-events-none" style={{ bottom: 20, left: '50%', transform: 'translateX(-50%)' }}>
            {graph.nodes.length} documents · {categories.length} categories
          </div>

          {/* Drag overlay */}
          {dragOver && (
            <div className="absolute inset-4 z-40 rounded-3xl border-2 border-dashed border-primary/60 bg-primary/5 flex items-center justify-center text-primary text-lg pointer-events-none">
              <div className="flex flex-col items-center gap-2">
                <span className="material-symbols-outlined" style={{ fontSize: 40 }}>cloud_upload</span>
                Drop PDFs to add them to the map
              </div>
            </div>
          )}
        </main>
      </div>

      {/* PDF viewer with the connection sentence highlighted */}
      {pdfView && (
        <Suspense fallback={null}>
          <PdfViewer url={pdfView.url} titolo={pdfView.titolo} highlight={pdfView.highlight} onClose={() => setPdfView(null)} />
        </Suspense>
      )}
    </Shell>
  );
}

// ─── Revisione dei legami proposti dall'AI ────────────────────
// Pannello laterale (non modale) affiancato al grafo: ogni riga corrisponde a un
// arco tratteggiato nella scena 3D. Passare sopra una riga accende l'arco
// corrispondente, cliccare accetta o scarta — e lo stesso vale cliccando l'arco.
// Niente viene salvato finché non si conferma.
function ConnectionReview({ candidates, accepted, busy, replace, existingCount, titleOf, onToggle, onSetAll, onFocus, onConfirm, onCancel }: {
  candidates: Connection[];
  accepted: Set<string>;
  busy: boolean;
  // replace=true → confermando si sostituiscono TUTTE le connessioni attuali.
  replace: boolean;
  existingCount: number;
  titleOf: (id: string) => string;
  onToggle: (id: string) => void;
  onSetAll: (on: boolean) => void;
  onFocus: (id: string | null) => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const chosen = candidates.filter((c) => accepted.has(c.id)).length;

  // Nessuna proposta: lo diciamo e basta, senza pannello di scelta.
  if (candidates.length === 0) {
    return (
      <div className="absolute z-40 glass-panel stellar-border rounded-2xl p-5 w-80 anim-fadeUp" style={{ top: 16, right: 16 }}>
        <div className="flex items-center gap-2 mb-2">
          <span className="material-symbols-outlined text-on-surface-variant">search_off</span>
          <h3 className="text-sm font-semibold text-on-surface">No new connections</h3>
        </div>
        <p className="text-[12.5px] text-on-surface-variant mb-4 leading-snug">
          The AI didn't find any link that isn't already on your map.
        </p>
        <button type="button" onClick={onCancel} className="w-full bg-primary text-on-primary font-semibold rounded-xl py-2.5 hover:opacity-90 transition">
          Close
        </button>
      </div>
    );
  }

  return (
    <div className="absolute z-40 flex flex-col glass-panel stellar-border rounded-2xl anim-fadeUp"
      style={{ top: 16, right: 16, bottom: 16, width: 380, maxWidth: 'calc(100% - 32px)' }}>
      <div className="px-4 pt-4 pb-3 border-b border-outline-variant/20">
        <div className="flex items-center justify-between mb-1">
          <span className="text-label-sm uppercase tracking-widest text-primary">Proposed connections</span>
          <span className="text-[11px] text-on-surface-variant/70">{chosen}/{candidates.length} kept</span>
        </div>
        <p className="text-[12.5px] text-on-surface-variant leading-snug">
          Dashed lines on the map are the proposals. Click a line — or a row — to keep or discard it.
        </p>
        <div className="flex items-center gap-3 mt-2">
          <button type="button" className="text-xs text-primary hover:underline" onClick={() => onSetAll(true)}>Keep all</button>
          <button type="button" className="text-xs text-on-surface-variant hover:underline" onClick={() => onSetAll(false)}>Discard all</button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto custom-scrollbar p-2" onMouseLeave={() => onFocus(null)}>
        {candidates.map((c) => {
          const on = accepted.has(c.id);
          const color = colorByKind(c.kind);
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => onToggle(c.id)}
              onMouseEnter={() => onFocus(c.id)}
              className={`w-full text-left px-3 py-2.5 mb-1 rounded-xl flex items-start gap-2.5 transition ${on ? 'bg-primary/10 hover:bg-primary/15' : 'opacity-55 hover:opacity-80 hover:bg-white/5'}`}
              style={on ? { boxShadow: `inset 3px 0 0 ${color}` } : undefined}
            >
              <span className="material-symbols-outlined text-[19px] mt-0.5 shrink-0" style={{ color: on ? color : 'rgba(255,255,255,0.35)' }}>
                {on ? 'check_box' : 'check_box_outline_blank'}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 mb-0.5">
                  <span className="block text-[13.5px] text-on-surface font-medium truncate flex-1">{c.concept}</span>
                  <span className="text-[10px] text-on-surface-variant/60 shrink-0">{Math.round((c.strength ?? 0) * 100)}%</span>
                </span>
                <span className="block text-[11.5px] text-on-surface-variant/80 truncate mb-1">
                  {titleOf(c.fileAId)} ↔ {titleOf(c.fileBId)}
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ background: color }} />
                  <span className="text-[10.5px] uppercase tracking-wide" style={{ color }}>{labelByKind(c.kind)}</span>
                </span>
                {c.explanation && (
                  <span className="block text-[11.5px] text-on-surface-variant/70 leading-snug mt-1"
                    style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                    {c.explanation}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>

      {/* L'avviso compare qui, dove la sostituzione avviene davvero: alla ricerca
          non era ancora stato toccato nulla. */}
      {replace && existingCount > 0 && (
        <div className="mx-3 mb-2 px-3 py-2 rounded-xl flex items-start gap-2 bg-error/10 border border-error/25">
          <span className="material-symbols-outlined text-[18px] text-error mt-0.5">warning</span>
          <span className="text-[11.5px] text-on-surface-variant leading-snug">
            Confirming replaces your {existingCount} current connection{existingCount === 1 ? '' : 's'} with the selection above.
          </span>
        </div>
      )}

      <div className="px-4 py-3 border-t border-outline-variant/20 flex items-center gap-2">
        <button type="button" disabled={busy} onClick={onCancel}
          className="px-3 py-2.5 rounded-xl text-sm text-on-surface-variant hover:bg-white/5 disabled:opacity-40 transition">
          Cancel
        </button>
        <button type="button" disabled={chosen === 0 || busy} onClick={onConfirm}
          className="flex-1 bg-primary text-on-primary font-bold rounded-xl py-2.5 flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-40 transition shadow-lg shadow-primary/20">
          <span className="material-symbols-outlined text-[20px]">{busy ? 'hourglass_top' : 'add_link'}</span>
          {busy ? 'Saving…' : `Add ${chosen}`}
        </button>
      </div>
    </div>
  );
}

function FocusPanel({ node, busy, onReplacePdf, onPickPdf, onClose, onDelete }: {
  node: GraphNode;
  busy: boolean;
  onReplacePdf: (slot: 'primary' | 'secondary', file: File) => void;
  onPickPdf: (slot: 'primary' | 'secondary') => void;
  onClose: () => void;
  onDelete: () => void;
}) {
  const top = Object.entries(node.categorie ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 5);
  // Slot su cui si sta trascinando un file, per evidenziare la zona giusta.
  const [dragSlot, setDragSlot] = useState<'primary' | 'secondary' | null>(null);
  // Primo PDF valido tra i file trascinati (per MIME o estensione).
  const pdfFrom = (files: FileList) =>
    Array.from(files).find((f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')) ?? null;

  // Una zona di rilascio per uno slot: trascina un PDF oppure clicca per sceglierlo.
  function DropSlot({ slot, label, present }: { slot: 'primary' | 'secondary'; label: string; present: boolean }) {
    const active = dragSlot === slot;
    return (
      <button
        type="button"
        disabled={busy}
        title={present ? `Replace the ${label} PDF (drag a file here or click)` : `Add the ${label} PDF (drag a file here or click)`}
        onClick={() => onPickPdf(slot)}
        onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setDragSlot(slot); }}
        onDragLeave={() => setDragSlot((c) => (c === slot ? null : c))}
        onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setDragSlot(null); const f = pdfFrom(e.dataTransfer.files); if (f) onReplacePdf(slot, f); }}
        className={`flex-1 flex flex-col items-center justify-center gap-1 rounded-lg border border-dashed px-2 py-3 text-center transition disabled:opacity-50 ${active ? 'border-primary bg-primary/15' : 'border-outline-variant/40 hover:border-primary/60 hover:bg-primary/5'}`}
      >
        <span className={`material-symbols-outlined text-[20px] ${present ? 'text-primary' : 'text-on-surface-variant/70'}`}>{present ? 'task' : 'note_add'}</span>
        <span className="text-[11px] font-medium text-on-surface">{label}</span>
        <span className="text-[10px] text-on-surface-variant/70">{present ? 'Replace' : 'Add'} · drag or click</span>
      </button>
    );
  }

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
        {/* Sostituzione PDF: rimpiazza l'originale o l'inglese senza ricreare il nodo. */}
        <div className="mb-4">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-label-sm text-on-surface-variant uppercase tracking-widest">Replace PDF</span>
            {busy && <span className="material-symbols-outlined text-[16px] text-primary animate-pulse" title="Working…">hourglass_top</span>}
          </div>
          <div className="flex items-stretch gap-2">
            <DropSlot slot="secondary" label="Original" present={!!node.url_pdf} />
            <DropSlot slot="primary" label="English" present={!!node.url_pdf_en} />
          </div>
        </div>
        <div className="flex items-center gap-2">
          {/* Primario (inglese) ha la precedenza; mostriamo anche il secondario se c'è. */}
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
          <button type="button" onClick={onDelete} className="text-[13px] text-error bg-error/10 hover:bg-error/20 rounded-lg py-2 px-3 transition flex items-center gap-1">
            <span className="material-symbols-outlined text-[18px]">delete</span>
          </button>
          <button type="button" onClick={onClose} className="text-[13px] text-on-surface-variant hover:text-on-surface rounded-lg py-2 px-3 transition">
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>
      </div>
    </div>
  );
}
