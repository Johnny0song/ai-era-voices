// 职业搜索的匹配和排序。用真实的搜索索引（pnpm occupations 生成）验证常见职业词能搜到。
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { normalize, search, toEntries } from '../../src/client/search-core'

const sample = toEntries([
  ['software-developer', 'software developer', ['software engineer', 'programmer']],
  ['embedded-systems-software-developer', 'embedded systems software developer', []],
  ['nurse-responsible-for-general-care', 'nurse responsible for general care', ['nurse', 'registered nurse']],
  ['nursery-school-head-teacher', 'nursery school head teacher', []],
  ['advanced-nurse-practitioner', 'advanced nurse practitioner', []],
])

const slugs = (q: string) => search(sample, q).map((h) => h.entry.slug)

describe('搜索排序', () => {
  it('名称完全相同排第一', () => {
    expect(slugs('software developer')[0]).toBe('software-developer')
  })

  it('别名完全相同优先于名称里只是包含这个词', () => {
    expect(slugs('nurse')[0]).toBe('nurse-responsible-for-general-care')
    expect(slugs('nurse')).toContain('advanced-nurse-practitioner')
    expect(search(sample, 'programmer')[0]).toMatchObject({ alias: 'programmer' })
  })

  it('不分大小写、全角半角，忽略多余空格', () => {
    expect(normalize('  Ｓoftware   DEVELOPER ')).toBe('software developer')
    expect(slugs('  SOFTWARE   Developer')[0]).toBe('software-developer')
  })

  it('多个词不相邻时，每个词都出现才算命中', () => {
    expect(slugs('embedded developer')).toEqual(['embedded-systems-software-developer'])
    expect(slugs('embedded nurse')).toEqual([])
  })

  it('空查询没有结果，结果最多 8 条', () => {
    expect(search(sample, '   ')).toEqual([])
    const many = toEntries(Array.from({ length: 30 }, (_, i) => [`s${i}`, `sales role ${i}`, []] as [string, string, string[]]))
    expect(search(many, 'sales')).toHaveLength(8)
  })
})

const indexPath = (lang: string) => fileURLToPath(new URL(`../../public/data/occupations.${lang}.json`, import.meta.url))

describe.runIf(existsSync(indexPath('zh')) && existsSync(indexPath('en')))('真实索引', () => {
  const load = (lang: string) => toEntries(JSON.parse(readFileSync(indexPath(lang), 'utf8')) as [string, string, string[]][])
  const zh = load('zh')
  const en = load('en')

  it('两种语言的索引包含同样的职业，数量在预期范围', () => {
    expect(zh.length).toBe(en.length)
    expect(zh.length).toBeGreaterThan(2900)
    expect(new Set(zh.map((e) => e.slug)).size).toBe(zh.length)
  })

  it.each([
    ['程序员', 'software-developer'],
    ['护士', 'nurse-responsible-for-general-care'],
    ['外卖骑手', 'food-delivery-rider'],
    ['外卖', 'food-delivery-rider'],
    ['网约车司机', 'ride-hailing-driver'],
    ['快递员', 'parcel-courier'],
    ['公务员', 'civil-service-administrative-officer'],
    ['大学生', 'university-student'],
    ['退休', 'retiree'],
    ['律师', 'lawyer'],
    ['software developer', 'software-developer'],
  ])('中文搜"%s"第一条是 %s', (q, slug) => {
    expect(search(zh, q)[0]?.entry.slug).toBe(slug)
  })

  it.each([
    ['农民', 'mixed-farmer'],
    ['老师', 'primary-school-teacher'],
    ['医生', 'general-practitioner'],
    ['主播', 'livestreamer'],
    ['前端', 'user-interface-developer'],
    ['空姐', 'flight-attendant'],
    ['人事', 'human-resources-officer'],
    ['自媒体', 'content-creator'],
  ])('中文搜"%s"的结果里有 %s', (q, slug) => {
    expect(search(zh, q).map((h) => h.entry.slug)).toContain(slug)
  })

  it.each([
    ['nurse', 'nurse-responsible-for-general-care'],
    ['software engineer', 'software-developer'],
    ['lawyer', 'lawyer'],
    ['truck driver', 'cargo-vehicle-driver'],
    ['freelancer', 'freelancer'],
    ['prompt engineer', 'prompt-engineer'],
  ])('英文搜"%s"第一条是 %s', (q, slug) => {
    expect(search(en, q)[0]?.entry.slug).toBe(slug)
  })

  it.each([
    ['teacher', 'primary-school-teacher'],
    ['doctor', 'general-practitioner'],
    ['farmer', 'mixed-farmer'],
    ['student', 'university-student'],
  ])('英文搜"%s"的结果里有 %s', (q, slug) => {
    expect(search(en, q).map((h) => h.entry.slug)).toContain(slug)
  })
})
