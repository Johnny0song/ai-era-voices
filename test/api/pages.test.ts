import { beforeEach, describe, expect, it } from 'vitest'
import { Device, mockTurnstile, postMessage, resetDb, VALID_MESSAGE } from './helpers'

beforeEach(async () => {
  await resetDb()
  mockTurnstile()
})

const get = (path: string, headers?: Record<string, string>) => new Device().call(path, { headers })

describe('页面', () => {
  it('根路径固定进英文版，不看浏览器语言；中文版仍可直接访问', async () => {
    for (const accept of ['zh-CN,zh;q=0.9,en;q=0.8', 'fr-FR,fr;q=0.9', undefined]) {
      const res = await get('/', accept ? { 'accept-language': accept } : undefined)
      expect([res.status, res.headers.get('location')], String(accept)).toEqual([302, '/en'])
    }
    const zh = await get('/zh', { 'accept-language': 'en-US' })
    expect(zh.status).toBe(200)
    expect(await zh.text()).toContain('<html lang="zh-Hans">')
  })

  it('每个页面都引用了网站图标（否则浏览器标签上是一个灰色的地球）', async () => {
    for (const path of ['/en', '/zh', '/en/occupations', '/en/about', '/admin']) {
      const html = await (await get(path)).text()
      expect(html, path).toContain('<link rel="icon" href="/favicon.svg" type="image/svg+xml"')
      expect(html, path).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png"')
    }
  })

  it('没有语言前缀的未知地址，404 页用英文', async () => {
    const res = await get('/no-such-page', { 'accept-language': 'zh-CN' })
    expect(res.status).toBe(404)
    expect(await res.text()).toContain('<html lang="en">')
  })

  it('浏览页面不下发 Cookie（页面才能被缓存，也不追踪只读的访客）', async () => {
    await postMessage()
    for (const path of ['/zh', '/en', '/zh/o/software-developer', '/zh/occupations', '/zh/occupations/25', '/zh/about', '/zh/new']) {
      const res = await get(path)
      expect(res.status, path).toBe(200)
      expect(res.headers.get('set-cookie'), path).toBeNull()
      expect(res.headers.get('content-security-policy'), path).toContain("default-src 'self'")
    }
  })

  it('没有留言时如实显示空状态，不显示统计', async () => {
    const html = await (await get('/zh')).text()
    expect(html).toContain('还没有人发声')
    expect(html).not.toContain('class="stat-row"')
    const occ = await (await get('/zh/o/software-developer')).text()
    expect(occ).toContain('还没有软件开发工程师发声')
  })

  it('职业页的 HTML 里直接包含职业名、别名和留言（搜索引擎可收录）', async () => {
    await postMessage()
    const zh = await (await get('/zh/o/software-developer')).text()
    expect(zh).toContain('<h1>软件开发工程师</h1>')
    expect(zh).toContain('程序员')
    expect(zh).toContain('效率确实高了')
    expect(zh).toContain('<link rel="alternate" hreflang="en" href="http://localhost/en/o/software-developer"')
    expect(zh).not.toContain('name="robots"')
    const en = await (await get('/en/o/software-developer')).text()
    expect(en).toContain('<h1>software developer</h1>')
    expect(en).toContain('<html lang="en">')
  })

  it('筛选和排序', async () => {
    await postMessage({ sentiment: 'worried', tags: ['job-loss'], content: '第一条：我很担心自己的岗位会被替代掉' })
    await postMessage({ sentiment: 'optimistic', tags: ['productivity'], content: '第二条：我觉得效率提升了是件好事情' })
    const worried = await (await get('/zh?sentiment=worried')).text()
    expect(worried).toContain('第一条')
    expect(worried).not.toContain('第二条')
    const tagged = await (await get('/zh/o/software-developer?tag=productivity')).text()
    expect(tagged).toContain('第二条')
    expect(tagged).not.toContain('第一条')
    // 不认识的参数值被忽略，不报错
    const odd = await get('/zh?sentiment=xxx&tag=yyy&page=-3&sort=zzz')
    expect(odd.status).toBe(200)
    expect(await odd.text()).toContain('第一条')
  })

  it('留言不到 10 条时只显示条数，不显示占比条和筛选项；够了才显示', async () => {
    // 每条换一个 IP，不然会撞上每小时限流
    const post = async (i: number) => {
      const res = await new Device().call('/api/messages', {
        json: { ...VALID_MESSAGE, content: `第 ${i} 条：效率高了，但我也担心自己的岗位` },
        ip: `198.51.100.${i + 1}`,
      })
      expect(res.status).toBe(201)
    }
    for (let i = 0; i < 9; i++) await post(i)
    for (const path of ['/zh', '/zh/o/software-developer']) {
      const few = await (await get(path)).text()
      expect(few, path).toContain('第 8 条')
      expect(few, path).not.toContain('class="sentiment-stats"')
      expect(few, path).not.toContain('class="filters"')
    }
    expect(await (await get('/zh')).text()).toContain('class="stat-row"')
    // 从带参数的链接进来，要能退回全部
    expect(await (await get('/zh?tag=productivity')).text()).toContain('class="filters"')
    await post(9)
    for (const path of ['/zh', '/zh/o/software-developer']) {
      const enough = await (await get(path)).text()
      expect(enough, path).toContain('class="sentiment-stats"')
      expect(enough, path).toContain('class="filters"')
    }
  })

  it('语言标签按正文判断，不按发布时的页面语言', async () => {
    await postMessage({ lang: 'zh', content: 'Students still need a real person to answer their questions.' })
    const en = await (await get('/en')).text()
    expect(en).toContain('Students still need')
    expect(en).not.toContain('>ZH</span>')
    expect(await (await get('/zh')).text()).toContain('>EN</span>')
  })

  it('隐私说明写清楚存了什么，并给出联系邮箱；页脚和表单都链过去', async () => {
    const zh = await (await get('/zh/about')).text()
    expect(zh).toContain('id="privacy"')
    expect(zh).toContain('IP 地址加密后的一串代码')
    expect(zh).toContain('mailto:songlabs-contact@googlegroups.com')
    expect(await (await get('/en/about')).text()).toContain('A scrambled code made from your IP address')
    const occ = await (await get('/zh/o/software-developer')).text()
    expect(occ.match(/href="\/zh\/about#privacy"/g)?.length).toBe(2)
  })

  it('职业目录按分类列出职业', async () => {
    const index = await (await get('/zh/occupations')).text()
    expect(index).toContain('信息和通信技术专业人员')
    const group = await (await get('/zh/occupations/25')).text()
    expect(group).toContain('href="/zh/o/software-developer"')
    expect(group).not.toContain('primary-school-teacher')
  })

  it('不存在的页面返回 404', async () => {
    for (const path of ['/zh/o/no-such-job', '/zh/m/99999', '/zh/m/abc', '/zh/occupations/99', '/zh/whatever', '/fr']) {
      expect((await get(path)).status, path).toBe(404)
    }
  })

  it('"自己填写职业"页把名称带进输入框，并做了转义', async () => {
    const html = await (await get('/zh/new?name=' + encodeURIComponent('宠物"><script>殡葬师'))).text()
    expect(html).toContain('value="宠物&quot;&gt;&lt;script&gt;殡葬师"')
  })

  it('站点地图和 robots.txt', async () => {
    const map = await (await get('/sitemap.xml')).text()
    expect(map).toContain('<loc>http://localhost/zh/o/software-developer</loc>')
    expect(map).toContain('<loc>http://localhost/en/o/primary-school-teacher</loc>')
    const robots = await (await get('/robots.txt')).text()
    expect(robots).toContain('Disallow: /admin')
    expect(robots).toContain('Sitemap: http://localhost/sitemap.xml')
  })
})

describe('正式网址', () => {
  it('从旧地址打开，canonical、sitemap、robots 也都写正式网址', async () => {
    const old = 'https://work-voices.songlabs.workers.dev'
    const home = await (await new Device().call(`${old}/zh`)).text()
    expect(home).toContain('<link rel="canonical" href="https://work-voices.pages.dev/zh"')
    expect(home).not.toContain('workers.dev')
    expect(await (await new Device().call(`${old}/robots.txt`)).text()).toContain('Sitemap: https://work-voices.pages.dev/sitemap.xml')
    expect(await (await new Device().call(`${old}/sitemap.xml`)).text()).not.toContain('workers.dev')
  })
})

describe('只走 HTTPS', () => {
  it('线上域名的 HTTP 请求跳转到 HTTPS，路径和参数保留', async () => {
    const res = await new Device().call('http://voices.example.org/zh/o/software-developer?sort=hot')
    expect(res.status).toBe(301)
    expect(res.headers.get('location')).toBe('https://voices.example.org/zh/o/software-developer?sort=hot')
  })

  it('线上域名的 HTTP 写请求直接拒绝，不处理内容', async () => {
    mockTurnstile()
    const res = await new Device().call('http://voices.example.org/api/reports', { json: { type: 'message', id: 1, turnstile: 'pass' } })
    expect(res.status).toBe(403)
    const login = await new Device().call('http://voices.example.org/admin/login', {
      form: { token: 'test-admin-token' },
      origin: 'http://voices.example.org',
    })
    expect(login.status).toBe(403)
    expect(login.headers.getSetCookie()).toEqual([])
  })

  it('HTTPS 响应带 HSTS；本机开发不跳转也不带', async () => {
    const online = await new Device().call('https://voices.example.org/zh')
    expect(online.status).toBe(200)
    expect(online.headers.get('strict-transport-security')).toBe('max-age=31536000')
    const local = await new Device().call('/zh')
    expect(local.status).toBe(200)
    expect(local.headers.get('strict-transport-security')).toBeNull()
  })
})

describe('举报用的站点密钥', () => {
  it('有举报按钮的页面都把站点密钥放在 body 上，首页不预先加载人机验证脚本', async () => {
    mockTurnstile()
    const id = await postMessage()
    for (const path of ['/zh', '/zh/o/software-developer', `/zh/m/${id}`]) {
      expect(await (await new Device().call(path)).text(), path).toContain('data-sitekey="1x00000000000000000000AA"')
    }
    expect(await (await new Device().call('/zh')).text()).not.toContain('challenges.cloudflare.com/turnstile')
  })
})
