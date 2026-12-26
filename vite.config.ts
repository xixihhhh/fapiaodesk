import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  root: path.resolve(__dirname, 'web'),
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      '@engine': path.resolve(__dirname, 'src/engine'),
    },
  },
  build: {
    outDir: path.resolve(__dirname, 'docs'),
    assetsDir: 'bundle',
    emptyOutDir: false,
    sourcemap: false,
    target: 'es2022',
  },
});
