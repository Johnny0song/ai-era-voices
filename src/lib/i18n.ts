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

/** 按浏览器的 Accept-Language 选语言：排在最前的受支持语言 */
export function pickLang(acceptLanguage: string | undefined | null): Lang {
  const prefs = (acceptLanguage ?? '')
    .split(',')
    .map((part) => {
      const [tag = '', q] = part.trim().split(';q=')
      return { tag: tag.toLowerCase(), q: q === undefined ? 1 : Number(q) || 0 }
    })
    .sort((a, b) => b.q - a.q)
  for (const { tag } of prefs) {
    const base = tag.split('-')[0]
    if (isLang(base)) return base
  }
  return 'en'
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

export function formatNumber(lang: Lang, n: number): string {
  return n.toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-US')
}
