import { beforeEach, describe, expect, it } from 'vitest'
import { createMessage } from '../../src/lib/queries'
import { counters, Device, env, mockTurnstile, one, postMessage, resetDb, VALID_MESSAGE } from './helpers'

beforeEach(async () => {
  await resetDb()
  mockTurnstile()
})

async function reject(overrides: Record<string, unknown>, device = new Device()) {
  const res = await device.call('/api/messages', { json: { ...VALID_MESSAGE, ...overrides } })
  const data = (await res.json()) as { ok: boolean; error: string; message: string }
  expect(data.ok).toBe(false)
  return { status: res.status, error: data.error, message: data.message }
}

describe('发布留言：校验', () => {
  it('缺少整体感受被拒', async () => {
    expect(await reject({ sentiment: undefined })).toMatchObject({ status: 400, error: 'sentiment' })
    expect(await reject({ sentiment: 'angry' })).toMatchObject({ status: 400, error: 'sentiment' })
  })

  it('正文太短、太长被拒', async () => {
    expect(await reject({ content: '太短了' })).toMatchObject({ status: 400, error: 'content_short' })
    expect(await reject({ content: '字'.repeat(1001) })).toMatchObject({ status: 400, error: 'content_long' })
    // 只有空白和换行不算字数
    expect(await reject({ content: '   \n\n   短  \n ' })).toMatchObject({ error: 'content_short' })
  })

  it('正文带网址被拒', async () => {
    for (const content of [
      '大家可以看看 https://example.com 这个网站，很有用的',
      '加我了解更多 www.spam-site.cn 低价代充值服务',
      '便宜好用的工具在 best-ai-tools.xyz 上面都有',
    ]) {
      expect(await reject({ content })).toMatchObject({ status: 400, error: 'content_url' })
    }
  })

  it('主题标签必须 1–3 个且都存在', async () => {
    expect(await reject({ tags: [] })).toMatchObject({ error: 'tags' })
    expect(await reject({ tags: ['productivity', 'job-loss', 'income', 'hopes'] })).toMatchObject({ error: 'tags' })
    expect(await reject({ tags: ['不存在的标签'] })).toMatchObject({ error: 'tags' })
    expect(await reject({ tags: 'productivity' })).toMatchObject({ error: 'tags' })
  })

  it('职业不存在、国家代码无效被拒', async () => {
    expect(await reject({ occupation: 'no-such-job' })).toMatchObject({ error: 'occupation' })
    expect(await reject({ occupation: undefined })).toMatchObject({ error: 'occupation' })
    expect(await reject({ country: 'ZZ' })).toMatchObject({ error: 'country' })
  })

  it('人机验证不通过被拒，且不写入任何数据、不下发 Cookie', async () => {
    const device = new Device()
    expect(await reject({ turnstile: 'bad' }, device)).toMatchObject({ status: 403, error: 'turnstile' })
    expect(await reject({ turnstile: undefined }, device)).toMatchObject({ status: 403, error: 'turnstile' })
    expect(await one<{ n: number }>('SELECT COUNT(*) AS n FROM messages')).toEqual({ n: 0 })
    expect(device.hasCookie('vid')).toBe(false)
  })

  it('错误信息按提交的语言返回', async () => {
    expect((await reject({ content: '短', lang: 'zh' })).message).toContain('太短')
    expect((await reject({ content: 'short', lang: 'en' })).message).toContain('too short')
  })

  it('非 JSON 请求被拒', async () => {
    const res = await new Device().call('/api/messages', { form: { content: 'x' } })
    expect(res.status).toBe(400)
  })

  it('来自其他站点的请求被拒', async () => {
    const res = await new Device().call('/api/messages', { json: VALID_MESSAGE, origin: 'https://evil.example' })
    expect(res.status).toBe(403)
    expect(await one<{ n: number }>('SELECT COUNT(*) AS n FROM messages')).toEqual({ n: 0 })
  })

  it('线上域名还在用测试密钥时拒绝发布（防呆）', async () => {
    const res = await new Device().call('https://voices.example.org/api/messages', { json: VALID_MESSAGE })
    expect(res.status).toBe(503)
    expect(((await res.json()) as { error: string }).error).toBe('turnstile_config')
  })

  it.each(['COOKIE_SECRET', 'IP_SALT', 'TURNSTILE_SECRET_KEY'] as const)(
    '线上漏配 %s 时，留言、点赞、举报全部拒绝（防呆）',
    async (key) => {
      const id = await postMessage()
      for (const value of [undefined, '', 'short']) {
        const broken = { ...env, [key]: value } as typeof env
        const d = new Device('198.51.100.9')
        for (const [path, json] of [
          ['/api/messages', VALID_MESSAGE],
          [`/api/messages/${id}/like`, { on: true }],
          ['/api/reports', { type: 'message', id }],
        ] as const) {
          const res = await d.call(path, { json, env: broken })
          expect(res.status, `${path} ${String(value)}`).toBe(503)
          expect(((await res.json()) as { error: string }).error).toBe('server_config')
        }
        expect(d.hasCookie('vid')).toBe(false)
      }
      expect(await one('SELECT COUNT(*) AS n FROM messages')).toEqual({ n: 1 })
      expect(await one('SELECT (SELECT COUNT(*) FROM likes) + (SELECT COUNT(*) FROM reports) AS n')).toEqual({ n: 0 })
    },
  )
})

describe('发布留言：成功', () => {
  it('写入留言、标签和计数，并出现在页面上', async () => {
    const device = new Device()
    const id = await postMessage({}, device)
    expect(device.hasCookie('vid')).toBe(true)

    const row = await one<Record<string, unknown>>('SELECT * FROM messages WHERE id = ?', id)
    expect(row).toMatchObject({ occupation_id: 1, lang: 'zh', country: 'CN', sentiment: 'mixed', status: 'visible' })
    // 不存原始 IP
    expect(JSON.stringify(row)).not.toContain('203.0.113.1')
    expect(String(row?.ip_hash)).toMatch(/^[0-9a-f]{32}$/)

    const tags = await env.DB.prepare(
      'SELECT t.slug FROM message_tags mt JOIN tags t ON t.id = mt.tag_id WHERE mt.message_id = ? ORDER BY t.sort',
    )
      .bind(id)
      .all<{ slug: string }>()
    expect(tags.results.map((r) => r.slug)).toEqual(['productivity', 'job-loss'])

    expect(await counters()).toEqual({ messages: 1, 'sentiment:mixed': 1, 'country:CN': 1, occupations: 1 })
    expect(await one('SELECT message_count FROM occupations WHERE id = 1')).toEqual({ message_count: 1 })

    for (const path of ['/zh', '/zh/o/software-developer', `/zh/m/${id}`]) {
      const html = await (await new Device().call(path)).text()
      expect(html, path).toContain('效率确实高了')
      expect(html, path).toContain('软件开发工程师')
    }
  })

  it('第二条留言不重复计"有人发声的职业"；同一职业标签各归各的', async () => {
    const a = await postMessage({ tags: ['income'] })
    const b = await postMessage({ tags: ['hopes', 'regulation', 'privacy'], sentiment: 'worried', country: 'US' })
    const c = await postMessage({ occupation: 'primary-school-teacher', sentiment: 'optimistic', country: '' })
    expect(await counters()).toEqual({
      messages: 3,
      occupations: 2,
      'sentiment:mixed': 1,
      'sentiment:worried': 1,
      'sentiment:optimistic': 1,
      'country:CN': 1,
      'country:US': 1,
    })
    const count = (id: number) => one<{ n: number }>('SELECT COUNT(*) AS n FROM message_tags WHERE message_id = ?', id)
    expect(await count(a)).toEqual({ n: 1 })
    expect(await count(b)).toEqual({ n: 3 })
    expect(await count(c)).toEqual({ n: 2 })
  })

  it('国家选"自动识别"时用访问者所在国家', async () => {
    const res = await new Device().call('/api/messages', {
      json: { ...VALID_MESSAGE, country: 'auto' },
      headers: { 'cf-ipcountry': 'DE' },
    })
    const { id } = (await res.json()) as { id: number }
    expect(await one('SELECT country FROM messages WHERE id = ?', id)).toEqual({ country: 'DE' })
  })

  it('正文里的 HTML 会被转义，不会当成标签执行', async () => {
    const id = await postMessage({ content: '<script>alert(1)</script> 我对 AI 的感受比较复杂，说不清楚' })
    const html = await (await new Device().call(`/zh/m/${id}`)).text()
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  })
})

describe('自己填写职业', () => {
  it('新建为待审核；同名（不分大小写）复用；页面不让搜索引擎收录', async () => {
    const id1 = await postMessage({ occupation: undefined, custom_occupation: 'Prompt Wrangler', lang: 'en' })
    const id2 = await postMessage({ occupation: undefined, custom_occupation: 'prompt wrangler', lang: 'en' })
    const occ = await one<{ id: number; slug: string; status: string; source: string; message_count: number }>(
      `SELECT o.* FROM occupations o JOIN messages m ON m.occupation_id = o.id WHERE m.id = ?`,
      id1,
    )
    expect(occ).toMatchObject({ status: 'pending', source: 'user', message_count: 2 })
    expect(await one('SELECT occupation_id FROM messages WHERE id = ?', id2)).toEqual({ occupation_id: occ!.id })
    expect(await one(`SELECT COUNT(*) AS n FROM occupations WHERE source = 'user'`)).toEqual({ n: 1 })

    const html = await (await new Device().call(`/en/o/${occ!.slug}`)).text()
    expect(html).toContain('Prompt Wrangler')
    expect(html).toContain('<meta name="robots" content="noindex"')
  })

  it('和已有职业同名时直接用已有职业', async () => {
    const id = await postMessage({ occupation: undefined, custom_occupation: '小学教师' })
    expect(await one('SELECT occupation_id FROM messages WHERE id = ?', id)).toEqual({ occupation_id: 2 })
  })

  it('名称太短、太长、带网址被拒', async () => {
    for (const name of ['a', '职'.repeat(61), '看这里 www.spam.com']) {
      expect(await reject({ occupation: undefined, custom_occupation: name })).toMatchObject({ error: 'occupation_name' })
    }
  })
})

describe('限流', () => {
  it('同一设备一小时内最多 3 条留言', async () => {
    const device = new Device()
    for (let i = 0; i < 3; i++) await postMessage({}, device)
    expect(await reject({}, device)).toMatchObject({ status: 429, error: 'rate_limit' })
    // 换一台设备、换一个 IP 不受影响
    await postMessage({}, new Device('198.51.100.7'))
  })

  it('换设备（清 Cookie）但同一 IP，一小时内最多 6 条', async () => {
    for (let i = 0; i < 6; i++) await postMessage({}, new Device('203.0.113.50'))
    expect(await reject({}, new Device('203.0.113.50'))).toMatchObject({ status: 429, error: 'rate_limit' })
  })

  it('一小时之前的留言不计入', async () => {
    const device = new Device()
    for (let i = 0; i < 3; i++) await postMessage({}, device)
    await env.DB.prepare('UPDATE messages SET created_at = created_at - 3700').run()
    await postMessage({}, device)
  })
})

describe('留言写入中途失败', () => {
  it('公开那一步失败时不留下占位记录：不占限流名额，不进管理队列，计数不变', async () => {
    const draft = {
      occupationId: 1,
      lang: 'zh' as const,
      country: 'CN',
      sentiment: 'mixed' as const,
      content: '这条留言的主题标签不存在，公开那一步会失败。',
      voter: 'voter-broken',
      ip: 'ip-broken',
      now: Math.floor(Date.now() / 1000),
    }
    // 不存在的标签会让第二步的批量写入整体失败（外键约束）
    await expect(createMessage(env.DB, { ...draft, tagIds: [999_999] })).rejects.toThrow()
    expect(await one('SELECT COUNT(*) AS n FROM messages')).toEqual({ n: 0 })
    expect(await one('SELECT COUNT(*) AS n FROM message_tags')).toEqual({ n: 0 })
    expect(await counters()).toEqual({})
    expect(await one('SELECT message_count FROM occupations WHERE id = 1')).toEqual({ message_count: 0 })

    // 同一设备、同一 IP 之后正常留言不受影响
    const tag = await one<{ id: number }>('SELECT id FROM tags ORDER BY id LIMIT 1')
    const id = await createMessage(env.DB, { ...draft, tagIds: [tag!.id] })
    expect(id).not.toBeNull()
    expect(await one('SELECT status FROM messages WHERE id = ?', id)).toEqual({ status: 'visible' })
    expect(await counters()).toMatchObject({ messages: 1 })
  })
})
