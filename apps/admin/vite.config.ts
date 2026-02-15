import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath, URL } from "node:url";

export default defineConfig({
  server: {
    host: "127.0.0.1",
    port: 5176,
    proxy: {
      "/couchdb": {
        target: "http://127.0.0.1:5984",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/couchdb/, ""),
      },
      "/lead-intelligence": {
        target: "http://127.0.0.1:8001",
        changeOrigin: true,
      },
    },
  },
  resolve: {
    alias: {
      "@finideas/core": fileURLToPath(new URL("../../packages/core/src/index.ts", import.meta.url)),
      "@finideas/shared": fileURLToPath(new URL("../../packages/shared/src/index.ts", import.meta.url)),
      events: "events",
    },
  },
  plugins: [react(), tailwindcss()],
});
