/**
 * Dayflow UI entry point. The bootstrap panel that used to live here was a
 * data-layer smoke test; Phase 1 replaces it with the real application shell
 * mounted below. XSS hygiene: React renders text nodes only — no
 * dangerouslySetInnerHTML anywhere in the codebase.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/ui/App';
import { registerServiceWorker } from './app/pwa/register';
import './app/ui/styles/tokens.css';
import './app/ui/styles/components.css';

// Offline shell registration: PRODUCTION ONLY (dev servers must never be
// cache-served by the SW), and a no-op in unsupported/non-secure contexts.
if (import.meta.env.PROD) void registerServiceWorker();

const container = document.getElementById('app');
if (!container) {
  throw new Error('#app root element missing from index.html');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

import './app/ui/styles/workspace.css';
import './app/ui/styles/interactions.css';
import './app/ui/styles/controls.css';
