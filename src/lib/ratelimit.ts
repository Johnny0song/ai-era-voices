import { RATE } from './constants'

type Table = keyof typeof RATE

/** 限流窗口：一小时 */
export const RATE_WINDOW_SECONDS = 3600

/**
 * 过去一小时内，这个设备或这个 IP 的写入次数是否已到上限。
 * 只用来在写入前给出明确的错误提示；真正的拦截靠 withinLimit() 写进插入语句里的条件。
 */
export async function overLimit(db: D1Database, table: Table, voter: string, ip: string, now: number): Promise<boolean> {
  const since = now - RATE_WINDOW_SECONDS
  const row = await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM ${table} WHERE voter_id = ?1 AND created_at > ?3) AS v,
         (SELECT COUNT(*) FROM ${table} WHERE ip_hash  = ?2 AND created_at > ?3) AS i`,
    )
    .bind(voter, ip, since)
    .first<{ v: number; i: number }>()
  const limit = RATE[table]
  return (row?.v ?? 0) >= limit.voter || (row?.i ?? 0) >= limit.ip
}

/**
 * 限流条件的 SQL 片段，放进 `INSERT ... SELECT ... WHERE` 里。
 * "先查数量、再写入"是两步，同时到达的请求查到的数量都还没变，会一起通过；
 * 把条件写进插入语句本身，数据库一次只执行一条语句，并发请求就绕不过去。
 * 参数是语句里的占位符（如 '?6'），since 是一小时前的时间戳；上限是内部常量，直接写进 SQL。
 */
export function withinLimit(table: Table, voterParam: string, ipParam: string, sinceParam: string): string {
  const limit = RATE[table]
  return `(SELECT COUNT(*) FROM ${table} WHERE voter_id = ${voterParam} AND created_at > ${sinceParam}) < ${limit.voter}
      AND (SELECT COUNT(*) FROM ${table} WHERE ip_hash = ${ipParam} AND created_at > ${sinceParam}) < ${limit.ip}`
}
