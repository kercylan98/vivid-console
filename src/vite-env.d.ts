/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_BASE_PATH?: string;
  readonly VITE_LIVE_CLUSTERS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
