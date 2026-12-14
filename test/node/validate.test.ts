import { describe, expect, it } from 'vitest'
import { pickLang } from '../../src/lib/i18n'
import { networkKey } from '../../src/lib/network'
import { charLength, cleanText, containsUrl, parseId } from '../../src/lib/validate'

describe('文本校验', () => {
  it('识别各种写法的网址', () => {
    for (const s of ['http://a.b', 'HTTPS://X.Y/z', 'see www.example.org now', 'buy at cheap-pills.shop', 'visit my-site.com/abc']) {
      expect(containsUrl(s), s).toBe(true)
    }
  })

  it('正常的句子不会被误判成网址', () => {
    for (const s of [
      'I use AI every day. It helps, e.g. with emails.',
      '我用 Node.js 和 Vue 写前端，AI 帮我写了 80% 的代码',
      '效率提升了3.5倍，version 2.0 更好用',
      'Mr. Smith said so... really?',
      'co-pilot is fine. no complaints',
    ]) {
      expect(containsUrl(s), s).toBe(false)
    }
  })

  it('清理控制字符、零宽字符和多余空行', () => {
    expect(cleanText('  a​b\r\n\r\n\r\n\r\nc\u0007  ')).toBe('ab\n\nc')
  })

  it('按字符计数，中文和表情各算一个', () => {
    expect(charLength('你好AI')).toBe(4)
    expect(charLength('👍🏽')).toBe(2)
  })

  it('id 只接受正整数', () => {
    expect(parseId('42')).toBe(42)
    for (const bad of ['0', '-1', '1.5', 'abc', '', '99999999999999999999', null, undefined]) {
      expect(parseId(bad), String(bad)).toBeNull()
    }
  })
})

describe('语言选择', () => {
  it('取浏览器首选的受支持语言，都不支持时用英文', () => {
    expect(pickLang('zh-TW,zh;q=0.9')).toBe('zh')
    expect(pickLang('en-US,en;q=0.9,zh;q=0.8')).toBe('en')
    expect(pickLang('ja,zh;q=0.5,en;q=0.9')).toBe('en')
    expect(pickLang('ja,ko')).toBe('en')
    expect(pickLang(null)).toBe('en')
  })
})

describe('网络标识（限流和去重用）', () => {
  it('IPv4 用完整地址', () => {
    expect(networkKey('203.0.113.7')).toBe('203.0.113.7')
    expect(networkKey('203.0.113.7')).not.toBe(networkKey('203.0.113.8'))
  })

  it('IPv6 只看前 64 位：同一网段的不同地址、不同写法得到同一个标识', () => {
    const same = [
      '2001:db8:1:2::1',
      '2001:db8:1:2:ffff:ffff:ffff:ffff',
      '2001:0DB8:0001:0002:0000:0000:0000:0001',
      '2001:db8:1:2:a::',
    ]
    expect(new Set(same.map(networkKey))).toEqual(new Set(['2001:db8:1:2::/64']))
    expect(networkKey('2001:db8:1:3::1')).toBe('2001:db8:1:3::/64')
    expect(networkKey('2001:db8::1')).toBe('2001:db8:0:0::/64')
    expect(networkKey('::1')).toBe('0:0:0:0::/64')
  })

  it('IPv4 映射地址按 IPv4 算；认不出来的原样返回', () => {
    expect(networkKey('::ffff:203.0.113.7')).toBe('203.0.113.7')
    expect(networkKey('unknown')).toBe('unknown')
    expect(networkKey('not:an:address')).toBe('not:an:address')
  })
})
