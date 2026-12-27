import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { olderEngines } from './older-engines';
import coins from './src/net/electrum.json';

const LINES = [...new Set(Object.values(coins).flatMap((c) => c.wss))].map((h) => `wss://${h}`);
const OUTSIDE = ['https://rpc.walletconnect.org', 'https://verify.walletconnect.org', 'wss://relay.walletconnect.org', ...LINES].join(' ');
const CSP = `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' ${OUTSIDE}; manifest-src 'self'; media-src 'self' blob:; base-uri 'none'; form-action 'none'; object-src 'none'`;

function pagePolicy(): Plugin {
  return {
    name: 'dv-page-policy',
    apply: 'build',
    transformIndexHtml: (html) => html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), pagePolicy()],
  css: { postcss: { plugins: [olderEngines()] } },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        entryFileNames: 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash].[ext]',
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (/node_modules\/(@walletconnect|@msgpack|blakejs|es-toolkit|pino|quick-format-unescaped|thread-stream|uint8arrays|multiformats|unstorage|idb-keyval|destr|events|detect-browser|cross-fetch|ws|lru-cache)\//.test(id)) return 'apps';
          if (/node_modules\/(ethers|@adraffy)\//.test(id)) return 'chain';
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react';
          if (/node_modules\/(motion|framer-motion|motion-dom|motion-utils)\//.test(id)) return 'motion';
          if (/node_modules\/(@scure\/btc-signer|micro-packed)\//.test(id)) return 'btc';
          if (/node_modules\/(@noble|@scure\/base)\//.test(id)) return 'crypto';
          return undefined;
        },
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 3100,
    proxy: {
      '/api': { target: process.env.WALLET_API_ORIGIN || 'https://wallet.digamber.in', changeOrigin: true },
    },
  },
});
