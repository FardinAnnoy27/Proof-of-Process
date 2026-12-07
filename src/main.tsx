// Proof of Process entry point
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

/**
 * The reference document is intentionally kept as the source of truth for
 * the UI. Keeping its DOM outside JSX preserves the exact recruiter IDE
 * markup and Tailwind utility classes while Vite provides the app shell.
 */
function RuntimeMarker() {
  return null;
}

const root = document.getElementById('react-runtime-root');
if (root) createRoot(root).render(<StrictMode><RuntimeMarker /></StrictMode>);
