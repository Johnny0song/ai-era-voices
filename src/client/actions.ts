// 点赞和举报。页面是缓存的、不含个人状态，所以"我赞过哪些"记在浏览器本地；
// 是否重复点赞以服务端为准（数据库唯一约束）。
import { lang, postJson, t, toast, type ApiResult } from './shared'

const STORE_KEY = 'liked'

function readLiked(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? '[]') as unknown
    return new Set(Array.isArray(raw) ? raw.map(String) : [])
  } catch {
    return new Set()
  }
}

function writeLiked(set: Set<string>): void {
  try {
    // 只留最近的 2000 个，避免无限增长
    localStorage.setItem(STORE_KEY, JSON.stringify([...set].slice(-2000)))
  } catch {
    // 无痕模式等情况下写不进去，不影响点赞本身
  }
}

function setLikeState(button: HTMLButtonElement, liked: boolean, count?: number): void {
  button.setAttribute('aria-pressed', String(liked))
  const out = button.querySelector<HTMLElement>('[data-count]')
  if (out && count !== undefined) out.textContent = String(count)
}

function initLikes(): void {
  const liked = readLiked()
  document.querySelectorAll<HTMLButtonElement>('button[data-like]').forEach((button) => {
    const id = button.dataset.like ?? ''
    if (liked.has(id)) setLikeState(button, true)
    button.addEventListener('click', async () => {
      if (button.disabled) return
      const on = button.getAttribute('aria-pressed') !== 'true'
      const before = Number(button.querySelector('[data-count]')?.textContent ?? 0)
      button.disabled = true
      setLikeState(button, on, Math.max(before + (on ? 1 : -1), 0))
      const res = await postJson(`/api/messages/${id}/like`, { on })
      button.disabled = false
      if (res.ok) {
        setLikeState(button, on, Number(res.like_count))
        const set = readLiked()
        if (on) set.add(id)
        else set.delete(id)
        writeLiked(set)
      } else {
        setLikeState(button, !on, before)
        toast(res.message ?? t('err.network'))
      }
    })
  })
}

const TURNSTILE_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js'

/** 人机验证脚本只在有表单的页面预先加载；其他页面等到有人点举报时才加载。最多等 10 秒。 */
async function loadTurnstile(): Promise<boolean> {
  if (!window.turnstile && !document.querySelector(`script[src^="${TURNSTILE_URL}"]`)) {
    const script = document.createElement('script')
    script.src = `${TURNSTILE_URL}?render=explicit`
    script.async = true
    document.head.append(script)
  }
  for (let i = 0; i < 100 && !window.turnstile; i++) await new Promise((r) => window.setTimeout(r, 100))
  return Boolean(window.turnstile)
}

/** 在 anchor 下面放一个人机验证，通过后返回令牌；加载失败、验证失败或一分钟没完成返回 null */
async function humanCheck(anchor: HTMLElement): Promise<string | null> {
  const sitekey = document.body.dataset.sitekey
  if (!sitekey || !(await loadTurnstile())) return null
  const api = window.turnstile
  if (!api) return null

  const box = document.createElement('div')
  box.className = 'report-check'
  anchor.after(box)
  return new Promise((resolve) => {
    let widget = ''
    const timer = window.setTimeout(() => finish(null), 60_000)
    function finish(token: string | null): void {
      window.clearTimeout(timer)
      try {
        if (widget) api!.remove(widget)
      } catch {
        // 组件已经不在了，不用处理
      }
      box.remove()
      resolve(token)
    }
    try {
      widget = api.render(box, {
        sitekey,
        language: lang === 'zh' ? 'zh-cn' : 'en',
        theme: 'auto',
        callback: (token: string) => finish(token),
        'error-callback': () => finish(null),
      })
    } catch {
      finish(null)
    }
  })
}

function initReports(): void {
  document.querySelectorAll<HTMLButtonElement>('button[data-report]').forEach((button) => {
    button.addEventListener('click', async () => {
      if (!window.confirm(t('card.reportConfirm'))) return
      button.disabled = true
      // 举报攒够数量会自动隐藏内容，所以要先过人机验证
      const token = await humanCheck(button.closest<HTMLElement>('.card-actions') ?? button)
      const res: ApiResult = token
        ? await postJson('/api/reports', { type: button.dataset.report, id: Number(button.dataset.id), turnstile: token })
        : { ok: false, message: t('err.turnstile') }
      if (res.ok) button.textContent = t('card.reported')
      else {
        button.disabled = false
        toast(res.message ?? t('err.network'))
      }
    })
  })
}

export function initActions(): void {
  initLikes()
  initReports()
}
