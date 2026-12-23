/* Colour tag of a template: the readability floor and the read-side fallback.
 *
 * The stored value is user data and is never rewritten. A colour is usable only
 * when it is a six-digit hex value whose WCAG relative luminance sits inside a
 * narrow band that stays legible on both the light and the dark panel surface;
 * anything else is treated as "no colour chosen" at read time, and an outline
 * switch only means something once a colour was chosen.
 */

/** Relative luminance band of a usable ink colour (3:1 floor, both ends included). */
export const INK_L_MIN = 0.17602
export const INK_L_MAX = 0.3
/** Narrower band the colour picker offers, with a little headroom above the floor. */
export const INK_PICK_L_MIN = 0.19109
export const INK_PICK_L_MAX = 0.27813

const HEX_RE = /^#[0-9a-fA-F]{6}$/

function linearize(value) {
  const s = value / 255
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
}

export function isHexColor(value) {
  return typeof value === 'string' && HEX_RE.test(value)
}

/** WCAG 2.2 relative luminance: 0.2126 R + 0.7152 G + 0.0722 B. */
export function relativeLuminance(hex) {
  return (
    0.2126 * linearize(parseInt(hex.slice(1, 3), 16)) +
    0.7152 * linearize(parseInt(hex.slice(3, 5), 16)) +
    0.0722 * linearize(parseInt(hex.slice(5, 7), 16))
  )
}

export function isReadableInk(value) {
  if (!isHexColor(value)) return false
  const l = relativeLuminance(value)
  return l >= INK_L_MIN && l <= INK_L_MAX
}

/** Write-side guard: a usable colour passes through byte for byte, anything else is "unset". */
export function sanitizeInkColor(value) {
  return isReadableInk(value) ? value : undefined
}

export function inkColorOf(template) {
  return sanitizeInkColor(template ? template.color : undefined)
}

/** Outline exists only for a template that has a usable colour; only an explicit false turns it off. */
export function inkOutlineOf(template) {
  if (inkColorOf(template) === undefined) return false
  return template ? template.outline !== false : true
}

/** Read-only report used by the colour tool; never snaps, brightens or rewrites a value. */
export function describeInk(value) {
  const shapeValid = isHexColor(value)
  const luminance = shapeValid ? relativeLuminance(value) : null
  const readable = shapeValid && luminance >= INK_L_MIN && luminance <= INK_L_MAX
  const inPickBand = shapeValid && luminance >= INK_PICK_L_MIN && luminance <= INK_PICK_L_MAX
  let verdict
  if (!shapeValid) verdict = '形状不是六位 hex（形如 #4a5568），按「未选颜色」处理。'
  else if (luminance < INK_L_MIN) verdict = '太暗：在深色面板上读不出来，按「未选颜色」处理。'
  else if (luminance > INK_L_MAX) verdict = '太亮：在浅色面板上读不出来，按「未选颜色」处理。'
  else if (!inPickBand) verdict = '可读，但落在取色控件收窄的区间之外；仍会原样保存。'
  else verdict = '可读，且落在取色控件区间内。'
  return {
    value: value === undefined ? null : value,
    shapeValid,
    luminance,
    readable,
    inPickBand,
    effective: sanitizeInkColor(value) ?? null,
    bounds: {
      readable: [INK_L_MIN, INK_L_MAX],
      pickBand: [INK_PICK_L_MIN, INK_PICK_L_MAX],
    },
    verdict,
  }
}
