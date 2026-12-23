/* Smart mode: score a draft against the catalogue and suggest at most three cards.
 *
 * The shape of the source engine is kept exactly:
 *   - a preset scores 2 per distinctive word and 1 per generic word (literal
 *     substring, case-insensitive); the threshold to show a card is 2,
 *   - a custom template has no word list, so its own labels score 2 and its name
 *     or body scores 1; an empty label list, the fallback word or a one-character
 *     word does not participate,
 *   - an odd number of ``` fences means the draft is inside a code block, so
 *     nothing is suggested (keywords in code are not intent),
 *   - at most two scored candidates plus the most recently used template, and
 *     nothing is padded to fill the list,
 *   - display order is the same bottom-up order as the panel: score ascending so
 *     the best match sits closest to the bottom, then usage ascending, then pin
 *     position, then the catalogue tie-break.
 */

import { readFileSync } from 'node:fs'

import { LABEL_FALLBACK, templateLabels } from './labels.mjs'
import { stripCursorMarkers, tieBreakOrder } from './templates.mjs'
import { dataUrl } from './paths.mjs'

export const SMART_THRESHOLD = 2

function loadWords() {
  const parsed = JSON.parse(readFileSync(dataUrl('smart-words.json'), 'utf8'))
  if (!parsed || typeof parsed !== 'object') throw new Error('data/smart-words.json is not an object')
  return parsed
}

export const SMART_WORDS = Object.freeze(loadWords())

export function scoreDraft(draft, template) {
  const words = SMART_WORDS[template.id]
  if (!words) return { score: 0, strong: [], weak: [] }
  const text = String(draft).toLowerCase()
  const strong = (words.strong || []).filter((w) => text.includes(w.toLowerCase()))
  const weak = (words.weak || []).filter((w) => text.includes(w.toLowerCase()))
  return { score: strong.length * 2 + weak.length, strong, weak }
}

export function scoreCustomLabels(draft, template) {
  const text = String(draft).toLowerCase()
  const labels = templateLabels(template)
    .map((l) => l.trim())
    .filter((l) => Array.from(l).length >= 2 && l !== LABEL_FALLBACK)
  if (labels.length === 0) return { score: 0, strong: [], weak: [] }
  const strong = labels.filter((l) => text.includes(l.toLowerCase()))
  const weak = []
  const name = String(template.name || '').trim()
  if (name && text.includes(name.toLowerCase())) weak.push(name)
  const body = stripCursorMarkers(template.body || '').text.trim()
  if (body && text.includes(body.toLowerCase())) weak.push(body.slice(0, 12) + '…')
  return { score: strong.length * 2 + weak.length, strong, weak }
}

/** An odd number of fence markers means the caret is inside a fenced code block. */
export function insideCodeBlock(draft) {
  const text = String(draft)
  let count = 0
  let index = 0
  for (;;) {
    index = text.indexOf('```', index)
    if (index < 0) break
    count += 1
    index += 3
  }
  return count % 2 === 1
}

export function smartCandidates(draft, state = {}) {
  const templates = Array.isArray(state.templates) ? state.templates : []
  const usage = state.usage || {}
  const pinned = Array.isArray(state.pinned) ? state.pinned : []
  const lastUsed = typeof state.lastUsed === 'string' ? state.lastUsed : null

  const text = String(draft == null ? '' : draft).trim().toLowerCase()
  if (!text || text.length < 2) {
    return { candidates: [], suppressed: 'draft-too-short', threshold: SMART_THRESHOLD }
  }
  if (insideCodeBlock(draft)) {
    return { candidates: [], suppressed: 'inside-code-block', threshold: SMART_THRESHOLD }
  }

  const scored = []
  for (const template of templates) {
    const result = template.builtin ? scoreDraft(text, template) : scoreCustomLabels(text, template)
    if (result.score >= SMART_THRESHOLD) {
      scored.push({ template, score: result.score, strongHits: result.strong, weakHits: result.weak })
    }
  }
  scored.sort((a, b) => b.score - a.score || (usage[b.template.id] || 0) - (usage[a.template.id] || 0))
  const top = scored.slice(0, 2)

  const used = new Set(top.map((s) => s.template.id))
  if (lastUsed && !used.has(lastUsed)) {
    const recent = templates.find((t) => t.id === lastUsed)
    if (recent) top.push({ template: recent, score: 0, strongHits: [], weakHits: [] })
  }

  const pinIndex = (id) => pinned.indexOf(id)
  top.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score
    const ua = usage[a.template.id] || 0
    const ub = usage[b.template.id] || 0
    if (ua !== ub) return ua - ub
    const pa = pinIndex(a.template.id)
    const pb = pinIndex(b.template.id)
    if (pa !== pb) return pa < 0 ? -1 : pb < 0 ? 1 : pa - pb
    return tieBreakOrder(a.template, b.template)
  })

  return {
    candidates: top,
    suppressed: top.length === 0 ? 'below-threshold' : null,
    threshold: SMART_THRESHOLD,
  }
}
