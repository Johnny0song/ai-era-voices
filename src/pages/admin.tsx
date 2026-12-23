// 极简管理页：复核被举报的内容、审核用户填写的职业。只有中文。
// 入口 /admin，用 ADMIN_TOKEN 登录；没有配置 ADMIN_TOKEN、密钥太短、线上用了测试密钥时整个管理页不存在（404）。
// 登录按 IP 限流：密钥再长，也不该让人无限次地试。
import { Hono, type Context } from 'hono'
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie'
import { html } from 'hono/html'
import type { Child, FC } from 'hono/jsx'
import type { AppEnv } from '../env'
import { purgePages } from '../lib/cache'
import { MIN_SECRET_LENGTH } from '../lib/constants'
import { formatDate } from '../lib/i18n'
import {
  adminQueue,
  adminSetCommentStatus,
  adminSetMessageStatus,
  adminSetOccupationStatus,
  type AdminComment,
  type AdminMessage,
  type AdminOccupation,
} from '../lib/queries'
import { ipHash } from '../lib/identity'
import { clearAdminLoginAttempts, takeAdminLoginSlot } from '../lib/ratelimit'
import { isLocalHost } from '../lib/turnstile'
import { parseId } from '../lib/validate'

const COOKIE = 'adm'
const HOURS_12 = 12 * 3600

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function isAdmin(c: Context<AppEnv>): Promise<boolean> {
  return (await getSignedCookie(c, c.env.COOKIE_SECRET, COOKIE)) === '1'
}

/**
 * 管理页开不开。密钥没配或太短不开；线上域名用了 test- 开头的测试密钥也不开
 * （测试密钥写在公开仓库的 vitest.config.ts 里，谁都看得到）。
 */
function adminEnabled(c: Context<AppEnv>): boolean {
  const token = c.env.ADMIN_TOKEN
  if (typeof token !== 'string' || token.length < MIN_SECRET_LENGTH) return false
  return isLocalHost(new URL(c.req.url).hostname) || !token.startsWith('test-')
}

/** 管理页的表单提交必须带本站的 Origin */
function fromThisSite(c: Context<AppEnv>): boolean {
  return c.req.header('origin') === new URL(c.req.url).origin
}

const Shell: FC<{ title: string; children?: Child }> = ({ title, children }) => (
  <html lang="zh-Hans">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <meta name="robots" content="noindex, nofollow" />
      <title>{title}</title>
      <link rel="stylesheet" href="/assets/app.css" />
    </head>
    <body>
      <main class="container container-wide admin">{children}</main>
    </body>
  </html>
)

const Action: FC<{ kind: string; id: number; action: string; label: string }> = ({ kind, id, action, label }) => (
  <form method="post" action="/admin/action" class="inline-form">
    <input type="hidden" name="kind" value={kind} />
    <input type="hidden" name="id" value={id} />
    <input type="hidden" name="action" value={action} />
    <button type="submit" class="btn btn-secondary btn-small">
      {label}
    </button>
  </form>
)

const STATUS_TEXT: Record<string, string> = { visible: '公开', auto_hidden: '举报自动隐藏', hidden: '已隐藏' }

const Queue: FC<{ messages: AdminMessage[]; comments: AdminComment[]; occupations: AdminOccupation[] }> = (p) => (
  <Shell title="管理">
    <header class="page-head">
      <h1>管理</h1>
      <form method="post" action="/admin/logout">
        <button type="submit" class="btn btn-secondary btn-small">
          退出
        </button>
      </form>
    </header>

    <h2>待审核的职业（{p.occupations.length}）</h2>
    {p.occupations.length === 0 ? <p class="muted">没有待审核的职业。</p> : null}
    <ul class="admin-list">
      {p.occupations.map((o) => (
        <li>
          <p>
            <a href={`/zh/o/${o.slug}`}>{o.name}</a>{' '}
            <span class="muted">
              {o.lang} · {o.message_count} 条留言 · {formatDate('zh', o.created_at)}
            </span>
          </p>
          <Action kind="occupation" id={o.id} action="approve" label="通过" />
          <Action kind="occupation" id={o.id} action="hide" label="隐藏（连同留言）" />
        </li>
      ))}
    </ul>

    <h2>被举报或已隐藏的留言（{p.messages.length}）</h2>
    {p.messages.length === 0 ? <p class="muted">没有需要处理的留言。</p> : null}
    <ul class="admin-list">
      {p.messages.map((m) => (
        <li>
          <p class="muted">
            #{m.id} · {m.occ_name} · {STATUS_TEXT[m.status] ?? m.status} · 举报 {m.report_count} 次
            {m.reviewed ? ' · 已复核' : ''} · {formatDate('zh', m.created_at)}
          </p>
          <p class="card-body">{m.content}</p>
          {m.status === 'visible' ? (
            <>
              <Action kind="message" id={m.id} action="hide" label="隐藏" />
              {m.reviewed ? null : <Action kind="message" id={m.id} action="restore" label="保留并标记已复核" />}
            </>
          ) : (
            <Action kind="message" id={m.id} action="restore" label="恢复公开" />
          )}
          {m.status === 'auto_hidden' ? <Action kind="message" id={m.id} action="hide" label="确认隐藏" /> : null}
        </li>
      ))}
    </ul>

    <h2>被举报或已隐藏的评论（{p.comments.length}）</h2>
    {p.comments.length === 0 ? <p class="muted">没有需要处理的评论。</p> : null}
    <ul class="admin-list">
      {p.comments.map((cm) => (
        <li>
          <p class="muted">
            #{cm.id} · 留言 <a href={`/zh/m/${cm.message_id}`}>#{cm.message_id}</a> ·{' '}
            {STATUS_TEXT[cm.status] ?? cm.status} · 举报 {cm.report_count} 次{cm.reviewed ? ' · 已复核' : ''}
          </p>
          <p class="card-body">{cm.content}</p>
          {cm.status === 'visible' ? (
            <>
              <Action kind="comment" id={cm.id} action="hide" label="隐藏" />
              {cm.reviewed ? null : <Action kind="comment" id={cm.id} action="restore" label="保留并标记已复核" />}
            </>
          ) : (
            <Action kind="comment" id={cm.id} action="restore" label="恢复公开" />
          )}
          {cm.status === 'auto_hidden' ? <Action kind="comment" id={cm.id} action="hide" label="确认隐藏" /> : null}
        </li>
      ))}
    </ul>
  </Shell>
)

const Login: FC<{ failed: 'token' | 'limit' | null }> = ({ failed }) => (
  <Shell title="管理登录">
    <h1>管理登录</h1>
    <form method="post" action="/admin/login" class="form">
      <div class="field">
        <label class="field-label" for="token">
          管理密钥
        </label>
        <input id="token" class="input" type="password" name="token" autocomplete="current-password" required />
        {failed ? (
          <p class="field-error" role="alert">
            {failed === 'limit' ? '尝试次数太多，一小时后再试。' : '密钥不对。'}
          </p>
        ) : null}
      </div>
      <button type="submit" class="btn btn-primary">
        登录
      </button>
    </form>
  </Shell>
)

export const admin = new Hono<AppEnv>()

admin.use('*', async (c, next) => {
  if (!adminEnabled(c)) return c.notFound()
  c.header('Cache-Control', 'no-store')
  c.header('X-Robots-Tag', 'noindex, nofollow')
  await next()
})

admin.get('/', async (c) => {
  if (!(await isAdmin(c))) return c.html(html`<!doctype html>${(<Login failed={c.req.query('failed') === '1' ? 'token' : null} />)}`)
  const queue = await adminQueue(c.env.DB)
  return c.html(html`<!doctype html>${(<Queue {...queue} />)}`)
})

admin.post('/login', async (c) => {
  if (!fromThisSite(c)) return c.text('Forbidden', 403)
  const form = await c.req.parseBody()
  const token = typeof form.token === 'string' ? form.token : ''
  // 先占名额再比对：试满的 IP 连比对都轮不到，密钥对了也一样
  const ip = await ipHash(c)
  if (!(await takeAdminLoginSlot(c.env.DB, ip, Math.floor(Date.now() / 1000)))) {
    return c.html(html`<!doctype html>${(<Login failed="limit" />)}`, 429)
  }
  // 比较两边的哈希，避免按字符比较泄露长度和前缀
  if ((await sha256(token)) !== (await sha256(c.env.ADMIN_TOKEN ?? ''))) return c.redirect('/admin?failed=1', 303)
  await clearAdminLoginAttempts(c.env.DB, ip)
  await setSignedCookie(c, COOKIE, '1', c.env.COOKIE_SECRET, {
    path: '/admin',
    httpOnly: true,
    sameSite: 'Strict',
    secure: new URL(c.req.url).protocol === 'https:',
    maxAge: HOURS_12,
  })
  return c.redirect('/admin', 303)
})

admin.post('/logout', async (c) => {
  if (!fromThisSite(c)) return c.text('Forbidden', 403)
  deleteCookie(c, COOKIE, { path: '/admin' })
  return c.redirect('/admin', 303)
})

admin.post('/action', async (c) => {
  if (!fromThisSite(c) || !(await isAdmin(c))) return c.text('Forbidden', 403)
  const form = await c.req.parseBody()
  const id = parseId(form.id)
  const { kind, action } = form
  if (id === null) return c.text('Bad Request', 400)

  if (kind === 'message' && (action === 'hide' || action === 'restore')) {
    const slug = await adminSetMessageStatus(c.env.DB, id, action)
    if (slug) await purgePages(c, ['', `/o/${slug}`, `/m/${id}`])
  } else if (kind === 'comment' && (action === 'hide' || action === 'restore')) {
    const messageId = await adminSetCommentStatus(c.env.DB, id, action)
    if (messageId) await purgePages(c, [`/m/${messageId}`])
  } else if (kind === 'occupation' && (action === 'approve' || action === 'hide')) {
    const slug = await adminSetOccupationStatus(c.env.DB, id, action)
    if (slug) await purgePages(c, ['', `/o/${slug}`])
  } else {
    return c.text('Bad Request', 400)
  }
  return c.redirect('/admin', 303)
})
