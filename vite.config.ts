import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const apiPort = process.env.VITE_API_PORT ?? 3000;

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg'],
      workbox: {
        globIgnores: [
          '**/html2canvas-*.js',
          '**/index.es-*.js',
          '**/excel-*.js',
          '**/jspdf*.js',
          '**/pdf-*.js',
          '**/importParser.worker-*.js',
          '**/scanner-*.js',
          '**/charts-*.js',
          '**/AreaChart-*.js',
        ],
      },
      manifest: {
        name: 'Younes POS & ERP',
        short_name: 'Younes POS',
        description: 'تطبيق إدارة السوبرماركت والجرد الذكي',
        lang: 'ar',
        dir: 'rtl',
        theme_color: '#0f172a',
        background_color: '#f8fafc',
        display: 'standalone',
        start_url: '/',
        icons: [
          {
            src: '/icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
    }),
  ],
  server: {
    host: true,
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: `http://localhost:${apiPort}`,
        changeOrigin: true,
        headers: { Origin: 'http://localhost:5173' },
      },
      '/uploads': {
        target: `http://localhost:${apiPort}`,
        changeOrigin: true,
        headers: { Origin: 'http://localhost:5173' },
      },
      '/socket.io': {
        target: `http://localhost:${apiPort}`,
        ws: true,
        headers: { Origin: 'http://localhost:5173' },
      },
    },
  },
  build: {
    outDir: 'dist',
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replace(/\\/g, '/');
          if (normalized.includes('/node_modules/')) {
            if (
              /\/node_modules\/(react|react-dom|scheduler|react-is|zustand|framer-motion|motion-dom|motion-utils|lucide-react)\//.test(
                normalized
              )
            ) {
              return 'vendor';
            }
            if (/\/node_modules\/dexie/.test(normalized)) return 'db';
            if (/\/node_modules\/(@e965\/xlsx|xlsx)\//.test(normalized)) return 'excel';
            if (/\/node_modules\/(html5-qrcode|zxing)/.test(normalized)) return 'scanner';
            if (/\/node_modules\/(recharts|d3-.*|victory-vendor)\//.test(normalized))
              return 'charts';
            if (/\/node_modules\/zod\//.test(normalized)) return 'utils';
          }
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    testTimeout: 10000,
    setupFiles: ['./src/test/setup.ts'],
    exclude: ['e2e/**', '**/node_modules/**', 'mobile/**', 'dist/**', 'release/**'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html', 'json-summary'],
      thresholds: {
        lines: 70,
        functions: 65,
        branches: 58,
        statements: 70,
      },
    },
  },
});
