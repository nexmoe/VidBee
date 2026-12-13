/** Format AI credit balances using compact K product language. */
export function formatAiCredits(credits: number): string {
  if (credits < 1000) {
    return Math.max(0, Math.round(credits)).toString()
  }
  const thousands = credits / 1000
  return `${Number.isInteger(thousands) ? thousands : thousands.toFixed(1)}K`
}

export interface CreditUsageBarSegments {
  expiringPct: number
  reservedPct: number
  stablePct: number
  usedPct: number
}

const CREDIT_SOURCES = ['subscription', 'granted', 'purchased'] as const
type CreditSource = (typeof CREDIT_SOURCES)[number]
interface CreditsBySource {
  bySource?: Partial<Record<CreditSource, { quotaCredits: number }>>
}

/** Return the credit sources that have usage or a balance to display. */
export function activeCreditSources(credits: CreditsBySource): CreditSource[] {
  return CREDIT_SOURCES.filter((source) => (credits.bySource?.[source]?.quotaCredits ?? 0) > 0)
}

/** True when more than one credit source contributes to the total. */
export function hasSplitCreditSources(credits: CreditsBySource): boolean {
  return activeCreditSources(credits).length > 1
}

/** Use actual balances so expired grants cannot make available credits look used. */
export function creditUsageBarSegments(params: {
  expiringSoonCredits: number
  remainingCredits: number
  reservedCredits: number
  usedCredits: number
}): CreditUsageBarSegments {
  const used = Math.max(0, params.usedCredits)
  const reserved = Math.max(0, params.reservedCredits)
  const remaining = Math.max(0, params.remainingCredits)
  const total = used + reserved + remaining
  if (total <= 0) {
    return { expiringPct: 0, reservedPct: 0, stablePct: 0, usedPct: 0 }
  }
  const expiring = Math.min(Math.max(0, params.expiringSoonCredits), remaining)
  return {
    expiringPct: (expiring / total) * 100,
    reservedPct: (reserved / total) * 100,
    stablePct: ((remaining - expiring) / total) * 100,
    usedPct: (used / total) * 100
  }
}
