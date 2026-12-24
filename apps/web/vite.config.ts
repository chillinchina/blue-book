import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root,
  plugins: [
    react(),
    VitePWA({
      // The generated worker activates at once (autoUpdate also sets
      // skipWaiting and clientsClaim below). Registration and reload handling
      // live in src/lib/pwaUpdate.ts so open tabs check for updates often.
      registerType: "autoUpdate",
      injectRegister: null,
      includeAssets: ["icon.svg", "icon-192.png", "icon-512.png", "icon-maskable-512.png"],
      manifest: {
        name: "Blue Book — Study & Campus",
        short_name: "Blue Book",
        description: "Notes, flashcards, practice quizzes, lectures, meals, planning and campus life in one calm study app.",
        theme_color: "#1f4bff",
        background_color: "#f4f1ea",
        display: "standalone",
        orientation: "portrait-primary",
        start_url: "/",
        scope: "/",
        categories: ["education", "productivity"],
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
        shortcuts: [
          { name: "Ask your notes", short_name: "Notes", url: "/notes", description: "Search and write notes" },
          { name: "Study due cards", short_name: "Cards", url: "/flashcards", description: "Review flashcards" },
          { name: "Ask your AI buddy", short_name: "AI Buddy", url: "/ai", description: "Tutor, planner and coach" },
          { name: "Quick capture", short_name: "Capture", url: "/capture", description: "Save a link or note to your inbox" },
        ],
        share_target: {
          action: "/capture",
          method: "GET",
          params: { title: "title", text: "text", url: "url" },
        },
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png,woff2,ico}"],
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        importScripts: ["/push-sw.js"],
        runtimeCaching: [],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
      },
      devOptions: { enabled: false },
    }),
  ],
  server: {
    port: 5173,
    host: "0.0.0.0",
    proxy: {
      // Keep the browser's Host header so same-origin write checks see a matching Origin in dev.
      "/api": { target: "http://localhost:3000", changeOrigin: false },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ["react", "react-dom", "react-router-dom"],
          editor: ["@tiptap/react", "@tiptap/starter-kit", "@tiptap/extension-table", "@tiptap/extension-table-row", "@tiptap/extension-table-cell", "@tiptap/extension-table-header", "@tiptap/extension-mathematics", "@tiptap/extension-task-list", "@tiptap/extension-task-item", "@tiptap/extension-image", "@tiptap/extension-link", "@tiptap/extension-placeholder", "@tiptap/extension-underline"],
          charts: ["recharts"],
          pdf: ["jspdf"],
        },
      },
    },
  },
});
