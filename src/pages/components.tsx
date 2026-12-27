// 页面共用组件。写法以根目录 DESIGN.md 为准。
// 页面会被边缘缓存：这里不能渲染任何因人而异的内容。
// 内容安全策略不允许内联样式，所以不写 style 属性；比例用 SVG 的几何属性表达。
import { raw } from 'hono/html'
import type { Child, FC } from 'hono/jsx'
import { ENOUGH_FOR_STATS, LIMITS, SENTIMENTS, type Lang, type Sentiment } from '../lib/constants'
import { countryName, countryOptions } from '../lib/countries'
import { contentLang, formatDate, formatNumber, otherLang, t } from '../lib/i18n'
import type { MessageView } from '../lib/queries'

// ---------- 图标（内联 SVG，装饰性，对读屏隐藏） ----------

const Icon: FC<{ d: string; class?: string }> = ({ d, class: cls }) => (
  <svg
    class={`icon ${cls ?? ''}`}
    viewBox="0 0 24 24"
    width="20"
    height="20"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path d={d} />
  </svg>
)

const ICON = {
  search: 'M21 21l-4.3-4.3M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0Z',
  heart:
    'M12 20.5s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.7c0 5.6-7.5 10.2-7.5 10.2Z',
  comment: 'M20 12a7.5 7.5 0 0 1-11 6.6L4 20l1.4-4.6A7.5 7.5 0 1 1 20 12Z',
}

// ---------- 布局 ----------

/** 浏览器脚本要用到的文案 */
const CLIENT_KEYS = [
  'search.custom',
  'search.customEmpty',
  'search.loading',
  'search.failed',
  'search.alias',
  'card.reported',
  'card.reportConfirm',
  'form.submit',
  'form.submitting',
  'form.tagsFull',
  'msg.commentSubmit',
  'msg.commentSubmitting',
  'err.network',
  'err.content_short',
  'err.content_long',
  'err.content_url',
  'err.sentiment',
  'err.tags',
  'err.occupation_name',
  'err.turnstile',
]

function jsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
}

export type LayoutProps = {
  lang: Lang
  origin: string
  /** 语言前缀之后的路径，首页为空串，例如 /o/nurse */
  path: string
  title: string
  description: string
  noindex?: boolean
  wide?: boolean
  /** 页面里有需要人机验证的表单时传入站点密钥 */
  turnstileKey?: string
  /** 页面里有举报按钮时传入站点密钥：举报时才按需加载人机验证，不在每次打开页面时加载 */
  siteKey?: string
  children?: Child
}

export const Layout: FC<LayoutProps> = (p) => {
  const { lang } = p
  const other = otherLang(lang)
  const url = (l: Lang) => `${p.origin}/${l}${p.path}`
  const strings = Object.fromEntries(CLIENT_KEYS.map((k) => [k, t(lang, k)]))
  return (
    <html lang={lang === 'zh' ? 'zh-Hans' : 'en'}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{p.title}</title>
        <meta name="description" content={p.description} />
        {p.noindex ? <meta name="robots" content="noindex" /> : null}
        <link rel="canonical" href={url(lang)} />
        <link rel="alternate" hreflang="zh-Hans" href={url('zh')} />
        <link rel="alternate" hreflang="en" href={url('en')} />
        <link rel="alternate" hreflang="x-default" href={url('en')} />
        <meta property="og:title" content={p.title} />
        <meta property="og:description" content={p.description} />
        <meta property="og:type" content="website" />
        <meta property="og:url" content={url(lang)} />
        {/* 图标放在 public/ 根目录（不在 assets/ 里：打包会清空那个目录）。192 的图片给不认矢量图标的浏览器，180 的方形给手机主屏幕 */}
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="icon" href="/favicon-192.png" type="image/png" sizes="192x192" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <link rel="stylesheet" href="/assets/app.css" />
        <script type="module" src="/assets/app.js"></script>
        {p.turnstileKey ? (
          <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>
        ) : null}
      </head>
      <body data-lang={lang} data-sitekey={p.siteKey ?? p.turnstileKey}>
        <a class="skip-link" href="#main">
          {t(lang, 'nav.skip')}
        </a>
        <header class="site-header">
          <div class="container container-wide site-header-inner">
            <a class="brand" href={`/${lang}`}>
              {t(lang, 'site.name')}
            </a>
            <nav class="site-nav" aria-label={t(lang, 'site.name')}>
              <a href={`/${lang}/occupations`}>{t(lang, 'nav.directory')}</a>
              <a href={`/${lang}/about`}>{t(lang, 'nav.about')}</a>
              <a href={`/${other}${p.path}`} lang={other === 'zh' ? 'zh-Hans' : 'en'} hreflang={other}>
                {t(lang, 'nav.switch')}
              </a>
            </nav>
          </div>
        </header>
        <main id="main" class={`container ${p.wide ? 'container-wide' : ''}`}>
          {p.children}
        </main>
        <footer class="site-footer">
          <div class="container container-wide">
            <p>{t(lang, 'footer.note')}</p>
            <p>
              {t(lang, 'footer.esco')} <a href={`/${lang}/about#privacy`}>{t(lang, 'footer.privacy')}</a>
            </p>
          </div>
        </footer>
        <script type="application/json" id="i18n" dangerouslySetInnerHTML={{ __html: jsonForScript(strings) }} />
      </body>
    </html>
  )
}

// ---------- 搜索框 ----------

export const SearchBox: FC<{ lang: Lang }> = ({ lang }) => (
  <div class="search" data-search data-index={`/data/occupations.${lang}.json`}>
    <label class="search-label" for="occ-search">
      {t(lang, 'search.label')}
    </label>
    <div class="search-field">
      <Icon d={ICON.search} class="search-icon" />
      <input
        id="occ-search"
        class="search-input"
        type="search"
        role="combobox"
        aria-expanded="false"
        aria-controls="occ-list"
        aria-autocomplete="list"
        autocomplete="off"
        autocapitalize="off"
        spellcheck={false}
        maxlength={LIMITS.occupationNameMax}
        placeholder={t(lang, 'search.placeholder')}
      />
    </div>
    <ul id="occ-list" class="search-list" role="listbox" aria-label={t(lang, 'search.label')} hidden></ul>
    <p class="search-status" role="status" aria-live="polite"></p>
    <noscript>
      <p class="hint">
        {t(lang, 'search.noscript')} <a href={`/${lang}/occupations`}>{t(lang, 'nav.directory')}</a>
      </p>
    </noscript>
  </div>
)

// ---------- 感受 ----------

export const SentimentLabel: FC<{ lang: Lang; sentiment: Sentiment }> = ({ lang, sentiment }) => (
  <span class="sentiment">
    <span class={`dot s-${sentiment}`} aria-hidden="true"></span>
    {t(lang, `sentiment.${sentiment}`)}
  </span>
)

/** 五种感受的占比条 + 图例。留言太少时不渲染，见 ENOUGH_FOR_STATS。 */
export const SentimentBar: FC<{ lang: Lang; counts: Record<Sentiment, number> }> = ({ lang, counts }) => {
  const total = SENTIMENTS.reduce((s, k) => s + counts[k], 0)
  if (total < ENOUGH_FOR_STATS) return null
  const GAP = 0.4
  let x = 0
  const segments = SENTIMENTS.filter((k) => counts[k] > 0).map((k) => {
    const width = (counts[k] / total) * 100
    const seg = { k, x, width: Math.max(width - GAP, 0.2) }
    x += width
    return seg
  })
  const percent = (n: number) => Math.round((n / total) * 100)
  return (
    <figure class="sentiment-stats">
      <figcaption class="section-label">{t(lang, 'sentiment.heading')}</figcaption>
      <svg class="sentiment-bar" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        {segments.map((s) => (
          <rect class={`s-${s.k}`} x={s.x.toFixed(2)} y="0" width={s.width.toFixed(2)} height="4" />
        ))}
      </svg>
      <ul class="sentiment-legend">
        {SENTIMENTS.map((k) => (
          <li>
            <SentimentLabel lang={lang} sentiment={k} />
            <span class="muted">
              {formatNumber(lang, counts[k])} · {percent(counts[k])}%
            </span>
          </li>
        ))}
      </ul>
    </figure>
  )
}

// ---------- 留言卡片 ----------

const READ_MORE_AT = 260

export const MessageCard: FC<{
  lang: Lang
  m: MessageView
  /** 留言详情页：显示全文，职业名用 h1 */
  full?: boolean
  /** 职业页里不重复显示职业名 */
  hideOccupation?: boolean
}> = ({ lang, m, full, hideOccupation }) => {
  const href = `/${lang}/m/${m.id}`
  const country = countryName(lang, m.country)
  const textLang = contentLang(m.content, m.lang)
  const long = [...m.content].length > READ_MORE_AT || m.content.split('\n').length > 6
  const occLink = (
    <a href={`/${lang}/o/${m.occSlug}`} rel={m.occStatus === 'pending' ? 'nofollow' : undefined}>
      {m.occName}
    </a>
  )
  return (
    <article class={`card s-${m.sentiment}`} id={`m-${m.id}`}>
      {hideOccupation ? null : full ? <h1 class="card-occ">{occLink}</h1> : <h3 class="card-occ">{occLink}</h3>}
      <p class="card-meta">
        <SentimentLabel lang={lang} sentiment={m.sentiment} />
        {country ? <span>{country}</span> : null}
        <time datetime={new Date(m.createdAt * 1000).toISOString()}>{formatDate(lang, m.createdAt)}</time>
        {textLang !== lang ? <span class="badge">{textLang.toUpperCase()}</span> : null}
        {m.occStatus === 'pending' && !hideOccupation ? (
          <span class="badge">{t(lang, 'card.pendingOccupation')}</span>
        ) : null}
      </p>
      <p class={`card-body ${full ? '' : 'clamp'}`} lang={textLang === 'zh' ? 'zh-Hans' : textLang}>
        {m.content}
      </p>
      {!full && long ? (
        <p class="card-more">
          <a href={href}>{t(lang, 'card.readMore')}</a>
        </p>
      ) : null}
      {m.tags.length ? (
        <ul class="tags" aria-label={t(lang, 'feed.filterTag')}>
          {m.tags.map((slug) => (
            <li class="tag">{t(lang, `tag.${slug}`)}</li>
          ))}
        </ul>
      ) : null}
      <div class="card-actions">
        <button type="button" class="action like" data-like={m.id} aria-pressed="false">
          <Icon d={ICON.heart} />
          <span>{t(lang, 'card.like')}</span>
          <span class="count" data-count>
            {m.likeCount}
          </span>
        </button>
        <a class="action" href={`${href}#comments`}>
          <Icon d={ICON.comment} />
          <span>{t(lang, 'card.comments')}</span>
          <span class="count">{m.commentCount}</span>
        </a>
        <button type="button" class="action action-quiet" data-report="message" data-id={m.id}>
          {t(lang, 'card.report')}
        </button>
      </div>
    </article>
  )
}

// ---------- 筛选与翻页 ----------

export type FeedQuery = { sort: 'new' | 'hot'; sentiment?: Sentiment; tag?: string; page: number }

export function feedUrl(base: string, q: FeedQuery, patch: Partial<FeedQuery>): string {
  const next: FeedQuery = { ...q, page: 1, ...patch }
  const params = new URLSearchParams()
  if (next.sort !== 'new') params.set('sort', next.sort)
  if (next.sentiment) params.set('sentiment', next.sentiment)
  if (next.tag) params.set('tag', next.tag)
  if (next.page > 1) params.set('page', String(next.page))
  const qs = params.toString()
  return `${base}${qs ? `?${qs}` : ''}#voices`
}

const Chip: FC<{ href: string; active: boolean; children?: Child }> = ({ href, active, children }) => (
  <a class={`chip ${active ? 'chip-on' : ''}`} href={href} aria-current={active ? 'true' : undefined} rel="nofollow">
    {children}
  </a>
)

export const FeedFilters: FC<{ lang: Lang; base: string; q: FeedQuery; tags: string[] }> = ({ lang, base, q, tags }) => (
  <div class="filters">
    <nav class="chip-row" aria-label={t(lang, 'feed.sort')}>
      <Chip href={feedUrl(base, q, { sort: 'new' })} active={q.sort === 'new'}>
        {t(lang, 'feed.sortNew')}
      </Chip>
      <Chip href={feedUrl(base, q, { sort: 'hot' })} active={q.sort === 'hot'}>
        {t(lang, 'feed.sortHot')}
      </Chip>
    </nav>
    <nav class="chip-row" aria-label={t(lang, 'feed.filterSentiment')}>
      <Chip href={feedUrl(base, q, { sentiment: undefined })} active={!q.sentiment}>
        {t(lang, 'feed.all')}
      </Chip>
      {SENTIMENTS.map((s) => (
        <Chip href={feedUrl(base, q, { sentiment: s })} active={q.sentiment === s}>
          <span class={`dot s-${s}`} aria-hidden="true"></span>
          {t(lang, `sentiment.${s}`)}
        </Chip>
      ))}
    </nav>
    <nav class="chip-row" aria-label={t(lang, 'feed.filterTag')}>
      <Chip href={feedUrl(base, q, { tag: undefined })} active={!q.tag}>
        {t(lang, 'feed.all')}
      </Chip>
      {tags.map((slug) => (
        <Chip href={feedUrl(base, q, { tag: slug })} active={q.tag === slug}>
          {t(lang, `tag.${slug}`)}
        </Chip>
      ))}
    </nav>
  </div>
)

export const Feed: FC<{
  lang: Lang
  base: string
  q: FeedQuery
  tags: string[]
  items: MessageView[]
  /** 不加筛选时一共有多少条 */
  total: number
  hasMore: boolean
  hideOccupation?: boolean
  /** 完全没有留言时显示的内容（没有筛选条件时才用） */
  empty: Child
}> = ({ lang, base, q, tags, items, total, hasMore, hideOccupation, empty }) => {
  const filtered = Boolean(q.sentiment || q.tag)
  // 从带参数的链接进来时照样显示筛选项，不然没法退回全部
  const showFilters = total >= ENOUGH_FOR_STATS || filtered || q.sort !== 'new'
  const nothingAtAll = items.length === 0 && !filtered && q.page === 1
  return (
    <section id="voices" class="feed" aria-labelledby="voices-title">
      <h2 id="voices-title">{t(lang, hideOccupation ? 'occ.voices' : 'feed.title')}</h2>
      {nothingAtAll ? (
        empty
      ) : (
        <>
          {showFilters ? <FeedFilters lang={lang} base={base} q={q} tags={tags} /> : null}
          {items.length === 0 ? (
            <p class="empty">
              {t(lang, 'feed.emptyFiltered')} <a href={`${base}#voices`}>{t(lang, 'feed.clear')}</a>
            </p>
          ) : (
            <div class="card-list">
              {items.map((m) => (
                <MessageCard lang={lang} m={m} hideOccupation={hideOccupation} />
              ))}
            </div>
          )}
          {q.page > 1 || hasMore ? (
            <nav class="pager" aria-label={t(lang, 'feed.next')}>
              {q.page > 1 ? (
                <a class="btn btn-secondary" href={feedUrl(base, q, { page: q.page - 1 })} rel="nofollow">
                  {t(lang, 'feed.prev')}
                </a>
              ) : (
                <span></span>
              )}
              {hasMore ? (
                <a class="btn btn-secondary" href={feedUrl(base, q, { page: q.page + 1 })} rel="nofollow">
                  {t(lang, 'feed.next')}
                </a>
              ) : null}
            </nav>
          ) : null}
        </>
      )}
    </section>
  )
}

// ---------- 留言表单 ----------

const countryOptionsHtml = new Map<Lang, string>()

/** 国家/地区下拉选项。两百多项，每种语言只拼一次字符串。名称来自 Intl，不含用户输入。 */
function countryOptionTags(lang: Lang): string {
  let html = countryOptionsHtml.get(lang)
  if (!html) {
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
    html = countryOptions(lang)
      .map((o) => `<option value="${o.code}">${esc(o.name)}</option>`)
      .join('')
    countryOptionsHtml.set(lang, html)
  }
  return html
}

export const Turnstile: FC<{ siteKey: string; lang: Lang }> = ({ siteKey, lang }) => (
  <div class="field">
    <span class="field-label">{t(lang, 'form.verify')}</span>
    <div class="cf-turnstile" data-sitekey={siteKey} data-language={lang === 'zh' ? 'zh-cn' : 'en'} data-theme="auto"></div>
  </div>
)

export const MessageForm: FC<{
  lang: Lang
  siteKey: string
  tags: string[]
  /** 已有职业：固定；不传则显示"你的职业"输入框 */
  occupation?: { slug: string; name: string }
  customName?: string
}> = ({ lang, siteKey, tags, occupation, customName }) => (
  <form class="form" data-message-form novalidate>
    {occupation ? (
      <input type="hidden" name="occupation" value={occupation.slug} />
    ) : (
      <div class="field">
        <label class="field-label" for="f-occupation">
          {t(lang, 'form.customOccupation')}
        </label>
        <input
          id="f-occupation"
          class="input"
          type="text"
          name="custom_occupation"
          value={customName ?? ''}
          maxlength={LIMITS.occupationNameMax}
          autocomplete="organization-title"
          aria-describedby="f-occupation-hint"
          required
        />
        <p class="hint" id="f-occupation-hint">
          {t(lang, 'form.customHint')}
        </p>
        <p class="field-error" data-error-for="occupation_name" role="alert" hidden></p>
      </div>
    )}

    <fieldset class="field">
      <legend class="field-label">{t(lang, 'form.sentiment')}</legend>
      <div class="choice-row">
        {SENTIMENTS.map((s) => (
          <label class="choice">
            <input type="radio" name="sentiment" value={s} required />
            <span class={`dot s-${s}`} aria-hidden="true"></span>
            <span>{t(lang, `sentiment.${s}`)}</span>
          </label>
        ))}
      </div>
      <p class="field-error" data-error-for="sentiment" role="alert" hidden></p>
    </fieldset>

    <fieldset class="field" data-tag-group data-max={LIMITS.tagsMax}>
      <legend class="field-label">{t(lang, 'form.tags')}</legend>
      <div class="choice-row">
        {tags.map((slug) => (
          <label class="choice">
            <input type="checkbox" name="tags" value={slug} />
            <span>{t(lang, `tag.${slug}`)}</span>
          </label>
        ))}
      </div>
      <p class="hint" data-tag-hint hidden>
        {t(lang, 'form.tagsFull')}
      </p>
      <p class="field-error" data-error-for="tags" role="alert" hidden></p>
    </fieldset>

    <div class="field">
      <label class="field-label" for="f-content">
        {t(lang, 'form.content')}
      </label>
      <textarea
        id="f-content"
        class="input textarea"
        name="content"
        rows={7}
        maxlength={LIMITS.contentMax * 2}
        data-min={LIMITS.contentMin}
        data-max={LIMITS.contentMax}
        placeholder={t(lang, 'form.contentPlaceholder')}
        aria-describedby="f-content-hint f-content-count"
        required
      ></textarea>
      <div class="field-foot">
        <p class="hint" id="f-content-hint">
          {t(lang, 'form.contentHint')}
        </p>
        <p class="hint count" id="f-content-count" data-char-count>
          0 / {LIMITS.contentMax}
        </p>
      </div>
      <p class="field-error" data-error-for="content" role="alert" hidden></p>
    </div>

    <div class="field">
      <label class="field-label" for="f-country">
        {t(lang, 'form.country')}
      </label>
      <select id="f-country" class="input select" name="country">
        <option value="auto" selected>
          {t(lang, 'form.countryAuto')}
        </option>
        <option value="">{t(lang, 'form.countryNone')}</option>
        {raw(countryOptionTags(lang))}
      </select>
      <p class="field-error" data-error-for="country" role="alert" hidden></p>
    </div>

    <Turnstile siteKey={siteKey} lang={lang} />

    <p class="form-error" data-form-error role="alert" hidden></p>
    <div class="form-submit">
      <p class="form-public">{t(lang, 'form.public')}</p>
      <button type="submit" class="btn btn-primary">
        {t(lang, 'form.submit')}
      </button>
      <p class="hint">
        {t(lang, 'form.privacy')} <a href={`/${lang}/about#privacy`}>{t(lang, 'footer.privacy')}</a>
      </p>
    </div>
  </form>
)

export const CommentForm: FC<{ lang: Lang; siteKey: string; messageId: number }> = ({ lang, siteKey, messageId }) => (
  <form class="form" data-comment-form data-message-id={messageId} novalidate>
    <div class="field">
      <label class="field-label" for="f-comment">
        {t(lang, 'msg.commentLabel')}
      </label>
      <textarea
        id="f-comment"
        class="input textarea"
        name="content"
        rows={3}
        maxlength={LIMITS.commentMax * 2}
        data-min={LIMITS.commentMin}
        data-max={LIMITS.commentMax}
        aria-describedby="f-comment-hint"
        required
      ></textarea>
      <div class="field-foot">
        <p class="hint" id="f-comment-hint">
          {t(lang, 'msg.commentHint')}
        </p>
        <p class="hint count" data-char-count>
          0 / {LIMITS.commentMax}
        </p>
      </div>
      <p class="field-error" data-error-for="content" role="alert" hidden></p>
    </div>
    <Turnstile siteKey={siteKey} lang={lang} />
    <p class="form-error" data-form-error role="alert" hidden></p>
    <div class="form-submit">
      <p class="form-public">{t(lang, 'form.public')}</p>
      <button type="submit" class="btn btn-secondary">
        {t(lang, 'msg.commentSubmit')}
      </button>
    </div>
  </form>
)
