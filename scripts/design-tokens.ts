// 读取 DESIGN.md 文件头的 YAML，生成 CSS 变量，并提供对比度、色差计算。
// build-design.ts（生成文件）和 test/node/design.test.ts（校验）共用。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'

export type Tokens = {
  color: { light: Record<string, string>; dark: Record<string, string> }
  font: Record<string, string>
  size: Record<string, string>
  space: Record<string, string>
  radius: Record<string, string>
  checks: { 'text-contrast': number; 'graphic-contrast': number; 'sentiment-distance': number }
}

export const DESIGN_PATH = fileURLToPath(new URL('../DESIGN.md', import.meta.url))
export const TOKENS_CSS_PATH = fileURLToPath(new URL('../src/styles/tokens.gen.css', import.meta.url))

export function readTokens(): Tokens {
  const text = readFileSync(DESIGN_PATH, 'utf8')
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text)
  if (!m?.[1]) throw new Error('DESIGN.md 开头没有找到 YAML（应以 --- 开始和结束）')
  return parse(m[1]) as Tokens
}

function block(selector: string, lines: string[], indent = ''): string {
  return `${indent}${selector} {\n${lines.map((l) => `${indent}  ${l}`).join('\n')}\n${indent}}`
}

const vars = (prefix: string, set: Record<string, string>) =>
  Object.entries(set).map(([k, v]) => `--${prefix}${k}: ${v};`)

export function renderCss(t: Tokens): string {
  if (Object.keys(t.color.light).join(',') !== Object.keys(t.color.dark).join(',')) {
    throw new Error('浅色和深色两套颜色的变量名或顺序不一致')
  }
  return [
    '/* 由 pnpm design 从 DESIGN.md 生成，不要手工修改。 */',
    block(':root', [
      'color-scheme: light dark;',
      ...vars('', t.color.light),
      ...vars('font-', t.font),
      ...vars('fs-', t.size),
      ...vars('sp-', t.space),
      ...vars('r-', t.radius),
    ]),
    `@media (prefers-color-scheme: dark) {\n${block(':root', vars('', t.color.dark), '  ')}\n}`,
    '',
  ].join('\n\n')
}

// ---- 颜色计算 ----

function rgb(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{6})$/i.exec(hex)
  if (!m?.[1]) throw new Error(`色值必须是 #RRGGBB：${hex}`)
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

const linear = (c: number) => {
  const s = c / 255
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex)
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

/** WCAG 对比度 */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

function lab(hex: string): [number, number, number] {
  const [r, g, b] = rgb(hex).map(linear) as [number, number, number]
  const x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b
  const z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883
  const f = (v: number) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116)
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))]
}

/** CIE76 色差 */
export function deltaE(a: string, b: string): number {
  const [l1, a1, b1] = lab(a)
  const [l2, a2, b2] = lab(b)
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2)
}

export const SENTIMENT_KEYS = ['s-optimistic', 's-cautious', 's-mixed', 's-worried', 's-indifferent'] as const

export type CheckFailure = { theme: string; what: string; value: number; min: number }

/** 按 DESIGN.md 第 8 节逐项检查，返回不达标的项 */
export function checkTokens(t: Tokens): CheckFailure[] {
  const failures: CheckFailure[] = []
  for (const theme of ['light', 'dark'] as const) {
    const c = t.color[theme]
    const get = (k: string) => {
      const v = c[k]
      if (!v) throw new Error(`${theme} 缺少颜色 ${k}`)
      return v
    }
    const need = (fg: string, bg: string, min: number) => {
      const value = contrast(get(fg), get(bg))
      if (value < min) failures.push({ theme, what: `${fg} / ${bg} 对比度`, value, min })
    }
    for (const bg of ['bg', 'surface', 'surface-2']) {
      need('ink', bg, t.checks['text-contrast'])
      need('ink-muted', bg, t.checks['text-contrast'])
    }
    need('on-button', 'button', t.checks['text-contrast'])
    need('danger', 'surface', t.checks['text-contrast'])
    need('danger', 'bg', t.checks['text-contrast'])
    for (const g of [...SENTIMENT_KEYS, 'border-strong', 'focus']) {
      need(g, 'bg', t.checks['graphic-contrast'])
      need(g, 'surface', t.checks['graphic-contrast'])
    }
    for (let i = 0; i < SENTIMENT_KEYS.length; i++) {
      for (let j = i + 1; j < SENTIMENT_KEYS.length; j++) {
        const a = SENTIMENT_KEYS[i]!
        const b = SENTIMENT_KEYS[j]!
        const value = deltaE(get(a), get(b))
        if (value < t.checks['sentiment-distance']) {
          failures.push({ theme, what: `${a} / ${b} 色差`, value, min: t.checks['sentiment-distance'] })
        }
      }
    }
  }
  return failures
}
