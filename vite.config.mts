import path from "path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const ReactCompilerConfig = {};

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react({
      babel: {
        plugins: [["babel-plugin-react-compiler", ReactCompilerConfig]],
      },
    }),
    tailwindcss(),
  ],

  // Tauri expects a fixed port so it can load the dev server
  server: {
    port: 1420,
    strictPort: true,
  },

  // Tauri CLI outputs its own logs; keep Vite's screen clear
  clearScreen: false,

  // Allow both VITE_ and TAURI_ env vars in client code
  envPrefix: ["VITE_", "TAURI_"],

  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      // Stub Node.js/Electron-only modules so they don't crash the WebView
      "electron": path.resolve(__dirname, "src/stubs/electron.ts"),
      "electron-log": path.resolve(__dirname, "src/stubs/electron-log.ts"),
      "electron-log/main": path.resolve(__dirname, "src/stubs/electron-log.ts"),
    },
  },

  optimizeDeps: {
    // Exclude Node.js/backend-only modules from browser pre-bundling
    exclude: [
      "better-sqlite3",
      "drizzle-orm",
      "drizzle-orm/better-sqlite3",
      "drizzle-orm/better-sqlite3/migrator",
      "drizzle-orm/sqlite-core",
      "shell-env",
      "redis",
      "ai",
    ],
  },

  build: {
    // Must match frontendDist in tauri.conf.json
    outDir: "dist",
    // Target modern webviews (WebKit on macOS/Linux, WebView2 on Windows)
    target: "es2021",
  },
});
