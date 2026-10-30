/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_MOBILE_APP_URL?: string;
  readonly VITE_SHOW_AI_REPORTS?: string;
  readonly DEV?: boolean;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare module 'fake-indexeddb/auto';
declare module '*.css';
