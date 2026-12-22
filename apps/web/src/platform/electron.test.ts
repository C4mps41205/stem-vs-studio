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
      beginStream: vi.fn(async () => ({ id: "stream-1" })),
      writeStream: vi.fn(async () => undefined),
      endStream: vi.fn(async () => undefined),
      abortStream: vi.fn(async () => undefined),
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

  it("saves blobs through the bridge", async () => {
    const bridge = installBridge();
    await createElectronPlatform().fileSaver.saveBlob(new Blob(["abc"]), "stem.wav");
    expect(bridge.fileSaver.saveBlob).toHaveBeenCalledWith("stem.wav", expect.any(Uint8Array));
  });

  it("streams a URL download through the bridge", async () => {
    const bridge = installBridge();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array([1, 2]));
            controller.close();
          },
        }),
      }))
    );

    await createElectronPlatform().fileSaver.saveUrl(
      "https://storage.example/export.zip",
      "export.zip"
    );

    expect(bridge.fileSaver.beginStream).toHaveBeenCalledWith("export.zip");
    expect(bridge.fileSaver.writeStream).toHaveBeenCalledWith("stream-1", new Uint8Array([1, 2]));
    expect(bridge.fileSaver.endStream).toHaveBeenCalledWith("stream-1");
    vi.unstubAllGlobals();
  });

  it("aborts the stream when a chunk write fails", async () => {
    const bridge = installBridge();
    bridge.fileSaver.writeStream.mockRejectedValueOnce(new Error("disk full"));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array([1]));
            controller.close();
          },
        }),
      }))
    );

    await expect(
      createElectronPlatform().fileSaver.saveUrl("https://storage.example/export.zip")
    ).rejects.toThrow("disk full");
    expect(bridge.fileSaver.abortStream).toHaveBeenCalledWith("stream-1");
    vi.unstubAllGlobals();
  });

  it("opens external links through the bridge", async () => {
    const bridge = installBridge();
    await createElectronPlatform().externalLinks.open("https://example.com");
    expect(bridge.externalLinks.open).toHaveBeenCalledWith("https://example.com");
  });
});
