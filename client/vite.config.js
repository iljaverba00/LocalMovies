import legacy from '@vitejs/plugin-legacy'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    vue(),
    // TV browsers are often years behind: webOS 4 is Chrome 53, Tizen 5 is Chrome 63.
    legacy({ targets: ['chrome >= 53', 'safari >= 11'] }),
  ],
  server: {
    host: true,
    // Port 80, so the address on the TV needs no port number.
    port: 80,
    strictPort: true,
    proxy: { '/api': 'http://localhost:3000' },
  },
})
