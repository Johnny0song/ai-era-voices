// 路由入口。页面是服务端渲染的 HTML（搜索引擎可收录），写操作走 /api 下的 JSON 接口。
import { Hono, type Context } from 'hono'
import { html } from 'hono/html'
import type { Child } from 'hono/jsx'
import { api } from './api'
import groups from './data/isco-groups.json'
import type { AppEnv } from './env'
import { edgeCached } from './lib/cache'
import {
  DEFAULT_LANG,
  FEATURED_SLUGS,
  LANGS,
  LIMITS,
  PAGE_CACHE_SECONDS,
  SENTIMENTS,
  type Lang,
  type Sentiment,
} from './lib/constants'
import { isLang } from './lib/i18n'
import {
  activeTags,
  getMessage,
  getOccupation,
  globalStats,
  groupCounts,
  listComments,
  listMessages,
  listOccupationSlugs,
  listOccupationsByGroup,
  occupationNames,
  occupationStats,
} from './lib/queries'
import { isLocalHost } from './lib/turnstile'
import { charLength, cleanText, parseId } from './lib/validate'
import { admin } from './pages/admin'
import { feedUrl, type FeedQuery } from './pages/components'
import {
  AboutPage,
  DirectoryGroupPage,
  DirectoryPage,
  HomePage,
  MessagePage,
  NewOccupationPage,
  NotFoundPage,
  OccupationPage,
} from './pages/pages'

const HOUR = 3600
const DAY = 86400

// 人机验证脚本和它的 iframe 来自 challenges.cloudflare.com，其余一律只允许本站资源
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://challenges.cloudflare.com",
  'frame-src https://challenges.cloudflare.com',
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
].join('; ')

const app = new Hono<AppEnv>({ strict: false })

// 线上只走 HTTPS：明文请求会把 Cookie 和管理密钥暴露在网络上。本机开发不受影响。
app.use('*', async (c, next) => {
  const url = new URL(c.req.url)
  if (url.protocol === 'http:' && !isLocalHost(url.hostname)) {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return c.text('HTTPS required', 403)
    url.protocol = 'https:'
    return c.redirect(url.toString(), 301)
  }
  if (url.protocol === 'https:') c.header('Strict-Transport-Security', 'max-age=31536000')
  await next()
})

// 响应头在生成响应之前设置，这样进了边缘缓存的页面也带着它们
app.use('*', async (c, next) => {
  c.header('Content-Security-Policy', CSP)
  c.header('X-Content-Type-Options', 'nosniff')
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin')
  c.header('X-Frame-Options', 'DENY')
  await next()
})

function page(c: Context<AppEnv>, node: Child, status: 200 | 404 = 200) {
  return c.html(html`<!doctype html>${node}`, status)
}

function langOf(c: Context<AppEnv>): Lang {
  return c.req.param('lang') as Lang
}

/** 写进网页给搜索引擎看的网址前缀。只用于显示，同源检查、Cookie、缓存仍按请求的域名来 */
function origin(c: Context<AppEnv>): string {
  const url = new URL(c.req.url)
  return isLocalHost(url.hostname) ? url.origin : c.env.SITE_ORIGIN || url.origin
}

function notFound(c: Context<AppEnv>, lang: Lang) {
  return page(c, <NotFoundPage lang={lang} origin={origin(c)} />, 404)
}

/** 解析列表的排序、筛选、翻页参数；不认识的值一律忽略 */
function parseFeedQuery(c: Context<AppEnv>, tags: Map<string, number>): FeedQuery {
  const sentiment = c.req.query('sentiment')
  const tag = c.req.query('tag')
  const page = Number(c.req.query('page'))
  return {
    sort: c.req.query('sort') === 'hot' ? 'hot' : 'new',
    sentiment: (SENTIMENTS as readonly string[]).includes(sentiment ?? '') ? (sentiment as Sentiment) : undefined,
    tag: tag && tags.has(tag) ? tag : undefined,
    page: Number.isInteger(page) && page >= 1 && page <= LIMITS.maxPage ? page : 1,
  }
}

/** 缓存键：只包含认识的参数 */
const cacheKey = (base: string, q: FeedQuery) => feedUrl(base, q, { page: q.page }).replace(/#.*$/, '')

// ---------- 根路径：按浏览器语言跳转 ----------

// 根地址固定进默认语言（英文），不按浏览器语言跳转
app.get('/', (c) => {
  c.header('Cache-Control', 'no-store')
  return c.redirect(`/${DEFAULT_LANG}`, 302)
})

app.route('/api', api)
app.route('/admin', admin)

app.get('/robots.txt', (c) =>
  c.text(`User-agent: *\nDisallow: /admin\nDisallow: /api/\n\nSitemap: ${origin(c)}/sitemap.xml\n`),
)

app.get('/sitemap.xml', (c) =>
  edgeCached(c, DAY, '/sitemap.xml', async () => {
    const slugs = await listOccupationSlugs(c.env.DB)
    const base = origin(c)
    const paths = ['', '/occupations', '/about', ...groups.sub.map((g) => `/occupations/${g.code}`), ...slugs.map((s) => `/o/${s}`)]
    const urls = LANGS.flatMap((lang) => paths.map((p) => `<url><loc>${base}/${lang}${p}</loc></url>`))
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`
    return c.body(xml, 200, { 'Content-Type': 'application/xml; charset=utf-8' })
  }),
)

// ---------- 带语言前缀的页面 ----------

const L = '/:lang{zh|en}'

app.get(L, async (c) => {
  const lang = langOf(c)
  const tags = await activeTags(c.env.DB)
  const q = parseFeedQuery(c, tags)
  const base = `/${lang}`
  return edgeCached(c, PAGE_CACHE_SECONDS, cacheKey(base, q), async () => {
    const [stats, featured, feed] = await Promise.all([
      globalStats(c.env.DB),
      occupationNames(c.env.DB, [...FEATURED_SLUGS], lang),
      listMessages(c.env.DB, { lang, sort: q.sort, sentiment: q.sentiment, tagId: q.tag ? tags.get(q.tag) : undefined, page: q.page }),
    ])
    return page(
      c,
      <HomePage
        lang={lang}
        origin={origin(c)}
        stats={stats}
        featured={featured}
        feed={{ q, tags: [...tags.keys()], ...feed }}
        siteKey={c.env.TURNSTILE_SITE_KEY}
      />,
    )
  })
})

app.get(`${L}/occupations`, (c) => {
  const lang = langOf(c)
  return edgeCached(c, HOUR, `/${lang}/occupations`, async () => {
    const counts = await groupCounts(c.env.DB)
    return page(c, <DirectoryPage lang={lang} origin={origin(c)} counts={counts} />)
  })
})

app.get(`${L}/occupations/:code`, (c) => {
  const lang = langOf(c)
  const code = c.req.param('code')
  const group = groups.sub.find((g) => g.code === code)
  if (!group) return notFound(c, lang)
  return edgeCached(c, HOUR, `/${lang}/occupations/${code}`, async () => {
    const items = await listOccupationsByGroup(c.env.DB, code, lang)
    return page(c, <DirectoryGroupPage lang={lang} origin={origin(c)} code={code} name={group[lang]} items={items} />)
  })
})

app.get(`${L}/o/:slug`, async (c) => {
  const lang = langOf(c)
  const slug = c.req.param('slug')
  if (!/^[a-z0-9-]{1,120}$/.test(slug)) return notFound(c, lang)
  const tags = await activeTags(c.env.DB)
  const q = parseFeedQuery(c, tags)
  const base = `/${lang}/o/${slug}`
  return edgeCached(c, PAGE_CACHE_SECONDS, cacheKey(base, q), async () => {
    const occ = await getOccupation(c.env.DB, slug, lang)
    if (!occ) return notFound(c, lang)
    const [stats, feed] = await Promise.all([
      occupationStats(c.env.DB, occ.id),
      listMessages(c.env.DB, {
        lang,
        occupationId: occ.id,
        sort: q.sort,
        sentiment: q.sentiment,
        tagId: q.tag ? tags.get(q.tag) : undefined,
        page: q.page,
      }),
    ])
    return page(
      c,
      <OccupationPage
        lang={lang}
        origin={origin(c)}
        occ={occ}
        stats={stats}
        feed={{ q, tags: [...tags.keys()], ...feed }}
        siteKey={c.env.TURNSTILE_SITE_KEY}
      />,
    )
  })
})

app.get(`${L}/m/:id`, (c) => {
  const lang = langOf(c)
  const id = parseId(c.req.param('id'))
  if (id === null) return notFound(c, lang)
  return edgeCached(c, PAGE_CACHE_SECONDS, `/${lang}/m/${id}`, async () => {
    const m = await getMessage(c.env.DB, id, lang)
    if (!m) return notFound(c, lang)
    const comments = await listComments(c.env.DB, id)
    return page(c, <MessagePage lang={lang} origin={origin(c)} m={m} comments={comments} siteKey={c.env.TURNSTILE_SITE_KEY} />)
  })
})

// 自己填写职业：职业名来自查询参数，不缓存
app.get(`${L}/new`, async (c) => {
  const lang = langOf(c)
  const tags = await activeTags(c.env.DB)
  const raw = cleanText(c.req.query('name') ?? '').replace(/\s+/g, ' ')
  const name = charLength(raw) <= LIMITS.occupationNameMax ? raw : ''
  c.header('Cache-Control', 'no-store')
  return page(
    c,
    <NewOccupationPage lang={lang} origin={origin(c)} name={name} tags={[...tags.keys()]} siteKey={c.env.TURNSTILE_SITE_KEY} />,
  )
})

app.get(`${L}/about`, (c) => {
  const lang = langOf(c)
  return edgeCached(c, HOUR, `/${lang}/about`, async () => page(c, <AboutPage lang={lang} origin={origin(c)} />))
})

// ---------- 兜底 ----------

app.notFound((c) => {
  const first = new URL(c.req.url).pathname.split('/')[1]
  const lang = isLang(first) ? first : DEFAULT_LANG
  return notFound(c, lang)
})

app.onError((err, c) => {
  // 只记录错误本身，不记录请求内容和 IP
  console.error('请求处理出错：', err instanceof Error ? err.message : String(err))
  return c.text('Internal Server Error', 500)
})

export default app
