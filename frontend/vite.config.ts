import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const FRONTEND_HOST = '127.0.0.1';
const FRONTEND_PORT = 5173;
const BACKEND_TARGET = 'http://127.0.0.1:3001';

export default defineConfig({
  plugins: [react()],
  server: {
    host: FRONTEND_HOST,
    port: FRONTEND_PORT,
    strictPort: true,
    proxy: {
      '/api': {
        target: BACKEND_TARGET,
        changeOrigin: false,
      },
    },
  },
});
