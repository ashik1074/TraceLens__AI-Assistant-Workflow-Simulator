import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig } from 'vite';

const API_TARGET = process.env.VITE_PROXY_TARGET ?? 'http://localhost:4000';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': path.resolve(__dirname, 'src') },
  },
  server: {
    port: 5173,
    // Keeps the browser on one origin, so no SSH-bearing backend is ever
    // exposed directly to the page.
    proxy: {
      // xfwd passes the real client address, which the sign-in rate limit uses.
      '/api': { target: API_TARGET, changeOrigin: true, xfwd: true },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
    chunkSizeWarningLimit: 900,
  },
});
