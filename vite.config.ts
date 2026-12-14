// 只用来打包浏览器端脚本和样式，输出到 public/assets（由 Cloudflare 静态资源直接提供）。
// Worker 本身由 wrangler 打包。
import { defineConfig } from 'vite'

export default defineConfig({
  publicDir: false,
  build: {
    outDir: 'public/assets',
    emptyOutDir: true,
    target: 'es2020',
    cssCodeSplit: false,
    modulePreload: false,
    rollupOptions: {
      input: 'src/client/main.ts',
      output: {
        // 固定文件名：静态资源每次都带 ETag 回源校验，不需要哈希文件名
        entryFileNames: 'app.js',
        chunkFileNames: '[name].js',
        assetFileNames: 'app[extname]',
      },
    },
  },
})
