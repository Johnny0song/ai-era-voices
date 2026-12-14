import type { Context } from 'hono'
import type { AppEnv } from '../env'
import { LANGS } from './constants'

function enabled(c: Context<AppEnv>): boolean {
  return c.env.EDGE_CACHE === 'on' && typeof caches !== 'undefined'
}

/**
 * 页面走边缘缓存。能缓存的前提：页面里没有因人而异的内容，响应不带 Set-Cookie。
 * 缓存不可用（例如部分环境下 Cache API 不生效）时退化为每次渲染，不影响正确性。
 * 注意：从缓存取回的响应头不可修改，安全相关的响应头要在渲染时就带上。
 */
export async function edgeCached(
  c: Context<AppEnv>,
  ttl: number,
  /** 规范化后的路径和查询串（不含多余参数），用作缓存键，避免随意加参数撑爆缓存 */
  canonicalPath: string,
  render: () => Promise<Response>,
): Promise<Response> {
  if (!enabled(c) || c.req.method !== 'GET') return render()
  const cache = caches.default
  const key = new Request(new URL(c.req.url).origin + canonicalPath, { method: 'GET' })
  try {
    const hit = await cache.match(key)
    if (hit) return hit
  } catch {
    return render()
  }
  const res = await render()
  if (res.status === 200 && !res.headers.has('Set-Cookie')) {
    // 浏览器每次都回源校验，边缘节点缓存 ttl 秒
    res.headers.set('Cache-Control', `public, max-age=0, s-maxage=${ttl}`)
    c.executionCtx.waitUntil(cache.put(key, res.clone()).catch(() => undefined))
  }
  return res
}

/**
 * 写入后清掉相关页面在当前节点的缓存，让作者马上看到自己的内容。
 * paths 形如 /o/nurse（首页传空串），自动补语言前缀。调用方要 await，保证响应返回前已经清完。
 */
export async function purgePages(c: Context<AppEnv>, paths: string[]): Promise<void> {
  if (!enabled(c)) return
  const origin = new URL(c.req.url).origin
  const cache = caches.default
  const jobs: Promise<unknown>[] = []
  for (const lang of LANGS) {
    for (const p of paths) jobs.push(cache.delete(new Request(`${origin}/${lang}${p}`)).catch(() => undefined))
  }
  await Promise.all(jobs)
}
