// src/controllers/google.controller.ts
import { Request, Response } from 'express';
import { oauth2Client, DRIVE_SCOPES } from '../services/drive';

// ─── GET /api/auth/google ─────────────────────────────────────
// Reindirizza l'utente al consenso Google. access_type=offline + prompt=consent
// garantiscono il rilascio di un refresh token riutilizzabile.
export function googleAuthUrl(_req: Request, res: Response): void {
  const url = oauth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: DRIVE_SCOPES,
  });
  res.redirect(url);
}

// ─── GET /api/auth/google/callback ────────────────────────────
// Riceve il `code`, lo scambia per i token e mostra il refresh token da
// copiare nel file .env (GOOGLE_REFRESH_TOKEN).
export async function googleAuthCallback(req: Request, res: Response): Promise<void> {
  const code = req.query.code as string | undefined;
  if (!code) {
    res.status(400).json({ error: 'MISSING_CODE', message: 'Missing authorization code.' });
    return;
  }

  try {
    const { tokens } = await oauth2Client.getToken(code);
    oauth2Client.setCredentials(tokens);

    if (!tokens.refresh_token) {
      res.status(200).send(
        'Autorizzazione completata ma nessun refresh token ricevuto. ' +
          'Revoca l\'accesso dell\'app dall\'account Google e riprova GET /api/auth/google.'
      );
      return;
    }

    res.status(200).send(
      `<h2>Autorizzazione Google completata</h2>
       <p>Copia questo valore nel file <code>.env</code>:</p>
       <pre>GOOGLE_REFRESH_TOKEN="${tokens.refresh_token}"</pre>
       <p>Poi riavvia il server backend.</p>`
    );
  } catch (error) {
    console.error('Errore nello scambio del codice OAuth Google:', error);
    res.status(500).json({ error: 'OAUTH_FAILED', message: 'Code exchange failed.' });
  }
}
