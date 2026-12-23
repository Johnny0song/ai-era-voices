import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test'
import { vi } from 'vitest'
import app from '../../src/index'
import { resetTagCache } from '../../src/lib/queries'

export { env }

/** 清空业务数据，只留两个职业。每个用例开始前调用，用例之间互不影响。 */
export async function resetDb(): Promise<void> {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM admin_login_attempts'),
    env.DB.prepare('DELETE FROM reports'),
    env.DB.prepare('DELETE FROM likes'),
    env.DB.prepare('DELETE FROM comments'),
    env.DB.prepare('DELETE FROM message_tags'),
    env.DB.prepare('DELETE FROM messages'),
    env.DB.prepare('DELETE FROM stat_counters'),
    env.DB.prepare('DELETE FROM occupation_names'),
    env.DB.prepare('DELETE FROM occupations'),
    env.DB.prepare(
      `INSERT INTO occupations (id, slug, source, isco, isco2, status, created_at) VALUES
        (1, 'software-developer', 'esco', '2512', '25', 'active', 0),
        (2, 'primary-school-teacher', 'esco', '2341', '23', 'active', 0)`,
    ),
    env.DB.prepare(
      `INSERT INTO occupation_names (occupation_id, lang, name, aliases) VALUES
        (1, 'en', 'software developer', '["programmer"]'), (1, 'zh', '软件开发工程师', '["程序员"]'),
        (2, 'en', 'primary school teacher', '[]'), (2, 'zh', '小学教师', '[]')`,
    ),
  ])
  resetTagCache()
}

/** 把人机验证的出站请求换成假的：token 为 "pass" 时通过，其余不通过。测试不访问外网。 */
export function mockTurnstile(): void {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (!url.includes('/turnstile/v0/siteverify')) throw new Error(`测试里不应该访问：${url}`)
    const body = init?.body as URLSearchParams
    return Response.json({ success: body.get('response') === 'pass' })
  })
}

export type CallOptions = {
  method?: string
  json?: unknown
  form?: Record<string, string>
  headers?: Record<string, string>
  ip?: string
  origin?: string
  env?: typeof env
}

/** 模拟一台设备：记住服务端下发的 Cookie，后续请求带上 */
export class Device {
  private cookies = new Map<string, string>()
  constructor(public ip = '203.0.113.1') {}

  async call(path: string, o: CallOptions = {}): Promise<Response> {
    const url = path.startsWith('http') ? path : `http://localhost${path}`
    const headers = new Headers(o.headers)
    headers.set('cf-connecting-ip', o.ip ?? this.ip)
    if (this.cookies.size) headers.set('cookie', [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '))
    if (o.origin) headers.set('origin', o.origin)
    let body: BodyInit | undefined
    if (o.json !== undefined) {
      headers.set('content-type', 'application/json')
      body = JSON.stringify(o.json)
    } else if (o.form) {
      headers.set('content-type', 'application/x-www-form-urlencoded')
      body = new URLSearchParams(o.form)
    }
    const ctx = createExecutionContext()
    const res = await app.fetch(
      new Request(url, { method: o.method ?? (body ? 'POST' : 'GET'), headers, body, redirect: 'manual' }),
      o.env ?? env,
      ctx,
    )
    await waitOnExecutionContext(ctx)
    for (const line of res.headers.getSetCookie()) {
      const [pair = ''] = line.split(';')
      const i = pair.indexOf('=')
      if (i > 0) this.cookies.set(pair.slice(0, i), pair.slice(i + 1))
    }
    return res
  }

  hasCookie(name: string): boolean {
    return this.cookies.has(name)
  }
}

export const VALID_MESSAGE = {
  lang: 'zh',
  occupation: 'software-developer',
  sentiment: 'mixed',
  tags: ['productivity', 'job-loss'],
  country: 'CN',
  content: '用了半年 AI 写代码，效率确实高了，但也担心以后不需要这么多人。',
  turnstile: 'pass',
}

/** 用一台新设备发一条留言，返回留言 id */
export async function postMessage(overrides: Record<string, unknown> = {}, device = new Device()): Promise<number> {
  const res = await device.call('/api/messages', { json: { ...VALID_MESSAGE, ...overrides } })
  const data = (await res.json()) as { ok: boolean; id?: number; error?: string }
  if (!data.ok || !data.id) throw new Error(`留言失败：${res.status} ${data.error}`)
  return data.id
}

export async function counters(): Promise<Record<string, number>> {
  const { results } = await env.DB.prepare('SELECT key, value FROM stat_counters').all<{ key: string; value: number }>()
  return Object.fromEntries(results.map((r) => [r.key, r.value]))
}

export async function one<T>(sql: string, ...binds: unknown[]): Promise<T | null> {
  return env.DB.prepare(sql)
    .bind(...binds)
    .first<T>()
}
