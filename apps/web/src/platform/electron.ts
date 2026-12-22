import type { Platform } from "./types";

type ElectronBridge = {
  tokenStorage: {
    get: () => Promise<string | null>;
    set: (token: string) => Promise<void>;
    delete: () => Promise<void>;
  };
  fileSaver: {
    saveBlob: (name: string, data: Uint8Array) => Promise<{ saved: boolean }>;
    beginStream: (name: string) => Promise<{ id: string } | null>;
    writeStream: (id: string, chunk: Uint8Array) => Promise<void>;
    endStream: (id: string) => Promise<void>;
    abortStream: (id: string) => Promise<void>;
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
        const response = await fetch(url, { credentials: "omit" });
        if (!response.ok || !response.body) {
          throw new Error(`The file could not be downloaded (HTTP ${response.status}).`);
        }
        const stream = await bridge.fileSaver.beginStream(fileName ?? "download");
        if (!stream) return;
        try {
          const reader = response.body.getReader();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) await bridge.fileSaver.writeStream(stream.id, value);
          }
          await bridge.fileSaver.endStream(stream.id);
        } catch (error) {
          await bridge.fileSaver.abortStream(stream.id);
          throw error;
        }
      },
    },
    externalLinks: {
      open: (url) => bridge.externalLinks.open(url),
    },
  };
}
