import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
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
