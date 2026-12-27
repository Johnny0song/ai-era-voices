// 各个页面。数据由 src/index.tsx 查好后传进来，这里只负责渲染。
import type { FC } from 'hono/jsx'
import groups from '../data/isco-groups.json'
import { CONTACT_EMAIL, ENOUGH_FOR_STATS, type Lang } from '../lib/constants'
import { contentLang, formatDate, formatNumber, t } from '../lib/i18n'
import type {
  CommentView,
  GlobalStats,
  MessageView,
  Occupation,
  OccupationLink,
  OccupationStats,
} from '../lib/queries'
import {
  CommentForm,
  Feed,
  Layout,
  MessageCard,
  MessageForm,
  SearchBox,
  SentimentBar,
  type FeedQuery,
} from './components'

type Base = { lang: Lang; origin: string }
type FeedData = { q: FeedQuery; tags: string[]; items: MessageView[]; hasMore: boolean }

const siteTitle = (lang: Lang, title: string) => `${title} · ${t(lang, 'site.name')}`

const FeaturedLinks: FC<{ lang: Lang; featured: OccupationLink[] }> = ({ lang, featured }) =>
  featured.length ? (
    <nav class="featured" aria-label={t(lang, 'featured.title')}>
      <span class="muted">{t(lang, 'featured.title')}</span>
      <ul class="link-row">
        {featured.map((o) => (
          <li>
            <a href={`/${lang}/o/${o.slug}`}>{o.name}</a>
          </li>
        ))}
      </ul>
    </nav>
  ) : null

// ---------- 首页 ----------

export const HomePage: FC<Base & { stats: GlobalStats; featured: OccupationLink[]; feed: FeedData; siteKey: string }> = (p) => {
  const { lang, stats } = p
  const base = `/${lang}`
  return (
    <Layout
      lang={lang}
      origin={p.origin}
      path=""
      title={t(lang, 'home.metaTitle')}
      description={t(lang, 'home.metaDescription')}
      noindex={p.feed.q.page > 1 || Boolean(p.feed.q.sentiment || p.feed.q.tag)}
      wide
      siteKey={p.siteKey}
    >
      <section class="hero">
        <h1>{t(lang, 'home.title')}</h1>
        <p class="lede">{t(lang, 'home.lede')}</p>
        <SearchBox lang={lang} />
        <FeaturedLinks lang={lang} featured={p.featured} />
      </section>

      {stats.messages > 0 ? (
        <section class="stats" aria-label={t(lang, 'sentiment.heading')}>
          <dl class="stat-row">
            <div>
              <dd>{formatNumber(lang, stats.messages)}</dd>
              <dt>{t(lang, 'stats.messages')}</dt>
            </div>
            <div>
              <dd>{formatNumber(lang, stats.occupations)}</dd>
              <dt>{t(lang, 'stats.occupations')}</dt>
            </div>
            <div>
              <dd>{formatNumber(lang, stats.countries)}</dd>
              <dt>{t(lang, 'stats.countries')}</dt>
            </div>
          </dl>
          <SentimentBar lang={lang} counts={stats.sentiments} />
        </section>
      ) : null}

      <div class="reading">
        <Feed
          lang={lang}
          base={base}
          q={p.feed.q}
          tags={p.feed.tags}
          items={p.feed.items}
          total={stats.messages}
          hasMore={p.feed.hasMore}
          empty={<p class="empty">{t(lang, 'feed.empty')}</p>}
        />
      </div>
    </Layout>
  )
}

// ---------- 职业页 ----------

function groupName(lang: Lang, code: string): string | null {
  const g = groups.sub.find((x) => x.code === code)
  return g ? g[lang] : null
}

export const OccupationPage: FC<
  Base & { occ: Occupation; stats: OccupationStats; feed: FeedData; siteKey: string }
> = (p) => {
  const { lang, occ, stats } = p
  const base = `/${lang}/o/${occ.slug}`
  const group = groupName(lang, occ.isco2)
  const pending = occ.status === 'pending'
  return (
    <Layout
      lang={lang}
      origin={p.origin}
      path={`/o/${occ.slug}`}
      title={siteTitle(lang, t(lang, 'occ.metaTitle', { name: occ.name }))}
      description={t(lang, 'occ.metaDescription', { name: occ.name })}
      noindex={pending || p.feed.q.page > 1 || Boolean(p.feed.q.sentiment || p.feed.q.tag)}
      turnstileKey={p.siteKey}
    >
      <header class="page-head">
        <nav class="breadcrumb" aria-label={t(lang, 'nav.directory')}>
          <a href={`/${lang}/occupations`}>{t(lang, 'nav.directory')}</a>
          {group ? (
            <>
              <span aria-hidden="true">/</span>
              <a href={`/${lang}/occupations/${occ.isco2}`}>{group}</a>
            </>
          ) : null}
        </nav>
        <h1>{occ.name}</h1>
        {occ.otherName ? (
          <p class="subtitle" lang={lang === 'zh' ? 'en' : 'zh-Hans'}>
            {occ.otherName}
          </p>
        ) : null}
        {occ.aliases.length ? (
          <p class="muted">
            {t(lang, 'occ.alsoKnown')}
            {occ.aliases.join(lang === 'zh' ? '、' : ', ')}
          </p>
        ) : null}
        {pending ? <p class="notice">{t(lang, 'occ.pending')}</p> : null}
        <p class="page-head-actions">
          <span class="muted">{t(lang, 'occ.count', { n: formatNumber(lang, occ.messageCount) })}</span>
          <a class="btn btn-secondary" href="#write">
            {t(lang, 'occ.write')}
          </a>
        </p>
      </header>

      {occ.messageCount >= ENOUGH_FOR_STATS ? (
        <section class="stats">
          <SentimentBar lang={lang} counts={stats.sentiments} />
          {stats.tags.length ? (
            <div>
              <p class="section-label">{t(lang, 'occ.topTags')}</p>
              <ul class="tags">
                {stats.tags.map((tag) => (
                  <li class="tag">
                    {t(lang, `tag.${tag.slug}`)} <span class="muted">{tag.count}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}

      <Feed
        lang={lang}
        base={base}
        q={p.feed.q}
        tags={p.feed.tags}
        items={p.feed.items}
        total={occ.messageCount}
        hasMore={p.feed.hasMore}
        hideOccupation
        empty={
          <div class="empty">
            <p class="empty-title">{t(lang, 'occ.emptyTitle', { name: occ.name })}</p>
            <p>{t(lang, 'occ.emptyBody')}</p>
          </div>
        }
      />

      <section id="write" class="write" aria-labelledby="write-title">
        <h2 id="write-title">{t(lang, 'form.title')}</h2>
        <p class="muted">{t(lang, 'form.intro')}</p>
        <MessageForm
          lang={lang}
          siteKey={p.siteKey}
          tags={p.feed.tags}
          occupation={{ slug: occ.slug, name: occ.name }}
        />
      </section>

      {occ.source === 'esco' && lang === 'zh' ? <p class="footnote">{t(lang, 'occ.translated')}</p> : null}
    </Layout>
  )
}

// ---------- 留言详情页 ----------

export const MessagePage: FC<Base & { m: MessageView; comments: CommentView[]; siteKey: string }> = (p) => {
  const { lang, m } = p
  return (
    <Layout
      lang={lang}
      origin={p.origin}
      path={`/m/${m.id}`}
      title={siteTitle(lang, t(lang, 'msg.metaTitle', { name: m.occName }))}
      description={[...m.content].slice(0, 120).join('').replace(/\s+/g, ' ')}
      noindex={m.occStatus === 'pending'}
      turnstileKey={p.siteKey}
    >
      <MessageCard lang={lang} m={m} full />
      <p class="back-link">
        <a href={`/${lang}/o/${m.occSlug}`}>{t(lang, 'msg.back', { name: m.occName })}</a>
      </p>

      <section id="comments" class="comments" aria-labelledby="comments-title">
        <h2 id="comments-title">
          {t(lang, 'msg.comments')} <span class="muted">{p.comments.length}</span>
        </h2>
        {p.comments.length === 0 ? (
          <p class="empty">{t(lang, 'msg.noComments')}</p>
        ) : (
          <ol class="comment-list">
            {p.comments.map((c) => (
              <li class="comment" id={`c-${c.id}`}>
                <p class="comment-body" lang={contentLang(c.content, c.lang) === 'zh' ? 'zh-Hans' : contentLang(c.content, c.lang)}>
                  {c.content}
                </p>
                <p class="card-meta">
                  <time datetime={new Date(c.createdAt * 1000).toISOString()}>{formatDate(lang, c.createdAt)}</time>
                  <button type="button" class="action action-quiet" data-report="comment" data-id={c.id}>
                    {t(lang, 'card.report')}
                  </button>
                </p>
              </li>
            ))}
          </ol>
        )}
        <CommentForm lang={lang} siteKey={p.siteKey} messageId={m.id} />
      </section>
    </Layout>
  )
}

// ---------- 职业目录 ----------

export const DirectoryPage: FC<Base & { counts: Map<string, number> }> = ({ lang, origin, counts }) => {
  const total = groups.sub.reduce((s, g) => s + (counts.get(g.code) ?? 0), 0)
  return (
    <Layout
      lang={lang}
      origin={origin}
      path="/occupations"
      title={siteTitle(lang, t(lang, 'dir.title'))}
      description={t(lang, 'dir.metaDescription')}
      wide
    >
      <header class="page-head">
        <h1>{t(lang, 'dir.title')}</h1>
        <p class="lede">{t(lang, 'dir.lede', { n: formatNumber(lang, total) })}</p>
      </header>
      <SearchBox lang={lang} />
      <div class="dir-grid">
        {groups.major.map((major) => {
          const subs = groups.sub.filter((s) => s.code.startsWith(major.code) && (counts.get(s.code) ?? 0) > 0)
          if (subs.length === 0) return null
          return (
            <section class="dir-group">
              <h2>{major[lang]}</h2>
              <ul>
                {subs.map((s) => (
                  <li>
                    <a href={`/${lang}/occupations/${s.code}`}>{s[lang]}</a>
                    <span class="muted">{counts.get(s.code)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )
        })}
      </div>
    </Layout>
  )
}

export const DirectoryGroupPage: FC<Base & { code: string; name: string; items: OccupationLink[] }> = (p) => {
  const { lang } = p
  return (
    <Layout
      lang={lang}
      origin={p.origin}
      path={`/occupations/${p.code}`}
      title={siteTitle(lang, `${p.name} · ${t(lang, 'dir.title')}`)}
      description={t(lang, 'dir.metaDescription')}
      wide
    >
      <header class="page-head">
        <nav class="breadcrumb" aria-label={t(lang, 'nav.directory')}>
          <a href={`/${lang}/occupations`}>{t(lang, 'dir.back')}</a>
        </nav>
        <h1>{p.name}</h1>
        <p class="muted">{t(lang, 'dir.count', { n: formatNumber(lang, p.items.length) })}</p>
      </header>
      <ul class="dir-list">
        {p.items.map((o) => (
          <li>
            <a href={`/${lang}/o/${o.slug}`}>{o.name}</a>
            {o.messageCount > 0 ? <span class="muted">{t(lang, 'dir.voices', { n: o.messageCount })}</span> : null}
          </li>
        ))}
      </ul>
    </Layout>
  )
}

// ---------- 自己填写职业 ----------

export const NewOccupationPage: FC<Base & { name: string; tags: string[]; siteKey: string }> = (p) => {
  const { lang } = p
  return (
    <Layout
      lang={lang}
      origin={p.origin}
      path="/new"
      title={siteTitle(lang, t(lang, 'new.title'))}
      description={t(lang, 'new.lede')}
      noindex
      turnstileKey={p.siteKey}
    >
      <header class="page-head">
        <h1>{t(lang, 'new.title')}</h1>
        <p class="lede">{t(lang, 'new.lede')}</p>
      </header>
      <section class="write">
        <MessageForm lang={lang} siteKey={p.siteKey} tags={p.tags} customName={p.name} />
      </section>
    </Layout>
  )
}

// ---------- 关于 ----------

export const AboutPage: FC<Base> = ({ lang, origin }) => (
  <Layout
    lang={lang}
    origin={origin}
    path="/about"
    title={siteTitle(lang, t(lang, 'about.title'))}
    description={t(lang, 'about.metaDescription')}
  >
    <article class="prose">
      <h1>{t(lang, 'about.title')}</h1>
      <h2>{t(lang, 'about.why.title')}</h2>
      <p>{t(lang, 'about.why.body')}</p>
      <h2>{t(lang, 'about.how.title')}</h2>
      <p>{t(lang, 'about.how.body')}</p>
      <h2>{t(lang, 'about.rules.title')}</h2>
      <ol>
        <li>{t(lang, 'about.rules.1')}</li>
        <li>{t(lang, 'about.rules.2')}</li>
        <li>{t(lang, 'about.rules.3')}</li>
      </ol>
      <h2>{t(lang, 'about.moderation.title')}</h2>
      <p>{t(lang, 'about.moderation.body')}</p>
      <h2 id="privacy">{t(lang, 'about.privacy.title')}</h2>
      <p>{t(lang, 'about.privacy.lede')}</p>
      <ul>
        <li>{t(lang, 'about.privacy.1')}</li>
        <li>{t(lang, 'about.privacy.2')}</li>
        <li>{t(lang, 'about.privacy.3')}</li>
        <li>{t(lang, 'about.privacy.4')}</li>
      </ul>
      <p>{t(lang, 'about.privacy.verify')}</p>
      <p>{t(lang, 'about.privacy.removal')}</p>
      <p>
        <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
      </p>
      <h2>{t(lang, 'about.data.title')}</h2>
      <p>{t(lang, 'about.data.body')}</p>
      <p lang="en">{t(lang, 'about.data.attribution')}</p>
    </article>
  </Layout>
)

// ---------- 404 ----------

export const NotFoundPage: FC<Base> = ({ lang, origin }) => (
  <Layout
    lang={lang}
    origin={origin}
    path=""
    title={siteTitle(lang, t(lang, 'notFound.title'))}
    description={t(lang, 'notFound.body')}
    noindex
  >
    <div class="empty">
      <h1>{t(lang, 'notFound.title')}</h1>
      <p>{t(lang, 'notFound.body')}</p>
      <p>
        <a class="btn btn-secondary" href={`/${lang}`}>
          {t(lang, 'notFound.home')}
        </a>
      </p>
    </div>
  </Layout>
)
