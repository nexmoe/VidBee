import { resolveDownloadPlatform } from '@vidbee/ui/lib/download-platform'
import {
  resolveCreatorProfileGroup,
  type SavedSocialProfileGroup
} from '@vidbee/ui/lib/saved-social-profile-groups'
import type { DownloadRecord } from '../store/downloads'
import { buildDownloadListModelOrdered } from './DownloadList.model'

export interface DownloadListTaskRow {
  kind: 'task'
  key: string
  depth: number
  record: DownloadRecord
}

export interface DownloadListPlaylistRow {
  kind: 'playlist'
  isPlaylist: boolean
  key: string
  groupId: string
  title: string
  /** Site the group belongs to, shown beside the title. */
  platformLabel: string | null
  platformDomain: string | null
  totalCount: number
  records: DownloadRecord[]
}

/** Header of a multi-item source post nested inside a profile or batch group. */
export interface DownloadListPostRow {
  kind: 'post'
  key: string
  groupId: string
  parentGroupId: string
  postKey: string
  url: string
  records: DownloadRecord[]
}

export type DownloadListRow = DownloadListTaskRow | DownloadListPlaylistRow | DownloadListPostRow

/** Filtered task position before playlist expansion hides any rows. */
export interface DownloadListLocation {
  groupId: string | null
  expandedRowIndex: number
}

export interface DownloadListModel {
  rows: DownloadListRow[]
  locations: Map<string, DownloadListLocation>
  rowIndexById: Map<string, number>
  matchingIds: Set<string>
  contextIds: Set<string>
}

/** What the saved profiles know about the posts in the download list. */
export interface SavedProfiles {
  /** Creator of each saved OnlyFans chat. */
  onlyFansChatOwners?: ReadonlyMap<string, string>
  /** Saved profile of each post URL. */
  savedProfileGroups?: ReadonlyMap<string, SavedSocialProfileGroup>
}

interface SavedGroupEntry extends SavedProfiles {
  group: SavedSocialProfileGroup | null
}

// The list and the notices ask for every row at each change. Rows are replaced, never changed.
const savedGroupByRecord = new WeakMap<DownloadRecord, SavedGroupEntry>()

/** The saved profile whose header a download stands under. */
export const savedProfileGroupOf = (
  record: DownloadRecord,
  { onlyFansChatOwners, savedProfileGroups }: SavedProfiles
): SavedSocialProfileGroup | null => {
  const known = savedGroupByRecord.get(record)
  if (
    known &&
    known.onlyFansChatOwners === onlyFansChatOwners &&
    known.savedProfileGroups === savedProfileGroups
  ) {
    return known.group
  }
  const group =
    savedProfileGroups?.get(record.url) ?? resolveCreatorProfileGroup(record, onlyFansChatOwners)
  savedGroupByRecord.set(record, { group, onlyFansChatOwners, savedProfileGroups })
  return group
}

/**
 * Build visible rows plus a pre-expand id index.
 * Collapsed playlist members stay in `locations` so transfer can expand that one group.
 */
export const buildDownloadListModel = (
  input: SavedProfiles & {
    records: DownloadRecord[]
    filtered: DownloadRecord[]
    contexts: DownloadRecord[]
    isExpanded: (groupId: string) => boolean
  }
): DownloadListModel => {
  const ordered = buildDownloadListModelOrdered({
    records: input.records,
    filtered: input.filtered,
    contexts: input.contexts,
    isExpanded: input.isExpanded,
    resolveSavedGroup: (record) => savedProfileGroupOf(record, input),
    resolvePlatform: (url) => resolveDownloadPlatform(url)
  })
  const locations = new Map<string, DownloadListLocation>()
  for (const location of ordered.locations) {
    locations.set(location.id, {
      groupId: location.groupId,
      expandedRowIndex: location.expandedRowIndex
    })
  }
  const rowIndexById = new Map<string, number>()
  for (const [id, index] of ordered.rowIndexById) {
    rowIndexById.set(id, index)
  }
  return {
    contextIds: new Set(ordered.contextIds),
    locations,
    matchingIds: new Set(ordered.matchingIds),
    rowIndexById,
    rows: ordered.rows.map(projectRow)
  }
}

const projectRow = (
  row: ReturnType<typeof buildDownloadListModelOrdered<DownloadRecord>>['rows'][number]
): DownloadListRow => {
  if (row.kind === 'task') {
    return { kind: 'task', key: row.key, depth: row.depth, record: row.record }
  }
  if (row.kind === 'post') {
    return {
      kind: 'post',
      key: row.key,
      groupId: row.groupId,
      parentGroupId: row.parentGroupId,
      postKey: row.postKey,
      url: row.url,
      records: [...row.records]
    }
  }
  return {
    kind: 'playlist',
    isPlaylist: row.isPlaylist,
    key: row.key,
    groupId: row.groupId,
    title: row.title,
    platformLabel: row.platformLabel,
    platformDomain: row.platformDomain,
    totalCount: row.totalCount,
    records: [...row.records]
  }
}
