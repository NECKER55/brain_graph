// src/services/pdf.ts
import pdf from 'pdf-parse';

/**
 * Estrae il testo da un buffer PDF (gestisce documenti di molte pagine).
 * Il testo viene ripulito dai caratteri non memorizzabili in PostgreSQL.
 */
export async function extractTextFromPDF(pdfBuffer: Buffer): Promise<string> {
  try {
    const data = await pdf(pdfBuffer);
    return sanitizeText(data.text);
  } catch (error) {
    console.error("Errore durante l'estrazione del testo dal PDF:", error);
    throw new Error('Failed to extract text from PDF.');
  }
}

/**
 * Rimuove byte null e altri caratteri di controllo C0/C1 che PostgreSQL non
 * accetta in UTF8 (errore 22021), mantenendo tab, newline e carriage return.
 */
export function sanitizeText(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}
