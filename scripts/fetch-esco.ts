// 从欧盟 ESCO 官方接口拉取全部职业，存成 data/esco-occupations.json。
// 只在需要更新职业数据时手动运行：
//   pnpm tsx scripts/fetch-esco.ts names     取职业名、编码（约 1 分钟）
//   pnpm tsx scripts/fetch-esco.ts aliases   补英文别名（约半小时，可中断后重跑，会接着取）
// 数据来源：https://ec.europa.eu/esco/api （European Commission, ESCO classification）
//
// 接口实测（2026-12-14）：resource/occupation 列表每页 100 条会超时返回 500，并发时也常失败；
// search 接口 full=false 很快但没有别名，full=true 有别名但每 100 条要一分钟。所以分两段取。
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const OUT = fileURLToPath(new URL('../data/esco-occupations.json', import.meta.url))
const BASE = 'https://ec.europa.eu/esco/api/search?language=en&type=occupation'

export type EscoOccupation = {
  uri: string
  /** ESCO 编码，前四位是 ISCO-08 小类，例如 7223.15 */
  code: string
  /** 各语言的正式名称 */
  labels: Record<string, string>
  /** 英文别名；null 表示还没取到 */
  altEn: string[] | null
}

export type EscoFile = {
  fetchedAt: string
  total: number
  /** 别名已经取完的页数（每页 50 条），重跑 aliases 时从这里接着取 */
  aliasPagesDone?: number
  occupations: EscoOccupation[]
}

type Result = {
  uri: string
  code?: string
  preferredLabel?: Record<string, string>
  alternativeLabel?: Record<string, string[]>
}

// 注意：search 接口的 offset 是页码（第几页），不是跳过的条数
async function fetchPage(full: boolean, page: number, limit: number): Promise<{ total: number; results: Result[] }> {
  const url = `${BASE}&full=${full}&limit=${limit}&offset=${page}`
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(180_000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const body = (await res.json()) as { total: number; _embedded: { results: Result[] } }
      return { total: body.total, results: body._embedded.results }
    } catch (err) {
      if (attempt >= 6) throw err
      console.log(`  第 ${attempt} 次失败（${(err as Error).message}），稍后重试`)
      await new Promise((r) => setTimeout(r, 5000 * attempt))
    }
  }
}

function save(file: EscoFile) {
  writeFileSync(OUT, JSON.stringify(file))
}

async function fetchNames() {
  const all = new Map<string, EscoOccupation>()
  let total = Infinity
  for (let pageNo = 0; pageNo * 100 < total; pageNo++) {
    const page = await fetchPage(false, pageNo, 100)
    total = page.total
    for (const r of page.results) {
      const en = r.preferredLabel?.en
      if (!en || !r.code) throw new Error(`职业缺少英文名或编码：${r.uri}`)
      all.set(r.uri, { uri: r.uri, code: r.code, labels: r.preferredLabel ?? {}, altEn: null })
    }
    console.log(`职业名：已取 ${all.size} / ${total}`)
  }
  if (all.size !== total) throw new Error(`数量不一致：取到 ${all.size}，接口报告 ${total}`)

  // 保留已经取到的别名
  if (existsSync(OUT)) {
    const old = JSON.parse(readFileSync(OUT, 'utf8')) as EscoFile
    for (const o of old.occupations) {
      const cur = all.get(o.uri)
      if (cur && o.altEn) cur.altEn = o.altEn
    }
  }
  const occupations = [...all.values()].sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }))
  // 职业名重取后顺序可能变化，别名的续传位置作废，下次从头补缺
  save({ fetchedAt: new Date().toISOString().slice(0, 10), total, occupations })
  console.log(`已写入 ${OUT}`)
}

async function fetchAliases() {
  const file = JSON.parse(readFileSync(OUT, 'utf8')) as EscoFile
  const byUri = new Map(file.occupations.map((o) => [o.uri, o]))
  const LIMIT = 50
  for (let pageNo = file.aliasPagesDone ?? 0; pageNo * LIMIT < file.total; pageNo++) {
    const page = await fetchPage(true, pageNo, LIMIT)
    for (const r of page.results) {
      const o = byUri.get(r.uri)
      if (o) o.altEn = r.alternativeLabel?.en ?? []
    }
    file.aliasPagesDone = pageNo + 1
    save(file)
    const done = file.occupations.filter((o) => o.altEn !== null).length
    console.log(`别名：已取 ${done} / ${file.total}`)
  }
  const missing = file.occupations.filter((o) => o.altEn === null)
  if (missing.length) console.log(`仍有 ${missing.length} 个职业没有取到别名，可重跑本命令`)
  else console.log('别名已全部取完')
}

const mode = process.argv[2]
if (mode === 'names') await fetchNames()
else if (mode === 'aliases') await fetchAliases()
else {
  console.error('用法：tsx scripts/fetch-esco.ts names | aliases')
  process.exit(1)
}
