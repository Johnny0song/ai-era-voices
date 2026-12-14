import type { Lang } from './constants'

/** ISO 3166-1 两位代码 */
const CODES =
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
  'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR ' +
  'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP ' +
  'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT ' +
  'MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW ' +
  'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ ' +
  'UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'

const CODE_SET = new Set(CODES.split(' '))

export function isCountryCode(code: string): boolean {
  return CODE_SET.has(code)
}

const LOCALE: Record<Lang, string> = { zh: 'zh-Hans-CN', en: 'en' }
const nameCache = new Map<Lang, Map<string, string>>()

function names(lang: Lang): Map<string, string> {
  let m = nameCache.get(lang)
  if (!m) {
    m = new Map()
    let display: Intl.DisplayNames | null = null
    try {
      display = new Intl.DisplayNames([LOCALE[lang]], { type: 'region' })
    } catch {
      display = null
    }
    for (const code of CODE_SET) m.set(code, display?.of(code) ?? code)
    nameCache.set(lang, m)
  }
  return m
}

export function countryName(lang: Lang, code: string | null): string | null {
  if (!code) return null
  return names(lang).get(code) ?? null
}

const optionCache = new Map<Lang, { code: string; name: string }[]>()

/** 下拉框用的国家/地区列表，按名称排序；每个语言只算一次 */
export function countryOptions(lang: Lang): { code: string; name: string }[] {
  let list = optionCache.get(lang)
  if (!list) {
    const collator = new Intl.Collator(LOCALE[lang])
    list = [...names(lang)].map(([code, name]) => ({ code, name })).sort((a, b) => collator.compare(a.name, b.name))
    optionCache.set(lang, list)
  }
  return list
}
