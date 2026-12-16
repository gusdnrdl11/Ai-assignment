import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  base: './',
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
  optimizeDeps: { include: ['three', '@tensorflow/tfjs', '@tensorflow-models/posenet', '@teachablemachine/pose'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 1800, rolldownOptions: { input: { game: resolve('index.html'), aiTest: resolve('ai-test.html') } } },
});
