// 把 work-voices.pages.dev 的请求原样转给 Worker（../../wrangler.jsonc 的 work-voices）。页面、接口、数据都在那边，这里不做别的。
// 请求对象整个传过去：域名、Cookie、访问者 IP（cf-connecting-ip）都不变，所以同源检查、限流、人机验证照常。
const HOST = 'work-voices.pages.dev'

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
    // Pages 给每次发布都留一个 <哈希>.work-voices.pages.dev。不让它们成为另一个入口：读的转到正式网址，写的拒绝
    if (url.hostname !== HOST && !local) {
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Forbidden', { status: 403 })
      return Response.redirect(`https://${HOST}${url.pathname}${url.search}`, 301)
    }
    return env.VOICES.fetch(request)
  },
}
