import { beforeEach, describe, expect, it } from 'vitest'
import { counters, Device, env, mockTurnstile, one, postMessage, resetDb } from './helpers'

const ORIGIN = 'http://localhost'

beforeEach(async () => {
  await resetDb()
  mockTurnstile()
})

async function login(): Promise<Device> {
  const admin = new Device('192.0.2.1')
  const res = await admin.call('/admin/login', { form: { token: 'test-admin-token' }, origin: ORIGIN })
  expect(res.status).toBe(303)
  expect(res.headers.get('location')).toBe('/admin')
  return admin
}

const act = (d: Device, kind: string, id: number, action: string, origin: string | undefined = ORIGIN) =>
  d.call('/admin/action', { form: { kind, id: String(id), action }, origin })

async function reportFiveTimes(id: number, base = 0): Promise<void> {
  for (let i = 1; i <= 5; i++) {
    await new Device(`198.51.100.${base + i}`).call('/api/reports', { json: { type: 'message', id, turnstile: 'pass' } })
  }
}

describe('管理页的门', () => {
  it('没登录只看到登录表单，看不到任何内容', async () => {
    await postMessage()
    const html = await (await new Device().call('/admin')).text()
    expect(html).toContain('管理登录')
    expect(html).not.toContain('效率确实高了')
  })

  it('没登录不能执行操作', async () => {
    const id = await postMessage()
    expect((await act(new Device(), 'message', id, 'hide')).status).toBe(403)
    expect(await one('SELECT status FROM messages WHERE id = ?', id)).toEqual({ status: 'visible' })
  })

  it('密钥不对登录失败', async () => {
    const d = new Device()
    const res = await d.call('/admin/login', { form: { token: 'wrong' }, origin: ORIGIN })
    expect(res.headers.get('location')).toBe('/admin?failed=1')
    expect(d.hasCookie('adm')).toBe(false)
  })

  it('伪造的登录 Cookie 无效', async () => {
    const id = await postMessage()
    const res = await new Device().call('/admin/action', {
      form: { kind: 'message', id: String(id), action: 'hide' },
      origin: ORIGIN,
      headers: { cookie: 'adm=1' },
    })
    expect(res.status).toBe(403)
  })

  it('已登录但请求来自其他站点（跨站伪造）被拒', async () => {
    const id = await postMessage()
    const admin = await login()
    expect((await act(admin, 'message', id, 'hide', 'https://evil.example')).status).toBe(403)
    expect(await one('SELECT status FROM messages WHERE id = ?', id)).toEqual({ status: 'visible' })
  })

  it('没有配置 ADMIN_TOKEN 时管理页不存在', async () => {
    const res = await new Device().call('/admin', { env: { ...env, ADMIN_TOKEN: undefined } })
    expect(res.status).toBe(404)
  })
})

describe('管理操作', () => {
  it('隐藏留言会扣减计数，恢复会加回来', async () => {
    const id = await postMessage()
    const admin = await login()
    expect((await act(admin, 'message', id, 'hide')).status).toBe(303)
    expect(await counters()).toMatchObject({ messages: 0, occupations: 0, 'sentiment:mixed': 0 })
    expect((await new Device().call(`/zh/m/${id}`)).status).toBe(404)

    await act(admin, 'message', id, 'restore')
    expect(await counters()).toMatchObject({ messages: 1, occupations: 1, 'sentiment:mixed': 1, 'country:CN': 1 })
    expect((await new Device().call(`/zh/m/${id}`)).status).toBe(200)
  })

  it('被举报自动隐藏的留言出现在队列里；复核恢复后不会再被举报隐藏', async () => {
    const id = await postMessage()
    await reportFiveTimes(id)
    expect(await one('SELECT status FROM messages WHERE id = ?', id)).toEqual({ status: 'auto_hidden' })

    const admin = await login()
    expect(await (await admin.call('/admin')).text()).toContain('效率确实高了')
    await act(admin, 'message', id, 'restore')
    expect(await one('SELECT status, reviewed FROM messages WHERE id = ?', id)).toEqual({ status: 'visible', reviewed: 1 })

    await reportFiveTimes(id, 100)
    expect(await one('SELECT status FROM messages WHERE id = ?', id)).toEqual({ status: 'visible' })
    expect(await counters()).toMatchObject({ messages: 1 })
  })

  it('通过用户填写的职业后进入职业目录；隐藏时连同留言一起隐藏并扣减计数', async () => {
    const id = await postMessage({ occupation: undefined, custom_occupation: '宠物殡葬师', country: 'CN' })
    await postMessage({ occupation: undefined, custom_occupation: '宠物殡葬师', country: 'JP', sentiment: 'worried' })
    await postMessage()
    const occ = (await one<{ id: number; slug: string }>(`SELECT id, slug FROM occupations WHERE source = 'user'`))!
    const admin = await login()

    await act(admin, 'occupation', occ.id, 'approve')
    expect(await one('SELECT status FROM occupations WHERE id = ?', occ.id)).toEqual({ status: 'active' })

    await act(admin, 'occupation', occ.id, 'hide')
    expect(await one('SELECT status, message_count FROM occupations WHERE id = ?', occ.id)).toEqual({
      status: 'hidden',
      message_count: 0,
    })
    expect(await one('SELECT status FROM messages WHERE id = ?', id)).toEqual({ status: 'hidden' })
    expect(await counters()).toMatchObject({
      messages: 1,
      occupations: 1,
      'sentiment:mixed': 1,
      'sentiment:worried': 0,
      'country:CN': 1,
      'country:JP': 0,
    })
    expect((await new Device().call(`/zh/o/${occ.slug}`)).status).toBe(404)

    // 被隐藏过的职业名不能再被重新创建
    const res = await new Device('198.51.100.77').call('/api/messages', {
      json: { lang: 'zh', custom_occupation: '宠物殡葬师', sentiment: 'mixed', tags: ['hopes'], content: '再试一次创建这个职业看看行不行', turnstile: 'pass' },
    })
    expect(((await res.json()) as { error: string }).error).toBe('occupation_name')
  })

  it('内置职业不能通过管理接口隐藏', async () => {
    const admin = await login()
    await act(admin, 'occupation', 1, 'hide')
    expect(await one('SELECT status FROM occupations WHERE id = 1')).toEqual({ status: 'active' })
  })
})
