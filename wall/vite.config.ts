import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { tablerIconData } from './vite-plugin-tabler-icons.mjs';

export default defineConfig({
  plugins: [react(), tablerIconData()],
  clearScreen: false,
  server: { port: 1421, strictPort: true },
  build: { target: 'es2022' },
  test: {
    environment: 'jsdom',
    globals: false,
    setupFiles: ['./src/test-setup.ts'],
    // The heaviest tests (whole-wall layouts in jsdom) pass in about a second on a quiet machine
    // but have timed out at the 5 s default on a busy CI runner. One limit for every file.
    testTimeout: 20_000,
    // frameLayout.test.ts reads frame.css as text (?raw) to hold it to the shared constants;
    // studioKeys test reads onair2.css and work.css, screens/Home.test.tsx reads home.css the same way for its zone columns, ytmusic/addToPlaylist.test.tsx ytmusic.css, and ribbon/tones.test.ts ribbon.css, and onair/v2/LivePage.test.tsx onair2.css and work.css.
    css: { include: [/frame\.css/, /home\.css/, /ytmusic\.css/, /ribbon\.css/, /onair2\.css/, /styles\/onair\.css/, /work\.css/, /app\.css/, /meet-tasks\.css/] },
  },
});
