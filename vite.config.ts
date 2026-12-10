import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: process.env.VITE_BASE_PATH ?? '/PKPilot0021/',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
  },
});
