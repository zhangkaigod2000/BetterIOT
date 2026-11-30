import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// 前端既可以用 npm run dev 独立开发（走 /api 代理），
// 也可以 npm run build 后由 deploy.ps1 复制到 dist/wwwroot 由主服务直接托管。
export default defineConfig({
  base: './',
  plugins: [vue()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://127.0.0.1:5080', changeOrigin: true }
    }
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true
  },
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['tests/**/*.test.js'],
    testTimeout: 60000,
    hookTimeout: 60000,
    reporters: ['dot'],
    sequence: { shuffle: false }
  }
})
