// pages/public/_worker.js：pages.dev 入口的转发
import { describe, expect, it } from 'vitest'
// @ts-expect-error 这个文件由 Pages 直接运行，是普通 JS，没有类型
import proxy from '../../pages/public/_worker.js'

const run = async (url: string, init?: RequestInit) => {
  const seen: Request[] = []
  const VOICES = { fetch: async (r: Request) => (seen.push(r), new Response('ok')) }
  const res: Response = await proxy.fetch(new Request(url, init), { VOICES })
  return { res, seen }
}

describe('pages.dev 入口', () => {
  it('正式网址的请求原样转给 Worker', async () => {
    const { res, seen } = await run('https://work-voices.pages.dev/api/likes?x=1', { method: 'POST', body: '{}', headers: { cookie: 'a=b' } })
    expect(res.status).toBe(200)
    expect(seen[0]!.url).toBe('https://work-voices.pages.dev/api/likes?x=1')
    expect(seen[0]!.method).toBe('POST')
    expect(seen[0]!.headers.get('cookie')).toBe('a=b')
  })

  it('历史部署的网址不转发：读的跳到正式网址，写的拒绝', async () => {
    const get = await run('https://abc123.work-voices.pages.dev/zh?sort=hot')
    expect(get.res.status).toBe(301)
    expect(get.res.headers.get('location')).toBe('https://work-voices.pages.dev/zh?sort=hot')
    const post = await run('https://abc123.work-voices.pages.dev/admin/login', { method: 'POST', body: 'x' })
    expect(post.res.status).toBe(403)
    expect([...get.seen, ...post.seen]).toEqual([])
  })
})
