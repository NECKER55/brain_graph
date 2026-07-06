# grafo — il cervello interconnesso dei tuoi appunti

Web app che trasforma i tuoi appunti PDF in un **grafo della conoscenza**:
ogni PDF viene caricato, ne viene estratto il testo, un modello AI assegna a ogni
documento una percentuale per categoria (definite in `backend/src/fields.md`), e
da quelle percentuali si calcola la posizione del documento nel grafo. Categorie
simili sono vicine, categorie opposte lontane (es. Matematica e Filosofia sono
diametralmente opposte; Matematica e Statistica adiacenti).

## Pipeline

```
PDF → estrazione testo → categorizzazione AI (Gemini Flash) → percentuali per categoria
    → posizione = media pesata delle posizioni di categoria → grafo connesso nel frontend
```

Per ogni PDF vengono salvati nel DB: `url_pdf`, `testo`, `categorie` (JSON), `pos_x`, `pos_y`.

## Configurare l'AI (Google Gemini, tier gratuito)

1. Vai su https://aistudio.google.com/apikey e crea una **API key gratuita**.
2. Incollala in `backend/prisma/.env`:
   ```
   GEMINI_API_KEY="la-tua-chiave"
   GEMINI_MODEL="gemini-2.0-flash"   # opzionale, è il default
   ```
3. Riavvia il backend.

Hai già dei PDF caricati prima di impostare la chiave? Esegui una volta
`npm run recategorize` (nel backend): riprocessa i documenti usando il testo già
salvato, senza ricaricarli.

## Struttura
- `backend/` — API Express + TypeScript, Prisma (PostgreSQL), embedding e UMAP
- `frontend/` — Vite + React, visualizzatore del grafo (SVG, pan/zoom)
- `db/` — note e script di DB

## Avvio rapido

### 1. Database
PostgreSQL in esecuzione; configura le credenziali in `backend/prisma/.env`
(`DB_USER`, `DB_PASSWORD`, `DB_NAME`, ...). Poi:

```bash
cd backend
npm install
npx prisma generate
npx prisma migrate deploy   # o `migrate dev` in sviluppo
```

### 2. Backend (porta 4001)
```bash
cd backend
npm run dev
```

### 3. Frontend (porta 5173)
```bash
cd frontend
npm install
npm run dev
```

Apri http://localhost:5173, registrati e carica i PDF.

## Storage dei PDF
- **Default (attuale):** i PDF sono salvati in locale in `backend/uploads/<username>/`
  e serviti su `/uploads/...`.
- **Google Drive (futuro):** appena imposti `GOOGLE_REFRESH_TOKEN` in
  `backend/prisma/.env`, lo storage passa automaticamente a Drive. Per ottenere il
  token visita `http://localhost:4001/api/auth/google` e segui il flusso OAuth.

## Test
```bash
cd backend
npm test
```
I test eseguono il modello di embedding reale (il primo run scarica il modello).

Vedi `API_ROUTES.md` per l'elenco completo degli endpoint.
