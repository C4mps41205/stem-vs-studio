import type { FileSaver, Platform, TokenStorage } from "./types";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function saveBlob(blob: Blob, fileName: string): Promise<void> {
  const { save } = await import("@tauri-apps/plugin-dialog");
  const path = await save({
    defaultPath: fileName,
    filters: [{ name: "Files", extensions: ["wav", "zip", "json", "txt"] }],
  });
  if (!path) return;
  const { writeFile } = await import("@tauri-apps/plugin-fs");
  await writeFile(path, new Uint8Array(await blob.arrayBuffer()));
}

const fileSaver: FileSaver = {
  saveBlob,
  async saveUrl(url, fileName) {
    const response = await fetch(url, { credentials: "omit" });
    if (!response.ok) {
      throw new Error(`The file could not be downloaded (HTTP ${response.status}).`);
    }
    await saveBlob(await response.blob(), fileName ?? "download");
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
        const { openUrl } = await import("@tauri-apps/plugin-opener");
        await openUrl(url);
      },
    },
  };
}
