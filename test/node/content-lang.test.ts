import { describe, expect, it } from 'vitest'
import { contentLang } from '../../src/lib/i18n'

describe('正文语言判断', () => {
  it.each([
    ['For primary school teachers, the focus is on helping students.', 'zh', 'en'],
    ['AI coding的能力越来越强，技术壁垒被打破', 'en', 'zh'],
    ['我用 ChatGPT 写周报', 'en', 'zh'],
    ['It helps a lot 😀', 'en', 'en'],
    // 分不清的沿用存的值，不乱猜
    ['仕事のやり方が変わりました', 'en', 'en'],
    ['123 !!!', 'zh', 'zh'],
  ])('%s（存 %s）→ %s', (text, stored, expected) => {
    expect(contentLang(text, stored)).toBe(expected)
  })
})
