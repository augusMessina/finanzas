import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';

/** Strict CSP for the packaged app only (the dev server needs inline scripts for HMR). */
function productionCsp(): Plugin {
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    // Bank logos come from Enable Banking's CDN.
    "img-src 'self' data: https:",
    "font-src 'self' data:",
    "connect-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
  return {
    name: 'finanzas-csp',
    apply: 'build',
    transformIndexHtml: (html) =>
      html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`),
  };
}

export default defineConfig({
  main: {
    // Everything is bundled into out/main except packages listed in "dependencies" (only
    // better-sqlite3: it ships a native binary that must load from node_modules at runtime).
    // That keeps the packaged app independent of pnpm's node_modules layout.
    build: { externalizeDeps: true },
    // Main is built as an SSR bundle, which by default leaves every node_modules package
    // external; bundle them (the externalizeDeps rule above still keeps better-sqlite3 out).
    ssr: { noExternal: true },
  },
  preload: {
    // Sandboxed preloads must be a single CommonJS file.
    build: {
      externalizeDeps: false,
      rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } },
    },
  },
  renderer: {
    resolve: { alias: { '@': resolve(import.meta.dirname, 'src/renderer/src') } },
    plugins: [react(), tailwindcss(), productionCsp()],
  },
});
