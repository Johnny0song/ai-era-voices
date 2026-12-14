import type { Context } from 'hono'
import type { AppEnv } from '../env'

export type TurnstileResult = 'ok' | 'missing' | 'failed' | 'misconfigured'

export function isLocalHost(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.test')
  )
}

/** Cloudflare 官方测试密钥都以 1x/2x/3x 加一串 0 开头 */
export function isTestKey(key: string | undefined): boolean {
  return /^[123]x0{8,}/.test(key ?? '')
}

/**
 * 校验人机验证。
 * 防呆：线上域名如果还在用测试密钥（等于没有验证），直接拒绝写入，而不是悄悄放行。
 */
export async function verifyTurnstile(c: Context<AppEnv>, token: unknown): Promise<TurnstileResult> {
  const hostname = new URL(c.req.url).hostname
  if (!isLocalHost(hostname) && (isTestKey(c.env.TURNSTILE_SITE_KEY) || isTestKey(c.env.TURNSTILE_SECRET_KEY))) {
    return 'misconfigured'
  }
  if (typeof token !== 'string' || token.length === 0 || token.length > 2048) return 'missing'

  const body = new URLSearchParams({ secret: c.env.TURNSTILE_SECRET_KEY, response: token })
  const ip = c.req.header('cf-connecting-ip')
  if (ip) body.set('remoteip', ip)
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body })
    const data = (await res.json()) as { success?: boolean }
    return data.success === true ? 'ok' : 'failed'
  } catch {
    return 'failed'
  }
}
