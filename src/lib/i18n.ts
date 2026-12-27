import en from '../locales/en.json'
import zh from '../locales/zh.json'
import { LANGS, type Lang } from './constants'

const DICT: Record<Lang, Record<string, string>> = { zh, en }

export function isLang(x: string | undefined): x is Lang {
  return (LANGS as readonly string[]).includes(x ?? '')
}

/** 取文案；{name} 形式的占位符用 vars 替换。缺键时返回键名，方便发现遗漏。 */
export function t(lang: Lang, key: string, vars?: Record<string, string | number>): string {
  let s = DICT[lang][key] ?? DICT.en[key] ?? key
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v))
  return s
}

export function otherLang(lang: Lang): Lang {
  return lang === 'zh' ? 'en' : 'zh'
}

export function formatDate(lang: Lang, unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000)
  const y = d.getUTCFullYear()
  const m = d.getUTCMonth() + 1
  const day = d.getUTCDate()
  if (lang === 'zh') return `${y}年${m}月${day}日`
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  return `${MONTHS[m - 1]} ${day}, ${y}`
}

/**
 * 正文实际用的语言。库里存的 lang 是发布时页面的语言，在中文页写英文的人不少，所以显示时按正文判断。
 * 只分得清中文和拉丁字母：有假名、谚文等其他文字，或者没有文字时，沿用存的值。
 */
export function contentLang(text: string, stored: string): string {
  if (/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Arabic}\p{Script=Cyrillic}]/u.test(text)) return stored
  const han = (text.match(/\p{Script=Han}/gu) ?? []).length
  const words = (text.match(/\p{Script=Latin}+/gu) ?? []).length
  if (han === 0 && words === 0) return stored
  if (han >= words) return 'zh'
  return stored === 'zh' ? 'en' : stored
}

export function formatNumber(lang: Lang, n: number): string {
  return n.toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-US')
}
