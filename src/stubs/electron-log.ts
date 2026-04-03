// Stub: electron-log is a Node.js/Electron-only module.
// In the WebView (browser), log calls are silently no-ops.
const noop = (..._args: unknown[]) => {};
const transports = {
  file: { level: "info", setAppName: noop, getFile: noop },
  console: { level: "info" },
};
const log = Object.assign(noop, {
  info: noop, warn: noop, error: noop, debug: noop, verbose: noop, silly: noop,
  scope: () => log,
  transports,
  initialize: noop,
});
export default log;
export const info = noop;
export const warn = noop;
export const error = noop;
export const debug = noop;
