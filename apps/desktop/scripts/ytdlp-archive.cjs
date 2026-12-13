'use strict'
const fs = require('node:fs')
const path = require('node:path')
const Zip = require('adm-zip')

const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024
const MAX_EXPANDED_BYTES = 256 * 1024 * 1024
const MAX_ENTRIES = 5000

/** Unpack only the official flattened macOS directory layout into an empty stage. */
function extractYtDlpArchive(archive, destination, signal) {
  if (fs.statSync(archive).size > MAX_ARCHIVE_BYTES) {
    throw new Error('Kernel archive exceeds size limit')
  }
  const entries = new Zip(archive).getEntries()
  if (entries.length > MAX_ENTRIES) {
    throw new Error('Kernel archive contains too many entries')
  }
  const names = new Set()
  let expanded = 0
  for (const entry of entries) {
    const name = entry.entryName.replace(/\/$/, '')
    // biome-ignore lint/suspicious/noBitwiseOperators: ZIP stores POSIX mode in the high attribute bits.
    const mode = (entry.attr >>> 16) & 0o17_0000
    const key = name.toLowerCase()
    expanded += entry.header.size
    if (
      !name ||
      name.length > 1024 ||
      /[\\:]/.test(name) ||
      [...name].some((character) => character.charCodeAt(0) < 32) ||
      name.split('/').some((part) => !part || part === '.' || part === '..') ||
      path.isAbsolute(name) ||
      names.has(key) ||
      entry.header.encrypted ||
      (name !== 'yt-dlp_macos' && name !== '_internal' && !name.startsWith('_internal/')) ||
      (entry.isDirectory ? mode !== 0o04_0000 : mode !== 0o10_0000) ||
      (!entry.isDirectory && entry.header.size === 0 && entry.header.method !== 0) ||
      expanded > MAX_EXPANDED_BYTES
    ) {
      throw new Error('Unsafe or oversized kernel archive entry')
    }
    names.add(key)
  }
  if (
    !(
      names.has('yt-dlp_macos') && entries.some((entry) => entry.entryName.startsWith('_internal/'))
    )
  ) {
    throw new Error('Directory archive has no executable or runtime tree')
  }
  // Validate every path before writing. Links and special files are never extracted.
  const resolvedDestination = path.resolve(destination)
  for (const entry of entries) {
    signal?.throwIfAborted()
    const target = path.resolve(resolvedDestination, entry.entryName)
    if (!target.startsWith(`${resolvedDestination}${path.sep}`)) {
      throw new Error('Unsafe or oversized kernel archive entry')
    }
    if (entry.isDirectory) {
      fs.mkdirSync(target, { recursive: true })
    } else {
      const data = entry.getData()
      if (data.length !== entry.header.size) {
        throw new Error('Kernel archive entry size mismatch')
      }
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, data, {
        flag: 'wx',
        // biome-ignore lint/suspicious/noBitwiseOperators: Preserve the ZIP executable permission bits.
        mode: (entry.attr >>> 16) & 0o111 ? 0o755 : 0o644
      })
    }
  }
  if (!fs.statSync(path.join(destination, '_internal')).isDirectory()) {
    throw new Error('Directory archive has no runtime tree')
  }
  fs.chmodSync(path.join(destination, 'yt-dlp_macos'), 0o755)
}

module.exports = { extractYtDlpArchive, MAX_ARCHIVE_BYTES }
