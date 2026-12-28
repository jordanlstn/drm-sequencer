import { defineConfig } from 'vite';

// Two pages: the sequencer, and the crunch box for trying out drum processing.
export default defineConfig({
  build: { rollupOptions: { input: ['index.html', 'crunch.html'] } },
});
