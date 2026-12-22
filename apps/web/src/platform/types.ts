export type TokenStorage = {
  getRefreshToken: () => Promise<string | null>;
  setRefreshToken: (token: string | null) => Promise<void>;
};

export type FileSaver = {
  saveBlob: (blob: Blob, fileName: string) => Promise<void>;
  saveUrl: (url: string, fileName?: string) => Promise<void>;
};

export type ExternalLinks = {
  open: (url: string) => Promise<void>;
};

export type Platform = {
  name: "web" | "desktop" | "mobile";
  tokenStorage: TokenStorage;
  fileSaver: FileSaver;
  externalLinks: ExternalLinks;
};
