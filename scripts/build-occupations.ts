// 从 data/ 生成两样东西：
//   data/generated/seed.sql          职业入库语句（可重复执行，已存在的职业只更新名称）
//   public/data/occupations.<lang>.json  浏览器端搜索索引
// 运行：pnpm occupations
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { FEATURED_SLUGS } from '../src/lib/constants'
import groups from '../src/data/isco-groups.json'
import type { EscoFile } from './fetch-esco'

const root = (p: string) => fileURLToPath(new URL(`../${p}`, import.meta.url))
const readJson = <T>(p: string): T => JSON.parse(readFileSync(root(p), 'utf8')) as T

type Override = { zh?: string; aliasZh?: string[]; aliasEn?: string[] }
type Extra = { slug: string; isco: string | null; en: string; zh: string; aliasEn: string[]; aliasZh: string[] }
type Occ = {
  slug: string
  source: 'esco' | 'extra'
  sourceRef: string | null
  isco: string | null
  isco2: string
  en: string
  zh: string
  aliasEn: string[]
  aliasZh: string[]
}

const esco = readJson<EscoFile>('data/esco-occupations.json')
const zh = readJson<Record<string, { en: string; zh: string; alias: string[] }>>('data/occupations.zh.json')
const overrides = readJson<Record<string, Override | string>>('data/occupations.overrides.json')
const extras = readJson<Extra[]>('data/occupations.extra.json')

const errors: string[] = []

function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** 去重（不分大小写）、去掉和正式名相同的、限制个数 */
function tidyAliases(name: string, list: string[], max: number): string[] {
  const seen = new Set([name.toLowerCase()])
  const out: string[] = []
  for (const raw of list) {
    const a = raw.trim()
    if (!a || seen.has(a.toLowerCase())) continue
    seen.add(a.toLowerCase())
    out.push(a)
    if (out.length >= max) break
  }
  return out
}

const ALIAS_MAX = 12
const occs: Occ[] = []
const escoNames = new Set(esco.occupations.map((o) => o.labels.en))

for (const key of Object.keys(overrides)) {
  if (!key.startsWith('_') && !escoNames.has(key)) errors.push(`修正表里的 "${key}" 在 ESCO 数据里不存在`)
}

let missingAliases = 0
for (const o of esco.occupations) {
  const en = o.labels.en
  if (!en) {
    errors.push(`ESCO 职业缺少英文名：${o.uri}`)
    continue
  }
  const id = o.uri.split('/').pop() ?? ''
  const tr = zh[id]
  if (!tr) {
    errors.push(`缺少中文译名：${en}`)
    continue
  }
  if (tr.en !== en) errors.push(`译名文件里的英文名和 ESCO 不一致：${tr.en} / ${en}（ESCO 改名后需要重新翻译）`)
  const ov = (overrides[en] ?? {}) as Override
  if (o.altEn === null) missingAliases++
  const zhName = ov.zh ?? tr.zh
  occs.push({
    slug: slugify(en),
    source: 'esco',
    sourceRef: o.uri,
    isco: o.code.slice(0, 4),
    isco2: o.code.slice(0, 2),
    en,
    zh: zhName,
    // 人工补的别名排在前面，搜索时优先
    aliasEn: tidyAliases(en, [...(ov.aliasEn ?? []), ...(o.altEn ?? [])], ALIAS_MAX),
    aliasZh: tidyAliases(zhName, [...(ov.aliasZh ?? []), ...tr.alias, ...(ov.zh ? [tr.zh] : [])], ALIAS_MAX),
  })
}

for (const e of extras) {
  if (escoNames.has(e.en)) {
    errors.push(`补充清单里的 "${e.en}" 已在 ESCO 中，请改用修正表加别名`)
    continue
  }
  occs.push({
    slug: e.slug,
    source: 'extra',
    sourceRef: null,
    isco: e.isco,
    isco2: e.isco ? e.isco.slice(0, 2) : 'X0',
    en: e.en,
    zh: e.zh,
    aliasEn: tidyAliases(e.en, e.aliasEn, ALIAS_MAX),
    aliasZh: tidyAliases(e.zh, e.aliasZh, ALIAS_MAX),
  })
}

// ---- 检查 ----
function findDuplicates(label: string, key: (o: Occ) => string) {
  const seen = new Map<string, Occ>()
  for (const o of occs) {
    const k = key(o)
    const prev = seen.get(k)
    if (prev) errors.push(`${label}重复："${k}"（${prev.en} / ${o.en}）`)
    else seen.set(k, o)
  }
}
findDuplicates('slug ', (o) => o.slug)
findDuplicates('中文名', (o) => o.zh)
findDuplicates('英文名', (o) => o.en.toLowerCase())

const knownGroups = new Set(groups.sub.map((g) => g.code))
for (const o of occs) {
  if (!/^[a-z0-9-]{1,120}$/.test(o.slug)) errors.push(`slug 不合法：${o.slug}（${o.en}）`)
  if (!knownGroups.has(o.isco2)) errors.push(`分类 ${o.isco2} 不在 isco-groups.json 里（${o.en}）`)
}
const slugs = new Set(occs.map((o) => o.slug))
for (const s of FEATURED_SLUGS) if (!slugs.has(s)) errors.push(`首页精选职业 ${s} 不存在`)

if (errors.length) {
  console.error(`发现 ${errors.length} 个问题，未生成：\n` + errors.slice(0, 50).join('\n'))
  process.exit(1)
}

// ---- 入库 SQL ----
const q = (v: string | null) => (v === null ? 'NULL' : `'${v.replaceAll("'", "''")}'`)
const now = Math.floor(Date.now() / 1000)
const sql: string[] = ['-- 由 scripts/build-occupations.ts 生成，不要手工修改。可重复执行。']

function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

for (const part of chunks(occs, 200)) {
  sql.push(
    `INSERT INTO occupations (slug, source, source_ref, isco, isco2, status, created_at) VALUES\n` +
      part
        .map((o) => `(${q(o.slug)}, ${q(o.source)}, ${q(o.sourceRef)}, ${q(o.isco)}, ${q(o.isco2)}, 'active', ${now})`)
        .join(',\n') +
      `\nON CONFLICT (slug) DO UPDATE SET source = excluded.source, source_ref = excluded.source_ref, isco = excluded.isco, isco2 = excluded.isco2;`,
  )
}

// 入库的别名只用于职业页展示，取前 8 个
const DISPLAY_ALIASES = 8
const nameRows = occs.flatMap((o) => [
  [o.slug, 'en', o.en, JSON.stringify(o.aliasEn.slice(0, DISPLAY_ALIASES))],
  [o.slug, 'zh', o.zh, JSON.stringify(o.aliasZh.slice(0, DISPLAY_ALIASES))],
])
for (const part of chunks(nameRows, 100)) {
  sql.push(
    `INSERT INTO occupation_names (occupation_id, lang, name, aliases)\n` +
      `SELECT o.id, v.column2, v.column3, v.column4 FROM (VALUES\n` +
      part.map((r) => `(${r.map((x) => q(x ?? null)).join(', ')})`).join(',\n') +
      `\n) AS v JOIN occupations o ON o.slug = v.column1 WHERE true\n` +
      `ON CONFLICT (occupation_id, lang) DO UPDATE SET name = excluded.name, aliases = excluded.aliases;`,
  )
}

const tooLong = sql.filter((s) => Buffer.byteLength(s) > 95_000)
if (tooLong.length) {
  console.error(`有 ${tooLong.length} 条语句超过 D1 的 100KB 上限，请减小分块`)
  process.exit(1)
}

mkdirSync(root('data/generated'), { recursive: true })
writeFileSync(root('data/generated/seed.sql'), sql.join('\n\n') + '\n')

// ---- 搜索索引：[slug, 名称, 别名[]] ----
mkdirSync(root('public/data'), { recursive: true })
const indexEn = occs.map((o) => [o.slug, o.en, o.aliasEn])
// 中文索引把英文名也放进别名，方便直接输入英文
const indexZh = occs.map((o) => [o.slug, o.zh, [...o.aliasZh, o.en]])
writeFileSync(root('public/data/occupations.en.json'), JSON.stringify(indexEn))
writeFileSync(root('public/data/occupations.zh.json'), JSON.stringify(indexZh))

const kb = (p: string) => `${Math.round(readFileSync(root(p)).byteLength / 1024)} KB`
console.log(`职业 ${occs.length} 个（ESCO ${esco.occupations.length}，手工补充 ${extras.length}）`)
console.log(`入库语句 ${sql.length - 1} 条，seed.sql ${kb('data/generated/seed.sql')}`)
console.log(`搜索索引：英文 ${kb('public/data/occupations.en.json')}，中文 ${kb('public/data/occupations.zh.json')}`)
if (missingAliases) {
  console.log(`提示：还有 ${missingAliases} 个 ESCO 职业没有取到英文别名（pnpm tsx scripts/fetch-esco.ts aliases 可续取）`)
}
