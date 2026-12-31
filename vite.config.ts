import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    target: 'es2022',
    // The modulepreload polyfill is an INLINE script, which our strict CSP
    // (script-src 'self') rightly blocks. Target browsers all support
    // modulepreload natively, so we drop the polyfill instead of weakening CSP.
    modulePreload: { polyfill: false },
  },
});
