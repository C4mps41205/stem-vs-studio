/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Release version (GitHub release tag) injected at build time. */
  readonly VITE_APP_VERSION?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
