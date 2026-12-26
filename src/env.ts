export type Env = {
  DB: D1Database
  ASSETS: Fetcher
  TURNSTILE_SITE_KEY: string
  TURNSTILE_SECRET_KEY: string
  COOKIE_SECRET: string
  IP_SALT: string
  /** 不设置则管理页关闭 */
  ADMIN_TOKEN?: string
  /** "on" 时页面走边缘缓存；测试里关掉 */
  EDGE_CACHE?: string
  /** 正式网址。写进 canonical、sitemap、robots.txt，从哪个域名打开都一样；不设置时用当前域名 */
  SITE_ORIGIN?: string
}

export type AppEnv = { Bindings: Env }
