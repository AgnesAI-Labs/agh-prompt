/* Resolve a bundled data file from either layout.
 *
 * When the package is installed, the host packs every module into one entry file
 * at the package root, so "./data/x" is the right URL; when the files are read
 * from the source tree, this module sits in lib/ and the data sits one level up.
 * Both spellings are tried, and a missing file is reported by name.
 */

import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export function dataUrl(name) {
  const candidates = [new URL(`./data/${name}`, import.meta.url), new URL(`../data/${name}`, import.meta.url)]
  for (const url of candidates) {
    if (existsSync(fileURLToPath(url))) return url
  }
  throw new Error(`bundled data file is missing: data/${name}`)
}
