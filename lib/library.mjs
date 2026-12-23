/* The personal template library that used to live in the source host's storage
 * domain, now an ordinary workspace JSON file with optimistic revision checks.
 *
 * Persisted shape (schemaVersion 1):
 *   { schemaVersion, revision, customs[], usage{}, pinned[], lastUsed, hidePreset }
 *
 * Rules carried over from the source store:
 *   - a custom template has builtin=false, up to three labels, an optional ink
 *     colour that is user data and is only ever dropped on the write path when it
 *     is unreadable, and a body of at most 10000 characters,
 *   - at most five pinned templates; pinning a sixth is refused, never truncated,
 *   - usage counts only order lists and are never displayed as numbers,
 *   - hidePreset defaults to true (the quick list hides the catalogue), and only
 *     an explicit false shows it,
 *   - copying a preset keeps its labels and appends a suffix to the name.
 *
 * Every mutation bumps the revision, so a write made against a stale revision is
 * rejected before the file is touched.
 */

import { validateLabels, describeLabelsError, normalizeLabels, LABEL_FALLBACK } from './labels.mjs'
import { sanitizeInkColor, inkColorOf } from './ink.mjs'
import { MAX_BODY } from './templates.mjs'

export const SCHEMA_VERSION = 1
export const MAX_CUSTOMS = 500
export const MAX_PIN = 5
export const MAX_BYTES = 1048576
export const MAX_USAGE_ENTRIES = 1000
export const COPY_SUFFIX = '（副本）'

const TOP_KEYS = ['schemaVersion', 'revision', 'customs', 'usage', 'pinned', 'lastUsed', 'hidePreset']
const CUSTOM_KEYS = ['id', 'name', 'nameEn', 'labels', 'color', 'outline', 'body', 'builtin', 'createdAt', 'tag', 'domain', 'stage', 'action']
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/

export class LibraryError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

function fail(message) {
  throw new LibraryError('INVALID', message)
}

export function emptyLibrary() {
  return { schemaVersion: SCHEMA_VERSION, revision: 0, customs: [], usage: {}, pinned: [], lastUsed: null, hidePreset: true }
}

export function serializeLibrary(value) {
  const text = JSON.stringify(value)
  if (Buffer.byteLength(text, 'utf8') > MAX_BYTES) {
    throw new LibraryError('CAPACITY', '个人模板库超过 1 MiB 上限；本次未写入，原文件保留。')
  }
  return text
}

export function exportLibrary(value) {
  return JSON.stringify(validateLibrary(value), null, 2)
}

function normalizeCustom(raw, index) {
  if (!isPlainObject(raw)) fail(`第 ${index + 1} 条自定义模板不是对象。`)
  for (const key of Object.keys(raw)) {
    if (!CUSTOM_KEYS.includes(key)) fail(`第 ${index + 1} 条自定义模板含有未知字段 ${key}。`)
  }
  if (typeof raw.id !== 'string' || !ID_RE.test(raw.id)) fail(`第 ${index + 1} 条自定义模板 id 不合法。`)
  if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > 200) fail(`第 ${index + 1} 条自定义模板名称需为 1-200 字。`)
  if (raw.nameEn !== undefined && (typeof raw.nameEn !== 'string' || raw.nameEn.length > 200)) fail(`第 ${index + 1} 条自定义模板英文名不合法。`)
  // Read tolerance for the pre-labels shape: an old single tag becomes the only label.
  const ownLabels = normalizeLabels(raw.labels)
  const labelInput = ownLabels.length > 0 ? ownLabels : typeof raw.tag === 'string' ? raw.tag : raw.labels
  const checked = validateLabels(labelInput)
  if (!checked.ok) fail(`第 ${index + 1} 条自定义模板标签不合法：${describeLabelsError(checked.error)}`)
  if (typeof raw.body !== 'string' || raw.body.length > MAX_BODY) fail(`第 ${index + 1} 条自定义模板正文需为不超过 ${MAX_BODY} 字的字符串。`)
  if (raw.color !== undefined && typeof raw.color !== 'string') fail(`第 ${index + 1} 条自定义模板颜色字段需为字符串。`)
  if (raw.color !== undefined && typeof raw.color === 'string' && raw.color.length > 32) fail(`第 ${index + 1} 条自定义模板颜色字段过长。`)
  if (raw.outline !== undefined && typeof raw.outline !== 'boolean') fail(`第 ${index + 1} 条自定义模板描边字段需为布尔值。`)
  if (raw.builtin !== undefined && raw.builtin !== false) fail(`第 ${index + 1} 条自定义模板不能标记为内置。`)
  if (!Number.isSafeInteger(raw.createdAt) || raw.createdAt < 0) fail(`第 ${index + 1} 条自定义模板 createdAt 不合法。`)

  const out = {
    id: raw.id,
    name: raw.name,
    nameEn: typeof raw.nameEn === 'string' ? raw.nameEn : '',
    labels: checked.labels,
    body: raw.body,
    builtin: false,
    createdAt: raw.createdAt,
  }
  // Read-side tolerance: an out-of-band colour stays in the file untouched; the
  // rest of the plugin reads it through inkColorOf(), which treats it as unset.
  if (typeof raw.color === 'string') out.color = raw.color
  if (raw.outline !== undefined) out.outline = raw.outline
  // Legacy facet keys are read-only: they are never written back.
  return out
}

export function validateLibrary(value) {
  if (!isPlainObject(value)) fail('个人模板库不是对象。')
  for (const key of Object.keys(value)) {
    if (!TOP_KEYS.includes(key)) fail(`个人模板库含有未知字段 ${key}。`)
  }
  if (value.schemaVersion !== SCHEMA_VERSION) fail(`个人模板库 schemaVersion 需为 ${SCHEMA_VERSION}。`)
  if (!Number.isSafeInteger(value.revision) || value.revision < 0) fail('个人模板库 revision 不合法。')
  if (!Array.isArray(value.customs) || value.customs.length > MAX_CUSTOMS) fail(`个人模板库最多 ${MAX_CUSTOMS} 条自定义模板。`)
  if (!Array.isArray(value.pinned) || value.pinned.length > MAX_PIN) fail(`置顶最多 ${MAX_PIN} 条。`)

  const ids = new Set()
  const customs = value.customs.map((raw, i) => {
    const custom = normalizeCustom(raw, i)
    if (ids.has(custom.id)) fail(`自定义模板 id 重复：${custom.id}`)
    ids.add(custom.id)
    return custom
  })

  if (!isPlainObject(value.usage)) fail('usage 需为对象。')
  const usage = {}
  const usageKeys = Object.keys(value.usage)
  if (usageKeys.length > MAX_USAGE_ENTRIES) fail(`usage 最多 ${MAX_USAGE_ENTRIES} 项。`)
  for (const key of usageKeys) {
    const count = value.usage[key]
    if (!ID_RE.test(key)) fail(`usage 键不合法：${key}`)
    if (!Number.isSafeInteger(count) || count < 0 || count > 1e9) fail(`usage[${key}] 需为非负整数。`)
    usage[key] = count
  }

  const pinned = []
  for (const id of value.pinned) {
    if (typeof id !== 'string' || !ID_RE.test(id)) fail('pinned 只能包含模板 id。')
    if (pinned.includes(id)) fail(`pinned 有重复项：${id}`)
    pinned.push(id)
  }

  if (value.lastUsed !== null && (typeof value.lastUsed !== 'string' || !ID_RE.test(value.lastUsed))) fail('lastUsed 需为模板 id 或 null。')
  if (typeof value.hidePreset !== 'boolean') fail('hidePreset 需为布尔值。')

  const normalized = {
    schemaVersion: SCHEMA_VERSION,
    revision: value.revision,
    customs,
    usage,
    pinned,
    lastUsed: value.lastUsed,
    hidePreset: value.hidePreset,
  }
  serializeLibrary(normalized)
  return normalized
}

export function cloneLibrary(value) {
  return structuredClone(validateLibrary(value))
}

/* Same shape as the source ids: a 'c', the creation stamp in base 36, and four
 * random base-36 characters, so ids sort by creation roughly and never collide. */
function makeId(now, random) {
  const stamp = Math.max(0, Number(now) || 0).toString(36)
  const suffix = Math.floor(Math.abs(Number(random()) || 0) * 36 ** 4).toString(36).padStart(4, '0')
  return 'c' + stamp + suffix
}

function freshId(state, exists, now, random) {
  for (let attempt = 0; attempt < 32; attempt += 1) {
    const id = makeId(now + attempt, random)
    if (!state.customs.some((t) => t.id === id) && !exists(id)) return id
  }
  throw new LibraryError('CAPACITY', '无法生成新的模板 id；本次未写入。')
}

/* Creation: a colour is stored only when it is readable, and an outline switch
 * is stored only as the explicit "off" that belongs to a template with a colour. */
function applyInkOnCreate(target, color, outline) {
  const ink = sanitizeInkColor(color)
  if (ink === undefined) {
    delete target.color
    delete target.outline
    return
  }
  target.color = ink
  if (outline === false) target.outline = false
  else delete target.outline
}

/* Update: an explicit colour replaces or clears the pair; an outline switch alone
 * only ever acts on a template whose stored colour is readable at read time, so an
 * out-of-band stored value is left byte for byte as it was. */
function applyInkPatch(target, { color, outline }) {
  if (color !== undefined) {
    const ink = sanitizeInkColor(color)
    if (ink === undefined) {
      delete target.color
      delete target.outline
      return
    }
    target.color = ink
  }
  if (outline !== undefined) {
    const hasInk = inkColorOf(target) !== undefined
    if (hasInk && outline === false) target.outline = false
    else if (hasInk) delete target.outline
  }
}

function resolveLabels(input) {
  const checked = validateLabels(input)
  if (!checked.ok) throw new LibraryError('INVALID', `标签不合法：${describeLabelsError(checked.error)}`)
  return checked.labels
}

/**
 * One mutation, one revision bump. `exists(id)` decides whether a pin or a usage
 * count may reference the id (presets and customs both count).
 */
export function mutateLibrary(current, op, { now = Date.now(), random = Math.random, exists = () => true } = {}) {
  const state = cloneLibrary(current)
  if (!isPlainObject(op) || typeof op.kind !== 'string') fail('缺少操作类型。')

  if (op.kind === 'save') {
    if (op.id !== undefined) {
      const index = state.customs.findIndex((t) => t.id === op.id)
      if (index < 0) throw new LibraryError('MISSING', `找不到自定义模板 ${op.id}；个人库可能已变化，请重新读取。`)
      const next = { ...state.customs[index] }
      if (op.name !== undefined) {
        if (typeof op.name !== 'string' || !op.name.trim() || op.name.length > 200) throw new LibraryError('INVALID', '名称需为 1-200 字。')
        next.name = op.name.trim()
      }
      if (op.nameEn !== undefined) {
        if (typeof op.nameEn !== 'string' || op.nameEn.length > 200) throw new LibraryError('INVALID', '英文名需为不超过 200 字的字符串。')
        next.nameEn = op.nameEn
      }
      if (op.labels !== undefined) next.labels = resolveLabels(op.labels)
      if (op.body !== undefined) {
        if (typeof op.body !== 'string' || op.body.length > MAX_BODY) throw new LibraryError('INVALID', `正文需为不超过 ${MAX_BODY} 字的字符串。`)
        next.body = op.body
      }
      if (op.color !== undefined || op.outline !== undefined) {
        applyInkPatch(next, { color: op.color, outline: op.outline })
      }
      state.customs[index] = next
    } else {
      if (state.customs.length >= MAX_CUSTOMS) throw new LibraryError('CAPACITY', `个人库最多 ${MAX_CUSTOMS} 条自定义模板；本次未写入。`)
      if (typeof op.name !== 'string' || !op.name.trim() || op.name.length > 200) throw new LibraryError('INVALID', '名称需为 1-200 字。')
      if (typeof op.body !== 'string' || op.body.length > MAX_BODY) throw new LibraryError('INVALID', `正文需为不超过 ${MAX_BODY} 字的字符串。`)
      const id = freshId(state, exists, now, random)
      const template = {
        id,
        name: op.name.trim(),
        nameEn: typeof op.nameEn === 'string' ? op.nameEn : '',
        labels: op.labels === undefined ? [LABEL_FALLBACK] : resolveLabels(op.labels),
        body: op.body,
        builtin: false,
        createdAt: now,
      }
      applyInkOnCreate(template, op.color, op.outline)
      state.customs.push(template)
    }
  } else if (op.kind === 'remove') {
    const index = state.customs.findIndex((t) => t.id === op.id)
    if (index < 0) throw new LibraryError('MISSING', `找不到自定义模板 ${op.id}；内置模板不能删除。`)
    state.customs.splice(index, 1)
    state.pinned = state.pinned.filter((id) => id !== op.id)
  } else if (op.kind === 'copy') {
    const preset = isPlainObject(op.preset) ? op.preset : null
    if (!preset || typeof preset.id !== 'string' || typeof preset.body !== 'string') fail('复制需要一份内置模板。')
    if (state.customs.length >= MAX_CUSTOMS) throw new LibraryError('CAPACITY', `个人库最多 ${MAX_CUSTOMS} 条自定义模板；本次未写入。`)
    const suffix = typeof op.suffix === 'string' && op.suffix ? op.suffix : COPY_SUFFIX
    const id = freshId(state, exists, now, random)
    const template = {
      id,
      name: String(preset.name || preset.id) + suffix,
      nameEn: '',
      labels: resolveLabels(preset.labels),
      body: preset.body,
      builtin: false,
      createdAt: now,
    }
    state.customs.push(template)
  } else if (op.kind === 'pin' || op.kind === 'unpin') {
    if (typeof op.id !== 'string' || !ID_RE.test(op.id)) throw new LibraryError('INVALID', '置顶需要一个模板 id。')
    const isPinned = state.pinned.includes(op.id)
    if (op.kind === 'pin') {
      if (!isPinned) {
        if (!exists(op.id)) throw new LibraryError('MISSING', `找不到模板 ${op.id}。`)
        if (state.pinned.length >= MAX_PIN) throw new LibraryError('LIMIT', `置顶最多 ${MAX_PIN} 条；请先取消一条。本次未写入。`)
        state.pinned.push(op.id)
      }
    } else {
      state.pinned = state.pinned.filter((id) => id !== op.id)
    }
  } else if (op.kind === 'use') {
    if (typeof op.id !== 'string' || !ID_RE.test(op.id)) throw new LibraryError('INVALID', '使用计数需要一个模板 id。')
    if (!exists(op.id)) throw new LibraryError('MISSING', `找不到模板 ${op.id}。`)
    state.usage[op.id] = (state.usage[op.id] || 0) + 1
    state.lastUsed = op.id
  } else if (op.kind === 'hide') {
    if (typeof op.hidePreset !== 'boolean') throw new LibraryError('INVALID', 'hidePreset 需为布尔值。')
    state.hidePreset = op.hidePreset
  } else {
    fail(`未知操作：${op.kind}`)
  }

  state.revision = current.revision + 1
  return validateLibrary(state)
}
