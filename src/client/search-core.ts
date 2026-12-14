// 职业搜索的匹配和排序逻辑。纯函数，不依赖浏览器环境，test/node/search.test.ts 直接测这里。

export type Entry = { slug: string; name: string; aliases: string[]; n: string; a: string[] }
export type Hit = { entry: Entry; score: number; alias: string | null }

const MAX_RESULTS = 8

export function normalize(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
}

/** 打分：名称完全相同最高，其次是别名完全相同、名称开头、词首、包含；多个词时要求每个词都出现 */
export function scoreEntry(e: Entry, q: string, tokens: string[]): Hit | null {
  let score = 0
  let alias: string | null = null
  if (e.n === q) score = 100
  else if (e.n.startsWith(q)) score = 80
  else if (e.n.includes(` ${q}`)) score = 65
  else if (e.n.includes(q)) score = 50

  for (let i = 0; i < e.a.length; i++) {
    const a = e.a[i]!
    const s = a === q ? 90 : a.startsWith(q) ? 60 : a.includes(q) ? 40 : 0
    if (s > score) {
      score = s
      alias = e.aliases[i] ?? null
    }
  }
  if (score === 0 && tokens.length > 1) {
    const hay = `${e.n} ${e.a.join(' ')}`
    if (tokens.every((tok) => hay.includes(tok))) score = 30
  }
  return score > 0 ? { entry: e, score, alias } : null
}

export function search(entries: Entry[], query: string): Hit[] {
  const q = normalize(query)
  if (!q) return []
  const tokens = q.split(' ')
  const hits: Hit[] = []
  for (const e of entries) {
    const hit = scoreEntry(e, q, tokens)
    if (hit) hits.push(hit)
  }
  hits.sort((x, y) => y.score - x.score || x.entry.name.length - y.entry.name.length || x.entry.name.localeCompare(y.entry.name))
  return hits.slice(0, MAX_RESULTS)
}

export function toEntries(raw: [string, string, string[]][]): Entry[] {
  return raw.map(([slug, name, aliases]) => ({ slug, name, aliases, n: normalize(name), a: aliases.map(normalize) }))
}
