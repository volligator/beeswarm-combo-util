import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    target: 'es2022',
    sourcemap: false,
    minify: 'esbuild',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('src/cv/')) return 'cv-detector';
          if (id.includes('src/solver/')) return 'solver-core';
          if (id.includes('src/data/combos')) return 'combos-data';
        },
      },
    },
  },
  worker: {
    format: 'es',
  },
});
