import { resolve } from 'node:path'
import { electronClient } from '@better-auth/electron/client'
import { storage } from '@better-auth/electron/storage'
import type {
  DesktopAccountOverview,
  DesktopAccountSubscription,
  DesktopAiCreditHistory,
  DesktopAiCreditHistoryCursor,
  DesktopAiCreditReceipt,
  DesktopAiCreditSnapshot,
  DesktopAiCreditSourceUsage,
  DesktopAiCreditUsage,
  DesktopAiReservation,
  DesktopAuthUser,
  DesktopGiftedCreditRecord,
  DesktopInvitationOverview,
  DesktopInvitedUser,
  DesktopPaginatedResult
} from '@shared/types/auth'
import { createAuthClient } from 'better-auth/client'
import { app, type BrowserWindow, shell } from 'electron'
import { z } from 'zod'
import { setupRendererContentSecurityPolicy } from './renderer-csp'

const AUTH_PROTOCOL = 'com.vidbee'
const AUTH_CALLBACK_PATH = '/auth/callback'
const AUTH_CHANNEL_PREFIX = 'vidbee-auth'
const DEVELOPMENT_API_URL =
  process.env.PORTLESS_URL?.replace('desktop.vidbee.', 'cloud.vidbee.') || 'http://localhost:3000'
const DEVELOPMENT_SIGN_IN_URL = new URL(
  '/sign-in/',
  process.env.PORTLESS_URL?.replace('desktop.vidbee.', 'home.vidbee.') || 'http://localhost:4321'
).href
const PRODUCTION_API_URL = 'https://api.vidbee.org'
const PRODUCTION_SIGN_IN_URL = 'https://vidbee.org/sign-in/'

/** Resolve an optional process override with a stable development or production fallback. */
function resolveAuthUrl(name: string, developmentUrl: string, productionUrl: string): string {
  const override = process.env[name]?.trim()
  if (override) {
    return override
  }
  return app.isPackaged ? productionUrl : developmentUrl
}

/** Restrict renderer-visible account data to the basic VidBee profile fields. */
function sanitizeUser(user: {
  email: string
  id: string
  image?: string | null
  name: string
}): DesktopAuthUser {
  return {
    email: user.email,
    id: user.id,
    image: user.image ?? null,
    name: user.name
  }
}

const authApiUrl = resolveAuthUrl('VIDBEE_AUTH_API_URL', DEVELOPMENT_API_URL, PRODUCTION_API_URL)

export const authClient = createAuthClient({
  baseURL: authApiUrl,
  plugins: [
    electronClient({
      callbackPath: AUTH_CALLBACK_PATH,
      channelPrefix: AUTH_CHANNEL_PREFIX,
      clientID: 'electron',
      protocol: {
        scheme: AUTH_PROTOCOL
      },
      sanitizeUser: (user) => sanitizeUser(user) as typeof user,
      signInURL: resolveAuthUrl(
        'VIDBEE_AUTH_SIGN_IN_URL',
        DEVELOPMENT_SIGN_IN_URL,
        PRODUCTION_SIGN_IN_URL
      ),
      storage: storage({ projectName: 'vidbee-auth' })
    })
  ]
})

const paidPlanSchema = z.enum(['starter', 'plus', 'pro'])
const subscriptionDateSchema = z.iso.datetime({ offset: true }).nullable()
const accountSubscriptionSchema = z.object({
  planId: z.union([z.literal('free'), paidPlanSchema]),
  status: z.enum([
    'free',
    'pending',
    'active',
    'canceling',
    'past_due',
    'superseded',
    'canceled',
    'expired'
  ]),
  interval: z.enum(['month', 'year']).nullable(),
  currentPeriodStart: subscriptionDateSchema,
  currentPeriodEnd: subscriptionDateSchema,
  cancelAt: subscriptionDateSchema,
  pendingPlanId: paidPlanSchema.nullable(),
  pendingEffectiveAt: subscriptionDateSchema,
  canManagePortal: z.boolean(),
  limits: z.object({ concurrentStreams: z.int().nonnegative() })
})

/** Validate and copy the public subscription summary, accepting older account responses. */
function desktopAccountSubscription(value: unknown): DesktopAccountSubscription | undefined {
  if (value === undefined) {
    return undefined
  }
  const result = accountSubscriptionSchema.safeParse(value)
  if (!result.success) {
    throw new Error('The account subscription response is invalid.')
  }
  return result.data
}

/** Validate one credit bucket before it crosses IPC. */
function isDesktopAiCreditSourceUsage(value: unknown): value is DesktopAiCreditSourceUsage {
  if (!value || typeof value !== 'object') {
    return false
  }
  const usage = value as Partial<DesktopAiCreditSourceUsage>
  return [
    usage.quotaCredits,
    usage.remainingCredits,
    usage.reservedCredits,
    usage.usedCredits,
    usage.expiringSoonCredits
  ].every((credits) => typeof credits === 'number' && Number.isFinite(credits) && credits >= 0)
}

/** Copy a validated per-source balance without forwarding extra server fields. */
function desktopAiCreditSourceUsage(usage: DesktopAiCreditSourceUsage): DesktopAiCreditSourceUsage {
  return {
    expiringSoonCredits: usage.expiringSoonCredits,
    quotaCredits: usage.quotaCredits,
    remainingCredits: usage.remainingCredits,
    reservedCredits: usage.reservedCredits,
    usedCredits: usage.usedCredits
  }
}

/** Validate the narrow AI credit response before it crosses the renderer boundary. */
function isDesktopAiCreditUsage(value: unknown): value is DesktopAiCreditUsage {
  if (!value || typeof value !== 'object') {
    return false
  }
  const usage = value as Partial<DesktopAiCreditUsage>
  if (
    !(
      typeof usage.quotaCredits === 'number' &&
      typeof usage.remainingCredits === 'number' &&
      typeof usage.reservedCredits === 'number' &&
      typeof usage.usedCredits === 'number' &&
      typeof usage.expiringSoonCredits === 'number' &&
      typeof usage.byFeature?.transcription === 'number' &&
      typeof usage.byFeature.prompt === 'number'
    )
  ) {
    return false
  }
  if (usage.bySource === undefined) {
    return true
  }
  return (
    isDesktopAiCreditSourceUsage(usage.bySource?.granted) &&
    isDesktopAiCreditSourceUsage(usage.bySource.purchased) &&
    (usage.bySource.subscription === undefined ||
      isDesktopAiCreditSourceUsage(usage.bySource.subscription))
  )
}

const accountReads = new Map<string, Promise<unknown>>()

/** Coalesce identical account reads across windows and bound their network lifetime. */
function callAuthenticatedRpc(route: string, input?: unknown): Promise<unknown> {
  const cookie = authClient.getCookie()
  const body = JSON.stringify(input === undefined ? {} : { json: input })
  const key = JSON.stringify([cookie, route, body])
  const existing = accountReads.get(key)
  if (existing) {
    return existing
  }
  /** Read and validate one authenticated response before releasing its shared promise. */
  const read = async (): Promise<unknown> => {
    const response = await fetch(`${authApiUrl}/rpc/${route}`, {
      body,
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      method: 'POST',
      signal: AbortSignal.timeout(10_000)
    })
    if (!response.ok) {
      throw new Error('Unable to load account data.')
    }
    const payload = (await response.json()) as { json?: unknown }
    return payload.json
  }
  const pending = read().finally(() => accountReads.delete(key))
  accountReads.set(key, pending)
  return pending
}

/** Validate account-owned task details before exposing them to the renderer. */
function isDesktopAiReservation(value: unknown): value is DesktopAiReservation {
  if (!value || typeof value !== 'object') {
    return false
  }
  const row = value as Partial<DesktopAiReservation>
  return (
    typeof row.requestId === 'string' &&
    row.requestId.length <= 128 &&
    (row.status === 'reserved' || row.status === 'reconciling') &&
    (row.taskLabel === null || typeof row.taskLabel === 'string') &&
    (row.recoveryStoppedAt === undefined ||
      row.recoveryStoppedAt === null ||
      (Number.isSafeInteger(row.recoveryStoppedAt) && row.recoveryStoppedAt >= 0)) &&
    [
      row.createdAt,
      row.deadlineAt,
      row.expiresAt,
      row.lastHeartbeatAt,
      row.lastProgressAt,
      row.reservedCredits
    ].every((value) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)
  )
}

/** Read live holds without exposing provider identifiers or session credentials. */
export async function getDesktopAiReservations(): Promise<DesktopAiReservation[]> {
  const result = await callAuthenticatedRpc('aiCredits/reservations')
  return desktopAiReservations(result)
}

/** Validate and copy task holds without forwarding private server fields. */
function desktopAiReservations(result: unknown): DesktopAiReservation[] {
  if (!Array.isArray(result) || result.length > 50 || !result.every(isDesktopAiReservation)) {
    throw new Error('The AI reservation response is invalid.')
  }
  return result.map((row) => ({
    createdAt: row.createdAt,
    deadlineAt: row.deadlineAt,
    expiresAt: row.expiresAt,
    lastHeartbeatAt: row.lastHeartbeatAt,
    lastProgressAt: row.lastProgressAt,
    requestId: row.requestId,
    reservedCredits: row.reservedCredits,
    recoveryStoppedAt: row.recoveryStoppedAt,
    status: row.status,
    taskLabel: row.taskLabel
  }))
}

/** Validate exact amounts and the narrow billing receipt contract before crossing IPC. */
function isDesktopAiCreditReceipt(value: unknown): value is DesktopAiCreditReceipt {
  if (!value || typeof value !== 'object') {
    return false
  }
  const row = value as Partial<DesktopAiCreditReceipt>
  return (
    [row.id, row.requestId, row.feature, row.status].every(
      (value) => typeof value === 'string' && value.length <= 256
    ) &&
    [row.createdAt, row.credits, row.refundedCredits].every(
      (value) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ) &&
    [row.taskLabel, row.basis, row.pricingVersion, row.model].every(
      (value) => value === null || (typeof value === 'string' && value.length <= 1024)
    ) &&
    [row.inputTokens, row.outputTokens].every(
      (value) =>
        value === null || (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)
    ) &&
    (row.refundedCredits ?? 0) <= (row.credits ?? 0)
  )
}

/** Validate the opaque page position without allowing arbitrary account parameters. */
function isDesktopAiCreditHistoryCursor(value: unknown): value is DesktopAiCreditHistoryCursor {
  if (!value || typeof value !== 'object') {
    return false
  }
  const cursor = value as Partial<DesktopAiCreditHistoryCursor>
  return (
    typeof cursor.at === 'number' &&
    Number.isSafeInteger(cursor.at) &&
    cursor.at >= 0 &&
    typeof cursor.id === 'string' &&
    cursor.id.length > 0 &&
    cursor.id.length <= 256
  )
}

/** Read this session's paginated charges, uncharged tasks and compensating refunds. */
export async function getDesktopAiCreditHistory(
  cursor?: DesktopAiCreditHistoryCursor
): Promise<DesktopAiCreditHistory> {
  if (cursor !== undefined && !isDesktopAiCreditHistoryCursor(cursor)) {
    throw new Error('Invalid AI credit history cursor.')
  }
  const result = (await callAuthenticatedRpc(
    'aiCredits/history',
    cursor ? { cursor } : undefined
  )) as Partial<DesktopAiCreditHistory> | null
  if (
    !(result && Array.isArray(result.items)) ||
    result.items.length > 50 ||
    !result.items.every(isDesktopAiCreditReceipt) ||
    (result.nextCursor !== null && !isDesktopAiCreditHistoryCursor(result.nextCursor))
  ) {
    throw new Error('The AI credit history response is invalid.')
  }
  return { items: result.items, nextCursor: result.nextCursor }
}

/** Ask the server to revoke a task before its unused reservation is released. */
export async function cancelDesktopAiReservation(requestId: string): Promise<void> {
  if (!requestId.trim() || requestId.length > 128) {
    throw new Error('Invalid AI request ID.')
  }
  const response = await fetch(`${authApiUrl}/api/ai/prompt/cancel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: authClient.getCookie() },
    body: JSON.stringify({ requestId })
  })
  if (!response.ok) {
    throw new Error('Unable to cancel the AI task.')
  }
}

/** Read the signed-in user's AI credits without exposing the stored session cookie. */
export async function getDesktopAiCreditUsage(): Promise<DesktopAiCreditUsage> {
  const result = await callAuthenticatedRpc('aiCredits/me')
  return desktopAiCreditUsage(result)
}

/** Validate and copy a balance before sharing it with a renderer. */
function desktopAiCreditUsage(result: unknown): DesktopAiCreditUsage {
  if (!isDesktopAiCreditUsage(result)) {
    throw new Error('The AI credit response is invalid.')
  }
  return {
    byFeature: { prompt: result.byFeature.prompt, transcription: result.byFeature.transcription },
    bySource: result.bySource
      ? {
          granted: desktopAiCreditSourceUsage(result.bySource.granted),
          purchased: desktopAiCreditSourceUsage(result.bySource.purchased),
          subscription: result.bySource.subscription
            ? desktopAiCreditSourceUsage(result.bySource.subscription)
            : undefined
        }
      : undefined,
    expiringSoonCredits: result.expiringSoonCredits,
    interruptedCredits:
      typeof result.interruptedCredits === 'number' && Number.isFinite(result.interruptedCredits)
        ? Math.max(0, result.interruptedCredits)
        : undefined,
    quotaCredits: result.quotaCredits,
    remainingCredits: result.remainingCredits,
    reservedCredits: result.reservedCredits,
    reconcilingCredits:
      typeof result.reconcilingCredits === 'number' && Number.isFinite(result.reconcilingCredits)
        ? Math.max(0, result.reconcilingCredits)
        : undefined,
    usedCredits: result.usedCredits
  }
}

/** Validate the combined credit response using the same narrow IPC contracts. */
function desktopAiCreditSnapshot(result: unknown): DesktopAiCreditSnapshot {
  if (
    !result ||
    typeof result !== 'object' ||
    !('credits' in result) ||
    !('reservations' in result)
  ) {
    throw new Error('The AI credit snapshot is invalid.')
  }
  return {
    credits: desktopAiCreditUsage(result.credits),
    reservations: desktopAiReservations(result.reservations)
  }
}

/** Fetch the balance and task holds with one authenticated request. */
export async function getDesktopAiCreditSnapshot(): Promise<DesktopAiCreditSnapshot> {
  return desktopAiCreditSnapshot(await callAuthenticatedRpc('aiCredits/snapshot'))
}

/** Fetch the initial account panel through one authenticated RPC invocation. */
export async function getDesktopAccountOverview(): Promise<DesktopAccountOverview> {
  const result = (await callAuthenticatedRpc('account/overview')) as DesktopAccountOverview
  const snapshot = desktopAiCreditSnapshot(result)
  if (
    !(
      result.invitationOverview &&
      Array.isArray(result.invitedUsers?.items) &&
      Array.isArray(result.giftedCreditRecords?.items)
    )
  ) {
    throw new Error('The account overview response is invalid.')
  }
  return {
    ...snapshot,
    invitationOverview: result.invitationOverview,
    invitedUsers: result.invitedUsers,
    giftedCreditRecords: result.giftedCreditRecords,
    subscription: desktopAccountSubscription(result.subscription)
  }
}

/** Send a cookie-authenticated billing request without following redirects. */
async function postDesktopBilling(route: 'portal' | 'subscription/resume'): Promise<unknown> {
  const response = await fetch(`${authApiUrl}/api/billing/${route}`, {
    headers: { Cookie: authClient.getCookie() },
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(10_000)
  })
  if (!response.ok) {
    throw new Error('The billing request failed.')
  }
  return response.json()
}

/** Open the customer portal in the system browser and keep its credential in main. */
export async function openDesktopBillingPortal(): Promise<void> {
  try {
    const result = await postDesktopBilling('portal')
    if (
      !result ||
      typeof result !== 'object' ||
      !('portalUrl' in result) ||
      typeof result.portalUrl !== 'string'
    ) {
      throw new Error('Invalid billing portal response.')
    }
    const portalUrl = new URL(result.portalUrl)
    if (portalUrl.protocol !== 'https:' || portalUrl.username || portalUrl.password) {
      throw new Error('Invalid billing portal URL.')
    }
    await shell.openExternal(portalUrl.href)
  } catch {
    // URL parsing and shell failures can include the original credential in their errors.
    throw new Error('Unable to open the billing portal.')
  }
}

/** Resume the current subscription and return only the outcome through IPC. */
export async function resumeDesktopSubscription(): Promise<void> {
  try {
    const result = await postDesktopBilling('subscription/resume')
    if (
      !result ||
      typeof result !== 'object' ||
      !('orderId' in result && typeof result.orderId === 'string' && result.orderId) ||
      !('status' in result && result.status === 'active')
    ) {
      throw new Error('Invalid subscription resume response.')
    }
  } catch {
    throw new Error('Unable to resume the subscription.')
  }
}

/** Return the current user's permanent invitation code and totals. */
export async function getDesktopInvitationOverview(): Promise<DesktopInvitationOverview> {
  return (await callAuthenticatedRpc('invites/overview')) as DesktopInvitationOverview
}

/** Return one privacy-safe page of users invited by the current account. */
export async function getDesktopInvitedUsers(
  cursor?: string
): Promise<DesktopPaginatedResult<DesktopInvitedUser>> {
  return (await callAuthenticatedRpc('invites/list', {
    cursor,
    limit: 20
  })) as DesktopPaginatedResult<DesktopInvitedUser>
}

/** Return one page of gifted credit ledger records for the current account. */
export async function getDesktopGiftedCreditRecords(
  cursor?: string
): Promise<DesktopPaginatedResult<DesktopGiftedCreditRecord>> {
  return (await callAuthenticatedRpc('aiCredits/grants', {
    cursor,
    limit: 20
  })) as DesktopPaginatedResult<DesktopGiftedCreditRecord>
}

/** Return the authenticated API URL for managed main-process requests. */
export function getDesktopAuthApiUrl(): string {
  return authApiUrl
}

/** Register Better Auth protocol, CSP, and IPC integration before Electron becomes ready. */
export function setupDesktopAuth(getWindow: () => BrowserWindow | null): void {
  authClient.setupMain({ bridges: true, csp: false, getWindow, scheme: false })
  setupRendererContentSecurityPolicy(authApiUrl)
}

/** Return whether a URL is the isolated Better Auth callback. */
export function isDesktopAuthCallback(url: string): boolean {
  try {
    const parsedUrl = new URL(url)
    return (
      parsedUrl.protocol === `${AUTH_PROTOCOL}:` &&
      `/${parsedUrl.hostname}${parsedUrl.pathname}` === AUTH_CALLBACK_PATH &&
      parsedUrl.hash.startsWith('#token=')
    )
  } catch {
    return false
  }
}

/** Exchange a validated Better Auth callback token for the encrypted desktop session. */
export async function handleDesktopAuthCallback(url: string): Promise<boolean> {
  if (!isDesktopAuthCallback(url)) {
    return false
  }

  const token = new URL(url).hash.slice('#token='.length)
  await authClient.authenticate({ token })
  return true
}

/** Register the auth callback scheme without taking over the app's existing instance lock. */
export function registerDesktopAuthProtocol(): boolean {
  if (process.defaultApp && typeof process.argv[1] === 'string') {
    return app.setAsDefaultProtocolClient(AUTH_PROTOCOL, process.execPath, [
      resolve(process.argv[1])
    ])
  }
  return app.setAsDefaultProtocolClient(AUTH_PROTOCOL)
}

export { AUTH_CHANNEL_PREFIX, AUTH_PROTOCOL }
