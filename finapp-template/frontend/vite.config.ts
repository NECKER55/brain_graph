import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Proxy /api verso il backend per evitare problemi di CORS in sviluppo.
export default defineConfig({
  plugins: [react()],
  // Pre-bundle the heavy 3D deps up front so Vite doesn't discover sub-modules
  // of @react-three/drei lazily and re-optimize mid-session — that re-bundle
  // bumps the dep hash and makes already-loaded pages fail with
  // "error loading dynamically imported module" until a hard reload.
  optimizeDeps: {
    include: ['three', '@react-three/fiber', '@react-three/drei'],
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:4001',
        changeOrigin: true,
      },
      // Serve i PDF salvati localmente dal backend (storage di fallback).
      '/uploads': {
        target: 'http://localhost:4001',
        changeOrigin: true,
      },
    },
  },
});
