// src/services/drive.ts
import { google } from 'googleapis';
import stream from 'stream';

// Scope necessario per creare cartelle e caricare file sul Drive dell'utente.
export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file'];

// Configura il client OAuth2 con le credenziali lasciate nel file .env.
export const oauth2Client = new google.auth.OAuth2(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  process.env.GOOGLE_REDIRECT_URI
);

// Imposta il refresh token (se presente in .env): permette al server di
// autenticarsi su Drive senza intervento manuale ad ogni avvio.
if (process.env.GOOGLE_REFRESH_TOKEN) {
  oauth2Client.setCredentials({
    refresh_token: process.env.GOOGLE_REFRESH_TOKEN,
  });
} else {
  console.warn(
    '[drive] GOOGLE_REFRESH_TOKEN non impostato in .env: gli upload su Drive falliranno.\n' +
      '        Visita GET /api/auth/google per autorizzare e ottenere il refresh token.'
  );
}

/**
 * Verifica che il client Drive sia autenticato (refresh token presente).
 * Lancia un errore esplicito altrimenti, così l'upload non fallisce in modo oscuro.
 */
function assertDriveAuth(): void {
  if (!process.env.GOOGLE_REFRESH_TOKEN) {
    throw new Error(
      'Google Drive is not authenticated: GOOGLE_REFRESH_TOKEN is missing in .env. ' +
        'Autorizza l\'app visitando GET /api/auth/google.'
    );
  }
}

const drive = google.drive({
  version: 'v3',
  auth: oauth2Client,
});

/**
 * Cerca una cartella su Google Drive per nome.
 * @param folderName Nome della cartella da cercare.
 * @returns ID della cartella se trovata, altrimenti null.
 */
async function findFolder(folderName: string): Promise<string | null> {
  try {
    const res = await drive.files.list({
      q: `mimeType='application/vnd.google-apps.folder' and name='${folderName}' and trashed=false`,
      fields: 'files(id, name)',
      spaces: 'drive',
    });
    const files = res.data.files;
    if (files && files.length > 0) {
      return files[0].id || null;
    }
    return null;
  } catch (error) {
    console.error('Errore durante la ricerca della cartella:', error);
    throw new Error('Failed to search for folder in Google Drive.');
  }
}

/**
 * Crea una nuova cartella su Google Drive.
 * @param folderName Nome della cartella da creare.
 * @returns ID della cartella creata.
 */
async function createFolder(folderName: string): Promise<string> {
  const fileMetadata = {
    name: folderName,
    mimeType: 'application/vnd.google-apps.folder',
  };
  try {
    const file = await drive.files.create({
      requestBody: fileMetadata,
      fields: 'id',
    });
    return file.data.id!;
  } catch (error) {
    console.error('Errore durante la creazione della cartella:', error);
    throw new Error('Failed to create folder in Google Drive.');
  }
}

/**
 * Carica un file in una specifica cartella su Google Drive.
 * @param fileName Nome del file da caricare.
 * @param fileBuffer Buffer del file.
 * @param folderId ID della cartella di destinazione.
 * @param mimeType MIME del file (es. application/pdf, video/mp4). Necessario per
 *   non etichettare erroneamente i video come PDF.
 * @returns ID del file caricato.
 */
export async function uploadToDrive(
  fileName: string,
  fileBuffer: Buffer,
  folderId: string,
  mimeType = 'application/octet-stream',
): Promise<string> {
  assertDriveAuth();
  const bufferStream = new stream.PassThrough();
  bufferStream.end(fileBuffer);

  const media = {
    mimeType,
    body: bufferStream,
  };

  try {
    const file = await drive.files.create({
      requestBody: {
        name: fileName,
        parents: [folderId],
      },
      media: media,
      fields: 'id',
    });
    return file.data.id!;
  } catch (error) {
    console.error('Errore durante l\'upload del file su Drive:', error);
    throw new Error('Failed to upload file to Google Drive.');
  }
}

/**
 * Assicura che una cartella esista e la restituisce.
 * Se non esiste, la crea.
 * @param folderName Nome della cartella.
 * @returns ID della cartella.
 */
export async function getOrCreateFolder(folderName: string): Promise<string> {
  assertDriveAuth();
  let folderId = await findFolder(folderName);
  if (!folderId) {
    folderId = await createFolder(folderName);
  }
  return folderId;
}

/**
 * Apre un flusso di lettura di un file su Drive, inoltrando l'eventuale header
 * Range per supportare lo streaming/seek dei video. Restituisce la risposta
 * Gaxios (con `.data` stream, `.status` e `.headers`), da inoltrare al client.
 * @param fileId ID del file su Drive.
 * @param range Valore dell'header Range del client (opzionale).
 */
export async function streamDriveFile(fileId: string, range?: string) {
  assertDriveAuth();
  return drive.files.get(
    { fileId, alt: 'media' },
    { responseType: 'stream', headers: range ? { Range: range } : {} },
  );
}

/**
 * Elimina un file da Google Drive dato il suo ID. Non lancia se il file
 * non esiste più (eliminazione idempotente).
 * @param fileId ID del file su Drive.
 */
export async function deleteFromDrive(fileId: string): Promise<void> {
  if (!process.env.GOOGLE_REFRESH_TOKEN) return;
  try {
    await drive.files.delete({ fileId });
  } catch (error) {
    console.error(`Errore durante l'eliminazione del file ${fileId} da Drive:`, error);
  }
}

/**
 * Estrae l'ID del file Drive da un URL del tipo
 * https://drive.google.com/file/d/<id>/view
 * @returns L'ID del file, o null se non riconosciuto.
 */
export function extractDriveFileId(url: string | null | undefined): string | null {
  if (!url) return null;
  const match = url.match(/\/d\/([^/]+)/);
  return match ? match[1] : null;
}
