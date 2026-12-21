import { defineConfig } from 'vite';

export default defineConfig({
  base: process.env.VITE_BASE || '/',
  build: {
    outDir: 'dist',
    target: 'es2022',
    assetsInlineLimit: 4096,
  },
});
