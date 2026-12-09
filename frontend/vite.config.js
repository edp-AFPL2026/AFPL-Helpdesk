import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// In development the Vite server forwards /api and /media to the FastAPI backend,
// so the browser sees a single origin and CORS is not an issue.
// The backend address comes from frontend/.env  ->  VITE_API_TARGET=http://localhost:8050  (default 8000)
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const target = env.VITE_API_TARGET || 'http://localhost:8000';
  return {
    plugins: [react()],
    build: {
      rollupOptions: {
        output: {
          // libraries in their own files: they change rarely, so browsers keep them cached across app updates
          manualChunks: {
            react: ['react', 'react-dom', 'react-router-dom'],
            charts: ['recharts'],
          },
        },
      },
    },
    server: {
      port: 5173,
      proxy: { '/api': target, '/media': target },
    },
  };
});
