// 设计规范检查，对应 DESIGN.md 第 8 节。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { checkTokens, contrast, deltaE, readTokens, renderCss, TOKENS_CSS_PATH } from '../../scripts/design-tokens'

const tokens = readTokens()

describe('设计规范', () => {
  it('计算函数本身是对的（否则下面的检查会形同虚设）', () => {
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 1)
    expect(contrast('#777777', '#FFFFFF')).toBeCloseTo(4.48, 1)
    expect(deltaE('#FF0000', '#FF0000')).toBe(0)
    expect(deltaE('#FF0000', '#00FF00')).toBeGreaterThan(80)
  })

  it('检查确实能发现不达标的颜色', () => {
    const bad = structuredClone(tokens)
    bad.color.light['ink-muted'] = '#C8C8C8'
    bad.color.dark['s-mixed'] = bad.color.dark['s-worried']!
    const what = checkTokens(bad).map((f) => `${f.theme} ${f.what}`)
    expect(what).toContain('light ink-muted / bg 对比度')
    expect(what).toContain('dark s-mixed / s-worried 色差')
  })

  it('浅色和深色的对比度、感受色区分度全部达标', () => {
    expect(checkTokens(tokens)).toEqual([])
  })

  it('tokens.gen.css 和 DESIGN.md 一致（过期请运行 pnpm design）', () => {
    expect(readFileSync(TOKENS_CSS_PATH, 'utf8')).toBe(renderCss(tokens))
  })

  it('app.css 里不直接写色值，只用变量', () => {
    const css = readFileSync(fileURLToPath(new URL('../../src/styles/app.css', import.meta.url)), 'utf8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    )
    expect(css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([])
    expect(css.match(/\b(rgba?|hsla?|oklch|oklab)\(/g) ?? []).toEqual([])
  })

  it('app.css 里用到的变量都在 DESIGN.md 里定义过', () => {
    const css = readFileSync(fileURLToPath(new URL('../../src/styles/app.css', import.meta.url)), 'utf8')
    const defined = new Set([...renderCss(tokens).matchAll(/--([a-z0-9-]+):/g)].map((m) => m[1]))
    const used = new Set([...css.matchAll(/var\(--([a-z0-9-]+)/g)].map((m) => m[1]))
    expect([...used].filter((v) => !defined.has(v))).toEqual([])
  })
})
