const LIMIT_LOOKUP_ALIAS_MAP: Record<string, string> = {
  'front_top_1': 'pak_top',
  'middle_top_1': 'pak_top',
  'back_top_1': 'pak_top',
  'front_bottom_1': 'pak_bottom',
  'back_bottom_1': 'pak_bottom',
  '2_spread': '2_center',
  '2_tang': '2_center',
  '2_teng': '2_run',
  '2_have': '2_run',
  '2_back': '2_top',
  '2_front_single': '2_front',
  '4_set': '4_top',
}

export const PERMUTATION_BET_TYPES_FOR_LIMIT = [
  '2_run',
  '2_spread',
  '3_tod',
  '3_tod_single',
  '4_tod',
  '4_float',
  '5_float',
]

export function getLimitLookupBetType(betType: string): string {
  return LIMIT_LOOKUP_ALIAS_MAP[betType] || betType
}

export function normalizeNumberForLimit(numbers: string, betType: string): string {
  if (PERMUTATION_BET_TYPES_FOR_LIMIT.includes(betType)) {
    return String(numbers || '').split('').sort().join('')
  }
  return String(numbers || '')
}

/**
 * Find matching number limit record for a bet type and number.
 * Priority: direct match -> reversed_numbers match -> normalized permutation match.
 */
export function findMatchingNumberLimit(numberLimits: any[], betType: string, numbers: string) {
  const targetBetType = getLimitLookupBetType(betType)

  const directMatch = (numberLimits || []).find(
    (nl: any) => getLimitLookupBetType(nl.bet_type) === targetBetType && nl.numbers === numbers
  )
  if (directMatch) return directMatch

  const reversedMatch = (numberLimits || []).find(
    (nl: any) =>
      getLimitLookupBetType(nl.bet_type) === targetBetType &&
      nl.include_reversed &&
      Array.isArray(nl.reversed_numbers) &&
      nl.reversed_numbers.includes(numbers)
  )
  if (reversedMatch) return reversedMatch

  if (PERMUTATION_BET_TYPES_FOR_LIMIT.includes(targetBetType)) {
    const normalizedNumbers = normalizeNumberForLimit(numbers, targetBetType)
    const normalizedMatch = (numberLimits || []).find(
      (nl: any) =>
        getLimitLookupBetType(nl.bet_type) === targetBetType &&
        normalizeNumberForLimit(nl.numbers, nl.bet_type) === normalizedNumbers
    )
    if (normalizedMatch) return normalizedMatch
  }

  return null
}

/**
 * Resolve effective payout percent (0-100) for a submission row.
 * Mirrors web app's `resolveEffectivePayoutPercent`:
 * 1. Uses `sub.actual_payout_percent` directly if already reduced (< 100).
 * 2. Otherwise checks active `number_limits` (direct, reversed_numbers, permutation-normalized),
 *    including `time_condition` evaluated against `sub.created_at` in Asia/Bangkok.
 */
export function resolveEffectivePayoutPercent(sub: any, numberLimits: any[] = []): number {
  if (!sub) return 100
  if (sub.actual_payout_percent != null && Number(sub.actual_payout_percent) < 100) {
    return Number(sub.actual_payout_percent)
  }

  const activeLimits = (numberLimits || []).filter(
    (nl: any) => nl && (nl.is_active === undefined || nl.is_active === true)
  )
  const limit = findMatchingNumberLimit(activeLimits, sub.bet_type, sub.numbers)
  if (!limit) return 100

  if (limit.time_condition && limit.time_condition.after_time && limit.time_condition.payout_percent != null) {
    const refDate = sub.created_at ? new Date(sub.created_at) : new Date()
    const [hours, minutes] = String(limit.time_condition.after_time).split(':').map(Number)
    if (!isNaN(hours) && !isNaN(minutes) && !isNaN(refDate.getTime())) {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Bangkok',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
        .format(refDate)
        .split(':')
        .map(Number)
      const subMinutes = (parts[0] % 24) * 60 + parts[1]
      const afterMinutes = hours * 60 + minutes
      if (subMinutes >= afterMinutes && Number(limit.time_condition.payout_percent) < 100) {
        return Number(limit.time_condition.payout_percent)
      }
    }
  }

  if (limit.payout_percent != null && Number(limit.payout_percent) < 100) {
    return Number(limit.payout_percent)
  }

  return 100
}

/**
 * Calculate winning prize amount for fallback evaluation when DB `prize_amount` is 0 or missing,
 * applying member custom payout rate (for non-set bets) and effective `number_limits` payout %.
 */
export function calculateFallbackSubmissionWin({
  sub,
  basePayout,
  customPayoutRate,
  numberLimits = [],
}: {
  sub: any
  basePayout: number
  customPayoutRate?: number | string | null
  numberLimits?: any[]
}): number {
  const amt = Number(sub?.amount || 0)
  const pct = resolveEffectivePayoutPercent(sub, numberLimits) / 100
  const parsedCustom =
    customPayoutRate !== undefined && customPayoutRate !== null && customPayoutRate !== ''
      ? Number(customPayoutRate)
      : NaN
  const hasCustom = !isNaN(parsedCustom) && parsedCustom > 0

  if (hasCustom && sub?.bet_type !== '4_set' && sub?.bet_type !== '4_top') {
    return Math.round(amt * parsedCustom * pct)
  }

  return Math.round(Number(basePayout || 0) * pct)
}
