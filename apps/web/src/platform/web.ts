import type { ExternalLinks, FileSaver, Platform, TokenStorage } from "./types";

function triggerDownload(url: string, fileName?: string): void {
  const link = document.createElement("a");
  link.href = url;
  if (fileName) link.download = fileName;
  link.hidden = true;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
}

const tokenStorage: TokenStorage = {
  // The web client keeps the refresh token in the HttpOnly cookie.
  getRefreshToken: async () => null,
  setRefreshToken: async () => undefined,
};

const fileSaver: FileSaver = {
  async saveBlob(blob, fileName) {
    const objectUrl = URL.createObjectURL(blob);
    triggerDownload(objectUrl, fileName);
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  },
  async saveUrl(url, fileName) {
    triggerDownload(url, fileName);
  },
};

const externalLinks: ExternalLinks = {
  async open(url) {
    const opened = window.open(url, "_blank", "noopener,noreferrer");
    if (!opened) window.location.assign(url);
  },
};

export function createWebPlatform(): Platform {
  return { name: "web", tokenStorage, fileSaver, externalLinks };
}
