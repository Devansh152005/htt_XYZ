import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { fileURLToPath, URL } from "node:url";
export default defineConfig({
    build: {
        sourcemap: false,
        rollupOptions: {
            output: {
                manualChunks(id) {
                    if (id.includes("node_modules/pouchdb") || id.includes("node_modules/fuse.js")) {
                        return "data-vendor";
                    }
                    if (id.includes("node_modules/react") || id.includes("node_modules/react-dom") || id.includes("react-router")) {
                        return "react-vendor";
                    }
                },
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
    plugins: [
        react(),
        VitePWA({
            registerType: "autoUpdate",
            manifest: {
                name: "FinIdeas Offline Follow-up",
                short_name: "FinIdeas",
                start_url: "/",
                display: "standalone",
                background_color: "#ffffff",
                theme_color: "#1f2937",
                icons: [],
            },
        }),
    ],
});
