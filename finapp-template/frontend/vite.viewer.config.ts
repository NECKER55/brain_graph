import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';

// Build separata del VIEWER pubblico statico: usa `viewer/index.html` come entry e
// produce una cartella autonoma `dist-viewer/` (HTML/JS/CSS + asset da public/).
// L'endpoint /api/export vi aggiunge data.json + media/ per ottenere il pacchetto
// pronto da caricare su Netlify. base './' → asset con path relativi, così il sito
// funziona anche sotto un sottopercorso.
export default defineConfig({
  root: resolve(__dirname, 'viewer'),
  publicDir: resolve(__dirname, 'public'),
  base: './',
  plugins: [react()],
  optimizeDeps: {
    include: ['three', '@react-three/fiber', '@react-three/drei'],
  },
  build: {
    outDir: resolve(__dirname, 'dist-viewer'),
    emptyOutDir: true,
  },
});
