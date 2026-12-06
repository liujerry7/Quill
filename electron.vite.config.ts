import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {},
  preload: {
    build: {
      rollupOptions: {
        // Quill's window, and the snip windows (selection overlay, solution, hidden renderer).
        input: { index: resolve(__dirname, 'src/preload/index.ts'), snip: resolve(__dirname, 'src/preload/snip.ts') },
      },
    },
  },
  renderer: {
    plugins: [react()],
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/renderer/index.html'), snip: resolve(__dirname, 'src/renderer/snip.html') },
      },
    },
  },
})
