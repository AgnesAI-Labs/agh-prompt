/* Template labels: normalisation, validation, display and matching.
 *
 * Ported unchanged from the source toolkit, which keeps one convergence point
 * for every place that shows or filters a template label:
 *   - a preset carries three labels (domain + stage + action),
 *   - a custom template carries up to three words of its own,
 *   - a label is 1-10 code points, so a CJK word counts as one per character,
 *   - an empty label list falls back to the word "自定义" (custom) instead of
 *     failing the save,
 *   - duplicates and surrounding whitespace are cleaned silently, while an
 *     over-long word or a fourth word is reported as an error and never
 *     silently truncated.
 */

export const MAX_LABELS = 3
export const LABEL_MIN_LEN = 1
export const LABEL_MAX_LEN = 10
export const LABEL_SEP = /[,，、\s]+/
export const LABEL_FALLBACK = '自定义'

/** Label length counted by code point, so one CJK character is one unit. */
export function labelLen(value) {
  return Array.from(String(value)).length
}

/** Split on comma / ideographic comma / whitespace, trim, drop empties, keep order. */
export function normalizeLabels(input) {
  const parts = Array.isArray(input) ? input.slice() : typeof input === 'string' ? input.split(LABEL_SEP) : []
  const seen = new Set()
  const out = []
  for (const part of parts.flatMap((x) => String(x).split(LABEL_SEP))) {
    const word = part.trim()
    if (!word || seen.has(word)) continue
    seen.add(word)
    out.push(word)
  }
  return out
}

/** Empty input falls back to the custom word; over-long or too many words are errors. */
export function validateLabels(input) {
  const cleaned = normalizeLabels(input)
  if (cleaned.length === 0) return { ok: true, labels: [LABEL_FALLBACK] }
  for (const word of cleaned) {
    const n = labelLen(word)
    if (n < LABEL_MIN_LEN || n > LABEL_MAX_LEN) return { ok: false, error: 'labelTooLong' }
  }
  if (cleaned.length > MAX_LABELS) return { ok: false, error: 'labelsTooMany' }
  return { ok: true, labels: cleaned }
}

export function describeLabelsError(code) {
  if (code === 'labelTooLong') return `每个标签需为 ${LABEL_MIN_LEN}-${LABEL_MAX_LEN} 个字（按码点计）。`
  if (code === 'labelsTooMany') return `最多 ${MAX_LABELS} 个标签。`
  return '标签不符合要求。'
}

/** The one place a template's labels are read, old shapes included. */
export function templateLabels(template) {
  const own = template && template.labels
  if (Array.isArray(own) && own.length > 0) return [...own]
  if (template && template.builtin) {
    const derived = [template.domain, template.stage, ...(template.action || [])]
      .filter((x) => typeof x === 'string' && x)
    if (derived.length > 0) return derived
  } else if (template) {
    const tag = typeof template.tag === 'string' ? template.tag.trim() : ''
    if (tag) return [tag]
  }
  return [LABEL_FALLBACK]
}

export function labelString(template, sep = '/') {
  return templateLabels(template).join(sep)
}

/** Single-select match: carrying the chosen word is enough. */
export function matchLabel(template, label) {
  return templateLabels(template).indexOf(label) >= 0
}

/** Known words: preset words first, then custom words, de-duplicated in order. */
export function allKnownLabels(presets, customs = []) {
  const seen = new Set()
  const out = []
  const push = (word) => {
    if (word && !seen.has(word)) {
      seen.add(word)
      out.push(word)
    }
  }
  for (const t of presets) templateLabels(t).forEach(push)
  for (const t of customs) templateLabels(t).forEach(push)
  return out
}

/**
 * Scope keys of the list filter. The source keeps a stable identity ('all',
 * 'preset', 'custom') apart from its Chinese display spelling, and accepts the
 * legacy spellings on read without rewriting anything on write.
 */
export const SCOPE_KEYS = ['all', 'preset', 'custom']

const SCOPE_ALIASES = {
  all: 'all',
  全部: 'all',
  preset: 'preset',
  预置: 'preset',
  预制: 'preset',
  custom: 'custom',
  自定义: 'custom',
}

export function normalizeScopeKey(raw) {
  if (typeof raw !== 'string') return null
  const form = raw.replace(/[\u3000\u00A0]/g, ' ').trim()
  if (!form) return null
  const exact = SCOPE_ALIASES[form]
  if (exact) return exact
  return SCOPE_ALIASES[form.toLowerCase()] || null
}
