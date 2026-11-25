import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { DEV_SERVER_PORT } from './src/security/csp';
import { cspPlugin, developmentHeaders, previewHeaders } from './src/security/cspPlugin';

export default defineConfig({
  plugins: [react(), cspPlugin()],
  build: {
    assetsInlineLimit: 0,
  },
  server: {
    // The dev policy allows a websocket only on this port (IAC-623).
    port: DEV_SERVER_PORT,
    strictPort: true,
    headers: developmentHeaders(),
  },
  preview: {
    // Preview would inherit server.strictPort; it serves the production policy, so it may move.
    strictPort: false,
    headers: previewHeaders(),
  },
  worker: {
    format: 'es',
  },
});
