# 项目说明（给编码 Agent 的规则）

## 回复语言

所有回复、进度说明、提交信息一律使用中文。代码、SQL、命令、表名、字段名、文件路径保持原样。

## 项目定位

「AI 时代的职业心声」：让全世界任何职业的人搜到自己的职业，留下对 AI 时代的真实感受，并按职业、国家、整体感受、主题标签统计。目的是搜集真实感受，推动 AI 往好的方向发展。

三条硬性原则，任何改动都不能破坏：

1. **不造假内容**：不写假留言、假评论、假点赞，不做"示例数据"上线。空状态就显示空状态。测试数据只存在于测试和本地数据库。
   - 例外：线上最早的两条留言（2026-12-14、12-15）是站长测试时发的，2026-12-27 决定保留，关于页已写明。不再新增；隐藏或删掉它们时，同时改 `about.rules.1`。
2. **不存可识别个人的信息**：不存原始 IP、邮箱、姓名、精确位置。IP 只存加盐哈希（`src/lib/identity.ts`），国家只存两位代码。
3. **标签体系固定**：整体感受固定五种，主题标签存在 `tags` 表。增、改、停用标签必须新增一个 `migrations/` 文件，并同时补 `src/locales/*.json` 的 `tag.<slug>` 文案；不允许用户自由输入标签。

## 数据来源边界

- 职业数据只有三个来源：欧盟 ESCO 分类（`data/esco-occupations.json`，由 `scripts/fetch-esco.ts` 从官方接口拉取）、手工补充清单（`data/occupations.extra.json`）、用户自己填写的职业（`source = 'user'`，默认待审核）。
- 中文职业名是机器翻译（`data/occupations.zh.json`），页面上要保留"机器翻译"的说明。
- ESCO 要求署名：关于页和 README 必须保留 "This service uses the ESCO classification of the European Commission." 以及"中文名称为本站翻译，非官方译名"的说明。
- 不抓取、不导入其他来源的职业数据或留言。

## 界面以 DESIGN.md 为准

- 改界面、加页面、调配色之前先读根目录的 `DESIGN.md`；颜色、字号、间距、组件写法按它来，和它冲突时先改 `DESIGN.md` 再改代码。
- 取值只写在 `DESIGN.md` 文件头的 YAML 里，改完运行 `pnpm design` 重新生成 `src/styles/tokens.gen.css`，两个文件一起提交。
- `src/styles/app.css` 里不直接写色值，只用 `var(--*)`；`pnpm test` 会检查。对比度检查不过就改色值，不放宽阈值。

## 开发约定

常用命令：

| 命令 | 作用 |
|---|---|
| `pnpm setup:local` | 首次使用：生成职业数据、样式变量、前端脚本，并建好本地数据库 |
| `pnpm dev` | 本地运行（本地 D1 + Turnstile 测试密钥） |
| `pnpm test` | 接口测试、设计规范检查、文案检查 |
| `pnpm typecheck` | 类型检查 |
| `pnpm design` | 从 `DESIGN.md` 生成样式变量 |
| `pnpm occupations` | 从 `data/` 生成入库 SQL 和搜索索引 |

目录职责：

- `src/index.tsx`：路由入口。`src/pages/`：服务端渲染的页面。`src/api/`：JSON 接口。`src/lib/`：数据库查询、身份、限流、校验、缓存、文案。`src/client/`：浏览器脚本（不引入前端框架）。
- `data/`：职业原始数据和译名；`data/generated/`、`public/assets/`、`public/data/` 是生成物，不进仓库，不手工改。

规则：

- 数据库结构改动只通过新增 `migrations/NNNN_*.sql`，不改已有迁移文件。
- 新增或修改文案，`src/locales/zh.json` 和 `en.json` 必须同时补，两边的键要完全一致（`pnpm test` 会检查）。
- 接口改动必须带测试（`test/api/`）。防刷相关逻辑（限流、唯一约束、网址拦截、举报自动隐藏）改动后必须有对应的测试用例。
- 限流、去重、数量上限这类条件必须写进写入语句本身（`INSERT ... SELECT ... WHERE 条件`，限流用 `src/lib/ratelimit.ts` 的 `withinLimit()`），状态切换必须带 `WHERE status = ...`。“先查一下、再写入”是两步，同时到达的请求会一起通过；提前查询只能用来给出更准确的错误提示。这类改动要在 `test/api/concurrency.test.ts` 里加并发用例。
- 全站计数（留言数、各感受数量、国家数）存在 `stat_counters` 表，只通过 `src/lib/queries.ts` 里的 `counterStatements()` 增减；新增"让留言出现或消失"的操作时必须走它，否则首页数字会错。
- 页面 HTML 会被边缘缓存，所以页面里不能出现因人而异的内容，GET 请求不下发 Cookie；个人状态（点过哪些赞）放在浏览器本地。
- 免费额度是设计约束：每次请求 CPU 10ms、D1 每次请求最多 50 条查询、每天 500 万行读。不写会全表扫描的查询；职业搜索在浏览器里做，不走数据库。

## 发布约定

- 发布到 Cloudflare（`wrangler deploy`、线上数据库迁移和导入）前必须先得到用户明确同意，每次都要问。
- 密钥（`TURNSTILE_SECRET_KEY`、`COOKIE_SECRET`、`IP_SALT`、`ADMIN_TOKEN`）只放 `.dev.vars`（本地）和 `wrangler secret`（线上），不写进仓库、不打印到日志。
- `wrangler.jsonc` 里的 `TURNSTILE_SITE_KEY` 是线上站点密钥（公开值，只对线上域名有效），不要改回测试密钥；用测试密钥时，非本机域名下的留言、评论、举报接口会直接拒绝。本地开发靠 `.dev.vars`、测试靠 `vitest.config.ts` 把它覆盖成测试密钥。
