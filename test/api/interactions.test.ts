import { beforeEach, describe, expect, it } from 'vitest'
import { counters, Device, env, mockTurnstile, one, postMessage, resetDb } from './helpers'

beforeEach(async () => {
  await resetDb()
  mockTurnstile()
})

type Json = Record<string, unknown>
type Result = Json & { status: number }
const like = async (d: Device, id: number, on = true): Promise<Result> => {
  const res = await d.call(`/api/messages/${id}/like`, { json: { on } })
  return { ...((await res.json()) as Json), status: res.status }
}
const report = async (d: Device, type: string, id: number): Promise<Result> => {
  const res = await d.call('/api/reports', { json: { type, id, turnstile: 'pass' } })
  return { ...((await res.json()) as Json), status: res.status }
}
const comment = async (d: Device, id: number, content: string, turnstile = 'pass'): Promise<Result> => {
  const res = await d.call(`/api/messages/${id}/comments`, { json: { content, turnstile, lang: 'zh' } })
  return { ...((await res.json()) as Json), status: res.status }
}
const likeCount = (id: number) => one<{ like_count: number }>('SELECT like_count FROM messages WHERE id = ?', id)
const status = (id: number) => one<{ status: string }>('SELECT status FROM messages WHERE id = ?', id)

describe('点赞', () => {
  it('同一设备重复点赞只算一次，取消后归零，重复取消不会变成负数', async () => {
    const id = await postMessage()
    const d = new Device('198.51.100.1')
    expect(await like(d, id)).toMatchObject({ ok: true, liked: true, like_count: 1 })
    expect(await like(d, id)).toMatchObject({ ok: true, like_count: 1 })
    expect(await one('SELECT COUNT(*) AS n FROM likes WHERE message_id = ?', id)).toEqual({ n: 1 })
    expect(await like(d, id, false)).toMatchObject({ ok: true, liked: false, like_count: 0 })
    expect(await like(d, id, false)).toMatchObject({ ok: true, like_count: 0 })
    expect(await likeCount(id)).toEqual({ like_count: 0 })
  })

  it('数据库层面拦住重复点赞', async () => {
    const id = await postMessage()
    const insert = () =>
      env.DB.prepare(`INSERT INTO likes (message_id, voter_id, ip_hash, created_at) VALUES (?, 'v1', 'ip', 0)`).bind(id).run()
    await insert()
    await expect(insert()).rejects.toThrow(/UNIQUE/i)
  })

  it('不同设备各算一次', async () => {
    const id = await postMessage()
    await like(new Device('198.51.100.1'), id)
    expect(await like(new Device('198.51.100.2'), id)).toMatchObject({ like_count: 2 })
  })

  it('同一 IP 换设备刷赞：同一条留言最多再算 3 个', async () => {
    const id = await postMessage()
    const ip = '198.51.100.99'
    for (let i = 0; i < 3; i++) expect(await like(new Device(ip), id)).toMatchObject({ ok: true })
    expect(await like(new Device(ip), id)).toMatchObject({ status: 429, error: 'like_limit' })
    expect(await likeCount(id)).toEqual({ like_count: 3 })
  })

  it('不存在或已隐藏的留言不能点赞', async () => {
    expect(await like(new Device(), 99999)).toMatchObject({ status: 404 })
    const id = await postMessage()
    await env.DB.prepare(`UPDATE messages SET status = 'hidden' WHERE id = ?`).bind(id).run()
    expect(await like(new Device(), id)).toMatchObject({ status: 404 })
  })

  it('同一设备一小时内最多点 60 个赞', async () => {
    const id = await postMessage()
    const d = new Device('198.51.100.3')
    await d.call(`/api/messages/${id}/like`, { json: { on: true } })
    const voter = (await one<{ voter_id: string }>('SELECT voter_id FROM likes WHERE message_id = ?', id))!.voter_id
    const now = Math.floor(Date.now() / 1000)
    // 直接往库里放 59 条留言和这个设备给它们点的赞，凑满一小时 60 个
    await env.DB.batch(
      Array.from({ length: 59 }, (_, i) =>
        env.DB.prepare(
          `INSERT INTO messages (id, occupation_id, lang, sentiment, content, voter_id, ip_hash, created_at)
           VALUES (?, 1, 'zh', 'mixed', '只用来凑数的测试留言', 'someone-else', 'elsewhere', ?)`,
        ).bind(100000 + i, now),
      ),
    )
    await env.DB.batch(
      Array.from({ length: 59 }, (_, i) =>
        env.DB.prepare(`INSERT INTO likes (message_id, voter_id, ip_hash, created_at) VALUES (?, ?, 'other', ?)`).bind(
          100000 + i,
          voter,
          now,
        ),
      ),
    )
    const another = await postMessage({}, new Device('198.51.100.4'))
    expect(await like(d, another)).toMatchObject({ status: 429, error: 'rate_limit' })
  })
})

describe('点赞（IPv6）', () => {
  it('同一个 /64 网段里换地址、换设备刷赞，同一条留言最多算 3 个', async () => {
    const id = await postMessage()
    const results = []
    for (let i = 1; i <= 6; i++) results.push(await like(new Device(`2001:db8:bb:1::${i}`), id))
    expect(results.filter((r) => r.status === 200)).toHaveLength(3)
    expect(results.filter((r) => r.error === 'like_limit')).toHaveLength(3)
    expect(await one('SELECT like_count FROM messages WHERE id = ?', id)).toEqual({ like_count: 3 })
  })
})

describe('评论', () => {
  it('发表后出现在留言页，评论数加一', async () => {
    const id = await postMessage()
    expect(await comment(new Device('198.51.100.1'), id, '同感，我们组也是这样。')).toMatchObject({ status: 201, ok: true })
    expect(await one('SELECT comment_count FROM messages WHERE id = ?', id)).toEqual({ comment_count: 1 })
    const html = await (await new Device().call(`/zh/m/${id}`)).text()
    expect(html).toContain('同感，我们组也是这样。')
  })

  it('太短、带网址、人机验证不过、留言不存在都被拒', async () => {
    const id = await postMessage()
    const d = new Device('198.51.100.1')
    expect(await comment(d, id, '嗯')).toMatchObject({ status: 400, error: 'content_short' })
    expect(await comment(d, id, '详情见 https://x.example/abc')).toMatchObject({ status: 400, error: 'content_url' })
    expect(await comment(d, id, '说得很对，我也这么想', 'bad')).toMatchObject({ status: 403, error: 'turnstile' })
    expect(await comment(d, 99999, '说得很对，我也这么想')).toMatchObject({ status: 404 })
    expect(await one('SELECT COUNT(*) AS n FROM comments')).toEqual({ n: 0 })
  })

  it('同一设备一小时内最多 10 条评论', async () => {
    const id = await postMessage()
    const d = new Device('198.51.100.1')
    for (let i = 0; i < 10; i++) expect(await comment(d, id, `第 ${i} 条评论内容`)).toMatchObject({ ok: true })
    expect(await comment(d, id, '第十一条评论')).toMatchObject({ status: 429, error: 'rate_limit' })
  })
})

describe('举报', () => {
  it('没有人机验证令牌或令牌无效时不接受举报', async () => {
    const id = await postMessage()
    const d = new Device('198.51.100.1')
    for (const turnstile of [undefined, '', 'bad']) {
      const res = await d.call('/api/reports', { json: { type: 'message', id, turnstile } })
      expect(res.status).toBe(403)
      expect(((await res.json()) as Json).error).toBe('turnstile')
    }
    expect(await one('SELECT COUNT(*) AS n FROM reports')).toEqual({ n: 0 })
    expect(await one('SELECT report_count FROM messages WHERE id = ?', id)).toEqual({ report_count: 0 })
    expect(d.hasCookie('vid')).toBe(false)
  })

  it('IPv6：同一个 /64 网段里换地址只算一次，不同网段才分别计数', async () => {
    const id = await postMessage()
    for (let i = 1; i <= 8; i++) {
      expect(await report(new Device(`2001:db8:aa:1:${i}:${i}:${i}:${i}`), 'message', id)).toMatchObject({ status: 200 })
    }
    expect(await one('SELECT status, report_count FROM messages WHERE id = ?', id)).toEqual({ status: 'visible', report_count: 1 })

    for (let net = 2; net <= 5; net++) await report(new Device(`2001:db8:aa:${net}::1`), 'message', id)
    expect(await one('SELECT status, report_count FROM messages WHERE id = ?', id)).toEqual({
      status: 'auto_hidden',
      report_count: 5,
    })
  })

  it('5 个不同设备和 IP 举报后自动隐藏，计数同步扣减，页面不再显示', async () => {
    const id = await postMessage()
    await postMessage({ occupation: 'primary-school-teacher', sentiment: 'optimistic', content: '备课和批改作业省了不少时间，可以多陪学生。' })
    for (let i = 1; i <= 4; i++) {
      expect(await report(new Device(`198.51.100.${i}`), 'message', id)).toEqual({ status: 200, ok: true })
    }
    expect(await status(id)).toEqual({ status: 'visible' })
    expect(await report(new Device('198.51.100.5'), 'message', id)).toEqual({ status: 200, ok: true })
    expect(await status(id)).toEqual({ status: 'auto_hidden' })

    expect(await counters()).toMatchObject({ messages: 1, occupations: 1, 'sentiment:mixed': 0, 'country:CN': 1 })
    expect(await one('SELECT message_count FROM occupations WHERE id = 1')).toEqual({ message_count: 0 })
    expect((await new Device().call(`/zh/m/${id}`)).status).toBe(404)
    const home = await (await new Device().call('/zh')).text()
    expect(home).not.toContain('效率确实高了')
    expect(home).toContain('备课和批改作业省了不少时间')
  })

  it('同一设备反复举报只算一次；同一 IP 换设备也只算一次', async () => {
    const id = await postMessage()
    const d = new Device('198.51.100.1')
    for (let i = 0; i < 6; i++) await report(d, 'message', id)
    for (let i = 0; i < 6; i++) await report(new Device('198.51.100.2'), 'message', id)
    expect(await one('SELECT report_count, status FROM messages WHERE id = ?', id)).toEqual({
      report_count: 2,
      status: 'visible',
    })
  })

  it('评论被举报到阈值后隐藏，留言的评论数减一', async () => {
    const id = await postMessage()
    const res = await comment(new Device('198.51.100.1'), id, '这是一条会被举报的评论')
    const commentId = res.id as number
    for (let i = 1; i <= 5; i++) await report(new Device(`198.51.100.${10 + i}`), 'comment', commentId)
    expect(await one('SELECT status FROM comments WHERE id = ?', commentId)).toEqual({ status: 'auto_hidden' })
    expect(await one('SELECT comment_count FROM messages WHERE id = ?', id)).toEqual({ comment_count: 0 })
    expect(await (await new Device().call(`/zh/m/${id}`)).text()).not.toContain('这是一条会被举报的评论')
  })

  it('参数不对或对象不存在时被拒', async () => {
    expect(await report(new Device(), 'user', 1)).toMatchObject({ status: 400 })
    expect(await report(new Device(), 'message', 99999)).toMatchObject({ status: 404 })
  })
})
