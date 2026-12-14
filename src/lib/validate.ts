import { LANGS, LIMITS, SENTIMENTS, type Lang, type Sentiment } from './constants'
import { isCountryCode } from './countries'

/** 错误码，对应文案 err.<code> */
export type ErrorCode =
  | 'bad_request'
  | 'content_short'
  | 'content_long'
  | 'content_url'
  | 'sentiment'
  | 'tags'
  | 'occupation'
  | 'occupation_name'
  | 'country'
  | 'turnstile'
  | 'turnstile_config'
  | 'server_config'
  | 'rate_limit'
  | 'like_limit'
  | 'not_found'
  | 'forbidden'

export type Result<T> = { ok: true; value: T } | { ok: false; error: ErrorCode }

const URL_PATTERN =
  /(https?:\/\/|www\.|\b[a-z0-9-]{2,}\.(com|net|org|cn|io|ru|xyz|top|cc|me|co|info|biz|shop|site|vip|app|link|ly|tv|club|online|store)\b)/i

/** 正文里是否带网址。留言不允许带链接，这是挡广告最省事的一道。 */
export function containsUrl(text: string): boolean {
  return URL_PATTERN.test(text)
}

/** 统一换行、去掉控制字符和首尾空白、压缩多余空行 */
export function cleanText(input: string): string {
  return input
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F​-‏‪-‮⁠-⁤﻿]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** 按字符（码点）计数，中文一个字算一个 */
export function charLength(text: string): number {
  return [...text].length
}

function checkText(raw: unknown, min: number, max: number): Result<string> {
  if (typeof raw !== 'string') return { ok: false, error: 'bad_request' }
  const text = cleanText(raw)
  const len = charLength(text)
  if (len < min) return { ok: false, error: 'content_short' }
  if (len > max) return { ok: false, error: 'content_long' }
  if (containsUrl(text)) return { ok: false, error: 'content_url' }
  return { ok: true, value: text }
}

export function parseLang(raw: unknown): Lang {
  return typeof raw === 'string' && (LANGS as readonly string[]).includes(raw) ? (raw as Lang) : 'en'
}

export type MessageInput = {
  lang: Lang
  /** 已有职业的 slug；和 customOccupation 二选一 */
  occupation: string | null
  customOccupation: string | null
  country: string | null
  sentiment: Sentiment
  tags: string[]
  content: string
}

export function parseMessageInput(body: unknown): Result<MessageInput> {
  if (typeof body !== 'object' || body === null) return { ok: false, error: 'bad_request' }
  const b = body as Record<string, unknown>

  const content = checkText(b.content, LIMITS.contentMin, LIMITS.contentMax)
  if (!content.ok) return content

  if (typeof b.sentiment !== 'string' || !(SENTIMENTS as readonly string[]).includes(b.sentiment)) {
    return { ok: false, error: 'sentiment' }
  }

  if (!Array.isArray(b.tags) || b.tags.some((x) => typeof x !== 'string')) return { ok: false, error: 'tags' }
  const tags = [...new Set(b.tags as string[])]
  if (tags.length < LIMITS.tagsMin || tags.length > LIMITS.tagsMax) return { ok: false, error: 'tags' }

  let country: string | null = null
  if (b.country !== undefined && b.country !== null && b.country !== '') {
    if (typeof b.country !== 'string' || !isCountryCode(b.country)) return { ok: false, error: 'country' }
    country = b.country
  }

  let occupation: string | null = null
  let customOccupation: string | null = null
  if (typeof b.occupation === 'string' && b.occupation !== '') {
    if (!/^[a-z0-9-]{1,120}$/.test(b.occupation)) return { ok: false, error: 'occupation' }
    occupation = b.occupation
  } else if (typeof b.custom_occupation === 'string') {
    const name = cleanText(b.custom_occupation).replace(/\s+/g, ' ')
    const len = charLength(name)
    if (len < 2 || len > LIMITS.occupationNameMax || containsUrl(name)) return { ok: false, error: 'occupation_name' }
    customOccupation = name
  } else {
    return { ok: false, error: 'occupation' }
  }

  return {
    ok: true,
    value: {
      lang: parseLang(b.lang),
      occupation,
      customOccupation,
      country,
      sentiment: b.sentiment as Sentiment,
      tags,
      content: content.value,
    },
  }
}

export function parseCommentInput(body: unknown): Result<{ lang: Lang; content: string }> {
  if (typeof body !== 'object' || body === null) return { ok: false, error: 'bad_request' }
  const b = body as Record<string, unknown>
  const content = checkText(b.content, LIMITS.commentMin, LIMITS.commentMax)
  if (!content.ok) return content
  return { ok: true, value: { lang: parseLang(b.lang), content: content.value } }
}

export function parseId(raw: unknown): number | null {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d{1,12}$/.test(raw) ? Number(raw) : NaN
  return Number.isSafeInteger(n) && n > 0 ? n : null
}
