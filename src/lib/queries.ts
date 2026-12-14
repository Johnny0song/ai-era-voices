// 全部数据库读写都在这里。约束：每次请求最多 50 条查询（db.batch 算一条），不写全表扫描。
import { LIMITS, SENTIMENTS, type Lang, type Sentiment } from './constants'
import { RATE_WINDOW_SECONDS, withinLimit } from './ratelimit'

type DB = D1Database
type Stmt = D1PreparedStatement

// ---------- 职业 ----------

export type Occupation = {
  id: number
  slug: string
  source: 'esco' | 'extra' | 'user'
  isco2: string
  status: 'active' | 'pending'
  messageCount: number
  /** 当前语言的名称；没有该语言时退回已有的那个 */
  name: string
  aliases: string[]
  /** name 实际是哪种语言 */
  nameLang: string
  /** 另一种语言的名称，用作副标题 */
  otherName: string | null
}

function parseAliases(raw: string | null): string[] {
  try {
    const v = JSON.parse(raw ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

export async function getOccupation(db: DB, slug: string, lang: Lang): Promise<Occupation | null> {
  const { results } = await db
    .prepare(
      `SELECT o.id, o.slug, o.source, o.isco2, o.status, o.message_count, n.lang, n.name, n.aliases
         FROM occupations o JOIN occupation_names n ON n.occupation_id = o.id
        WHERE o.slug = ?1 AND o.status != 'hidden'`,
    )
    .bind(slug)
    .all<{
      id: number
      slug: string
      source: Occupation['source']
      isco2: string
      status: Occupation['status']
      message_count: number
      lang: string
      name: string
      aliases: string
    }>()
  const first = results[0]
  if (!first) return null
  const mine = results.find((r) => r.lang === lang) ?? first
  const other = results.find((r) => r.lang !== mine.lang)
  return {
    id: first.id,
    slug: first.slug,
    source: first.source,
    isco2: first.isco2,
    status: first.status,
    messageCount: first.message_count,
    name: mine.name,
    aliases: parseAliases(mine.aliases),
    nameLang: mine.lang,
    otherName: other?.name ?? null,
  }
}

export type OccupationLink = { slug: string; name: string; messageCount: number }

export async function listOccupationsByGroup(db: DB, isco2: string, lang: Lang): Promise<OccupationLink[]> {
  const { results } = await db
    .prepare(
      `SELECT o.slug, n.name, o.message_count
         FROM occupations o JOIN occupation_names n ON n.occupation_id = o.id AND n.lang = ?2
        WHERE o.isco2 = ?1 AND o.status = 'active'`,
    )
    .bind(isco2, lang)
    .all<{ slug: string; name: string; message_count: number }>()
  const collator = new Intl.Collator(lang === 'zh' ? 'zh-Hans-CN' : 'en')
  return results
    .map((r) => ({ slug: r.slug, name: r.name, messageCount: r.message_count }))
    .sort((a, b) => collator.compare(a.name, b.name))
}

/** 每个两位中类下有多少个职业 */
export async function groupCounts(db: DB): Promise<Map<string, number>> {
  const { results } = await db
    .prepare(`SELECT isco2, COUNT(*) AS c FROM occupations WHERE status = 'active' GROUP BY isco2`)
    .all<{ isco2: string; c: number }>()
  return new Map(results.map((r) => [r.isco2, r.c]))
}

export async function listOccupationSlugs(db: DB): Promise<string[]> {
  const { results } = await db
    .prepare(`SELECT slug FROM occupations WHERE status = 'active' ORDER BY id`)
    .all<{ slug: string }>()
  return results.map((r) => r.slug)
}

/** 首页"热门职业"用：按 slug 批量取名称 */
export async function occupationNames(db: DB, slugs: string[], lang: Lang): Promise<OccupationLink[]> {
  if (slugs.length === 0) return []
  const marks = slugs.map((_, i) => `?${i + 2}`).join(',')
  const { results } = await db
    .prepare(
      `SELECT o.slug, n.name, o.message_count
         FROM occupations o JOIN occupation_names n ON n.occupation_id = o.id AND n.lang = ?1
        WHERE o.slug IN (${marks}) AND o.status = 'active'`,
    )
    .bind(lang, ...slugs)
    .all<{ slug: string; name: string; message_count: number }>()
  const bySlug = new Map(results.map((r) => [r.slug, r]))
  return slugs.flatMap((s) => {
    const r = bySlug.get(s)
    return r ? [{ slug: r.slug, name: r.name, messageCount: r.message_count }] : []
  })
}

export type CustomOccupationResult = { ok: true; id: number; slug: string } | { ok: false }

/** 用户自己填写的职业：同名已有就复用，否则新建为"待审核"。被管理员隐藏过的名字不允许再建。 */
export async function findOrCreateCustomOccupation(
  db: DB,
  name: string,
  lang: Lang,
  now: number,
): Promise<CustomOccupationResult> {
  const existing = await db
    .prepare(
      `SELECT o.id, o.slug, o.status
         FROM occupation_names n JOIN occupations o ON o.id = n.occupation_id
        WHERE n.name = ?1 COLLATE NOCASE
        ORDER BY (o.status = 'hidden') DESC, (o.status = 'active') DESC, o.id
        LIMIT 1`,
    )
    .bind(name)
    .first<{ id: number; slug: string; status: string }>()
  if (existing) return existing.status === 'hidden' ? { ok: false } : { ok: true, id: existing.id, slug: existing.slug }

  const slug = `u-${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`
  const res = await db.batch<{ id: number }>([
    db
      .prepare(
        `INSERT INTO occupations (slug, source, isco2, status, created_at)
         VALUES (?1, 'user', 'X9', 'pending', ?2) RETURNING id`,
      )
      .bind(slug, now),
    db
      .prepare(`INSERT INTO occupation_names (occupation_id, lang, name) VALUES (last_insert_rowid(), ?1, ?2)`)
      .bind(lang, name),
  ])
  const id = res[0]?.results[0]?.id
  if (!id) throw new Error('创建职业失败')
  return { ok: true, id, slug }
}

// ---------- 标签 ----------

let tagCache: { at: number; bySlug: Map<string, number> } | null = null

/** 启用中的标签 slug → id，按显示顺序。每个实例缓存 5 分钟。 */
export async function activeTags(db: DB): Promise<Map<string, number>> {
  const now = Date.now()
  if (!tagCache || now - tagCache.at > 5 * 60_000) {
    const { results } = await db
      .prepare(`SELECT id, slug FROM tags WHERE active = 1 ORDER BY sort`)
      .all<{ id: number; slug: string }>()
    tagCache = { at: now, bySlug: new Map(results.map((r) => [r.slug, r.id])) }
  }
  return tagCache.bySlug
}

/** 测试用：清掉标签缓存 */
export function resetTagCache(): void {
  tagCache = null
}

// ---------- 全站计数 ----------

function upsertCounter(db: DB, key: string, delta: number): Stmt {
  return db
    .prepare(
      `INSERT INTO stat_counters (key, value) VALUES (?1, ?2)
       ON CONFLICT (key) DO UPDATE SET value = MAX(value + ?2, 0)`,
    )
    .bind(key, delta)
}

type Countable = { occupation_id: number; sentiment: string; country: string | null }

/**
 * 一条留言变为可见（+1）或不可见（-1）时要跟着执行的计数语句，放在一个 batch 里执行。
 * 任何让留言出现或消失的操作都必须执行它，而且只能执行一次：
 * 先用带条件的 UPDATE 切换状态（WHERE status = ...），确认这一次真的改了状态，再执行计数。
 */
export function counterStatements(db: DB, m: Countable, delta: 1 | -1): Stmt[] {
  const s = [upsertCounter(db, 'messages', delta), upsertCounter(db, `sentiment:${m.sentiment}`, delta)]
  if (m.country) s.push(upsertCounter(db, `country:${m.country}`, delta))
  if (delta === 1) {
    // 先看这个职业是不是第一次有留言，再给职业的留言数加一
    s.push(
      db
        .prepare(
          `INSERT INTO stat_counters (key, value)
           SELECT 'occupations', 1 WHERE (SELECT message_count FROM occupations WHERE id = ?1) = 0
           ON CONFLICT (key) DO UPDATE SET value = value + 1`,
        )
        .bind(m.occupation_id),
      db.prepare(`UPDATE occupations SET message_count = message_count + 1 WHERE id = ?1`).bind(m.occupation_id),
    )
  } else {
    s.push(
      db
        .prepare(`UPDATE occupations SET message_count = MAX(message_count - 1, 0) WHERE id = ?1`)
        .bind(m.occupation_id),
      db
        .prepare(
          `UPDATE stat_counters SET value = MAX(value - 1, 0)
            WHERE key = 'occupations' AND (SELECT message_count FROM occupations WHERE id = ?1) = 0`,
        )
        .bind(m.occupation_id),
    )
  }
  return s
}

export type GlobalStats = {
  messages: number
  occupations: number
  countries: number
  sentiments: Record<Sentiment, number>
}

function emptySentiments(): Record<Sentiment, number> {
  return { optimistic: 0, cautious: 0, mixed: 0, worried: 0, indifferent: 0 }
}

export async function globalStats(db: DB): Promise<GlobalStats> {
  const { results } = await db
    .prepare(`SELECT key, value FROM stat_counters WHERE value > 0`)
    .all<{ key: string; value: number }>()
  const stats: GlobalStats = { messages: 0, occupations: 0, countries: 0, sentiments: emptySentiments() }
  for (const { key, value } of results) {
    if (key === 'messages') stats.messages = value
    else if (key === 'occupations') stats.occupations = value
    else if (key.startsWith('country:')) stats.countries += 1
    else if (key.startsWith('sentiment:')) {
      const s = key.slice('sentiment:'.length)
      if ((SENTIMENTS as readonly string[]).includes(s)) stats.sentiments[s as Sentiment] = value
    }
  }
  return stats
}

export type OccupationStats = { sentiments: Record<Sentiment, number>; tags: { slug: string; count: number }[] }

export async function occupationStats(db: DB, occupationId: number): Promise<OccupationStats> {
  const [sent, tags] = await db.batch<{ k: string; c: number }>([
    db
      .prepare(
        `SELECT sentiment AS k, COUNT(*) AS c FROM messages
          WHERE occupation_id = ?1 AND status = 'visible' GROUP BY sentiment`,
      )
      .bind(occupationId),
    db
      .prepare(
        `SELECT t.slug AS k, COUNT(*) AS c
           FROM messages m JOIN message_tags mt ON mt.message_id = m.id JOIN tags t ON t.id = mt.tag_id
          WHERE m.occupation_id = ?1 AND m.status = 'visible'
          GROUP BY t.slug ORDER BY c DESC, t.sort`,
      )
      .bind(occupationId),
  ])
  const sentiments = emptySentiments()
  for (const r of sent?.results ?? []) {
    if ((SENTIMENTS as readonly string[]).includes(r.k)) sentiments[r.k as Sentiment] = r.c
  }
  return { sentiments, tags: (tags?.results ?? []).map((r) => ({ slug: r.k, count: r.c })) }
}

// ---------- 留言 ----------

export type MessageView = {
  id: number
  lang: string
  country: string | null
  sentiment: Sentiment
  content: string
  likeCount: number
  commentCount: number
  createdAt: number
  occSlug: string
  occName: string
  occStatus: 'active' | 'pending'
  tags: string[]
}

type MessageRow = {
  id: number
  lang: string
  country: string | null
  sentiment: Sentiment
  content: string
  like_count: number
  comment_count: number
  created_at: number
  occ_slug: string
  occ_name: string
  occ_status: 'active' | 'pending'
  tags: string | null
}

// 职业名优先取当前语言（?1），没有就取已有的那个
const MESSAGE_SELECT = `
  SELECT m.id, m.lang, m.country, m.sentiment, m.content, m.like_count, m.comment_count, m.created_at,
         o.slug AS occ_slug, o.status AS occ_status,
         (SELECT name FROM occupation_names WHERE occupation_id = o.id ORDER BY (lang = ?1) DESC LIMIT 1) AS occ_name,
         (SELECT group_concat(t.slug) FROM message_tags mt JOIN tags t ON t.id = mt.tag_id
           WHERE mt.message_id = m.id ORDER BY t.sort) AS tags
    FROM messages m JOIN occupations o ON o.id = m.occupation_id`

function toView(r: MessageRow): MessageView {
  return {
    id: r.id,
    lang: r.lang,
    country: r.country,
    sentiment: r.sentiment,
    content: r.content,
    likeCount: r.like_count,
    commentCount: r.comment_count,
    createdAt: r.created_at,
    occSlug: r.occ_slug,
    occName: r.occ_name,
    occStatus: r.occ_status,
    tags: r.tags ? r.tags.split(',') : [],
  }
}

export type ListOptions = {
  lang: Lang
  occupationId?: number
  sentiment?: Sentiment
  tagId?: number
  sort: 'new' | 'hot'
  /** 从 1 开始 */
  page: number
}

export async function listMessages(db: DB, o: ListOptions): Promise<{ items: MessageView[]; hasMore: boolean }> {
  const where = [`m.status = 'visible'`, `o.status != 'hidden'`]
  const binds: (string | number)[] = [o.lang]
  if (o.occupationId !== undefined) {
    binds.push(o.occupationId)
    where.push(`m.occupation_id = ?${binds.length}`)
  }
  if (o.sentiment) {
    binds.push(o.sentiment)
    where.push(`m.sentiment = ?${binds.length}`)
  }
  if (o.tagId !== undefined) {
    binds.push(o.tagId)
    where.push(`EXISTS (SELECT 1 FROM message_tags x WHERE x.message_id = m.id AND x.tag_id = ?${binds.length})`)
  }
  const order = o.sort === 'hot' ? 'm.like_count DESC, m.id DESC' : 'm.id DESC'
  const page = Math.min(Math.max(o.page, 1), LIMITS.maxPage)
  binds.push(LIMITS.pageSize + 1, (page - 1) * LIMITS.pageSize)
  const { results } = await db
    .prepare(
      `${MESSAGE_SELECT} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ?${binds.length - 1} OFFSET ?${binds.length}`,
    )
    .bind(...binds)
    .all<MessageRow>()
  const hasMore = results.length > LIMITS.pageSize && page < LIMITS.maxPage
  return { items: results.slice(0, LIMITS.pageSize).map(toView), hasMore }
}

/** 公开可见的单条留言 */
export async function getMessage(db: DB, id: number, lang: Lang): Promise<MessageView | null> {
  const row = await db
    .prepare(`${MESSAGE_SELECT} WHERE m.id = ?2 AND m.status = 'visible' AND o.status != 'hidden'`)
    .bind(lang, id)
    .first<MessageRow>()
  return row ? toView(row) : null
}

export type NewMessage = {
  occupationId: number
  lang: Lang
  country: string | null
  sentiment: Sentiment
  content: string
  tagIds: number[]
  voter: string
  ip: string
  now: number
}

/**
 * 写入一条留言。返回 null 表示被限流拦下。
 * 分两步：先以隐藏状态占位（限流条件写在插入语句里，并发也挤不过去），再公开并写标签和计数。
 * 第二步是一个批量写入，要么全成要么全不成；失败时把占位记录删掉再报错，
 * 否则它会以"隐藏"状态出现在管理队列里，被恢复后就成了一条没有主题标签的公开留言。
 */
export async function createMessage(db: DB, m: NewMessage): Promise<number | null> {
  const draft = await db
    .prepare(
      `INSERT INTO messages (occupation_id, lang, country, sentiment, content, status, voter_id, ip_hash, created_at)
       SELECT ?1, ?2, ?3, ?4, ?5, 'hidden', ?6, ?7, ?8
        WHERE ${withinLimit('messages', '?6', '?7', '?9')}
       RETURNING id`,
    )
    .bind(m.occupationId, m.lang, m.country, m.sentiment, m.content, m.voter, m.ip, m.now, m.now - RATE_WINDOW_SECONDS)
    .first<{ id: number }>()
  if (!draft) return null

  try {
    await db.batch([
      db.prepare(`UPDATE messages SET status = 'visible' WHERE id = ?1`).bind(draft.id),
      ...m.tagIds.map((tagId) =>
        db.prepare(`INSERT INTO message_tags (message_id, tag_id) VALUES (?1, ?2)`).bind(draft.id, tagId),
      ),
      ...counterStatements(db, { occupation_id: m.occupationId, sentiment: m.sentiment, country: m.country }, 1),
    ])
  } catch (error) {
    // 只删仍是占位状态的那一条：批量写入其实已经成功、只是结果没传回来时，不能把公开的留言删掉
    await db
      .prepare(`DELETE FROM messages WHERE id = ?1 AND status = 'hidden'`)
      .bind(draft.id)
      .run()
      .catch(() => undefined)
    throw error
  }
  return draft.id
}

type MessageState = Countable & { id: number; status: string; reviewed: number; report_count: number }

async function messageState(db: DB, id: number): Promise<(MessageState & { occ_slug: string }) | null> {
  return db
    .prepare(
      `SELECT m.id, m.status, m.reviewed, m.report_count, m.occupation_id, m.sentiment, m.country, o.slug AS occ_slug
         FROM messages m JOIN occupations o ON o.id = m.occupation_id WHERE m.id = ?1`,
    )
    .bind(id)
    .first<MessageState & { occ_slug: string }>()
}

/**
 * 隐藏一条留言（举报自动隐藏或管理员隐藏）。返回这一次调用是否把它从可见变成了隐藏。
 * 状态切换带 WHERE status = 'visible'：并发或重复操作里只有一次能改成功，计数也只扣那一次。
 */
async function hideMessage(db: DB, m: MessageState, status: 'auto_hidden' | 'hidden'): Promise<boolean> {
  const changed = await db
    .prepare(`UPDATE messages SET status = ?2 WHERE id = ?1 AND status = 'visible' RETURNING id`)
    .bind(m.id, status)
    .first()
  if (changed) {
    await db.batch(counterStatements(db, m, -1))
    return true
  }
  // 已经被举报自动隐藏的，管理员确认后改为正式隐藏；计数早已扣过
  if (status === 'hidden') {
    await db.prepare(`UPDATE messages SET status = 'hidden' WHERE id = ?1 AND status = 'auto_hidden'`).bind(m.id).run()
  }
  return false
}

/** 管理员操作：隐藏或恢复留言。恢复后标记为已复核，不再被举报自动隐藏。返回职业 slug 用于清缓存。 */
export async function adminSetMessageStatus(db: DB, id: number, action: 'hide' | 'restore'): Promise<string | null> {
  const m = await messageState(db, id)
  if (!m) return null
  if (action === 'hide') await hideMessage(db, m, 'hidden')
  else {
    const restored = await db
      .prepare(`UPDATE messages SET status = 'visible', reviewed = 1 WHERE id = ?1 AND status != 'visible' RETURNING id`)
      .bind(id)
      .first()
    if (restored) await db.batch(counterStatements(db, m, 1))
    else await db.prepare(`UPDATE messages SET reviewed = 1 WHERE id = ?1`).bind(id).run()
  }
  return m.occ_slug
}

// ---------- 点赞 ----------

export type LikeResult =
  | { ok: true; likeCount: number; liked: boolean }
  | { ok: false; error: 'not_found' | 'like_limit' | 'rate_limit' }

export async function setLike(
  db: DB,
  messageId: number,
  voter: string,
  ip: string,
  on: boolean,
  now: number,
): Promise<LikeResult> {
  // 这一步只为了给出准确的提示；并发请求会同时通过它，真正的拦截在下面的插入语句里
  const state = await db
    .prepare(
      `SELECT m.status,
              (SELECT COUNT(*) FROM likes WHERE message_id = ?1 AND ip_hash = ?2 AND voter_id != ?3) AS same_ip
         FROM messages m WHERE m.id = ?1`,
    )
    .bind(messageId, ip, voter)
    .first<{ status: string; same_ip: number }>()
  if (!state || state.status !== 'visible') return { ok: false, error: 'not_found' }
  if (on && state.same_ip >= LIMITS.likesPerIpPerMessage) return { ok: false, error: 'like_limit' }

  // 留言可见、同一 IP 的点赞数没到上限、每小时限流没到上限，这三个条件都写在插入语句里。
  // likes 的主键 (message_id, voter_id) 保证重复点赞插不进去；changes() 是上一条语句实际改动的行数，
  // 所以没插进去就加 0、重复取消就减 0。
  const res = await db.batch<{ like_count?: number; liked?: number }>([
    on
      ? db
          .prepare(
            `INSERT OR IGNORE INTO likes (message_id, voter_id, ip_hash, created_at)
             SELECT ?1, ?2, ?3, ?4
              WHERE EXISTS (SELECT 1 FROM messages WHERE id = ?1 AND status = 'visible')
                AND (SELECT COUNT(*) FROM likes WHERE message_id = ?1 AND ip_hash = ?3 AND voter_id != ?2)
                    < ${LIMITS.likesPerIpPerMessage}
                AND ${withinLimit('likes', '?2', '?3', '?5')}`,
          )
          .bind(messageId, voter, ip, now, now - RATE_WINDOW_SECONDS)
      : db.prepare(`DELETE FROM likes WHERE message_id = ?1 AND voter_id = ?2`).bind(messageId, voter),
    db
      .prepare(
        `UPDATE messages SET like_count = MAX(like_count ${on ? '+' : '-'} changes(), 0) WHERE id = ?1 RETURNING like_count`,
      )
      .bind(messageId),
    db.prepare(`SELECT EXISTS (SELECT 1 FROM likes WHERE message_id = ?1 AND voter_id = ?2) AS liked`).bind(messageId, voter),
  ])
  const liked = res[2]?.results[0]?.liked === 1
  if (on && !liked) return { ok: false, error: 'rate_limit' }
  return { ok: true, likeCount: res[1]?.results[0]?.like_count ?? 0, liked }
}

// ---------- 评论 ----------

export type CommentView = { id: number; lang: string; content: string; createdAt: number }

export async function listComments(db: DB, messageId: number): Promise<CommentView[]> {
  const { results } = await db
    .prepare(
      `SELECT id, lang, content, created_at FROM comments
        WHERE message_id = ?1 AND status = 'visible' ORDER BY id LIMIT 200`,
    )
    .bind(messageId)
    .all<{ id: number; lang: string; content: string; created_at: number }>()
  return results.map((r) => ({ id: r.id, lang: r.lang, content: r.content, createdAt: r.created_at }))
}

/** 写入一条评论。返回 null 表示被限流拦下，或留言已经不可见。 */
export async function createComment(
  db: DB,
  c: { messageId: number; lang: Lang; content: string; voter: string; ip: string; now: number },
): Promise<number | null> {
  const res = await db.batch<{ id: number }>([
    db
      .prepare(
        `INSERT INTO comments (message_id, lang, content, voter_id, ip_hash, created_at)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6
          WHERE EXISTS (SELECT 1 FROM messages WHERE id = ?1 AND status = 'visible')
            AND ${withinLimit('comments', '?4', '?5', '?7')}
         RETURNING id`,
      )
      .bind(c.messageId, c.lang, c.content, c.voter, c.ip, c.now, c.now - RATE_WINDOW_SECONDS),
    // 没插进去时 changes() 是 0，评论数不变
    db.prepare(`UPDATE messages SET comment_count = comment_count + changes() WHERE id = ?1`).bind(c.messageId),
  ])
  return res[0]?.results[0]?.id ?? null
}

type CommentState = { id: number; message_id: number; status: string; reviewed: number }

/** 隐藏一条评论。返回这一次调用是否把它从可见变成了隐藏；评论数只在真的改了状态时减一。 */
async function hideComment(db: DB, c: CommentState, status: 'auto_hidden' | 'hidden'): Promise<boolean> {
  const res = await db.batch<{ id: number }>([
    db.prepare(`UPDATE comments SET status = ?2 WHERE id = ?1 AND status = 'visible' RETURNING id`).bind(c.id, status),
    db
      .prepare(`UPDATE messages SET comment_count = MAX(comment_count - changes(), 0) WHERE id = ?1`)
      .bind(c.message_id),
    ...(status === 'hidden'
      ? [db.prepare(`UPDATE comments SET status = 'hidden' WHERE id = ?1 AND status = 'auto_hidden'`).bind(c.id)]
      : []),
  ])
  return (res[0]?.results.length ?? 0) > 0
}

/** 管理员操作：隐藏或恢复评论。返回所属留言 id 用于清缓存。 */
export async function adminSetCommentStatus(db: DB, id: number, action: 'hide' | 'restore'): Promise<number | null> {
  const c = await db
    .prepare(`SELECT id, message_id, status, reviewed FROM comments WHERE id = ?1`)
    .bind(id)
    .first<CommentState>()
  if (!c) return null
  if (action === 'hide') await hideComment(db, c, 'hidden')
  else {
    await db.batch([
      db.prepare(`UPDATE comments SET status = 'visible' WHERE id = ?1 AND status != 'visible'`).bind(id),
      // 只有真的从隐藏恢复成可见时 changes() 才是 1
      db.prepare(`UPDATE messages SET comment_count = comment_count + changes() WHERE id = ?1`).bind(c.message_id),
      db.prepare(`UPDATE comments SET reviewed = 1 WHERE id = ?1`).bind(id),
    ])
  }
  return c.message_id
}

// ---------- 举报 ----------

export type ReportResult = { ok: true; hidden: boolean; occSlug: string | null; messageId: number } | { ok: false }

/**
 * 举报留言或评论。同一设备或同一 IP 对同一对象只算一次（重复举报照常返回成功，不泄露状态）。
 * 达到阈值且没有被管理员复核过的内容自动隐藏。
 * "没举报过"和每小时限流都写在插入语句里，并发请求不会被重复计数。
 */
export async function report(
  db: DB,
  type: 'message' | 'comment',
  id: number,
  voter: string,
  ip: string,
  now: number,
): Promise<ReportResult> {
  const msg = type === 'message' ? await messageState(db, id) : null
  const com =
    type === 'comment'
      ? await db
          .prepare(`SELECT id, message_id, status, reviewed FROM comments WHERE id = ?1`)
          .bind(id)
          .first<CommentState>()
      : null
  const target = msg ?? com
  if (!target || target.status === 'hidden') return { ok: false }
  const messageId = msg ? msg.id : com!.message_id
  const occSlug = msg?.occ_slug ?? null

  const table = type === 'message' ? 'messages' : 'comments'
  const res = await db.batch<{ report_count: number; status: string; reviewed: number }>([
    db
      .prepare(
        `INSERT OR IGNORE INTO reports (target_type, target_id, voter_id, ip_hash, created_at)
         SELECT ?1, ?2, ?3, ?4, ?5
          WHERE NOT EXISTS (SELECT 1 FROM reports
                             WHERE target_type = ?1 AND target_id = ?2 AND (voter_id = ?3 OR ip_hash = ?4))
            AND ${withinLimit('reports', '?3', '?4', '?6')}`,
      )
      .bind(type, id, voter, ip, now, now - RATE_WINDOW_SECONDS),
    // 用写入后的最新状态判断要不要隐藏，而不是前面读到的旧状态
    db
      .prepare(
        `UPDATE ${table} SET report_count = report_count + changes() WHERE id = ?1 RETURNING report_count, status, reviewed`,
      )
      .bind(id),
  ])
  const row = res[1]?.results[0]
  const shouldHide = !!row && row.report_count >= LIMITS.reportThreshold && row.status === 'visible' && row.reviewed === 0
  let hidden = false
  if (shouldHide) hidden = msg ? await hideMessage(db, msg, 'auto_hidden') : await hideComment(db, com!, 'auto_hidden')
  return { ok: true, hidden, occSlug, messageId }
}

// ---------- 管理 ----------

export type AdminMessage = {
  id: number
  status: string
  reviewed: number
  report_count: number
  content: string
  sentiment: string
  country: string | null
  created_at: number
  occ_name: string
  occ_slug: string
}

export type AdminComment = {
  id: number
  message_id: number
  status: string
  reviewed: number
  report_count: number
  content: string
  created_at: number
}

export type AdminOccupation = { id: number; slug: string; name: string; lang: string; message_count: number; created_at: number }

export async function adminQueue(
  db: DB,
): Promise<{ messages: AdminMessage[]; comments: AdminComment[]; occupations: AdminOccupation[] }> {
  const [m, c, o] = await db.batch([
    db.prepare(
      `SELECT m.id, m.status, m.reviewed, m.report_count, m.content, m.sentiment, m.country, m.created_at,
              o.slug AS occ_slug,
              (SELECT name FROM occupation_names WHERE occupation_id = o.id ORDER BY (lang = 'zh') DESC LIMIT 1) AS occ_name
         FROM messages m JOIN occupations o ON o.id = m.occupation_id
        WHERE m.report_count > 0 OR m.status != 'visible'
        ORDER BY (m.status = 'auto_hidden') DESC, m.id DESC LIMIT 100`,
    ),
    db.prepare(
      `SELECT id, message_id, status, reviewed, report_count, content, created_at FROM comments
        WHERE report_count > 0 OR status != 'visible'
        ORDER BY (status = 'auto_hidden') DESC, id DESC LIMIT 100`,
    ),
    db.prepare(
      `SELECT o.id, o.slug, n.name, n.lang, o.message_count, o.created_at
         FROM occupations o JOIN occupation_names n ON n.occupation_id = o.id
        WHERE o.status = 'pending' ORDER BY o.created_at DESC LIMIT 100`,
    ),
  ])
  return {
    messages: (m?.results ?? []) as AdminMessage[],
    comments: (c?.results ?? []) as AdminComment[],
    occupations: (o?.results ?? []) as AdminOccupation[],
  }
}

/** 管理员操作：通过或隐藏用户填写的职业。隐藏时连同它下面的可见留言一起隐藏，并按汇总扣减计数。 */
export async function adminSetOccupationStatus(db: DB, id: number, action: 'approve' | 'hide'): Promise<string | null> {
  const occ = await db
    .prepare(`SELECT id, slug, status, message_count FROM occupations WHERE id = ?1 AND source = 'user'`)
    .bind(id)
    .first<{ id: number; slug: string; status: string; message_count: number }>()
  if (!occ) return null
  if (action === 'approve') {
    await db.prepare(`UPDATE occupations SET status = 'active' WHERE id = ?1`).bind(id).run()
    return occ.slug
  }
  if (occ.status === 'hidden') return occ.slug

  const { results } = await db
    .prepare(
      `SELECT sentiment, country, COUNT(*) AS c FROM messages
        WHERE occupation_id = ?1 AND status = 'visible' GROUP BY sentiment, country`,
    )
    .bind(id)
    .all<{ sentiment: string; country: string | null; c: number }>()
  const deltas = new Map<string, number>()
  let total = 0
  for (const r of results) {
    total += r.c
    deltas.set(`sentiment:${r.sentiment}`, (deltas.get(`sentiment:${r.sentiment}`) ?? 0) + r.c)
    if (r.country) deltas.set(`country:${r.country}`, (deltas.get(`country:${r.country}`) ?? 0) + r.c)
  }
  if (total > 0) {
    deltas.set('messages', total)
    deltas.set('occupations', 1)
  }
  await db.batch([
    ...[...deltas].map(([key, n]) => upsertCounter(db, key, -n)),
    db.prepare(`UPDATE messages SET status = 'hidden' WHERE occupation_id = ?1 AND status = 'visible'`).bind(id),
    db.prepare(`UPDATE occupations SET status = 'hidden', message_count = 0 WHERE id = ?1`).bind(id),
  ])
  return occ.slug
}
