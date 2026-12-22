// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createWebPlatform } from "./web";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("web platform adapter", () => {
  it("downloads blobs and revokes the object URL", async () => {
    vi.useFakeTimers();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:download");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

    await createWebPlatform().fileSaver.saveBlob(new Blob(["audio"]), "vocals.wav");

    expect(click).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1000);
    expect(revoke).toHaveBeenCalledWith("blob:download");
  });

  it("downloads signed URLs without creating an object URL", async () => {
    const create = vi.spyOn(URL, "createObjectURL");
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

    await createWebPlatform().fileSaver.saveUrl("https://storage.example/export.zip", "export.zip");

    expect(create).not.toHaveBeenCalled();
    expect(click).toHaveBeenCalledOnce();
  });

  it("opens external links safely", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue({} as Window);

    await createWebPlatform().externalLinks.open("https://example.com");

    expect(open).toHaveBeenCalledWith("https://example.com", "_blank", "noopener,noreferrer");
  });

  it("uses the HttpOnly cookie on web instead of storing a refresh token", async () => {
    const tokenStorage = createWebPlatform().tokenStorage;
    await expect(tokenStorage.getRefreshToken()).resolves.toBeNull();
    await expect(tokenStorage.setRefreshToken("token")).resolves.toBeUndefined();
  });
});
