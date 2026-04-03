// Stub: electron is a Node.js/Electron-only module.
// In the WebView (Tauri), all Electron APIs are no-ops or empty.
export const ipcRenderer = { on: () => {}, send: () => {}, invoke: async () => null, removeAllListeners: () => {} };
export const ipcMain = { on: () => {}, handle: () => {}, removeHandler: () => {} };
export const app = { getPath: () => "", getVersion: () => "0.0.0" };
export const shell = { openExternal: async () => {} };
export const dialog = { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) };
export const BrowserWindow = class {};
export const nativeTheme = { shouldUseDarkColors: false };
export type WebContents = unknown;
export default { ipcRenderer, ipcMain, app, shell, dialog, BrowserWindow, nativeTheme };
