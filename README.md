# AI 时代的职业心声（Work Voices in the AI Era）

让任何职业的人搜到自己的职业，匿名写下对 AI 时代的真实感受；别人可以赞同、评论。留言按职业、国家/地区、整体感受和主题标签统计。目的是搜集真实感受，推动 AI 往好的方向发展。

三条原则：不造假内容、不存可识别个人的信息、标签体系固定。细则见 [AGENTS.md](AGENTS.md)，界面规范见 [DESIGN.md](DESIGN.md)。

## 技术组成

| 部分 | 用的什么 |
|---|---|
| 托管 | Cloudflare Workers 免费版，静态文件放在 `public/` |
| 数据库 | Cloudflare D1（SQLite） |
| 后端和页面 | Hono，`hono/jsx` 服务端输出 HTML（搜索引擎可以直接收录职业页和留言页） |
| 浏览器脚本 | 原生 TypeScript，Vite 打包，不用前端框架 |
| 人机验证 | Cloudflare Turnstile（发留言、评论和举报时校验） |
| 测试 | Vitest，接口测试跑在本地的 Workers 运行环境和 D1 上 |

## 本地运行

需要 Node.js 22.19 以上（wrangler 4 的要求）和 pnpm 10。

```bash
pnpm install
```

```bash
cp .dev.vars.example .dev.vars
```

在 `.dev.vars` 里给 `COOKIE_SECRET`、`IP_SALT`、`ADMIN_TOKEN` 各填一个随机字符串（至少 16 位，例如 `openssl rand -hex 32` 的输出），然后：

```bash
pnpm setup:local
```

```bash
pnpm dev
```

打开 <http://localhost:8787>。本地用的是 Turnstile 官方测试密钥，人机验证永远通过：`wrangler.jsonc` 里写的是线上站点密钥（只对线上域名有效），`.dev.vars` 里的 `TURNSTILE_SITE_KEY` 和 `TURNSTILE_SECRET_KEY` 在本地把它换成测试密钥，这两行不要删。管理页在 `/admin`，密钥是 `.dev.vars` 里的 `ADMIN_TOKEN`。

## 常用命令

| 命令 | 作用 |
|---|---|
| `pnpm setup:local` | 首次使用：生成职业数据、样式变量、浏览器脚本，建本地数据库并导入职业 |
| `pnpm dev` | 本地运行 |
| `pnpm test` | 接口测试、设计规范检查、文案检查、搜索检查 |
| `pnpm typecheck` | 类型检查 |
| `pnpm design` | 从 `DESIGN.md` 文件头生成 `src/styles/tokens.gen.css` |
| `pnpm occupations` | 从 `data/` 生成入库 SQL（`data/generated/seed.sql`）和搜索索引（`public/data/`） |
| `pnpm tsx scripts/fetch-esco.ts names` | 重新从 ESCO 官方接口拉职业名称 |
| `pnpm tsx scripts/fetch-esco.ts aliases` | 续传 ESCO 的英文别名（可中断后重跑） |

## 目录

```
migrations/      数据库结构，只增不改
data/            职业原始数据、中文译名、手工补充清单；generated/ 是生成物
scripts/         拉取 ESCO、生成入库 SQL 和搜索索引、生成样式变量
src/index.tsx    路由入口
src/pages/       服务端渲染的页面和管理页
src/api/         留言、点赞、评论、举报接口
src/lib/         查询、匿名标识、限流、校验、缓存、文案
src/client/      浏览器脚本：搜索、表单、点赞、举报
src/locales/     中英文文案
test/api/        接口和页面测试
test/node/       设计规范、文案、搜索、校验函数的检查
```

## 职业数据

- 主干是欧盟委员会的 ESCO 职业分类，2,942 个职业，按 ISCO-08 分成 10 个大类、42 个中类。
- 另外手工补充了 19 个 ESCO 没有的条目（`data/occupations.extra.json`）：外卖骑手、网约车司机、主播、提示词工程师等新职业，以及学生、求职者、退休人员、全职家务等身份。
- 搜不到时访问者可以自己填写职业，填写后立即可用，同时进入管理页的待审核列表。
- 中文职业名是机器翻译（`data/occupations.zh.json`），人工改名和口语别名写在 `data/occupations.overrides.json`。
- 搜索在浏览器里完成，用的是 `public/data/occupations.{zh,en}.json`，不查数据库。

This service uses the ESCO classification of the European Commission.
中文名称为本站翻译，非官方译名。

## 防刷和内容治理

- 匿名设备标识是签名的 HttpOnly Cookie，只在第一次写操作时下发。
- 留言、评论和举报必须通过人机验证；正文不能含网址。举报的人机验证在点“举报”时才加载。
- 每小时限流：留言 3 条/设备、6 条/IP；评论 10/30；点赞 60/120；举报 10/20。
- 限流、去重、“同一 IP 最多 3 个赞”这些条件都写在数据库的写入语句里，同时发出的请求也绕不过去。
- 按 IP 的限制对 IPv6 按 /64 网段计算（一条宽带通常拿到整个网段，换地址不算换 IP）。
- 线上只走 HTTPS：HTTP 的页面请求跳转到 HTTPS，HTTP 的写请求直接拒绝；HTTPS 响应带 HSTS。
- 点赞靠数据库唯一约束去重；同一 IP 对同一条留言最多算 3 个赞。
- 同一条内容被 5 个不同设备且不同 IP 举报后自动隐藏，等管理员在 `/admin` 复核；复核恢复过的内容不会再被自动隐藏。
- IP 只保存加盐哈希，不保存原文。
- 线上如果还在用测试密钥，或者漏配了任何一个密钥，所有写接口直接返回 503，不会带着错误配置运行。
- 管理登录按 IP 限流：同一 IP 每小时最多试 10 次，登录成功清零；试满后密钥对了也要等一小时。`ADMIN_TOKEN` 短于 16 位、或线上用了 `test-` 开头的测试密钥时，管理页直接不存在（404）。
- 管理登录先占限流名额、再读请求体：试满的 IP 连请求体都不读。管理页的请求体最多 8KB，超过返回 413，超限的登录请求也算一次尝试；提交的密钥超过 256 字符直接算不对，所以 `ADMIN_TOKEN` 不要设得比 256 字符长。密钥比对用恒定时间比较。
- 管理会话 12 小时到期，到期时间写在签名 Cookie 里、由服务端检查。签名绑定了 `ADMIN_TOKEN`：怀疑管理 Cookie 泄露时换掉 `ADMIN_TOKEN`，所有管理会话立刻失效，不影响访问者的匿名标识。

## 线上地址

- 正式网址：<https://work-voices.pages.dev>。对外贴链接用这个。
- 旧网址：<https://work-voices.songlabs.workers.dev>，照常能用，但国内打不开。

两个网址是同一个程序、同一份数据（Cloudflare Workers 免费版，数据库在 APAC 区域）。`pages.dev` 那个是 `pages/` 目录里的 Cloudflare Pages 项目，只把请求原样转给 Worker，平时改代码不用管它。改了 `pages/` 才需要单独发布：

```bash
pnpm deploy:pages
```

canonical、sitemap、robots.txt 写哪个网址由 `wrangler.jsonc` 的 `SITE_ORIGIN` 决定。Turnstile 站点里要同时登记两个域名。

本机预览 `pages/` 时，先把 `pages/wrangler.jsonc` 的 `name` 临时换一个：它和 Worker 同名，本机会把请求转给自己，一直循环到内存耗尽。看完改回来。

旧网址第一段 `work-voices` 是 Worker 名（`wrangler.jsonc` 的 `name`），第二段 `songlabs` 是 Cloudflare 账号的 workers.dev 子域。2026-12-23 在 Cloudflare 后台把账号子域从 `ai-era-voices` 改成 `songlabs`、Worker 从 `songjun` 改成 `work-voices`，旧地址不再可用。

线上管理密钥的本地备份在 `.admin-token.production`（不进仓库）。

网站图标（浏览器标签和手机主屏幕上的那个）在 `public/` 根目录：`favicon.svg`、`favicon-192.png`、`apple-touch-icon.png`。画的是深墨色底上五根柱子，颜色是深色页面用的五种感受色。页面上仍然不放 Logo 图形（见 DESIGN.md），图标只出现在浏览器标签上。改了矢量图后用 `sips -s format png -z 192 192 public/favicon.svg --out public/favicon-192.png` 重新出图片；180 的那张要用铺满不留圆角的方形。

## 部署到 Cloudflare

下面是从零部署的完整步骤。已经部署过的环境，改完代码后只需要 `pnpm build:client && pnpm wrangler deploy`；有新的迁移文件时先执行第 4 步的建表命令。


发布会把网站公开到互联网，需要 Cloudflare 账号的所有者本人操作第 1、3、6 步。

1. 登录：

   ```bash
   pnpm wrangler login
   ```

2. 创建数据库，把输出里的 `database_id` 填进 `wrangler.jsonc`：

   ```bash
   pnpm wrangler d1 create ai-era-voices
   ```

3. 在 Cloudflare 后台的 Turnstile 里新建一个站点，域名填将要使用的域名（免费域名形如 `<Worker 名>.<账号子域>.workers.dev`）。把得到的站点密钥（site key）填进 `wrangler.jsonc` 的 `TURNSTILE_SITE_KEY`；私钥留到第 6 步。域名要等第 5 步发布后才知道，所以实际顺序是先发布，再建 Turnstile 站点、改站点密钥并重新发布。也可以用 `pnpm wrangler turnstile widget create <名称> --domain <域名> --mode managed` 在命令行里创建（现在线上用的站点就是这样建的）。换域名时要把新域名加进这个站点的允许域名，否则人机验证会失败。

4. 生成数据和前端文件，建线上表并导入职业：

   ```bash
   pnpm occupations && pnpm design && pnpm build:client
   ```

   ```bash
   pnpm wrangler d1 migrations apply DB --remote
   ```

   ```bash
   pnpm wrangler d1 execute DB --remote --file=data/generated/seed.sql
   ```

5. 发布：

   ```bash
   pnpm wrangler deploy
   ```

   账号第一次发布时 wrangler 会注册一个 `workers.dev` 子域，新域名的证书要等几分钟才签发好（实测约 6 分钟），这期间访问会报 TLS 握手失败。

6. 设置四个密钥（每条命令会提示输入值；后三个用各不相同的随机字符串）。设置完成之前，留言、点赞、评论、举报接口都会返回 503：

   ```bash
   pnpm wrangler secret put TURNSTILE_SECRET_KEY
   ```

   ```bash
   pnpm wrangler secret put COOKIE_SECRET
   ```

   ```bash
   pnpm wrangler secret put IP_SALT
   ```

   ```bash
   pnpm wrangler secret put ADMIN_TOKEN
   ```

7. 上线后检查：打开首页搜一个职业；发一条留言确认人机验证正常；访问 `/admin` 用 `ADMIN_TOKEN` 登录。检查用的留言发完后在管理页隐藏掉。

`IP_SALT` 和 `COOKIE_SECRET` 上线后不要更换：换了以后，已有的限流记录、点赞去重和访问者的匿名标识全部对不上。

以后更新职业数据：改 `data/` 后重跑 `pnpm occupations`，再执行第 4 步的最后一条命令。导入语句是幂等的，不会影响已有留言和计数。

## 许可

代码按 MIT 许可发布，见 [LICENSE](LICENSE)。数据不全在 MIT 范围内：

| 文件 | 来源 | 许可 |
|---|---|---|
| `data/esco-occupations.json` | 欧盟委员会的 ESCO 职业分类，由 `scripts/fetch-esco.ts` 从官方接口拉取 | © European Union，不在 MIT 范围内。按欧盟委员会的复用政策使用：<https://commission.europa.eu/legal-notice_en>（默认 CC BY 4.0，要求署名并注明改动） |
| `data/occupations.zh.json` | 本项目对 ESCO 英文职业名的机器翻译，非官方译名 | 译文随代码按 MIT 发布；它是 ESCO 名称的衍生内容，复用时同样需要保留 ESCO 署名 |
| `data/occupations.extra.json`、`data/occupations.overrides.json` | 本项目手工整理 | MIT |

对 ESCO 数据做的改动：只保留职业的名称、编码、官方链接和一部分英文别名，没有收录职业描述、技能等其他内容；中文名称是本项目自己翻译的；另外补充了 19 个 ESCO 没有的条目。

复用 ESCO 数据时需要保留这句署名：This service uses the ESCO classification of the European Commission.

说明：ESCO 官网没有找到单独针对数据集的许可页面，上面的依据是欧盟委员会的通用法律声明。如果要把这份数据用在别处，请自行向 ESCO 确认（<https://esco.ec.europa.eu/en/contact>）。

网站上的留言和评论由访问者匿名发布，不在本仓库里，也不在上述许可范围内。

## 已知限制

- **匿名防刷有上限**：换网络、清 Cookie 仍然可以重复留言和点赞，只是每小时有次数上限。
- **ESCO 英文别名没取全**：ESCO 接口在拉取别名时频繁报错，目前只取到前 450 个职业的别名。中文搜索不受影响（中文别名是自己整理的）；英文搜索对部分口语叫法可能搜不到，可以用续传命令补齐后重跑 `pnpm occupations`。
- **中文译名是机器翻译**：2,942 个译名没有逐个人工校对。
- **国内访问**：2026-12-26 从国内 10 个测试点测，`workers.dev` 全打不开，`pages.dev` 有 8 个打得开，人机验证的脚本 10 个都能加载。都是免费域名，以后可能变，长期要绑自己的域名。
- **缓存延迟**：含留言的页面在边缘缓存 60 秒。写操作会清掉处理这次请求的那个机房的缓存，其他地区的访问者最多晚 60 秒看到变化（包括被隐藏的内容最多多显示 60 秒）。
- **没有自动内容审核**：只有举报、自动隐藏和人工复核。
- **留言不翻译**：按原文显示并标注语言。
