// src/api.ts — client minimale per il backend grafo.

export interface GraphNode {
  id: string;
  titolo: string;
  url_pdf: string | null;
  url_pdf_en?: string | null;
  url_video?: string | null;
  x: number | null;
  y: number | null;
  x3?: number | null;
  y3?: number | null;
  z3?: number | null;
  categorie: Record<string, number> | null;
}

export interface GraphData {
  nodes: GraphNode[];
}

// Connessione concettuale documento↔documento individuata dall'AI.
export interface Connection {
  id: string;
  fileAId: string;
  fileBId: string;
  concept: string;
  kind: string; // tipo di relazione → colore della linea
  explanation: string | null;
  snippetA: string | null;
  snippetB: string | null;
  strength: number; // 0..1
}

export interface CategoryPosition {
  name: string;
  continent: string;
  x: number;
  y: number;
  x3: number;
  y3: number;
  z3: number;
}

export interface FileItem {
  id: string;
  titolo: string;
  url_pdf: string | null;
  url_pdf_en?: string | null;
  url_video?: string | null;
  pos_x: number | null;
  pos_y: number | null;
  categorie: Record<string, number> | null;
  createdAt: string;
}

// Nomi dei file media di un documento dentro la cartella `media/` del viewer statico.
export interface MediaEntry {
  pdf?: string;   // PDF secondario (originale)
  pdfen?: string; // PDF primario (inglese)
  video?: string;
}
export type MediaManifest = Record<string, MediaEntry>;

// Contenuto di data.json consumato dal viewer statico pubblico.
export interface ViewerData {
  nodes: GraphNode[];
  categories: CategoryPosition[];
  connections: Connection[];
  media: MediaManifest;
}

// Errore API che porta con sé il codice (es. 'DUPLICATE') per gestirlo nella UI.
export class ApiError extends Error {
  code?: string;
  constructor(message: string, code?: string) { super(message); this.code = code; }
}

const TOKEN_KEY = 'grafo_access_token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

// ─── Modalità viewer statico ──────────────────────────────────
// Il viewer pubblico non ha backend: i media sono file dentro `media/` accanto a
// data.json. Quando il manifest è impostato (enableViewerMode), le funzioni URL
// qui sotto puntano a `./media/<file>` invece che ai proxy /api/... con token.
let viewerManifest: MediaManifest | null = null;

/** Attiva la modalità viewer: le URL dei media diventano relative a `./media/`. */
export function enableViewerMode(manifest: MediaManifest): void {
  viewerManifest = manifest;
}

/**
 * URL same-origin per riprodurre il video di un documento. Nell'app principale
 * passa dal proxy di streaming del backend (locale o Drive), col token in query
 * perché i tag <video> non possono inviare l'header Authorization. Nel viewer
 * statico punta al file bundlato in `./media/`.
 */
export function videoStreamUrl(fileId: string): string {
  if (viewerManifest) {
    const name = viewerManifest[fileId]?.video;
    return name ? `./media/${name}` : '';
  }
  const token = getToken();
  return `/api/files/${fileId}/video/stream${token ? `?token=${encodeURIComponent(token)}` : ''}`;
}

/**
 * URL same-origin per aprire/scaricare il PDF di un documento. Nell'app principale
 * passa dal proxy di streaming del backend (locale o Drive), col token in query
 * perché sia pdf.js sia l'apertura in scheda non possono inviare l'Authorization.
 * Nel viewer statico punta al file bundlato in `./media/`.
 * `slot`: 'primary' (inglese) | 'secondary' (originale). Se assente, usa il primario
 * se presente, altrimenti il secondario.
 */
export function pdfStreamUrl(fileId: string, slot?: 'primary' | 'secondary'): string {
  if (viewerManifest) {
    const entry = viewerManifest[fileId];
    const name =
      slot === 'secondary' ? entry?.pdf :
      slot === 'primary' ? entry?.pdfen :
      (entry?.pdfen ?? entry?.pdf);
    return name ? `./media/${name}` : '';
  }
  const params = new URLSearchParams();
  if (slot) params.set('slot', slot);
  const token = getToken();
  if (token) params.set('token', token);
  const qs = params.toString();
  return `/api/files/${fileId}/pdf/stream${qs ? `?${qs}` : ''}`;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers = new Headers(options.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`/api${path}`, { ...options, headers, credentials: 'include' });

  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError((data && (data.message || data.error)) || `Error ${res.status}`, data?.error);
  }
  return data as T;
}

export const api = {
  register(body: { email: string; username: string; password: string; confirm_password: string }) {
    return request<{ access_token: string }>('/auth/register', { method: 'POST', body: JSON.stringify(body) });
  },
  login(body: { email: string; password: string }) {
    return request<{ access_token: string }>('/auth/login', { method: 'POST', body: JSON.stringify(body) });
  },
  me() {
    return request<{ id: string; username: string; email: string }>('/auth/me');
  },
  uploadPdf(file: File, slot?: 'primary' | 'secondary') {
    const form = new FormData();
    form.append('pdf', file);
    if (slot) form.append('slot', slot);
    return request<{ message: string; file: FileItem }>('/files/upload', { method: 'POST', body: form });
  },
  renameFile(id: string, titolo: string) {
    return request<{ message: string; file: FileItem }>(`/files/${id}`, { method: 'PATCH', body: JSON.stringify({ titolo }) });
  },
  attachPdf(id: string, file: File, slot?: 'primary' | 'secondary') {
    const form = new FormData();
    form.append('pdf', file);
    if (slot) form.append('slot', slot);
    return request<{ message: string; file: FileItem; slot: 'primary' | 'secondary' }>(`/files/${id}/pdf`, { method: 'POST', body: form });
  },
  listFiles() {
    return request<{ files: FileItem[] }>('/files');
  },
  graph() {
    return request<GraphData>('/graph/points');
  },
  categories() {
    return request<{ categories: CategoryPosition[] }>('/graph/categories');
  },
  connections() {
    return request<{ connections: Connection[] }>('/graph/connections');
  },
  rebuildConnections(replace = false) {
    return request<{ connections: Connection[]; count: number; added?: number }>('/graph/connections/rebuild', {
      method: 'POST',
      body: JSON.stringify({ replace }),
    });
  },
  // Anteprima: interroga l'AI ma NON salva nulla. I candidati hanno id
  // provvisori (`p0`, `p1`, …) usati solo per la selezione nella UI.
  previewConnections(replace = false) {
    return request<{ candidates: Connection[]; staleCount: number; replace: boolean }>('/graph/connections/preview', {
      method: 'POST',
      body: JSON.stringify({ replace }),
    });
  },
  // Conferma: salva SOLO i candidati scelti (il server li rivalida).
  commitConnections(replace: boolean, connections: Connection[]) {
    return request<{ connections: Connection[]; count: number; added: number; removed: number }>('/graph/connections/commit', {
      method: 'POST',
      body: JSON.stringify({ replace, connections }),
    });
  },
  clearConnections() {
    return request<{ connections: Connection[]; count: number }>('/graph/connections', { method: 'DELETE' });
  },
  deleteConnections(ids: string[]) {
    return request<{ connections: Connection[]; count: number }>('/graph/connections/delete', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    });
  },
  deleteFile(id: string) {
    return request<{ message: string }>(`/files/${id}`, { method: 'DELETE' });
  },
  uploadVideo(id: string, file: File) {
    const form = new FormData();
    form.append('video', file);
    return request<{ message: string; file: FileItem }>(`/files/${id}/video`, { method: 'POST', body: form });
  },
  deleteVideo(id: string) {
    return request<{ message: string }>(`/files/${id}/video`, { method: 'DELETE' });
  },
  // Scarica lo zip del viewer statico (app + data.json + media/) pronto per Netlify.
  async exportViewer(): Promise<Blob> {
    const token = getToken();
    const res = await fetch('/api/export', {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      credentials: 'include',
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      throw new ApiError((data && (data.message || data.error)) || `Error ${res.status}`, data?.error);
    }
    return res.blob();
  },
};
