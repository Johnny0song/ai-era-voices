// 纯函数，不依赖 Workers 运行环境，方便单独测试。

/**
 * 限流和去重用的"网络标识"。IPv4 用完整地址；IPv6 只取前 64 位：
 * 一条宽带或一部手机通常拿到整个 /64 网段，后 64 位可以随便换，按完整地址算等于没有限制。
 */
export function networkKey(ip: string): string {
  const addr = ip.trim().toLowerCase()
  if (!addr.includes(':')) return addr
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(addr)
  if (mapped?.[1]) return mapped[1]
  const [head = '', tail] = addr.split('::')
  const front = head ? head.split(':') : []
  const back = tail ? tail.split(':') : []
  const groups =
    tail === undefined ? front : [...front, ...Array<string>(Math.max(8 - front.length - back.length, 0)).fill('0'), ...back]
  if (groups.length < 4 || groups.slice(0, 4).some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return addr
  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`
}
