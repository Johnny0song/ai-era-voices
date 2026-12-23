import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test'
import { serializeSigned } from 'hono/utils/cookie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import app from '../../src/index'
import { ADMIN_LOGIN_PER_HOUR as LIMIT } from '../../src/lib/constants'
import { counters, Device, env, mockTurnstile, one, postMessage, resetDb } from './helpers'

const ORIGIN = 'http://localhost'
const HOURS_12 = 12 * 3600

beforeEach(async () => {
  await resetDb()
  mockTurnstile()
})

afterEach(() => {
  vi.useRealTimers()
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

  it('密钥太短时管理页不存在', async () => {
    const res = await new Device().call('/admin', { env: { ...env, ADMIN_TOKEN: 'short-token' } })
    expect(res.status).toBe(404)
  })

  it('线上域名用测试密钥时管理页不存在，换成正式密钥才打开', async () => {
    const online = 'https://voices.example/admin'
    expect((await new Device().call(online)).status).toBe(404)
    const real = { ...env, ADMIN_TOKEN: 'a3f09c1e7b5d42688c0f1e2d3b4a5968' }
    expect((await new Device().call(online, { env: real })).status).toBe(200)
  })
})

describe('管理登录限流', () => {
  const tryLogin = (ip: string, token: string) =>
    new Device(ip).call('/admin/login', { form: { token }, origin: ORIGIN })

  it('上限是每小时 10 次', () => {
    expect(LIMIT).toBe(10)
  })

  it('同一 IP 试满上限后，密钥对了也登不进；换一个 IP 不受影响', async () => {
    for (let i = 0; i < LIMIT; i++) {
      expect((await tryLogin('192.0.2.9', `wrong-${i}`)).headers.get('location')).toBe('/admin?failed=1')
    }
    const blocked = await tryLogin('192.0.2.9', 'test-admin-token')
    expect(blocked.status).toBe(429)
    expect(await blocked.text()).toContain('尝试次数太多')
    expect(blocked.headers.get('set-cookie')).toBeNull()

    const other = await tryLogin('192.0.2.10', 'test-admin-token')
    expect(other.status).toBe(303)
    expect(other.headers.get('location')).toBe('/admin')
  })

  it('登录成功会清零，之后还能再试满上限', async () => {
    for (let i = 0; i < LIMIT - 1; i++) await tryLogin('192.0.2.9', `wrong-${i}`)
    expect((await tryLogin('192.0.2.9', 'test-admin-token')).headers.get('location')).toBe('/admin')
    expect(await one('SELECT COUNT(*) AS n FROM admin_login_attempts')).toEqual({ n: 0 })
    for (let i = 0; i < LIMIT; i++) {
      expect((await tryLogin('192.0.2.9', `wrong-${i}`)).headers.get('location')).toBe('/admin?failed=1')
    }
    expect((await tryLogin('192.0.2.9', 'wrong')).status).toBe(429)
  })

  it('一小时前的尝试不算数', async () => {
    const old = Math.floor(Date.now() / 1000) - 3601
    await tryLogin('192.0.2.9', 'wrong')
    await env.DB.prepare('UPDATE admin_login_attempts SET created_at = ?1').bind(old).run()
    for (let i = 0; i < LIMIT; i++) {
      expect((await tryLogin('192.0.2.9', `wrong-${i}`)).headers.get('location')).toBe('/admin?failed=1')
    }
    expect(await one('SELECT COUNT(*) AS n FROM admin_login_attempts')).toEqual({ n: LIMIT })
  })

  it('不存原始 IP，只存哈希', async () => {
    await tryLogin('192.0.2.9', 'wrong')
    const row = await one<{ ip_hash: string }>('SELECT ip_hash FROM admin_login_attempts')
    expect(row?.ip_hash).toMatch(/^[0-9a-f]{32}$/)
    expect(row?.ip_hash).not.toContain('192.0.2.9')
  })
})

describe('管理会话', () => {
  /** 自己签一个 adm Cookie，用来模拟被拷走的旧 Cookie 和各种伪造 */
  const signed = async (value: string, secret: string) => (await serializeSigned('adm', value, secret)).split(';')[0]!

  const hideWith = (cookie: string, id: number, o: { env?: typeof env } = {}) =>
    new Device().call('/admin/action', {
      form: { kind: 'message', id: String(id), action: 'hide' },
      origin: ORIGIN,
      headers: { cookie },
      ...o,
    })

  /** 登录并拿到服务端下发的那一行 Cookie（adm=值.签名） */
  async function loginCookie(): Promise<string> {
    const res = await new Device('192.0.2.1').call('/admin/login', { form: { token: 'test-admin-token' }, origin: ORIGIN })
    expect(res.headers.get('location')).toBe('/admin')
    return res.headers.getSetCookie()[0]!.split(';')[0]!
  }

  it('Cookie 的值是到期时间：登录后 12 小时', async () => {
    const before = Math.floor(Date.now() / 1000)
    const cookie = await loginCookie()
    const value = decodeURIComponent(cookie.slice('adm='.length)).split('.')[0]!
    expect(value).toMatch(/^\d+$/)
    expect(Number(value)).toBeGreaterThanOrEqual(before + HOURS_12)
    expect(Number(value)).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + HOURS_12)
  })

  it('到期由服务端检查：差一分钟到期还能用，过了 12 小时同一个 Cookie 就无效', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const start = Date.now()
    const id = await postMessage()
    const cookie = await loginCookie()

    vi.setSystemTime(start + (HOURS_12 - 60) * 1000)
    expect((await hideWith(cookie, id)).status).toBe(303)
    expect(await one('SELECT status FROM messages WHERE id = ?', id)).toEqual({ status: 'hidden' })

    vi.setSystemTime(start + (HOURS_12 + 1) * 1000)
    const other = await postMessage({}, new Device('198.51.100.9'))
    expect((await hideWith(cookie, other)).status).toBe(403)
    expect(await one('SELECT status FROM messages WHERE id = ?', other)).toEqual({ status: 'visible' })
    const page = await (await new Device().call('/admin', { headers: { cookie } })).text()
    expect(page).toContain('管理登录')
  })

  it('换掉 ADMIN_TOKEN，之前发出去的 Cookie 立刻失效', async () => {
    const id = await postMessage()
    const cookie = await loginCookie()
    const rotated = { ...env, ADMIN_TOKEN: 'test-admin-token-rotated' }
    expect((await hideWith(cookie, id, { env: rotated })).status).toBe(403)
    expect(await one('SELECT status FROM messages WHERE id = ?', id)).toEqual({ status: 'visible' })
    // 对照：密钥没换时同一个 Cookie 是有效的
    expect((await hideWith(cookie, id)).status).toBe(303)
  })

  it('旧写法的 Cookie（值固定为 1、只用 COOKIE_SECRET 签名）不再有效', async () => {
    const id = await postMessage()
    expect((await hideWith(await signed('1', env.COOKIE_SECRET), id)).status).toBe(403)
  })

  it('只用 COOKIE_SECRET 签名的到期时间无效：签名必须绑定登录密钥', async () => {
    const id = await postMessage()
    const future = String(Math.floor(Date.now() / 1000) + 3600)
    expect((await hideWith(await signed(future, env.COOKIE_SECRET), id)).status).toBe(403)
    expect(await one('SELECT status FROM messages WHERE id = ?', id)).toEqual({ status: 'visible' })
  })

  it('改了到期时间的 Cookie 无效', async () => {
    const id = await postMessage()
    const cookie = await loginCookie()
    const [value = '', signature = ''] = decodeURIComponent(cookie.slice('adm='.length)).split('.')
    const later = encodeURIComponent(`${Number(value) + 86400}.${signature}`)
    expect((await hideWith(`adm=${later}`, id)).status).toBe(403)
  })
})

describe('管理登录的请求体和密钥比对', () => {
  const tryLogin = (token: string, o: { ip?: string; env?: typeof env } = {}) =>
    new Device(o.ip ?? '192.0.2.9').call('/admin/login', { form: { token }, origin: ORIGIN, env: o.env })

  /** 直接发一个请求并留着它，事后用 bodyUsed 看请求体有没有被读过 */
  async function send(path: string, body: string, ip = '192.0.2.9'): Promise<{ res: Response; bodyRead: boolean }> {
    const req = new Request(`http://localhost${path}`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'cf-connecting-ip': ip, 'content-type': 'application/x-www-form-urlencoded' },
      body,
    })
    const ctx = createExecutionContext()
    const res = await app.fetch(req, env, ctx)
    await waitOnExecutionContext(ctx)
    return { res, bodyRead: req.bodyUsed }
  }

  it('只有完全一致的密钥能登录：少一位、多一位、大小写不同、空值都不行', async () => {
    for (const token of ['test-admin-toke', 'test-admin-token1', 'Test-admin-token', 'test-admin-tokeN', '']) {
      const res = await tryLogin(token)
      expect(res.headers.get('location'), token).toBe('/admin?failed=1')
      expect(res.headers.get('set-cookie')).toBeNull()
    }
    const noField = await new Device('192.0.2.9').call('/admin/login', { form: { other: 'x' }, origin: ORIGIN })
    expect(noField.headers.get('location')).toBe('/admin?failed=1')
    expect((await tryLogin('test-admin-token')).headers.get('location')).toBe('/admin')
  })

  it('密钥超过 256 字符直接算不对，哪怕它和配置的密钥一样；256 字符正常比对', async () => {
    const long = 'k'.repeat(257)
    const tooLong = await tryLogin(long, { env: { ...env, ADMIN_TOKEN: long } })
    expect(tooLong.headers.get('location')).toBe('/admin?failed=1')
    expect(tooLong.headers.get('set-cookie')).toBeNull()

    const max = 'k'.repeat(256)
    expect((await tryLogin(max, { env: { ...env, ADMIN_TOKEN: max } })).headers.get('location')).toBe('/admin')
  })

  it('试满的 IP 不读请求体：先占名额，占到了才读', async () => {
    const first = await send('/admin/login', 'token=wrong-0')
    expect(first.res.status).toBe(303)
    expect(first.bodyRead).toBe(true)
    for (let i = 1; i < LIMIT; i++) await send('/admin/login', `token=wrong-${i}`)

    const blocked = await send('/admin/login', 'token=test-admin-token')
    expect(blocked.res.status).toBe(429)
    expect(blocked.bodyRead).toBe(false)
  })

  it('没登录的操作请求不读请求体', async () => {
    const { res, bodyRead } = await send('/admin/action', 'kind=message&id=1&action=hide')
    expect(res.status).toBe(403)
    expect(bodyRead).toBe(false)
  })

  it('登录请求体超过 8KB 返回 413，不比对密钥，也算一次尝试', async () => {
    const { res } = await send('/admin/login', `token=${'x'.repeat(8 * 1024)}`)
    expect(res.status).toBe(413)
    expect(res.headers.get('set-cookie')).toBeNull()
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await one('SELECT COUNT(*) AS n FROM admin_login_attempts')).toEqual({ n: 1 })
  })

  it('请求头里声明的长度超过 8KB 同样返回 413', async () => {
    const res = await new Device('192.0.2.9').call('/admin/login', {
      form: { token: 'x'.repeat(8 * 1024) },
      origin: ORIGIN,
      headers: { 'content-length': String(8 * 1024 + 6) },
    })
    expect(res.status).toBe(413)
  })

  it('8KB 以内的登录请求照常比对', async () => {
    // token= 占 6 个字节，正文刚好 8KB
    const { res } = await send('/admin/login', `token=${'x'.repeat(8 * 1024 - 6)}`)
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe('/admin?failed=1')
  })

  it('已登录的操作请求体超过 8KB 返回 413，不执行操作', async () => {
    const id = await postMessage()
    const admin = await login()
    const res = await admin.call('/admin/action', {
      form: { kind: 'message', id: String(id), action: 'hide', pad: 'x'.repeat(8 * 1024) },
      origin: ORIGIN,
    })
    expect(res.status).toBe(413)
    expect(await one('SELECT status FROM messages WHERE id = ?', id)).toEqual({ status: 'visible' })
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
