"use strict";

const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  protocol,
  safeStorage,
  session,
  shell,
} = require("electron");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const fsSync = require("node:fs");
const path = require("node:path");
const { isHttpUrl, sanitizeDefaultName } = require("./util.cjs");

const isDev = !app.isPackaged;
// Never honor a remote/dev URL from a packaged build.
const devUrl = app.isPackaged ? undefined : process.env.SVS_DEV_URL;
const webDist = isDev
  ? path.resolve(__dirname, "../../web/dist")
  : path.join(process.resourcesPath, "web");
const tokenFile = () => path.join(app.getPath("userData"), "refresh-token.bin");

let mainWindow = null;
const openStreams = new Map();

function assertTrustedSender(event) {
  const url = event.senderFrame?.url ?? "";
  let allowed = url.startsWith("app://bundle/");
  if (isDev && devUrl) {
    try {
      allowed = new URL(url).origin === new URL(devUrl).origin;
    } catch {
      allowed = false;
    }
  }
  if (!allowed) throw new Error("Untrusted IPC sender");
}

function register(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    assertTrustedSender(event);
    return handler(event, ...args);
  });
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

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
    if (isHttpUrl(url)) void shell.openExternal(url).catch(() => undefined);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    let allowed = url.startsWith("app://bundle/");
    if (devUrl) {
      try {
        allowed = new URL(url).origin === new URL(devUrl).origin;
      } catch {
        allowed = false;
      }
    }
    if (allowed) return;
    event.preventDefault();
    if (isHttpUrl(url)) void shell.openExternal(url).catch(() => undefined);
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
    void cleanupStreams();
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
    void mainWindow.loadURL("app://bundle/index.html");
  }
}

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};

function registerAppProtocol() {
  protocol.handle("app", async (request) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405 });
    }
    const url = new URL(request.url);
    if (url.host !== "bundle") return new Response("Not found", { status: 404 });
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname) || "/index.html";
    } catch {
      return new Response("Bad request", { status: 400 });
    }
    const resolved = path.resolve(webDist, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (resolved !== webDist && !resolved.startsWith(webDist + path.sep)) {
      return new Response("Forbidden", { status: 403 });
    }
    try {
      const data = await fs.readFile(resolved);
      return new Response(data, {
        headers: {
          "content-type":
            MIME_TYPES[path.extname(resolved).toLowerCase()] ?? "application/octet-stream",
        },
      });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
}

function connectOrigins() {
  const raw =
    process.env.SVS_CONNECT_ORIGINS ??
    "http://localhost:3000,http://127.0.0.1:3000,http://localhost:9000,http://127.0.0.1:9000";
  return raw
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
    .map((origin) => {
      try {
        const url = new URL(origin);
        const localHost = ["localhost", "127.0.0.1"].includes(url.hostname);
        if (url.protocol === "https:" || (url.protocol === "http:" && localHost)) {
          return url.origin;
        }
      } catch {
        // fall through
      }
      process.stderr.write(`Ignoring invalid connect origin: ${origin}\n`);
      return null;
    })
    .filter(Boolean);
}

function configureCsp() {
  if (!app.isPackaged) return;
  const origins = connectOrigins().join(" ");
  const csp =
    "default-src 'self'; script-src 'self'; script-src-attr 'none'; " +
    "style-src 'self' 'unsafe-inline'; " +
    `img-src 'self' data: blob: ${origins}; ` +
    `media-src 'self' blob: ${origins}; ` +
    `connect-src 'self' ${origins}; ` +
    "font-src 'self' data:; worker-src 'self' blob:; " +
    "object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self';";
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (!details.url.startsWith("app://bundle/")) {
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

async function cleanupStreams() {
  for (const [id, stream] of openStreams) {
    openStreams.delete(id);
    await stream.handle.close().catch(() => undefined);
    await fs.rm(stream.filePath, { force: true }).catch(() => undefined);
  }
}

function registerIpc() {
  register("token:get", () => readRefreshToken());
  register("token:set", (_event, token) => writeRefreshToken(token));
  register("token:delete", () => deleteRefreshToken());

  register("file:save-blob", async (_event, name, data) => {
    const result = await dialog.showSaveDialog(mainWindow, {
      defaultPath: sanitizeDefaultName(name),
    });
    if (result.canceled || !result.filePath) return { saved: false };
    const bytes =
      data instanceof ArrayBuffer ? Buffer.from(new Uint8Array(data)) : Buffer.from(data);
    await fs.writeFile(result.filePath, bytes);
    return { saved: true };
  });

  register("file:begin-stream", async (_event, name) => {
    const result = await dialog.showSaveDialog(mainWindow, {
      defaultPath: sanitizeDefaultName(name),
    });
    if (result.canceled || !result.filePath) return null;
    const handle = await fs.open(result.filePath, "w");
    const id = crypto.randomUUID();
    openStreams.set(id, { handle, filePath: result.filePath });
    return { id };
  });

  register("file:write-stream", async (_event, id, chunk) => {
    const stream = openStreams.get(id);
    if (!stream) throw new Error("Save stream is not open.");
    const bytes =
      chunk instanceof ArrayBuffer ? Buffer.from(new Uint8Array(chunk)) : Buffer.from(chunk);
    await stream.handle.write(bytes);
  });

  register("file:end-stream", async (_event, id) => {
    const stream = openStreams.get(id);
    if (!stream) return;
    openStreams.delete(id);
    await stream.handle.close();
  });

  register("file:abort-stream", async (_event, id) => {
    const stream = openStreams.get(id);
    if (!stream) return;
    openStreams.delete(id);
    await stream.handle.close().catch(() => undefined);
    await fs.rm(stream.filePath, { force: true }).catch(() => undefined);
  });

  register("link:open", async (_event, url) => {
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
    registerAppProtocol();
    configureCsp();
    registerIpc();
    createWindow();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
  app.on("window-all-closed", () => app.quit());
}
