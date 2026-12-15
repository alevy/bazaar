/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_BAZAAR_APP_ID?: string;
  readonly VITE_BAZAAR_URI?: string;
  readonly VITE_OWNER_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
