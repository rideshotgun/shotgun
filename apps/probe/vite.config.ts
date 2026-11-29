import { defaultClientConditions, defineConfig } from 'vite';

export default defineConfig({
  // Relative asset paths so the build works at any URL (GitHub Pages project path or a custom domain).
  base: './',
  resolve: {
    // Use workspace packages straight from their TypeScript source.
    conditions: ['source', ...defaultClientConditions],
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    rollupOptions: {
      input: {
        index: 'index.html',
        console: 'console.html',
        video: 'video.html',
        play: 'play.html',
        debrid: 'debrid.html',
        pair: 'pair.html',
      },
    },
  },
});
