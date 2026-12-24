// 网站图标：三个文件都在 public/ 根目录，矢量图里没有脚本和外部引用。
import { existsSync, readFileSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const FILES = ['favicon.svg', 'favicon-192.png', 'apple-touch-icon.png']

describe('网站图标', () => {
  it('三个图标文件都在 public/ 里，不是空文件', () => {
    for (const name of FILES) {
      expect(existsSync(`public/${name}`), name).toBe(true)
      expect(statSync(`public/${name}`).size, name).toBeGreaterThan(200)
    }
  })

  it('矢量图标里没有脚本和外部引用', () => {
    const svg = readFileSync('public/favicon.svg', 'utf8')
    expect(svg).toMatch(/^<svg /)
    expect(svg).not.toMatch(/<script|href=|url\(|on[a-z]+=/i)
  })

  it('图片确实是 PNG', () => {
    for (const name of FILES.filter((n) => n.endsWith('.png'))) {
      expect(readFileSync(`public/${name}`).subarray(1, 4).toString('latin1'), name).toBe('PNG')
    }
  })
})
