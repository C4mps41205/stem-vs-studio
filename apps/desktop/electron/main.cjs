"use strict";

const { app, BrowserWindow, dialog, ipcMain, safeStorage, session, shell } = require("electron");
const fs = require("node:fs/promises");
const fsSync = require("node:fs");
const path = require("node:path");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { isHttpUrl, sanitizeDefaultName } = require("./util.cjs");

const isDev = !app.isPackaged;
const devUrl = process.env.SVS_DEV_URL;
const webDist = isDev
  ? path.resolve(__dirname, "../../web/dist")
  : path.join(process.resourcesPath, "web");
const tokenFile = () => path.join(app.getPath("userData"), "refresh-token.bin");

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isHttpUrl(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    const allowed = devUrl ? url.startsWith(devUrl) : url.startsWith("file://");
    if (allowed) return;
    event.preventDefault();
    if (isHttpUrl(url)) void shell.openExternal(url);
  });

  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) => {
    callback(permission === "media");
  });
  session.defaultSession.setPermissionCheckHandler(
    (_contents, permission) => permission === "media"
  );

  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(webDist, "index.html"));
  }
}

function configureCsp() {
  if (!app.isPackaged) return;
  const csp =
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data: blob: https:; media-src 'self' blob: https:; " +
    "connect-src 'self' https:; font-src 'self' data:; worker-src 'self' blob:; " +
    "object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self';";
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (!details.url.startsWith("file://")) {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [csp],
      },
    });
  });
}

async function readRefreshToken() {
  const file = tokenFile();
  if (!fsSync.existsSync(file)) return null;
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("Secure storage is unavailable on this system.");
  }
  const encrypted = await fs.readFile(file);
  return safeStorage.decryptString(encrypted);
}

async function writeRefreshToken(token) {
  if (typeof token !== "string" || token.length === 0) {
    throw new Error("Refresh token must not be empty.");
  }
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("Secure storage is unavailable on this system.");
  }
  const destination = tokenFile();
  const temporary = `${destination}.tmp`;
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.writeFile(temporary, safeStorage.encryptString(token), { mode: 0o600 });
  await fs.rename(temporary, destination);
}

async function deleteRefreshToken() {
  await fs.rm(tokenFile(), { force: true });
}

function registerIpc() {
  ipcMain.handle("token:get", () => readRefreshToken());
  ipcMain.handle("token:set", (_event, token) => writeRefreshToken(token));
  ipcMain.handle("token:delete", () => deleteRefreshToken());

  ipcMain.handle("file:save-blob", async (_event, name, data) => {
    const result = await dialog.showSaveDialog(mainWindow, {
      defaultPath: sanitizeDefaultName(name),
    });
    if (result.canceled || !result.filePath) return { saved: false };
    const bytes = data instanceof ArrayBuffer ? Buffer.from(new Uint8Array(data)) : Buffer.from(data);
    await fs.writeFile(result.filePath, bytes);
    return { saved: true };
  });

  ipcMain.handle("file:save-url", async (_event, url, name) => {
    if (!isHttpUrl(url)) throw new Error("Only HTTP(S) downloads are allowed.");
    const result = await dialog.showSaveDialog(mainWindow, {
      defaultPath: sanitizeDefaultName(name),
    });
    if (result.canceled || !result.filePath) return { saved: false };
    const response = await fetch(url, { redirect: "follow" });
    if (!response.ok || !response.body) {
      throw new Error(`The file could not be downloaded (HTTP ${response.status}).`);
    }
    await pipeline(Readable.fromWeb(response.body), fsSync.createWriteStream(result.filePath));
    return { saved: true };
  });

  ipcMain.handle("link:open", async (_event, url) => {
    if (!isHttpUrl(url)) throw new Error("Only HTTP(S) links can be opened.");
    await shell.openExternal(url);
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  app.whenReady().then(() => {
    configureCsp();
    registerIpc();
    createWindow();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
  app.on("window-all-closed", () => app.quit());
}
