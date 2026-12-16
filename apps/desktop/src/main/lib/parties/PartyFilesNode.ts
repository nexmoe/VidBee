import type { BigIntStats } from 'node:fs'
import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { isAbsolute, normalize } from 'node:path'
import * as MutableHashSet from 'effect/MutableHashSet'
import type { MemberReport } from './GalleryReports'

export const isPhysicalPath = (path: string): boolean => isAbsolute(path) && !path.includes('\0')

export const physicalStamp = (stats: BigIntStats): string | null =>
  stats.isFile()
    ? `1:${stats.dev}:${stats.ino}:${stats.size}:${stats.mtimeNs}:${stats.ctimeNs}`
    : null

export const namedStamp = async (path: string): Promise<string | null> =>
  physicalStamp(await lstat(path, { bigint: true }))

// Refuse final symlinks and prevent a swapped FIFO from blocking open on POSIX.
export const openPhysicalFile = (path: string) =>
  open(path, constants.O_RDONLY + (constants.O_NOFOLLOW ?? 0) + (constants.O_NONBLOCK ?? 0))

// Record only stat data until the account has been linked.
export const validateGalleryPaths = async (
  paths: readonly string[]
): Promise<MemberReport['members']> => {
  const valid: MemberReport['members'][number][] = []
  const seen = MutableHashSet.empty<string>()
  for (const candidate of paths) {
    if (!isPhysicalPath(candidate)) {
      continue
    }
    const file = normalize(candidate)
    if (MutableHashSet.has(seen, file)) {
      continue
    }
    MutableHashSet.add(seen, file)
    const info = await lstat(file, { bigint: true }).catch(() => undefined)
    const stamp = info && info.size > 0n ? physicalStamp(info) : null
    if (stamp !== null) {
      valid.push({ path: file, stamp })
    }
  }
  return valid
}
