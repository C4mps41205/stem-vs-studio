import type { Platform } from "./types";

type ElectronBridge = {
  tokenStorage: {
    get: () => Promise<string | null>;
    set: (token: string) => Promise<void>;
    delete: () => Promise<void>;
  };
  fileSaver: {
    saveBlob: (name: string, data: Uint8Array) => Promise<{ saved: boolean }>;
    saveUrl: (url: string, name: string) => Promise<{ saved: boolean }>;
  };
  externalLinks: {
    open: (url: string) => Promise<void>;
  };
};

declare global {
  interface Window {
    svsDesktop?: ElectronBridge;
  }
}

export function isElectronRuntime(): boolean {
  return typeof window !== "undefined" && Boolean(window.svsDesktop);
}

export function createElectronPlatform(): Platform {
  const bridge = window.svsDesktop;
  if (!bridge) throw new Error("Electron bridge is unavailable.");
  return {
    name: "desktop",
    tokenStorage: {
      getRefreshToken: () => bridge.tokenStorage.get(),
      async setRefreshToken(token) {
        if (token === null) await bridge.tokenStorage.delete();
        else await bridge.tokenStorage.set(token);
      },
    },
    fileSaver: {
      async saveBlob(blob, fileName) {
        await bridge.fileSaver.saveBlob(fileName, new Uint8Array(await blob.arrayBuffer()));
      },
      async saveUrl(url, fileName) {
        await bridge.fileSaver.saveUrl(url, fileName ?? "download");
      },
    },
    externalLinks: {
      open: (url) => bridge.externalLinks.open(url),
    },
  };
}
