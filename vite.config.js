import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { resolveApiBase } from './src/lib/apiBase.js'

// Dev: Vite on :5173 proxies /api to the Node server on :8787.
// Prod: `npm run build` → `npm start` serves dist/ + API from one origin.
// Native (Android): set VITE_API_BASE=https://<production API origin> so the
// WebView (origin https://localhost) calls the real server. The value is
// validated here, so a bad or sandbox URL fails the build instead of shipping.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const apiBase = resolveApiBase(env.VITE_API_BASE) // throws on invalid configuration
  // The Android build (ANDROID_BUILD=1) has no same-origin API: it must name
  // the HTTPS API origin, or the APK would call https://localhost/api and fail.
  if (process.env.ANDROID_BUILD === '1' && !apiBase) {
    throw new Error('ANDROID_BUILD=1 requires VITE_API_BASE=https://<api origin>. Refusing to build an APK with no API.')
  }

  return {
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
  }
})
