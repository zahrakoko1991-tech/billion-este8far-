import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Dev: Vite on :5173 proxies /api to the Node server on :8787.
// Prod: `npm run build` → `npm start` serves dist/ + API from one origin
// (single origin avoids CORS and works behind the Arena preview proxy).
export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    allowedHosts: true,
    proxy: {
      '/api': 'http://127.0.0.1:8787'
    }
  },
  preview: {
    host: true,
    port: 4173,
    allowedHosts: true
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 900
  }
})
