// 职业搜索：索引是一个静态 JSON（[slug, 名称, 别名[]]），第一次聚焦时加载，在浏览器里匹配。
// 不走数据库：免费额度下数据库模糊查询撑不住。
import { search, toEntries, type Entry } from './search-core'
import { lang, t } from './shared'

function initOne(root: HTMLElement): void {
  const input = root.querySelector<HTMLInputElement>('.search-input')
  const list = root.querySelector<HTMLUListElement>('.search-list')
  const status = root.querySelector<HTMLElement>('.search-status')
  const indexUrl = root.dataset.index
  if (!input || !list || !status || !indexUrl) return

  let entries: Entry[] | null = null
  let loading: Promise<void> | null = null
  let active = -1

  const load = () => {
    loading ??= fetch(indexUrl)
      .then((res) => {
        if (!res.ok) throw new Error(String(res.status))
        return res.json() as Promise<[string, string, string[]][]>
      })
      .then((raw) => {
        entries = toEntries(raw)
        status.textContent = ''
        render()
      })
      .catch(() => {
        loading = null
        status.textContent = t('search.failed')
      })
    return loading
  }

  const options = () => [...list.querySelectorAll<HTMLAnchorElement>('a')]

  const setActive = (index: number) => {
    const opts = options()
    active = opts.length ? (index + opts.length) % opts.length : -1
    opts.forEach((a, i) => a.parentElement?.setAttribute('aria-selected', String(i === active)))
    const current = opts[active]?.parentElement
    if (current) {
      input.setAttribute('aria-activedescendant', current.id)
      current.scrollIntoView({ block: 'nearest' })
    } else input.removeAttribute('aria-activedescendant')
  }

  const close = () => {
    list.hidden = true
    input.setAttribute('aria-expanded', 'false')
    input.removeAttribute('aria-activedescendant')
    active = -1
  }

  const addOption = (index: number, href: string, label: string, note?: string, extraClass?: string) => {
    const li = document.createElement('li')
    li.id = `occ-opt-${index}`
    li.setAttribute('role', 'option')
    li.setAttribute('aria-selected', 'false')
    if (extraClass) li.className = extraClass
    const a = document.createElement('a')
    a.href = href
    a.tabIndex = -1
    const name = document.createElement('span')
    name.textContent = label
    a.append(name)
    if (note) {
      const small = document.createElement('span')
      small.className = 'search-alias'
      small.textContent = note
      a.append(small)
    }
    li.append(a)
    list.append(li)
  }

  function render(): void {
    const query = input!.value.trim()
    list!.replaceChildren()
    active = -1
    if (!query) return close()
    if (!entries) {
      status!.textContent = t('search.loading')
      void load()
      return
    }
    const hits = search(entries, query)
    hits.forEach((h, i) =>
      addOption(i, `/${lang}/o/${h.entry.slug}`, h.entry.name, h.alias ? `${t('search.alias')} ${h.alias}` : undefined),
    )
    // 最后一项固定是"自己填写"
    addOption(
      hits.length,
      `/${lang}/new?name=${encodeURIComponent(query)}`,
      hits.length ? t('search.custom', { q: query }) : t('search.customEmpty'),
      undefined,
      'search-custom',
    )
    list!.hidden = false
    input!.setAttribute('aria-expanded', 'true')
  }

  input.addEventListener('focus', () => void load(), { once: true })
  input.addEventListener('input', render)
  input.addEventListener('focus', () => {
    if (input.value.trim()) render()
  })
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      if (list.hidden) render()
      ev.preventDefault()
      setActive(active + (ev.key === 'ArrowDown' ? 1 : -1))
    } else if (ev.key === 'Enter') {
      const opts = options()
      const target = opts[active] ?? opts[0]
      if (target && !list.hidden) {
        ev.preventDefault()
        window.location.href = target.href
      }
    } else if (ev.key === 'Escape') close()
  })
  // 点击选项时不让输入框先失焦把列表关掉
  list.addEventListener('mousedown', (ev) => ev.preventDefault())
  input.addEventListener('blur', () => window.setTimeout(close, 120))
}

export function initSearch(): void {
  document.querySelectorAll<HTMLElement>('[data-search]').forEach(initOne)
}
