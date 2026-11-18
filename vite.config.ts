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
      manifest: {
        name: 'Younes POS & ERP',
        short_name: 'Younes POS',
        description: 'تطبيق إدارة السوبرماركت والجرد الذكي',
        theme_color: '#0f172a',
        background_color: '#f8fafc',
        display: 'standalone',
        start_url: '/mobile',
        icons: [
          {
            src: '/icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: '/icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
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
          if (id.includes('node_modules')) {
            if (
              id.includes('react') ||
              id.includes('zustand') ||
              id.includes('framer') ||
              id.includes('lucide')
            ) {
              return 'vendor';
            }
            if (id.includes('dexie')) return 'db';
            if (id.includes('jspdf') || id.includes('pdfmake') || id.includes('html2pdf'))
              return 'pdf';
            if (id.includes('@e965/xlsx') || id.includes('xlsx')) return 'excel';
            if (id.includes('html5-qrcode') || id.includes('zxing')) return 'scanner';
            if (id.includes('recharts') || id.includes('d3-')) return 'charts';
            if (id.includes('zod')) return 'utils';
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
        lines: 40,
        functions: 40,
        branches: 30,
        statements: 40,
      },
    },
  },
});
