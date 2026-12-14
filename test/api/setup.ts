import { applyD1Migrations, env } from 'cloudflare:test'

// 每个测试文件开始前建表（已建过会跳过）
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
