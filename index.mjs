/* Prompt toolbox — preset and custom prompt templates for a coding session.
 *
 * Upstream this is a browser panel: a button next to the conversation input opens
 * a template list, a click inserts the template body into the draft, and a "smart"
 * card scores the current draft to suggest at most three templates. The panel and
 * the host storage domain are not reproduced here. What is reproduced, unchanged,
 * is everything that decides what gets inserted:
 *   - the 24 preset templates and their bodies,
 *   - the label rules (three words, 1-10 characters, the custom fallback word),
 *   - the cursor marker `{{cursor}}` and the first-field-colon fallback,
 *   - the read-side colour band and the outline rule,
 *   - the search haystack, the two orderings and the pin limit,
 *   - the smart-mode word tables, threshold and candidate selection,
 *   - custom templates, usage counts, pins and preferences in a workspace file.
 *
 * The tools return the exact text and the caret offset to place it at. The
 * harness offers no API to write into the conversation input box, so insertion is
 * performed by the calling agent; this is stated in the catalogue output, the
 * render output and the bundled skill instead of being simulated.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, resolve, sep } from 'node:path'

import {
  LABEL_FALLBACK,
  MAX_LABELS,
  SCOPE_KEYS,
  allKnownLabels,
  describeLabelsError,
  labelString,
  matchLabel,
  normalizeLabels,
  normalizeScopeKey,
  templateLabels,
  validateLabels,
} from './lib/labels.mjs'
import { INK_L_MAX, INK_L_MIN, INK_PICK_L_MAX, INK_PICK_L_MIN, describeInk, inkColorOf, inkOutlineOf } from './lib/ink.mjs'
import {
  CURSOR_MARKER,
  MAX_BODY,
  PRESET_TEMPLATES,
  findTemplate,
  firstLineIntro,
  renderTemplate,
  searchTemplates,
  sortedTemplates,
  sortedTemplatesBottomUp,
} from './lib/templates.mjs'
import { SMART_THRESHOLD, smartCandidates } from './lib/smart.mjs'
import {
  MAX_BYTES,
  MAX_CUSTOMS,
  MAX_PIN,
  SCHEMA_VERSION,
  emptyLibrary,
  exportLibrary,
  mutateLibrary,
  validateLibrary,
} from './lib/library.mjs'

const Kind = Symbol.for('TypeBox.Kind')
const str = (options = {}) => ({ [Kind]: 'String', type: 'string', ...options })
const int = (options = {}) => ({ [Kind]: 'Integer', type: 'integer', ...options })
const bool = (options = {}) => ({ [Kind]: 'Boolean', type: 'boolean', ...options })
const obj = (properties, required = []) => ({
  [Kind]: 'Object',
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})

const EMPTY = obj({})
const LIBRARY_PATH = '.agh-prompt/library.json'
const VERSION = '0.4.41'

const ok = (value) => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] })
const fail = (value) => ({ content: [{ type: 'text', text: String(value) }], isError: true })

export const name = 'prompt-toolbox'
export const inject = ['tools', 'skills']

/** Workspace root: the session cwd first, then the exec cwd, then the process cwd. */
function workspaceRoot(exec) {
  const candidates = [exec?.agent?.session?.header?.cwd, exec?.cwd, process.cwd()]
  for (const candidate of candidates) if (typeof candidate === 'string' && candidate.trim()) return resolve(candidate)
  return process.cwd()
}

function libraryFile(exec) {
  const root = workspaceRoot(exec)
  const file = resolve(root, LIBRARY_PATH)
  if (file !== root && !file.startsWith(root + sep)) throw new Error('个人模板库路径超出工作区。')
  return { root, file }
}

function loadLibraryFile(file) {
  if (!existsSync(file)) return { state: emptyLibrary(), exists: false, error: null }
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch (error) {
    return { state: emptyLibrary(), exists: true, error: `个人模板库读取失败（${error?.message || error}）。` }
  }
  if (!raw.trim()) return { state: emptyLibrary(), exists: true, error: null }
  try {
    return { state: validateLibrary(JSON.parse(raw)), exists: true, error: null }
  } catch (error) {
    return { state: emptyLibrary(), exists: true, error: `现有个人模板库校验失败（${error?.message || error}），本次按空库处理，未覆盖文件。` }
  }
}

function writeLibraryFile(file, state) {
  mkdirSync(dirname(file), { recursive: true })
  const text = JSON.stringify(state)
  if (Buffer.byteLength(text, 'utf8') > MAX_BYTES) throw new Error('个人模板库超过 1 MiB 上限；本次未写入。')
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmp, text, 'utf8')
  renameSync(tmp, file)
}

function allTemplates(state) {
  return [...PRESET_TEMPLATES, ...state.customs]
}

function templateSummary(template, state, { full = false } = {}) {
  const rendered = renderTemplate(template)
  const row = {
    id: template.id,
    name: template.name,
    nameEn: template.nameEn || '',
    builtin: template.builtin !== false,
    kind: template.builtin !== false ? 'preset' : 'custom',
    labels: templateLabels(template),
    labelText: labelString(template),
    color: inkColorOf(template) || null,
    outline: inkOutlineOf(template),
    firstLine: firstLineIntro(template.body),
    bodyLength: rendered.bodyLength,
    pinned: state.pinned.includes(template.id),
    usage: state.usage[template.id] || 0,
  }
  if (full) {
    row.body = template.body
    row.text = rendered.text
    row.caret = rendered.caret
    row.caretHint = rendered.caretHint
  }
  return row
}

function templatesFor(state, { scope = 'all' } = {}) {
  const list = allTemplates(state)
  if (scope === 'preset') return list.filter((t) => t.builtin !== false)
  if (scope === 'custom') return list.filter((t) => t.builtin === false)
  return list
}

function orderTemplates(list, state, order) {
  if (order === 'panel') return sortedTemplatesBottomUp(list, state.usage, state.pinned)
  if (order === 'usage') return sortedTemplates(list, state.usage)
  return [...list].sort((a, b) => {
    const ab = a.builtin !== false
    const bb = b.builtin !== false
    if (ab !== bb) return ab ? -1 : 1
    if (ab && bb) return PRESET_TEMPLATES.findIndex((t) => t.id === a.id) - PRESET_TEMPLATES.findIndex((t) => t.id === b.id)
    return (a.createdAt || 0) - (b.createdAt || 0)
  })
}

const tools = []
function register(tool) {
  tools.push(tool)
}

register({
  name: 'prompt_template_catalog',
  description:
    'Describe the bundled prompt-template catalogue: the 24 preset templates, label rules, body and pin limits, the cursor marker convention, the readable colour band, the smart-mode threshold, and where the personal library lives. Read-only.',
  parameters: EMPTY,
  meta: { isReadOnly: true, isDestructive: false, isConcurrencySafe: true, isOpenWorld: false },
  async execute() {
    const domains = [...new Set(PRESET_TEMPLATES.map((t) => t.domain).filter(Boolean))]
    const stages = [...new Set(PRESET_TEMPLATES.map((t) => t.stage).filter(Boolean))]
    return ok({
      name: 'Prompt Toolbox',
      version: VERSION,
      presetCount: PRESET_TEMPLATES.length,
      domains,
      stages,
      labels: allKnownLabels(PRESET_TEMPLATES, []),
      labelRules: { maxLabels: MAX_LABELS, perLabel: [1, 10], separator: '，、空格或英文逗号', fallback: LABEL_FALLBACK },
      limits: { maxBody: MAX_BODY, maxCustoms: MAX_CUSTOMS, maxPins: MAX_PIN, libraryBytes: MAX_BYTES },
      cursor: { marker: CURSOR_MARKER, fallback: 'first full-width colon in the body, otherwise the end' },
      ink: { readable: [INK_L_MIN, INK_L_MAX], pickBand: [INK_PICK_L_MIN, INK_PICK_L_MAX] },
      smart: { threshold: SMART_THRESHOLD, maxCandidates: 3 },
      library: { path: LIBRARY_PATH, schemaVersion: SCHEMA_VERSION, revisionGuarded: true },
      surfaces: {
        conversationInputInjection: false,
        panelUi: false,
        note:
          '本插件不向对话输入框写入：AGH 未提供该接口。prompt_template_render 返回要插入的正文与光标偏移，由调用方（代理）放到目标输入框中；面板按钮与悬浮卡亦未复刻。',
      },
    })
  },
})

register({
  name: 'prompt_template_list',
  description:
    'List or search prompt templates from the 24 presets and the personal library. Search is one literal case-insensitive substring over name, English name, body, legacy facets and labels. Filters by scope and one label word; orders by catalogue, usage or the panel bottom-up order with the pinned cluster at the bottom. Read-only.',
  parameters: obj({
    query: str({ maxLength: 200, description: '字面检索词；空表示不过滤。' }),
    label: str({ maxLength: 20, description: '单选标签词：模板带有该词即命中。' }),
    scope: str({ maxLength: 20, description: 'all / preset / custom，兼容「全部」「预制」「自定义」。' }),
    order: str({ enum: ['catalog', 'usage', 'panel'], description: 'catalog 为面板默认顺序，usage 为用量降序，panel 为置顶簇聚底的 bottom-up 顺序。' }),
    presets: str({ enum: ['always', 'auto'], description: 'auto 时按个人库存下的「屏蔽预制」偏好过滤内置模板（该偏好缺省为屏蔽）。' }),
    limit: int({ minimum: 1, maximum: 100, description: '返回条数，默认 20。' }),
    full: bool({ description: '为 true 时附带完整正文与光标偏移。' }),
  }),
  meta: { isReadOnly: true, isDestructive: false, isConcurrencySafe: true, isOpenWorld: false },
  async execute(args, exec) {
    try {
      const { file } = libraryFile(exec)
      const loaded = loadLibraryFile(file)
      const state = loaded.state
      const scope = args.scope ? normalizeScopeKey(args.scope) : 'all'
      if (!scope) return fail(`未知范围：${args.scope}；可用：${SCOPE_KEYS.join(' / ')}（兼容「全部」「预制」「自定义」）。`)
      const order = args.order || 'catalog'
      if (!['catalog', 'usage', 'panel'].includes(order)) return fail(`未知排序：${order}；可用：catalog / usage / panel。`)
      const limit = Math.min(100, Math.max(1, Number.isInteger(args.limit) ? args.limit : 20))

      let list = templatesFor(state, { scope })
      const hidePresets = args.presets === 'auto' && state.hidePreset
      if (hidePresets) list = list.filter((t) => t.builtin === false)
      if (args.label) list = list.filter((t) => matchLabel(t, String(args.label).trim()))
      list = searchTemplates(list, args.query)
      list = orderTemplates(list, state, order)

      const returned = list.slice(0, limit).map((t) => templateSummary(t, state, { full: args.full === true }))
      return ok({
        total: list.length,
        returned: returned.length,
        query: args.query || '',
        label: args.label || null,
        scope,
        order,
        presetsHiddenByPreference: hidePresets,
        library: { path: file, exists: loaded.exists, revision: state.revision, error: loaded.error },
        templates: returned,
      })
    } catch (error) {
      return fail(`模板列表读取失败：${error?.message || error}`)
    }
  },
})

register({
  name: 'prompt_template_render',
  description:
    'Render one template for insertion: resolve by template id or exact name, strip the {{cursor}} markers into a caret offset, fall back to the first full-width colon when no marker exists, and report labels, colour and outline. Returns the exact text to place in the prompt input. Read-only.',
  parameters: obj({ id: str({ maxLength: 200, description: '模板 id，或唯一命中时可用名称。' }) }, ['id']),
  meta: { isReadOnly: true, isDestructive: false, isConcurrencySafe: true, isOpenWorld: false },
  async execute(args, exec) {
    try {
      const { file } = libraryFile(exec)
      const state = loadLibraryFile(file).state
      const found = findTemplate(allTemplates(state), args.id)
      if (!found.template) {
        if (found.reason === 'ambiguous-name') return fail(`名称「${args.id}」命中多条模板，请改用 id。`)
        return fail(`找不到模板：${args.id || '(空)'}`)
      }
      const template = found.template
      const rendered = renderTemplate(template)
      return ok({
        id: template.id,
        name: template.name,
        nameEn: template.nameEn || '',
        builtin: template.builtin !== false,
        labels: templateLabels(template),
        labelText: labelString(template),
        color: inkColorOf(template) || null,
        outline: inkOutlineOf(template),
        cursorMarker: CURSOR_MARKER,
        text: rendered.text,
        caret: rendered.caret,
        caretHint: rendered.caretHint,
        firstLine: rendered.firstLine,
        bodyLength: rendered.bodyLength,
        insertion: {
          text: rendered.text,
          caret: rendered.caret,
          note: '把 text 放入目标对话输入框，再把光标停在 caret 处（字符偏移）；本插件不直接写入输入框，因为 AGH 未提供该接口。',
        },
      })
    } catch (error) {
      return fail(`模板渲染失败：${error?.message || error}`)
    }
  },
})

register({
  name: 'prompt_template_smart',
  description:
    'Smart mode: score a draft against the catalogue word tables (distinctive word 2, generic word 1, threshold 2), skip drafts inside a code block, and return at most two scored candidates plus the most recently used template in panel order. Reads usage, pins and last-used from the personal library. Read-only.',
  parameters: obj({ draft: str({ maxLength: 20000, description: '当前草稿或意图文本。' }) }, ['draft']),
  meta: { isReadOnly: true, isDestructive: false, isConcurrencySafe: true, isOpenWorld: false },
  async execute(args, exec) {
    try {
      const { file } = libraryFile(exec)
      const loaded = loadLibraryFile(file)
      const state = loaded.state
      const result = smartCandidates(args.draft, {
        templates: allTemplates(state),
        usage: state.usage,
        pinned: state.pinned,
        lastUsed: state.lastUsed,
      })
      const candidates = result.candidates.map((row) => {
        const rendered = renderTemplate(row.template)
        return {
          id: row.template.id,
          name: row.template.name,
          builtin: row.template.builtin !== false,
          labels: templateLabels(row.template),
          score: row.score,
          strongHits: row.strongHits,
          weakHits: row.weakHits,
          text: rendered.text,
          caret: rendered.caret,
          caretHint: rendered.caretHint,
        }
      })
      return ok({
        draftLength: String(args.draft || '').length,
        threshold: result.threshold,
        suppressed: result.suppressed,
        candidates,
        library: { path: file, exists: loaded.exists, revision: state.revision, error: loaded.error },
        note:
          result.suppressed === 'inside-code-block'
            ? '草稿处于代码块内（``` 奇数个），按上游规则不出卡。'
            : '候选不足时不会凑数：最多两条命中 + 一条最近使用。',
      })
    } catch (error) {
      return fail(`智能匹配失败：${error?.message || error}`)
    }
  },
})

register({
  name: 'prompt_template_labels',
  description:
    'Normalise and validate template labels with the source rules: split on comma, ideographic comma or whitespace, drop empties and duplicates in order, fall back to 自定义 for an empty list, and report an error for a word outside 1-10 characters or a fourth word. Also lists the known label words. Read-only.',
  parameters: obj({ labels: str({ maxLength: 200, description: '待校验的标签串；留空只返回规则与已知词。' }) }),
  meta: { isReadOnly: true, isDestructive: false, isConcurrencySafe: true, isOpenWorld: false },
  async execute(args, exec) {
    try {
      const { file } = libraryFile(exec)
      const state = loadLibraryFile(file).state
      const known = allKnownLabels(PRESET_TEMPLATES, state.customs)
      const input = typeof args.labels === 'string' ? args.labels : ''
      if (!input.trim()) {
        return ok({
          input,
          normalized: [],
          valid: true,
          labels: [],
          error: null,
          rules: { maxLabels: MAX_LABELS, perLabel: [1, 10], fallback: LABEL_FALLBACK },
          knownLabels: known,
        })
      }
      const checked = validateLabels(input)
      return ok({
        input,
        normalized: normalizeLabels(input),
        valid: checked.ok,
        labels: checked.ok ? checked.labels : [],
        error: checked.ok ? null : { code: checked.error, message: describeLabelsError(checked.error) },
        rules: { maxLabels: MAX_LABELS, perLabel: [1, 10], fallback: LABEL_FALLBACK },
        knownLabels: known,
      })
    } catch (error) {
      return fail(`标签校验失败：${error?.message || error}`)
    }
  },
})

register({
  name: 'prompt_template_ink',
  description:
    'Check a template ink colour against the source readability band: a six-digit hex value whose WCAG relative luminance stays legible on both surfaces. Reports shape, luminance, whether it is usable and whether it sits inside the narrower picker band; never snaps or rewrites the value. Read-only.',
  parameters: obj({ color: str({ maxLength: 32, description: '六位 hex，例如 #4a5568。' }) }, ['color']),
  meta: { isReadOnly: true, isDestructive: false, isConcurrencySafe: true, isOpenWorld: false },
  async execute(args) {
    try {
      const report = describeInk(args.color)
      return ok({
        ...report,
        rule:
          '只有落在可读带内的六位 hex 会被当作已选颜色；其余值在读取时按「未选颜色」处理，存储值本身不被改写。',
      })
    } catch (error) {
      return fail(`颜色校验失败：${error?.message || error}`)
    }
  },
})

register({
  name: 'prompt_template_library',
  description:
    'Read or update the personal template library in the workspace file .agh-prompt/library.json. Writes are optimistic: the current revision must be supplied and a stale revision is rejected before the file is touched. Actions: read, export, save (create or patch by id), remove, copy, pin, unpin, use, hide.',
  parameters: obj({
    action: str({ enum: ['read', 'export', 'save', 'remove', 'copy', 'pin', 'unpin', 'use', 'hide'] }),
    revision: int({ minimum: 0, description: '写入必填：read 返回的 revision。' }),
    id: str({ maxLength: 64, description: 'save 时改已有模板、remove、pin、unpin、use 需要。' }),
    name: str({ maxLength: 200, description: 'save 的模板名称。' }),
    nameEn: str({ maxLength: 200, description: 'save 的英文名（可选）。' }),
    labels: str({ maxLength: 200, description: 'save 的标签串，最多 3 个词。' }),
    body: str({ maxLength: MAX_BODY, description: 'save 的正文，最多 10000 字。' }),
    color: str({ maxLength: 32, description: 'save 的颜色（可选，六位 hex；不可读则按未选处理）。' }),
    outline: bool({ description: 'save 时在有可读颜色前提下关闭描边（false）。' }),
    presetId: str({ maxLength: 64, description: 'copy 的内置模板 id。' }),
    suffix: str({ maxLength: 40, description: 'copy 追加到名称后的后缀，默认「（副本）」。' }),
    hidePreset: bool({ description: 'hide 时设置「屏蔽预制」，true 为屏蔽。' }),
  }, ['action']),
  meta: { isReadOnly: false, isDestructive: false, isConcurrencySafe: false, isOpenWorld: false },
  async execute(args, exec) {
    try {
      const { file } = libraryFile(exec)
      const loaded = loadLibraryFile(file)
      if (loaded.error) return fail(`${loaded.error} 请先修正或移走该文件后再操作。`)
      const state = loaded.state
      const action = args.action

      if (action === 'read') {
        return ok({
          ok: true,
          path: file,
          exists: loaded.exists,
          revision: state.revision,
          hidePreset: state.hidePreset,
          lastUsed: state.lastUsed,
          pinned: state.pinned,
          customCount: state.customs.length,
          customs: state.customs.map((t) => templateSummary(t, state)),
          usage: state.usage,
        })
      }
      if (action === 'export') {
        return ok({ ok: true, path: file, revision: state.revision, text: exportLibrary(state) })
      }

      if (!Number.isInteger(args.revision)) {
        return fail(`写入前请先读取个人模板库并提供 revision（当前 revision=${state.revision}）。`)
      }
      if (args.revision !== state.revision) {
        return fail(`个人模板库已被其他操作更新（期望 revision=${args.revision}，当前=${state.revision}）；未写入，请重新读取后再试。`)
      }

      const exists = (id) => PRESET_TEMPLATES.some((t) => t.id === id) || state.customs.some((t) => t.id === id)
      let op
      if (action === 'save') {
        op = {
          kind: 'save',
          id: args.id,
          name: args.name,
          nameEn: args.nameEn,
          labels: args.labels,
          body: args.body,
          color: args.color,
          outline: args.outline,
        }
      } else if (action === 'remove' || action === 'unpin' || action === 'use') {
        op = { kind: action, id: args.id }
      } else if (action === 'pin') {
        op = { kind: 'pin', id: args.id }
      } else if (action === 'copy') {
        const preset = PRESET_TEMPLATES.find((t) => t.id === args.presetId)
        if (!preset) return fail(`找不到内置模板：${args.presetId || '(空)'}；内置 id 见 prompt_template_catalog 或 prompt_template_list。`)
        op = { kind: 'copy', preset, suffix: args.suffix }
      } else if (action === 'hide') {
        if (args.hidePreset === undefined) return fail('hide 需要 hidePreset（true 为屏蔽预制）。')
        op = { kind: 'hide', hidePreset: args.hidePreset === true }
      } else {
        return fail(`未知操作：${action}`)
      }

      const next = mutateLibrary(state, op, { exists })
      writeLibraryFile(file, next)
      const changed = next.customs.find((t) => !state.customs.some((s) => s.id === t.id))
      return ok({
        ok: true,
        path: file,
        revision: next.revision,
        customCount: next.customs.length,
        pinned: next.pinned,
        hidePreset: next.hidePreset,
        lastUsed: next.lastUsed,
        created: changed ? templateSummary(changed, next) : null,
      })
    } catch (error) {
      const message = String(error?.message || error).replace(/。$/, '')
      return fail(`个人模板库操作未完成：${message}。原文件未改动。`)
    }
  },
})

export const PROMPT_TOOLS = tools

export function apply(ctx) {
  const skillBody = readFileSync(new URL('./skills/prompt-toolbox/SKILL.md', import.meta.url), 'utf8')
  ctx.skills.register({
    name: 'prompt-toolbox',
    description:
      'Choose a prompt template from the bundled catalogue (search, labels, smart draft matching), place its exact text and caret into the prompt, and keep a revision-guarded personal template library in the workspace.',
    body: skillBody,
  })
  for (const tool of tools) ctx.tools.register(tool)
}

export const main = { name, inject, apply }
