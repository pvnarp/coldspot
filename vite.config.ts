import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { cspPlugin, developmentHeaders, previewHeaders } from './src/security/cspPlugin';

export default defineConfig({
  plugins: [react(), cspPlugin()],
  build: {
    assetsInlineLimit: 0,
  },
  server: {
    headers: developmentHeaders(),
  },
  preview: {
    headers: previewHeaders(),
  },
  worker: {
    format: 'es',
  },
});
