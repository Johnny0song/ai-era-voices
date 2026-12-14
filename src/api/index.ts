// JSON 接口：留言、点赞、评论、举报。全部是写操作，都要过同源检查、人机验证（留言、评论、举报）和限流。
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AppEnv } from '../env'
import { purgePages } from '../lib/cache'
import type { Lang } from '../lib/constants'
import { t } from '../lib/i18n'
import { ensureVoter, ipHash, requestCountry } from '../lib/identity'
import {
  activeTags,
  createComment,
  createMessage,
  findOrCreateCustomOccupation,
  getMessage,
  getOccupation,
  report,
  setLike,
} from '../lib/queries'
import { overLimit } from '../lib/ratelimit'
import { verifyTurnstile } from '../lib/turnstile'
import { parseCommentInput, parseId, parseLang, parseMessageInput, type ErrorCode } from '../lib/validate'

const STATUS: Partial<Record<ErrorCode, 400 | 403 | 404 | 429 | 503>> = {
  not_found: 404,
  forbidden: 403,
  turnstile: 403,
  turnstile_config: 503,
  server_config: 503,
  rate_limit: 429,
  like_limit: 429,
}

function fail(c: Context<AppEnv>, error: ErrorCode, lang: Lang) {
  return c.json({ ok: false, error, message: t(lang, `err.${error}`) }, STATUS[error] ?? 400)
}

/**
 * 跨站请求防护：浏览器发来的写请求必须来自本站。
 * 另外只接受 application/json（跨站表单发不出这种类型），所以即使 Origin 缺失也无法被第三方页面利用。
 */
export function sameOrigin(c: Context<AppEnv>): boolean {
  const site = c.req.header('sec-fetch-site')
  if (site && site !== 'same-origin' && site !== 'none') return false
  const origin = c.req.header('origin')
  if (origin && origin !== new URL(c.req.url).origin) return false
  return true
}

async function readJson(c: Context<AppEnv>): Promise<Record<string, unknown> | null> {
  if (!(c.req.header('content-type') ?? '').toLowerCase().startsWith('application/json')) return null
  try {
    const body: unknown = await c.req.json()
    return typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null
  } catch {
    return null
  }
}

const nowSeconds = () => Math.floor(Date.now() / 1000)

async function turnstileError(c: Context<AppEnv>, token: unknown): Promise<ErrorCode | null> {
  const r = await verifyTurnstile(c, token)
  if (r === 'ok') return null
  return r === 'misconfigured' ? 'turnstile_config' : 'turnstile'
}

/**
 * 防呆：签名 Cookie、IP 哈希、人机验证都依赖密钥。线上漏配任何一个，
 * 就可能把 IP 存成不加盐的哈希或让设备标识可以伪造，所以缺了就拒绝所有写操作，而不是带病运行。
 */
const MIN_SECRET_LENGTH = 16
function secretsReady(env: AppEnv['Bindings']): boolean {
  return [env.COOKIE_SECRET, env.IP_SALT, env.TURNSTILE_SECRET_KEY].every(
    (v) => typeof v === 'string' && v.length >= MIN_SECRET_LENGTH,
  )
}

export const api = new Hono<AppEnv>()

api.use('*', bodyLimit({ maxSize: 16 * 1024 }))
api.use('*', async (c, next) => {
  if (!sameOrigin(c)) return fail(c, 'forbidden', 'en')
  c.header('Cache-Control', 'no-store')
  if (!secretsReady(c.env)) return fail(c, 'server_config', 'en')
  await next()
})

// 发布留言
api.post('/messages', async (c) => {
  const body = await readJson(c)
  const lang = parseLang(body?.lang)
  if (!body) return fail(c, 'bad_request', lang)
  // 表单默认选"自动识别"：用 Cloudflare 给出的访问者所在国家，取不到就不显示
  if (body.country === 'auto') body.country = requestCountry(c)
  const parsed = parseMessageInput(body)
  if (!parsed.ok) return fail(c, parsed.error, lang)
  const input = parsed.value

  const tags = await activeTags(c.env.DB)
  const tagIds = input.tags.map((slug) => tags.get(slug))
  if (tagIds.some((id) => id === undefined)) return fail(c, 'tags', lang)

  const tsError = await turnstileError(c, body.turnstile)
  if (tsError) return fail(c, tsError, lang)

  const voter = await ensureVoter(c)
  const ip = await ipHash(c)
  const now = nowSeconds()
  if (await overLimit(c.env.DB, 'messages', voter, ip, now)) return fail(c, 'rate_limit', lang)

  let occupationId: number
  let occSlug: string
  if (input.occupation) {
    const occ = await getOccupation(c.env.DB, input.occupation, lang)
    if (!occ) return fail(c, 'occupation', lang)
    occupationId = occ.id
    occSlug = occ.slug
  } else {
    const occ = await findOrCreateCustomOccupation(c.env.DB, input.customOccupation!, lang, now)
    if (!occ.ok) return fail(c, 'occupation_name', lang)
    occupationId = occ.id
    occSlug = occ.slug
  }

  const id = await createMessage(c.env.DB, {
    occupationId,
    lang,
    country: input.country,
    sentiment: input.sentiment,
    content: input.content,
    tagIds: tagIds as number[],
    voter,
    ip,
    now,
  })
  // 前面的限流检查是先查后写，并发请求会一起通过；这里是写入语句自己拦下来的
  if (id === null) return fail(c, 'rate_limit', lang)
  await purgePages(c, ['', `/o/${occSlug}`])
  return c.json({ ok: true, id, url: `/${lang}/m/${id}` }, 201)
})

// 点赞 / 取消点赞
api.post('/messages/:id/like', async (c) => {
  const body = await readJson(c)
  const lang = parseLang(body?.lang)
  const id = parseId(c.req.param('id'))
  if (!body || id === null || typeof body.on !== 'boolean') return fail(c, 'bad_request', lang)

  const voter = await ensureVoter(c)
  const ip = await ipHash(c)
  const now = nowSeconds()
  if (body.on && (await overLimit(c.env.DB, 'likes', voter, ip, now))) return fail(c, 'rate_limit', lang)

  const res = await setLike(c.env.DB, id, voter, ip, body.on, now)
  if (!res.ok) return fail(c, res.error, lang)
  return c.json({ ok: true, liked: res.liked, like_count: res.likeCount })
})

// 发表评论
api.post('/messages/:id/comments', async (c) => {
  const body = await readJson(c)
  const lang = parseLang(body?.lang)
  const id = parseId(c.req.param('id'))
  if (!body || id === null) return fail(c, 'bad_request', lang)
  const parsed = parseCommentInput(body)
  if (!parsed.ok) return fail(c, parsed.error, lang)

  const tsError = await turnstileError(c, body.turnstile)
  if (tsError) return fail(c, tsError, lang)

  const message = await getMessage(c.env.DB, id, lang)
  if (!message) return fail(c, 'not_found', lang)

  const voter = await ensureVoter(c)
  const ip = await ipHash(c)
  const now = nowSeconds()
  if (await overLimit(c.env.DB, 'comments', voter, ip, now)) return fail(c, 'rate_limit', lang)

  const commentId = await createComment(c.env.DB, { messageId: id, lang, content: parsed.value.content, voter, ip, now })
  if (commentId === null) return fail(c, 'rate_limit', lang)
  await purgePages(c, [`/m/${id}`])
  return c.json({ ok: true, id: commentId }, 201)
})

// 举报留言或评论
api.post('/reports', async (c) => {
  const body = await readJson(c)
  const lang = parseLang(body?.lang)
  const id = parseId(body?.id)
  const type = body?.type
  if (!body || id === null || (type !== 'message' && type !== 'comment')) return fail(c, 'bad_request', lang)

  // 举报攒够数量会自动隐藏内容，所以和留言、评论一样要过人机验证，脚本不能直接批量举报
  const tsError = await turnstileError(c, body.turnstile)
  if (tsError) return fail(c, tsError, lang)

  const voter = await ensureVoter(c)
  const ip = await ipHash(c)
  const now = nowSeconds()
  if (await overLimit(c.env.DB, 'reports', voter, ip, now)) return fail(c, 'rate_limit', lang)

  const res = await report(c.env.DB, type, id, voter, ip, now)
  if (!res.ok) return fail(c, 'not_found', lang)
  if (res.hidden) await purgePages(c, ['', `/m/${res.messageId}`, ...(res.occSlug ? [`/o/${res.occSlug}`] : [])])
  // 不告诉举报者内容是否已被隐藏，避免被用来试探阈值
  return c.json({ ok: true })
})

api.all('*', (c) => fail(c, 'not_found', 'en'))
