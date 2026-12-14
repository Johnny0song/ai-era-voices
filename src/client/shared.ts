// 浏览器脚本共用：文案、请求、提示。不引入任何框架。

export const lang = document.body.dataset.lang ?? 'en'

/** Cloudflare Turnstile 脚本挂在 window 上的接口，只声明用到的部分 */
export type TurnstileApi = {
  reset: (widget?: string | HTMLElement) => void
  render: (container: HTMLElement, options: Record<string, unknown>) => string
  remove: (widget: string) => void
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

const strings: Record<string, string> = (() => {
  try {
    return JSON.parse(document.getElementById('i18n')?.textContent ?? '{}') as Record<string, string>
  } catch {
    return {}
  }
})()

export function t(key: string, vars?: Record<string, string | number>): string {
  let s = strings[key] ?? key
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v))
  return s
}

export type ApiResult = { ok: boolean; error?: string; message?: string; [key: string]: unknown }

export async function postJson(url: string, body: Record<string, unknown>): Promise<ApiResult> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ ...body, lang }),
    })
    const data = (await res.json().catch(() => null)) as ApiResult | null
    return data ?? { ok: false, error: 'network', message: t('err.network') }
  } catch {
    return { ok: false, error: 'network', message: t('err.network') }
  }
}

let toastTimer = 0

/** 页面底部的一行提示，读屏会播报 */
export function toast(message: string): void {
  let el = document.querySelector<HTMLElement>('.toast')
  if (!el) {
    el = document.createElement('div')
    el.className = 'toast'
    el.setAttribute('role', 'status')
    document.body.append(el)
  }
  el.textContent = message
  el.hidden = false
  window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => {
    if (el) el.hidden = true
  }, 4000)
}
