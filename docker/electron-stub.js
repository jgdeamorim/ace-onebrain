/**
 * Electron stub for daemon/headless mode.
 * Provides no-op implementations of all Electron APIs used by OneBrain.
 * Installed as node_modules/electron/index.js inside the Docker image.
 */
"use strict";

const path = require("path");
const os = require("os");

const dataDir = process.env.ONEBRAIN_DATA_DIR || path.join(os.homedir(), ".onebrain");

const app = {
  getPath: (key) => {
    const map = {
      userData: dataDir,
      sessionData: dataDir,
      appData: dataDir,
      temp: os.tmpdir(),
      home: os.homedir(),
      desktop: os.homedir(),
      downloads: os.homedir(),
      documents: os.homedir(),
      logs: path.join(dataDir, "logs"),
      exe: process.execPath,
    };
    return map[key] || dataDir;
  },
  getAppPath: () => process.cwd(),
  isPackaged: false,
  getName: () => "onebrain-daemon",
  getVersion: () => "0.0.0",
  quit: () => process.exit(0),
  on: () => {},
  once: () => {},
  whenReady: () => Promise.resolve(),
  setAsDefaultProtocolClient: () => {},
  removeAsDefaultProtocolClient: () => {},
  isDefaultProtocolClient: () => false,
};

const ipcMain = {
  handle: () => {},
  on: () => {},
  once: () => {},
  removeHandler: () => {},
  removeAllListeners: () => {},
};

const BrowserWindow = class {
  constructor() {}
  loadURL() {}
  loadFile() {}
  on() {}
  once() {}
  show() {}
  hide() {}
  close() {}
  destroy() {}
  webContents = { send: () => {}, on: () => {}, once: () => {} };
  static getAllWindows() { return []; }
  static getFocusedWindow() { return null; }
};

const dialog = {
  showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  showSaveDialog: async () => ({ canceled: true }),
  showMessageBox: async () => ({ response: 0 }),
  showErrorBox: () => {},
};

const shell = {
  openExternal: async () => {},
  openPath: async () => "",
  showItemInFolder: () => {},
};

const safeStorage = {
  isEncryptionAvailable: () => false,
  encryptString: (s) => Buffer.from(s),
  decryptString: (b) => b.toString(),
};

const session = {
  defaultSession: {
    webRequest: { onHeadersReceived: () => {}, onBeforeRequest: () => {} },
    setProxy: async () => {},
  },
};

const net = {
  request: () => ({
    on: () => {},
    once: () => {},
    end: () => {},
    write: () => {},
  }),
  fetch: (...args) => globalThis.fetch(...args),
  isOnline: () => true,
};

const protocol = {
  registerSchemesAsPrivileged: () => {},
  registerFileProtocol: () => {},
  registerHttpProtocol: () => {},
  handle: () => {},
};

const clipboard = {
  readText: () => "",
  writeText: () => {},
  clear: () => {},
};

const contextBridge = { exposeInMainWorld: () => {} };
const ipcRenderer = { on: () => {}, once: () => {}, send: () => {}, invoke: async () => {} };
const webFrame = { setZoomFactor: () => {}, getZoomFactor: () => 1 };

module.exports = {
  app,
  ipcMain,
  BrowserWindow,
  dialog,
  shell,
  safeStorage,
  session,
  net,
  protocol,
  clipboard,
  contextBridge,
  ipcRenderer,
  webFrame,
  // IpcMainInvokeEvent is a type — no runtime value needed
};
