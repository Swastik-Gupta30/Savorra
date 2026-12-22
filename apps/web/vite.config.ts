import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The API checks that Origin matches Host, so the proxy must pass the browser's Host through.
const api = { target: 'http://localhost:3000', changeOrigin: false };

export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': api, '/mcp': api } },
});
