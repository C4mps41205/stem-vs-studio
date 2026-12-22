import { createElectronPlatform, isElectronRuntime } from "./electron";
import { createWebPlatform } from "./web";

export const platform = isElectronRuntime() ? createElectronPlatform() : createWebPlatform();

export type { ExternalLinks, FileSaver, Platform, TokenStorage } from "./types";
