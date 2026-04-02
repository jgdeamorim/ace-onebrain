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
    },
  },

  build: {
    // Must match frontendDist in tauri.conf.json
    outDir: "dist",
    // Target modern webviews (WebKit on macOS/Linux, WebView2 on Windows)
    target: "es2021",
  },
});
