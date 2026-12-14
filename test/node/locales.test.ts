// 文案检查：中英文的键必须完全一致，代码里用到的键必须存在。
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import en from '../../src/locales/en.json'
import zh from '../../src/locales/zh.json'
import { SENTIMENTS } from '../../src/lib/constants'

const root = fileURLToPath(new URL('../../', import.meta.url))

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(name) ? [path] : []
  })
}

describe('文案', () => {
  it('中文和英文的键完全一致', () => {
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort())
  })

  it('没有空文案，占位符两边一致', () => {
    for (const key of Object.keys(zh) as (keyof typeof zh)[]) {
      expect(zh[key].trim(), key).not.toBe('')
      expect(en[key].trim(), key).not.toBe('')
      const vars = (s: string) => (s.match(/\{[a-z]+\}/g) ?? []).sort()
      expect(vars(en[key]), key).toEqual(vars(zh[key]))
    }
  })

  it('每种整体感受、每个主题标签、每个错误码都有文案', () => {
    for (const s of SENTIMENTS) expect(zh, s).toHaveProperty([`sentiment.${s}`])
    const migrations = readdirSync(join(root, 'migrations'))
      .map((f) => readFileSync(join(root, 'migrations', f), 'utf8'))
      .join('\n')
    const slugs = [...migrations.matchAll(/\(\d+,\s*'([a-z-]+)',\s*\d+\)/g)].map((m) => m[1]!)
    expect(slugs.length).toBeGreaterThanOrEqual(11)
    for (const slug of slugs) expect(zh, slug).toHaveProperty([`tag.${slug}`])

    const validate = readFileSync(join(root, 'src/lib/validate.ts'), 'utf8')
    const block = /export type ErrorCode =([\s\S]*?)\n\n/.exec(validate)?.[1] ?? ''
    const codes = [...block.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!)
    expect(codes.length).toBeGreaterThan(10)
    for (const code of codes) expect(zh, code).toHaveProperty([`err.${code}`])
  })

  it('代码里写死的文案键都存在', () => {
    const missing: string[] = []
    for (const file of sourceFiles(join(root, 'src'))) {
      const text = readFileSync(file, 'utf8')
      // t(lang, 'key') / t('key') / 列表里的 'a.b' 形式的键
      for (const m of text.matchAll(/\bt\(\s*(?:lang\s*,\s*)?'([a-zA-Z0-9_.-]+)'/g)) {
        if (!(m[1]! in zh)) missing.push(`${file.replace(root, '')}: ${m[1]}`)
      }
    }
    expect(missing).toEqual([])
  })
})
