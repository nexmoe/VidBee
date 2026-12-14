/** An entity that can be replaced by its stable identifier. */
export interface AgentPatchEntity {
  id: string
}

/** Public thread fields needed for immutable patch application. */
export interface AgentPatchableThread<
  M extends AgentPatchEntity,
  R extends AgentPatchEntity,
  A extends AgentPatchEntity,
  I
> {
  id: string
  seq: number
  leafId?: string | null
  title?: string
  toolGrants?: string[]
  messages: M[]
  runs: R[]
  artifacts: A[]
  images?: I[]
}

/** Changed thread fields and replacement entities. */
export interface AgentThreadPatchData<
  M extends AgentPatchEntity,
  R extends AgentPatchEntity,
  A extends AgentPatchEntity,
  I
> {
  downloadId: string
  promptId: string
  threadId: string
  leafId?: string | null
  title?: string
  toolGrants?: string[]
  messages?: M[]
  runs?: R[]
  artifacts?: A[]
  images?: I[]
}

/** Replace rows by id while preserving unchanged row references. */
function replaceById<T extends AgentPatchEntity>(current: T[], updates?: T[]): T[] {
  if (!updates?.length) {
    return current
  }
  const result = current.slice()
  for (const update of updates) {
    const index = result.findIndex((item) => item.id === update.id)
    if (index < 0) {
      result.push(update)
    } else {
      result[index] = update
    }
  }
  return result
}

/** Apply committed replacements without mutating the thread or patch. */
export function applyAgentThreadPatch<
  M extends AgentPatchEntity,
  R extends AgentPatchEntity,
  A extends AgentPatchEntity,
  I extends object,
  T extends AgentPatchableThread<M, R, A, I>
>(current: T, patch: AgentThreadPatchData<M, R, A, I>, seq: number): T {
  return {
    ...current,
    seq,
    leafId: patch.leafId === undefined ? current.leafId : patch.leafId,
    title: patch.title === undefined ? current.title : patch.title,
    toolGrants: patch.toolGrants === undefined ? current.toolGrants : [...patch.toolGrants],
    messages: replaceById(current.messages, patch.messages),
    runs: replaceById(current.runs, patch.runs),
    artifacts: replaceById(current.artifacts, patch.artifacts),
    images:
      patch.images === undefined ? current.images : patch.images.map((image) => ({ ...image }))
  }
}

/** Keep the current snapshot when the incoming sequence is not newer. */
export function acceptAgentThread<T extends { id: string; seq: number }>(
  current: T | null,
  incoming: T
): T {
  return current && current.id === incoming.id && current.seq >= incoming.seq ? current : incoming
}

/** In-flight recovery state for gaps in the event sequence. */
export interface AgentGapRecovery {
  inflight: boolean
  observedSeq: number
  coveredSeq: number
  followUpUsed: boolean
}

/** Start a recovery state with no request in progress. */
export function createAgentGapRecovery(): AgentGapRecovery {
  return { inflight: false, observedSeq: 0, coveredSeq: 0, followUpUsed: false }
}

/** Record the newest observed event sequence. */
export function observeAgentSeq(recovery: AgentGapRecovery, seq: number): AgentGapRecovery {
  return Number.isFinite(seq) && seq > recovery.observedSeq
    ? { ...recovery, observedSeq: seq }
    : recovery
}

/** Start a refresh or gap recovery when one is required. */
export function requestAgentRecovery(
  recovery: AgentGapRecovery,
  reason: 'gap' | 'refresh' = 'gap'
): { recovery: AgentGapRecovery; action: 'start' | 'busy' | 'wait' } {
  if (recovery.inflight) {
    return { recovery, action: 'busy' }
  }
  if (reason === 'gap' && recovery.observedSeq <= recovery.coveredSeq) {
    return { recovery, action: 'wait' }
  }
  return { recovery: { ...recovery, inflight: true, followUpUsed: false }, action: 'start' }
}

/** Complete a recovery, allowing at most one immediate follow-up. */
export function settleAgentRecovery(
  recovery: AgentGapRecovery,
  appliedSeq: number
): { recovery: AgentGapRecovery; action: 'settled' | 'follow-up' | 'wait' } {
  const idle = { ...recovery, inflight: false }
  if (appliedSeq >= idle.observedSeq) {
    return {
      recovery: { ...idle, followUpUsed: false, coveredSeq: idle.observedSeq },
      action: 'settled'
    }
  }
  if (!idle.followUpUsed) {
    return { recovery: { ...idle, followUpUsed: true, inflight: true }, action: 'follow-up' }
  }
  return {
    recovery: { ...idle, followUpUsed: false, coveredSeq: idle.observedSeq },
    action: 'wait'
  }
}

/** Permit another gap repair after a focus refresh. */
export function resetAgentRecovery(recovery: AgentGapRecovery): AgentGapRecovery {
  return recovery.coveredSeq === 0 && !recovery.followUpUsed
    ? recovery
    : { ...recovery, followUpUsed: false, coveredSeq: 0 }
}

/** Route identity for a thread event. */
export interface AgentRouteIdentity {
  downloadId: string
  promptId: string
  threadId?: string | null
}

/** Outcome of applying a sequenced event. */
export type AgentEventApplyResult<T> =
  | { kind: 'ignored' }
  | { kind: 'unchanged'; thread: T }
  | { kind: 'applied'; thread: T }
  | { kind: 'gap'; thread: T | null; observedSeq: number }

/** Event facts needed to route snapshots and patches. */
export interface AgentPatchEvent<T, P> {
  seq: number
  snapshot?: T
  patch?: P
}

/** Find the thread route carried by a patch or snapshot. */
export function agentEventRoute<
  T extends { id: string; downloadId: string; promptId: string },
  P extends { threadId: string; downloadId: string; promptId: string }
>(event: AgentPatchEvent<T, P>): { downloadId: string; promptId: string; threadId: string } | null {
  if (event.patch) {
    return {
      downloadId: event.patch.downloadId,
      promptId: event.patch.promptId,
      threadId: event.patch.threadId
    }
  }
  if (event.snapshot) {
    return {
      downloadId: event.snapshot.downloadId,
      promptId: event.snapshot.promptId,
      threadId: event.snapshot.id
    }
  }
  return null
}

/** Decide whether an event belongs to the active video and thread or prompt. */
export function agentEventMatches<
  T extends { id: string; downloadId: string; promptId: string },
  P extends { threadId: string; downloadId: string; promptId: string }
>(event: AgentPatchEvent<T, P>, identity: AgentRouteIdentity): boolean {
  const route = agentEventRoute(event)
  return (
    !!route &&
    route.downloadId === identity.downloadId &&
    (identity.threadId
      ? route.threadId === identity.threadId
      : route.promptId === identity.promptId)
  )
}

/** Apply the next event or signal that a snapshot must repair a sequence gap. */
export function applyAgentRunEvent<
  M extends AgentPatchEntity,
  R extends AgentPatchEntity,
  A extends AgentPatchEntity,
  I extends object,
  T extends AgentPatchableThread<M, R, A, I> & { downloadId: string; promptId: string }
>(
  current: T | null,
  event: AgentPatchEvent<T, AgentThreadPatchData<M, R, A, I>>,
  identity: AgentRouteIdentity
): AgentEventApplyResult<T> {
  if (!agentEventMatches(event, identity)) {
    return { kind: 'ignored' }
  }
  if (event.snapshot) {
    if (current && current.id === event.snapshot.id && current.seq >= event.snapshot.seq) {
      return { kind: 'unchanged', thread: current }
    }
    return { kind: 'applied', thread: event.snapshot }
  }
  if (!event.patch) {
    return { kind: 'ignored' }
  }
  if (!current || current.id !== event.patch.threadId) {
    return { kind: 'gap', thread: current, observedSeq: event.seq }
  }
  if (event.seq <= current.seq) {
    return { kind: 'unchanged', thread: current }
  }
  if (event.seq !== current.seq + 1) {
    return { kind: 'gap', thread: current, observedSeq: event.seq }
  }
  return { kind: 'applied', thread: applyAgentThreadPatch(current, event.patch, event.seq) }
}
