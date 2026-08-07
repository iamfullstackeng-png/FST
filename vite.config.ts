import { fileURLToPath, URL } from 'node:url'

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    // Bound to all interfaces so the operator shell can be opened on a real
    // tablet over the LAN — SYSTEM_DESIGN §8 requires checking readability on
    // the actual device, not in a desktop browser.
    host: true,
  },
  preview: {
    port: 4173,
    host: true,
  },
})
