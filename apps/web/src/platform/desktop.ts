import type { FileSaver, Platform, TokenStorage } from "./types";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function choosePath(fileName: string): Promise<string | null> {
  const { save } = await import("@tauri-apps/plugin-dialog");
  return save({
    defaultPath: fileName,
    filters: [{ name: "Files", extensions: ["wav", "zip", "json", "txt"] }],
  });
}

async function writeStream(path: string, stream: ReadableStream<Uint8Array> | null) {
  const { open } = await import("@tauri-apps/plugin-fs");
  const file = await open(path, { write: true, create: true, truncate: true });
  try {
    if (!stream) return;
    const reader = stream.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) await file.write(value);
    }
  } finally {
    await file.close();
  }
}

const fileSaver: FileSaver = {
  async saveBlob(blob, fileName) {
    const path = await choosePath(fileName);
    if (!path) return;
    const stream =
      typeof blob.stream === "function"
        ? blob.stream()
        : new ReadableStream<Uint8Array>({
            start(controller) {
              void blob.arrayBuffer().then((buffer) => {
                controller.enqueue(new Uint8Array(buffer));
                controller.close();
              });
            },
          });
    await writeStream(path, stream);
  },
  async saveUrl(url, fileName) {
    const response = await fetch(url, { credentials: "omit" });
    if (!response.ok) {
      throw new Error(`The file could not be downloaded (HTTP ${response.status}).`);
    }
    const path = await choosePath(fileName ?? "download");
    if (!path) return;
    await writeStream(path, response.body);
  },
};

const tokenStorage: TokenStorage = {
  async getRefreshToken() {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<string | null>("get_refresh_token");
  },
  async setRefreshToken(token) {
    const { invoke } = await import("@tauri-apps/api/core");
    if (token === null) {
      await invoke("delete_refresh_token");
    } else {
      await invoke("store_refresh_token", { token });
    }
  },
};

export function createDesktopPlatform(): Platform {
  return {
    name: "desktop",
    tokenStorage,
    fileSaver,
    externalLinks: {
      async open(url) {
        const parsed = new URL(url);
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
          throw new Error("Only HTTP(S) links can be opened.");
        }
        const { openUrl } = await import("@tauri-apps/plugin-opener");
        await openUrl(parsed.href);
      },
    },
  };
}
