// 留言表单和评论表单：先在浏览器里做一遍和服务端相同的基本校验，再提交 JSON。
// 服务端会重新校验，这里只是为了更快给出提示。
import { postJson, t } from './shared'

const URL_PATTERN = /(https?:\/\/|www\.)/i

/** 服务端错误码对应到哪个字段下面显示 */
const FIELD_OF: Record<string, string> = {
  content_short: 'content',
  content_long: 'content',
  content_url: 'content',
  sentiment: 'sentiment',
  tags: 'tags',
  occupation_name: 'occupation_name',
  country: 'country',
}

function charLength(text: string): number {
  return [...text.trim()].length
}

function clearErrors(form: HTMLFormElement): void {
  form.querySelectorAll<HTMLElement>('[data-error-for], [data-form-error]').forEach((el) => {
    el.hidden = true
    el.textContent = ''
  })
  form.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'))
}

/** 在字段下显示错误；找不到对应字段就显示在表单底部。返回用于聚焦的元素。 */
function showError(form: HTMLFormElement, field: string | undefined, message: string): HTMLElement | null {
  const slot =
    (field ? form.querySelector<HTMLElement>(`[data-error-for="${field}"]`) : null) ??
    form.querySelector<HTMLElement>('[data-form-error]')
  if (!slot) return null
  slot.textContent = message
  slot.hidden = false
  const control = slot.closest('.field')?.querySelector<HTMLElement>('input, textarea, select') ?? null
  control?.setAttribute('aria-invalid', 'true')
  return control
}

function checkContent(form: HTMLFormElement, area: HTMLTextAreaElement): string | null {
  const len = charLength(area.value)
  if (len < Number(area.dataset.min)) return 'content_short'
  if (len > Number(area.dataset.max)) return 'content_long'
  if (URL_PATTERN.test(area.value)) return 'content_url'
  return null
}

function turnstileToken(form: HTMLFormElement): string {
  return form.querySelector<HTMLInputElement>('[name="cf-turnstile-response"]')?.value ?? ''
}

function resetTurnstile(form: HTMLFormElement): void {
  const widget = form.querySelector<HTMLElement>('.cf-turnstile')
  if (widget) window.turnstile?.reset(widget)
}

function initCounters(form: HTMLFormElement): void {
  form.querySelectorAll<HTMLTextAreaElement>('textarea[data-max]').forEach((area) => {
    const out = area.closest('.field')?.querySelector<HTMLElement>('[data-char-count]')
    if (!out) return
    const update = () => {
      const len = charLength(area.value)
      out.textContent = `${len} / ${area.dataset.max}`
      out.classList.toggle('over', len > Number(area.dataset.max))
    }
    area.addEventListener('input', update)
    update()
  })
}

/** 主题标签最多选 N 个：选满后其余选项变为不可选，并说明原因 */
function initTagLimit(form: HTMLFormElement): void {
  const group = form.querySelector<HTMLElement>('[data-tag-group]')
  if (!group) return
  const max = Number(group.dataset.max)
  const boxes = [...group.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
  const hint = group.querySelector<HTMLElement>('[data-tag-hint]')
  const update = () => {
    const full = boxes.filter((b) => b.checked).length >= max
    boxes.forEach((b) => (b.disabled = full && !b.checked))
    if (hint) hint.hidden = !full
  }
  group.addEventListener('change', update)
  update()
}

async function submitWith(
  form: HTMLFormElement,
  labels: { idle: string; busy: string },
  run: () => Promise<{ ok: boolean; error?: string; message?: string; [k: string]: unknown }>,
): Promise<Record<string, unknown> | null> {
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')
  if (button) {
    button.disabled = true
    button.textContent = labels.busy
  }
  const res = await run()
  if (button) {
    button.disabled = false
    button.textContent = labels.idle
  }
  if (res.ok) return res
  showError(form, FIELD_OF[res.error ?? ''], res.message ?? t('err.network'))?.focus()
  resetTurnstile(form)
  return null
}

function initMessageForm(form: HTMLFormElement): void {
  initCounters(form)
  initTagLimit(form)
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault()
    clearErrors(form)
    const data = new FormData(form)
    const area = form.querySelector<HTMLTextAreaElement>('textarea[name="content"]')
    if (!area) return

    const problems: [string, string][] = []
    const custom = data.get('custom_occupation')
    if (typeof custom === 'string') {
      const len = charLength(custom)
      if (len < 2 || len > 60) problems.push(['occupation_name', 'occupation_name'])
    }
    if (!data.get('sentiment')) problems.push(['sentiment', 'sentiment'])
    const tags = data.getAll('tags')
    if (tags.length < 1 || tags.length > 3) problems.push(['tags', 'tags'])
    const contentError = checkContent(form, area)
    if (contentError) problems.push(['content', contentError])
    if (problems.length === 0 && !turnstileToken(form)) problems.push(['', 'turnstile'])

    if (problems.length) {
      const controls = problems.map(([field, code]) => showError(form, field || undefined, t(`err.${code}`)))
      const first = controls[0]
      // 单选和多选没有单个输入框可聚焦，聚焦到组里的第一个选项
      ;(first ?? form.querySelector<HTMLElement>('[data-form-error]'))?.focus()
      return
    }

    const res = await submitWith(form, { idle: t('form.submit'), busy: t('form.submitting') }, () =>
      postJson('/api/messages', {
        occupation: data.get('occupation') ?? undefined,
        custom_occupation: typeof custom === 'string' ? custom : undefined,
        sentiment: data.get('sentiment'),
        tags,
        country: data.get('country'),
        content: area.value,
        turnstile: turnstileToken(form),
      }),
    )
    if (res && typeof res.url === 'string') window.location.href = res.url
  })
}

function initCommentForm(form: HTMLFormElement): void {
  initCounters(form)
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault()
    clearErrors(form)
    const area = form.querySelector<HTMLTextAreaElement>('textarea[name="content"]')
    const id = form.dataset.messageId
    if (!area || !id) return
    const contentError = checkContent(form, area)
    if (contentError) return void showError(form, 'content', t(`err.${contentError}`))?.focus()
    if (!turnstileToken(form)) return void showError(form, undefined, t('err.turnstile'))

    const res = await submitWith(form, { idle: t('msg.commentSubmit'), busy: t('msg.commentSubmitting') }, () =>
      postJson(`/api/messages/${id}/comments`, { content: area.value, turnstile: turnstileToken(form) }),
    )
    if (res) {
      // 服务端已清掉这一页的缓存，重新加载就能看到新评论
      window.location.hash = 'comments'
      window.location.reload()
    }
  })
}

export function initForms(): void {
  document.querySelectorAll<HTMLFormElement>('[data-message-form]').forEach(initMessageForm)
  document.querySelectorAll<HTMLFormElement>('[data-comment-form]').forEach(initCommentForm)
}
