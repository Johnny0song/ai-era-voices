// 并发请求不能绕过限流和去重：这些限制必须由数据库的单条语句保证，而不是"先查数量、再写入"。
import { beforeEach, describe, expect, it } from 'vitest'
import { counters, Device, env, mockTurnstile, one, postMessage, resetDb, VALID_MESSAGE } from './helpers'

beforeEach(async () => {
  await resetDb()
  mockTurnstile()
})

const count = async (sql: string, ...binds: unknown[]) => (await one<{ n: number }>(sql, ...binds))!.n

describe('并发请求', () => {
  it('同一 IP 同时试 30 次错误的管理密钥，只有 10 次轮得到比对', async () => {
    const results = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        new Device('198.51.100.7').call('/admin/login', { form: { token: `wrong-${i}` }, origin: 'http://localhost' }),
      ),
    )
    const statuses = results.map((r) => r.status)
    expect(statuses.filter((s) => s === 303)).toHaveLength(10)
    expect(statuses.filter((s) => s === 429)).toHaveLength(20)
    expect(await count('SELECT COUNT(*) AS n FROM admin_login_attempts')).toBe(10)
  })

  it('同一 IP 换 8 台设备同时举报，只算 1 次，留言不会被隐藏', async () => {
    const id = await postMessage()
    const results = await Promise.all(
      Array.from({ length: 8 }, () => new Device('198.51.100.7').call('/api/reports', { json: { type: 'message', id, turnstile: 'pass' } })),
    )
    expect(results.map((r) => r.status)).toEqual(Array(8).fill(200))
    expect(await one('SELECT status, report_count FROM messages WHERE id = ?', id)).toEqual({ status: 'visible', report_count: 1 })
    expect(await count('SELECT COUNT(*) AS n FROM reports')).toBe(1)
  })

  it('同一 IP 换 30 台设备同时点赞，同一条留言最多算 3 个', async () => {
    const id = await postMessage()
    await Promise.all(
      Array.from({ length: 30 }, () => new Device('198.51.100.7').call(`/api/messages/${id}/like`, { json: { on: true } })),
    )
    const rows = await count('SELECT COUNT(*) AS n FROM likes WHERE message_id = ?', id)
    expect(rows).toBe(3)
    expect(await one('SELECT like_count FROM messages WHERE id = ?', id)).toEqual({ like_count: rows })
  })

  it('同一 IP 同时发 12 条留言，只写入 6 条，标签和计数也只有 6 条的量', async () => {
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        new Device('198.51.100.7').call('/api/messages', { json: { ...VALID_MESSAGE, content: `并发留言第 ${i} 条，内容各不相同。` } }),
      ),
    )
    const statuses = results.map((r) => r.status).sort()
    expect(statuses.filter((s) => s === 201)).toHaveLength(6)
    expect(statuses.filter((s) => s === 429)).toHaveLength(6)
    expect(await count('SELECT COUNT(*) AS n FROM messages')).toBe(6)
    expect(await count('SELECT COUNT(*) AS n FROM message_tags')).toBe(12)
    expect(await count('SELECT COUNT(*) AS n FROM message_tags WHERE message_id NOT IN (SELECT id FROM messages)')).toBe(0)
    expect(await counters()).toEqual({ messages: 6, occupations: 1, 'sentiment:mixed': 6, 'country:CN': 6 })
    expect(await one('SELECT message_count FROM occupations WHERE id = 1')).toEqual({ message_count: 6 })
  })

  it('同一设备同时发 15 条评论，只写入 10 条，评论数也是 10', async () => {
    const id = await postMessage()
    const d = new Device('198.51.100.7')
    await d.call(`/api/messages/${id}/like`, { json: { on: true } }) // 先拿到设备标识
    const results = await Promise.all(
      Array.from({ length: 15 }, (_, i) =>
        d.call(`/api/messages/${id}/comments`, { json: { content: `并发评论第 ${i} 条`, turnstile: 'pass', lang: 'zh' } }),
      ),
    )
    expect(results.filter((r) => r.status === 201)).toHaveLength(10)
    expect(results.filter((r) => r.status === 429)).toHaveLength(5)
    expect(await count('SELECT COUNT(*) AS n FROM comments')).toBe(10)
    expect(await one('SELECT comment_count FROM messages WHERE id = ?', id)).toEqual({ comment_count: 10 })
  })

  it('同一设备对同一条留言同时点赞 10 次，只算 1 个', async () => {
    const id = await postMessage()
    const d = new Device('198.51.100.7')
    await d.call('/api/reports', { json: { type: 'message', id: 999999, turnstile: 'pass' } }) // 先拿到设备标识
    await Promise.all(Array.from({ length: 10 }, () => d.call(`/api/messages/${id}/like`, { json: { on: true } })))
    expect(await one('SELECT like_count FROM messages WHERE id = ?', id)).toEqual({ like_count: 1 })
  })

  it('8 个不同 IP 同时举报到阈值，留言只被隐藏一次，计数只扣一次', async () => {
    const id = await postMessage()
    await postMessage({ content: '另一条留言，用来看计数有没有被多扣。' }, new Device('203.0.113.9'))
    expect(await counters()).toMatchObject({ messages: 2, 'sentiment:mixed': 2 })
    await Promise.all(
      Array.from({ length: 8 }, (_, i) => new Device(`198.51.100.${20 + i}`).call('/api/reports', { json: { type: 'message', id, turnstile: 'pass' } })),
    )
    expect(await one('SELECT status FROM messages WHERE id = ?', id)).toEqual({ status: 'auto_hidden' })
    expect(await counters()).toMatchObject({ messages: 1, occupations: 1, 'sentiment:mixed': 1, 'country:CN': 1 })
    expect(await one('SELECT message_count FROM occupations WHERE id = 1')).toEqual({ message_count: 1 })
  })

  it('管理员同时点两次隐藏，计数只扣一次；同时点两次恢复，计数只加一次', async () => {
    const id = await postMessage()
    await postMessage({ content: '另一条留言，用来看计数有没有被多扣。' }, new Device('203.0.113.9'))
    const admin = new Device('192.0.2.1')
    await admin.call('/admin/login', { form: { token: env.ADMIN_TOKEN! }, origin: 'http://localhost' })
    const act = (action: string) =>
      admin.call('/admin/action', { form: { kind: 'message', id: String(id), action }, origin: 'http://localhost' })
    await Promise.all([act('hide'), act('hide'), act('hide')])
    expect(await counters()).toMatchObject({ messages: 1, 'sentiment:mixed': 1 })
    expect(await one('SELECT message_count FROM occupations WHERE id = 1')).toEqual({ message_count: 1 })
    await Promise.all([act('restore'), act('restore'), act('restore')])
    expect(await counters()).toMatchObject({ messages: 2, occupations: 1, 'sentiment:mixed': 2 })
    expect(await one('SELECT message_count FROM occupations WHERE id = 1')).toEqual({ message_count: 2 })
  })
})
