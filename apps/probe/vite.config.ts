import { defineConfig } from 'vite';

export default defineConfig({
  // Relative asset paths so the build works at any URL (GitHub Pages project path or a custom domain).
  base: './',
  build: {
    target: 'es2022',
    sourcemap: true,
  },
});
