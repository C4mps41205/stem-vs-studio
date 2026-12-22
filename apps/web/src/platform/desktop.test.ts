// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDesktopPlatform, isTauriRuntime } from "./desktop";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  save: vi.fn(),
  open: vi.fn(),
  write: vi.fn(),
  close: vi.fn(),
  openUrl: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: mocks.save }));
vi.mock("@tauri-apps/plugin-fs", () => ({ open: mocks.open }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: mocks.openUrl }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.save.mockResolvedValue("C:\\Users\\me\\Downloads\\stem.wav");
  mocks.open.mockResolvedValue({ write: mocks.write, close: mocks.close });
  mocks.write.mockResolvedValue(3);
  mocks.close.mockResolvedValue(undefined);
});

afterEach(() => {
  Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
});

describe("desktop platform adapter", () => {
  it("detects the Tauri runtime", () => {
    expect(isTauriRuntime()).toBe(false);
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    expect(isTauriRuntime()).toBe(true);
  });

  it("stores, reads and deletes the refresh token through the Rust command", async () => {
    mocks.invoke.mockResolvedValueOnce("token").mockResolvedValue(undefined);
    const storage = createDesktopPlatform().tokenStorage;

    await expect(storage.getRefreshToken()).resolves.toBe("token");
    await storage.setRefreshToken("new-token");
    await storage.setRefreshToken(null);

    expect(mocks.invoke).toHaveBeenNthCalledWith(1, "get_refresh_token");
    expect(mocks.invoke).toHaveBeenNthCalledWith(2, "store_refresh_token", {
      token: "new-token",
    });
    expect(mocks.invoke).toHaveBeenNthCalledWith(3, "delete_refresh_token");
  });

  it("streams a blob through the native save dialog", async () => {
    await createDesktopPlatform().fileSaver.saveBlob(new Blob(["abc"]), "stem.wav");

    expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: "stem.wav" }));
    expect(mocks.open).toHaveBeenCalledWith(
      "C:\\Users\\me\\Downloads\\stem.wav",
      expect.objectContaining({ write: true, create: true, truncate: true })
    );
    expect(mocks.write).toHaveBeenCalledWith(expect.any(Uint8Array));
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("does nothing when the save dialog is cancelled", async () => {
    mocks.save.mockResolvedValueOnce(null);

    await createDesktopPlatform().fileSaver.saveBlob(new Blob(["abc"]), "stem.wav");

    expect(mocks.open).not.toHaveBeenCalled();
  });

  it("streams a signed URL before saving it", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array([1, 2]));
          controller.close();
        },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await createDesktopPlatform().fileSaver.saveUrl(
      "https://storage.example/export.zip",
      "export.zip"
    );

    expect(fetchMock).toHaveBeenCalledWith("https://storage.example/export.zip", {
      credentials: "omit",
    });
    expect(mocks.write).toHaveBeenCalledWith(new Uint8Array([1, 2]));
    vi.unstubAllGlobals();
  });

  it("rejects a failed signed-URL download", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 403 }));

    await expect(
      createDesktopPlatform().fileSaver.saveUrl("https://storage.example/export.zip")
    ).rejects.toThrow(/403/);
    expect(mocks.open).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("opens HTTP(S) external links through the opener plugin", async () => {
    await createDesktopPlatform().externalLinks.open("https://example.com");
    expect(mocks.openUrl).toHaveBeenCalledWith("https://example.com/");
    await expect(createDesktopPlatform().externalLinks.open("javascript:alert(1)")).rejects.toThrow(
      /HTTP/
    );
  });
});
