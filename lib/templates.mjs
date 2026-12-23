/* Template data, text conventions and ordering.
 *
 * The 24 preset templates are the shipped catalogue of the source toolkit,
 * carried over byte for byte (data/presets.json). Everything else here is the
 * host-independent logic that used to run inside the browser panel: the cursor
 * marker convention, body trimming, intro/preview text, the search haystack and
 * the two orderings (panel list bottom-up with pinned cluster, catalogue list by
 * usage).
 */

import { readFileSync } from 'node:fs'

import { templateLabels } from './labels.mjs'
import { dataUrl } from './paths.mjs'

/** Longest custom body the source store accepts. */
export const MAX_BODY = 10000

function loadPresets() {
  const parsed = JSON.parse(readFileSync(dataUrl('presets.json'), 'utf8'))
  if (!Array.isArray(parsed) || parsed.length === 0) throw new Error('data/presets.json contains no templates')
  return parsed.map((t) => Object.freeze({ ...t, builtin: true }))
}

export const PRESET_TEMPLATES = Object.freeze(loadPresets())

const PRESET_ORDER = new Map(PRESET_TEMPLATES.map((t, i) => [t.id, i]))

export function getPresetById(id) {
  return PRESET_TEMPLATES.find((t) => t.id === id)
}

/** A body may name the place the caret should land: the first marker wins. */
export const CURSOR_MARKER = '{{cursor}}'

export function stripCursorMarkers(body) {
  const src = body == null ? '' : String(body)
  const parts = src.split(CURSOR_MARKER)
  return { text: parts.join(''), caret: parts.length > 1 ? parts[0].length : null }
}

/** Saves only trim spaces and tabs at both edges; newlines are user data and stay. */
export function trimBodyEdges(body) {
  return (body == null ? '' : String(body)).replace(/^[ \t]+|[ \t]+$/g, '')
}

/** First non-empty line after the markers are stripped; an empty leading line yields no empty intro. */
export function firstLineIntro(body) {
  const lines = stripCursorMarkers(body).text.split('\n')
  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed) return trimmed
  }
  return ''
}

/** Single-line preview for compact lists. */
export function oneLinePreview(body) {
  return stripCursorMarkers(body)
    .text.split(/\s+/)
    .filter((x) => x)
    .join(' ')
}

/** Search haystack: name, English name, body, legacy facets and labels, one lowercase string. */
export function templateHaystack(template) {
  const t = template || {}
  return [
    t.name,
    t.nameEn,
    stripCursorMarkers(t.body || '').text,
    t.domain,
    t.stage,
    (t.action || []).join(' '),
    templateLabels(t).join(' '),
  ]
    .map((x) => (x == null ? '' : String(x)))
    .join(' ')
    .toLowerCase()
}

/** Panel search is one literal, case-insensitive substring of the haystack. */
export function searchTemplates(list, query) {
  const needle = String(query == null ? '' : query).trim().toLowerCase()
  if (!needle) return [...list]
  return list.filter((t) => templateHaystack(t).indexOf(needle) >= 0)
}

/** Final tie-break of every ordering: preset authoring order, then custom creation time. */
export function tieBreakOrder(a, b) {
  const aBuiltin = !!a.builtin
  const bBuiltin = !!b.builtin
  if (aBuiltin && bBuiltin) {
    return (PRESET_ORDER.get(a.id) ?? 9999) - (PRESET_ORDER.get(b.id) ?? 9999)
  }
  if (!aBuiltin && !bBuiltin) return (a.createdAt || 0) - (b.createdAt || 0)
  return aBuiltin ? -1 : 1
}

/** Catalogue order: usage count descending, ignores pins. */
export function sortedTemplates(list, usage = {}) {
  return [...list].sort((a, b) => {
    const delta = (usage[b.id] || 0) - (usage[a.id] || 0)
    if (delta !== 0) return delta
    return tieBreakOrder(a, b)
  })
}

/**
 * Panel order (bottom-up):
 *   1. not pinned above pinned, so the pinned cluster is one contiguous block at the bottom,
 *   2. inside a block, usage ascending (the most used sits closest to the bottom),
 *   3. inside the pinned block, pin order,
 *   4. tie-break.
 */
export function sortedTemplatesBottomUp(list, usage = {}, pinned = []) {
  const isPinned = (id) => pinned.indexOf(id) >= 0
  const pinIndex = (id) => pinned.indexOf(id)
  return [...list].sort((a, b) => {
    const ap = isPinned(a.id)
    const bp = isPinned(b.id)
    if (ap !== bp) return ap ? 1 : -1
    const ua = usage[a.id] || 0
    const ub = usage[b.id] || 0
    if (ua !== ub) return ua - ub
    if (ap && bp) {
      const pa = pinIndex(a.id)
      const pb = pinIndex(b.id)
      if (pa !== pb) return pa - pb
    }
    return tieBreakOrder(a, b)
  })
}

/**
 * Caret suggestion for bodies without a marker: right after the colon of the
 * first fill-in field, otherwise at the end. The colon is the full-width one the
 * catalogue uses between a field name and its blank.
 */
export function firstFieldCaret(body) {
  const src = body == null ? '' : String(body)
  const i = src.indexOf('：')
  return i < 0 ? src.length : i + 1
}

/** Everything needed to place one template into a prompt input. */
export function renderTemplate(template) {
  const stripped = stripCursorMarkers(template.body || '')
  const caret = stripped.caret === null ? firstFieldCaret(stripped.text) : stripped.caret
  return {
    text: stripped.text,
    caret,
    caretHint: stripped.caret === null ? 'first-field-colon' : 'cursor-marker',
    bodyLength: stripped.text.length,
    firstLine: firstLineIntro(template.body),
  }
}

/** Resolve an id, or an exact (case-insensitive) name when it is unambiguous. */
export function findTemplate(list, key) {
  if (typeof key !== 'string' || !key.trim()) return { template: null, reason: 'empty' }
  const needle = key.trim()
  const byId = list.find((t) => t.id === needle)
  if (byId) return { template: byId, reason: 'id' }
  const byName = list.filter((t) => String(t.name || '').toLowerCase() === needle.toLowerCase())
  if (byName.length === 1) return { template: byName[0], reason: 'name' }
  if (byName.length > 1) return { template: null, reason: 'ambiguous-name' }
  return { template: null, reason: 'missing' }
}
