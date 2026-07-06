# API Routes — grafo/finapp-template

Documento delle rotte backend principali per il progetto `grafo`.

## /api/auth
- POST /register — registra un nuovo utente (email, username, password, confirm_password)
- POST /login — login (email, password) → imposta refresh cookie + ritorna access token
- POST /refresh — usa il refresh cookie per ottenere nuovo access token
- POST /logout — rimuove refresh cookie
- GET /me — informazioni utente (protetto)
- PUT /me/password — cambia password (protetto)
- GET /google — avvia il flusso OAuth Google per autorizzare il Drive (access_type=offline)
- GET /google/callback — riceve il `code` e mostra il `GOOGLE_REFRESH_TOKEN` da salvare in `.env`

## /api/files (protette)
- POST /api/files/upload — upload PDF (multipart, campo `pdf`). Pipeline sincrona:
  estrazione testo → categorizzazione AI (Gemini) → calcolo posizione (media pesata delle
  categorie) → salvataggio file (locale o Drive) → salvataggio DB (url_pdf, testo, categorie,
  pos_x, pos_y, metadata). Ritorna il file salvato.
- GET /api/files — lista file dell'utente con categorie e coordinate
- GET /api/files/:id — dettagli file: testo, categorie, url_pdf, coordinate
- DELETE /api/files/:id — elimina il file dallo storage e dal DB

## /api/graph (protette)
- GET /api/graph/points — ritorna `{ nodes, edges }`:
  - `nodes`: `{ id, titolo, url_pdf, x, y, categorie }` (x/y = coordinate del grafo)
  - `edges`: k-NN per similarità coseno tra i vettori di categoria → `{ source, target, weight }`
- GET /api/graph/categories — posizioni fisse delle categorie (poli) per lo sfondo del grafo

## Considerazioni architetturali
- Categorizzazione: il testo del PDF è inviato a Google Gemini (modello Flash, tier gratuito)
  che assegna una percentuale di pertinenza alle categorie definite in `src/fields.md`
  (vedi `services/categorize.ts`). Le percentuali sono salvate in `File.categorie` (JSON).
- Posizionamento: ogni categoria ha una posizione fissa su un cerchio (`services/categories.ts`),
  ordinata così che categorie simili siano vicine e opposte lontane (es. Matematica vs Filosofia).
  La posizione del documento è la media pesata delle posizioni di categoria (`services/position.ts`),
  salvata in `File.pos_x`/`pos_y`.
- Storage: i PDF sono salvati localmente in `backend/uploads/` (default) oppure su Google Drive
  se è impostato `GOOGLE_REFRESH_TOKEN`; l'URL è salvato in `File.url_pdf`.

## Sicurezza
- Rotte protette con Bearer access token (header) e refresh token su cookie httpOnly per i rinnovi.
- Upload limitato a 25MB e validazione MIME (`application/pdf`).