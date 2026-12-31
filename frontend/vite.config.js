import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 3000,
    fs: { allow: [fileURLToPath(new URL('../shared', import.meta.url)), fileURLToPath(new URL('.', import.meta.url)), realpathSync(fileURLToPath(new URL('./node_modules', import.meta.url)))] },
    proxy: {
      '/api': {
        target: process.env.FLOWML_API_PROXY || 'http://localhost:5000',
        changeOrigin: true
      }
    }
  }
})
