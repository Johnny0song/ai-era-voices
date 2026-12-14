import type { Context } from 'hono'
import { getSignedCookie, setSignedCookie } from 'hono/cookie'
import type { AppEnv } from '../env'
import { networkKey } from './network'

const VOTER_COOKIE = 'vid'
const YEAR = 60 * 60 * 24 * 365

/** 已有的匿名设备标识；没有或签名不对时返回 null。GET 请求只读不写，保证页面可缓存。 */
export async function getVoter(c: Context<AppEnv>): Promise<string | null> {
  const v = await getSignedCookie(c, c.env.COOKIE_SECRET, VOTER_COOKIE)
  return typeof v === 'string' && v.length > 0 ? v : null
}

/** 取匿名设备标识，没有就新发一个（签名、HttpOnly）。只在写操作里调用。 */
export async function ensureVoter(c: Context<AppEnv>): Promise<string> {
  const existing = await getVoter(c)
  if (existing) return existing
  const id = crypto.randomUUID()
  await setSignedCookie(c, VOTER_COOKIE, id, c.env.COOKIE_SECRET, {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    secure: new URL(c.req.url).protocol === 'https:',
    maxAge: YEAR,
  })
  return id
}

/** IP（IPv6 为 /64 网段）的加盐哈希。原始 IP 不落库、不打日志。 */
export async function ipHash(c: Context<AppEnv>): Promise<string> {
  const ip = networkKey(c.req.header('cf-connecting-ip') ?? 'unknown')
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(c.env.IP_SALT),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(ip))
  return [...new Uint8Array(sig).slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** 访问者所在国家（Cloudflare 提供），两位代码；取不到返回 null */
export function requestCountry(c: Context<AppEnv>): string | null {
  const cf = (c.req.raw as Request & { cf?: { country?: string } }).cf
  const code = cf?.country ?? c.req.header('cf-ipcountry')
  return code && /^[A-Z]{2}$/.test(code) && code !== 'XX' && code !== 'T1' ? code : null
}
