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
    //UI 用例要在 jsdom 里真实挂载视图；慢机器（例如树莓派）上单个 it() 会超过 60s，
    //超时会让共享记录器少记一批计划，进而把「汇总」用例带成假失败。
    testTimeout: 300000,
    hookTimeout: 120000,
    reporters: ['dot'],
    sequence: { shuffle: false }
  }
})
