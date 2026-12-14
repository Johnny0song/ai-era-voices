// 两组测试：
//   api   在 Workers 运行时里跑（本地 D1），测接口和页面
//   node  在 Node 里跑，测设计规范、文案、搜索逻辑、校验函数
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig(async () => {
  const migrations = await readD1Migrations('./migrations')
  return {
    test: {
      projects: [
        {
          plugins: [
            cloudflareTest({
              wrangler: { configPath: './wrangler.jsonc' },
              miniflare: {
                bindings: {
                  TEST_MIGRATIONS: migrations,
                  TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
                  // 测试固定用 Turnstile 测试站点密钥，不跟着 wrangler.jsonc 里的线上密钥变
                  TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
                  COOKIE_SECRET: 'test-cookie-secret',
                  IP_SALT: 'test-ip-salt-0123456789',
                  ADMIN_TOKEN: 'test-admin-token',
                  // 测试里关掉页面缓存，保证每次都读到最新数据
                  EDGE_CACHE: 'off',
                },
              },
            }),
          ],
          test: { name: 'api', include: ['test/api/**/*.test.ts'], setupFiles: ['./test/api/setup.ts'] },
        },
        { test: { name: 'node', include: ['test/node/**/*.test.ts'], environment: 'node' } },
      ],
    },
  }
})
