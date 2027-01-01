import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const frontendHost = env.VITE_DEV_HOST?.trim() || '127.0.0.1';
  const parsedPort = Number(env.VITE_DEV_PORT ?? 5173);
  const frontendPort =
    Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535
      ? parsedPort
      : 5173;
  const backendTarget =
    env.VITE_API_TARGET?.trim() || 'http://127.0.0.1:3000';

  return {
    plugins: [react()],
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            'vendor-react': ['react', 'react-dom'],
            'vendor-motion': ['gsap', '@gsap/react'],
            'vendor-icons': ['lucide-react'],
          },
        },
      },
    },
    server: {
      host: frontendHost,
      port: frontendPort,
      strictPort: true,
      proxy: {
        '/api': {
          target: backendTarget,
          changeOrigin: false,
        },
      },
    },
  };
});
