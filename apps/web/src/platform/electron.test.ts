// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElectronPlatform, isElectronRuntime } from "./electron";

function installBridge() {
  const bridge = {
    tokenStorage: {
      get: vi.fn(async () => "token"),
      set: vi.fn(async () => undefined),
      delete: vi.fn(async () => undefined),
    },
    fileSaver: {
      saveBlob: vi.fn(async () => ({ saved: true })),
      saveUrl: vi.fn(async () => ({ saved: true })),
    },
    externalLinks: { open: vi.fn(async () => undefined) },
  };
  window.svsDesktop = bridge;
  return bridge;
}

afterEach(() => {
  Reflect.deleteProperty(window, "svsDesktop");
});

describe("electron platform adapter", () => {
  it("detects the Electron bridge", () => {
    expect(isElectronRuntime()).toBe(false);
    installBridge();
    expect(isElectronRuntime()).toBe(true);
  });

  it("stores, reads and deletes the refresh token through the bridge", async () => {
    const bridge = installBridge();
    const storage = createElectronPlatform().tokenStorage;

    await expect(storage.getRefreshToken()).resolves.toBe("token");
    await storage.setRefreshToken("new-token");
    await storage.setRefreshToken(null);

    expect(bridge.tokenStorage.set).toHaveBeenCalledWith("new-token");
    expect(bridge.tokenStorage.delete).toHaveBeenCalledOnce();
  });

  it("saves blobs and URLs through the bridge", async () => {
    const bridge = installBridge();
    const saver = createElectronPlatform().fileSaver;

    await saver.saveBlob(new Blob(["abc"]), "stem.wav");
    await saver.saveUrl("https://storage.example/export.zip", "export.zip");

    expect(bridge.fileSaver.saveBlob).toHaveBeenCalledWith("stem.wav", expect.any(Uint8Array));
    expect(bridge.fileSaver.saveUrl).toHaveBeenCalledWith(
      "https://storage.example/export.zip",
      "export.zip"
    );
  });

  it("opens external links through the bridge", async () => {
    const bridge = installBridge();
    await createElectronPlatform().externalLinks.open("https://example.com");
    expect(bridge.externalLinks.open).toHaveBeenCalledWith("https://example.com");
  });
});
