import { createDesktopPlatform, isTauriRuntime } from "./desktop";
import { createWebPlatform } from "./web";

export const platform = isTauriRuntime() ? createDesktopPlatform() : createWebPlatform();

export type { ExternalLinks, FileSaver, Platform, TokenStorage } from "./types";
