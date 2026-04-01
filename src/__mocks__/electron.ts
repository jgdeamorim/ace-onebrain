/**
 * Electron mock for Vitest tests.
 * Used via resolve alias in vitest.config.ts so all transitive imports
 * get this stub without needing vi.mock("electron") in every test file.
 */
import { vi } from "vitest";

export const safeStorage = {
  isEncryptionAvailable: vi.fn().mockReturnValue(false),
  encryptString: vi.fn((s: string) => Buffer.from(s)),
  decryptString: vi.fn((b: Buffer) => b.toString()),
};

export const app = {
  getPath: vi.fn((key: string) => `/mock/${key}`),
  getAppPath: vi.fn(() => "/mock/app"),
  isPackaged: false,
  getName: vi.fn(() => "test-app"),
  getVersion: vi.fn(() => "0.0.0"),
  quit: vi.fn(),
  on: vi.fn(),
  once: vi.fn(),
  whenReady: vi.fn(() => Promise.resolve()),
  setAsDefaultProtocolClient: vi.fn(),
  removeAsDefaultProtocolClient: vi.fn(),
  isDefaultProtocolClient: vi.fn(() => false),
};

export const ipcMain = {
  handle: vi.fn(),
  on: vi.fn(),
  once: vi.fn(),
  removeHandler: vi.fn(),
  removeAllListeners: vi.fn(),
};

export const BrowserWindow = vi.fn().mockImplementation(() => ({
  loadURL: vi.fn(),
  loadFile: vi.fn(),
  on: vi.fn(),
  once: vi.fn(),
  show: vi.fn(),
  hide: vi.fn(),
  close: vi.fn(),
  destroy: vi.fn(),
  webContents: { send: vi.fn(), on: vi.fn(), once: vi.fn() },
}));
BrowserWindow.getAllWindows = vi.fn(() => []);
BrowserWindow.getFocusedWindow = vi.fn(() => null);

export const dialog = {
  showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })),
  showSaveDialog: vi.fn(async () => ({ canceled: true })),
  showMessageBox: vi.fn(async () => ({ response: 0 })),
  showErrorBox: vi.fn(),
};

export const shell = {
  openExternal: vi.fn(async () => {}),
  openPath: vi.fn(async () => ""),
  showItemInFolder: vi.fn(),
};

export const session = {
  defaultSession: {
    webRequest: { onHeadersReceived: vi.fn(), onBeforeRequest: vi.fn() },
    setProxy: vi.fn(async () => {}),
  },
};

export const net = {
  request: vi.fn(() => ({ on: vi.fn(), once: vi.fn(), end: vi.fn(), write: vi.fn() })),
  fetch: vi.fn((...args: Parameters<typeof fetch>) => globalThis.fetch(...args)),
  isOnline: vi.fn(() => true),
};

export const protocol = {
  registerSchemesAsPrivileged: vi.fn(),
  registerFileProtocol: vi.fn(),
  registerHttpProtocol: vi.fn(),
  handle: vi.fn(),
};

export const clipboard = {
  readText: vi.fn(() => ""),
  writeText: vi.fn(),
  clear: vi.fn(),
};

export const contextBridge = { exposeInMainWorld: vi.fn() };
export const ipcRenderer = {
  on: vi.fn(),
  once: vi.fn(),
  send: vi.fn(),
  invoke: vi.fn(async () => {}),
};
export const webFrame = {
  setZoomFactor: vi.fn(),
  getZoomFactor: vi.fn(() => 1),
};

// Types re-exported (no runtime value needed)
export type IpcMainInvokeEvent = { sender: { send: () => void } };
export type WebContents = { send: () => void };
