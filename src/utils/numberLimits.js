import { supabase, fetchAllRows } from '../lib/supabase'
import { normalizeNumber, PERMUTATION_BET_TYPES, getLimitLookupBetType } from '../constants/lotteryTypes'

/**
 * Fetch all active number limits for a round
 */
export async function fetchNumberLimits(roundId) {
    // Query without is_active filter to support pre-migration 113 schemas
    // Filter is_active in JS instead
    const { data, error } = await supabase
        .from('number_limits')
        .select('*')
        .eq('round_id', roundId)

    if (error) {
        console.error('[NumberLimits] Error fetching number limits:', error)
        return []
    }

    // Filter: only active limits (if is_active column exists, respect it; otherwise treat all as active)
    const activeLimits = (data || []).filter(nl => nl.is_active === undefined || nl.is_active === true)
    return activeLimits
}

/**
 * Fetch current totals for all numbers in a round (grouped by bet_type + numbers)
 * Returns a Map: key = `${bet_type}|${numbers}` => total amount
 */
export async function fetchCurrentTotals(roundId) {
    const { data, error } = await fetchAllRows(
        (from, to) => supabase
            .from('submissions')
            .select('bet_type, numbers, amount')
            .eq('round_id', roundId)
            .eq('is_deleted', false)
            .range(from, to)
    )

    if (error) {
        console.error('Error fetching current totals:', error)
        return new Map()
    }

    const totals = new Map()
    ;(data || []).forEach(s => {
        const normalizedNums = normalizeNumber(s.numbers, s.bet_type)
        const key = `${s.bet_type}|${normalizedNums}`
        totals.set(key, (totals.get(key) || 0) + parseFloat(s.amount || 0))
    })
    return totals
}

/**
 * Find matching number limit for a given bet_type + numbers
 * Checks direct match first, then reversed match, then normalized match for permutation bet types
 */
export function findMatchingLimit(numberLimits, betType, numbers) {
    const targetBetType = getLimitLookupBetType(betType)

    // 1. Direct match: same canonical bet_type and same numbers
    const directMatch = (numberLimits || []).find(
        nl => getLimitLookupBetType(nl.bet_type) === targetBetType && nl.numbers === numbers
    )
    if (directMatch) return directMatch

    // 2. Reversed match: same canonical bet_type, include_reversed=true, and numbers is in reversed_numbers
    const reversedMatch = (numberLimits || []).find(
        nl => getLimitLookupBetType(nl.bet_type) === targetBetType &&
            nl.include_reversed &&
            Array.isArray(nl.reversed_numbers) &&
            nl.reversed_numbers.includes(numbers)
    )
    if (reversedMatch) return reversedMatch

    // 3. Normalized match for permutation bet types (e.g. 2_run, 3_tod, 4_float, 5_float)
    if (PERMUTATION_BET_TYPES.includes(targetBetType)) {
        const normalizedNumbers = normalizeNumber(numbers, targetBetType)
        const normalizedMatch = (numberLimits || []).find(
            nl => getLimitLookupBetType(nl.bet_type) === targetBetType &&
                normalizeNumber(nl.numbers, nl.bet_type) === normalizedNumbers
        )
        if (normalizedMatch) return normalizedMatch
    }

    return null
}

/**
 * Get effective payout percent considering time condition
 */
export function getEffectivePayoutPercent(limit) {
    if (!limit) return 100

    let payoutPercent = limit.payout_percent || 100

    // Check time condition
    if (limit.time_condition && limit.time_condition.after_time) {
        const now = new Date()
        const [hours, minutes] = limit.time_condition.after_time.split(':').map(Number)
        const afterTime = new Date()
        afterTime.setHours(hours, minutes, 0, 0)

        if (now >= afterTime) {
            payoutPercent = limit.time_condition.payout_percent || payoutPercent
        }
    }

    return payoutPercent
}

/**
 * Resolve the effective payout percent (1-100) for an existing submission row.
 * Prioritizes `sub.actual_payout_percent` if reduced (< 100), otherwise checks
 * active `number_limits` (including `reversed_numbers`, normalized permutation types,
 * and `time_condition` evaluated against `sub.created_at`).
 */
export function resolveEffectivePayoutPercent(sub, numberLimits = []) {
    if (!sub) return 100
    if (sub.actual_payout_percent != null && Number(sub.actual_payout_percent) < 100) {
        return Number(sub.actual_payout_percent)
    }

    const activeLimits = (numberLimits || []).filter(nl => nl.is_active === undefined || nl.is_active === true)
    const limit = findMatchingLimit(activeLimits, sub.bet_type, sub.numbers)
    if (!limit) return 100

    if (limit.time_condition && limit.time_condition.after_time && limit.time_condition.payout_percent != null) {
        const refDate = sub.created_at ? new Date(sub.created_at) : new Date()
        const [hours, minutes] = String(limit.time_condition.after_time).split(':').map(Number)
        if (!isNaN(hours) && !isNaN(minutes) && !isNaN(refDate.getTime())) {
            const parts = new Intl.DateTimeFormat('en-GB', {
                timeZone: 'Asia/Bangkok',
                hour: '2-digit',
                minute: '2-digit',
                hour12: false
            }).format(refDate).split(':').map(Number)
            const subMinutes = parts[0] * 60 + parts[1]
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
 * Check if a number limit is a "rate limit only" with default limit (อั้นปกติ)
 */
export function isRateLimitDefault(limit) {
    if (!limit) return false
    const isRate = limit.limit_type === 'rate_limit' || limit.time_condition?.is_rate_limit === true
    const isDef = limit.use_default_limit === true || limit.time_condition?.use_default_limit === true
    return isRate && isDef
}

/**
 * Check a single submission line against number limits
 * Returns: { status, limit, currentTotal, maxAllowed, remaining, overflow, payoutPercent }
 * 
 * status:
 *   - 'ok': no limit or within limit
 *   - 'limited': within limit but payout reduced (เลขอั้น)
 *   - 'overflow': exceeds limit, overflow amount tracked
 *   - 'blocked': exceeds limit and blocked (เลขปิด)
 */
export function checkSingleSubmission(numberLimits, currentTotals, betType, numbers, amount) {
    const limit = findMatchingLimit(numberLimits, betType, numbers)

    if (!limit) {
        return {
            status: 'ok',
            limit: null,
            currentTotal: 0,
            maxAllowed: Infinity,
            remaining: Infinity,
            overflow: 0,
            payoutPercent: 100
        }
    }

    const payoutPercent = getEffectivePayoutPercent(limit)
    const amountNum = parseFloat(amount) || 0

    // If rate limit with default limit (อั้นปกติ):
    // The specific number does NOT have a custom max_amount cap (it adheres to standard type limits),
    // but payout is restricted to payoutPercent!
    if (isRateLimitDefault(limit)) {
        return {
            status: payoutPercent < 100 ? 'limited' : 'ok',
            limit,
            currentTotal: 0,
            maxAllowed: Infinity,
            remaining: Infinity,
            overflow: 0,
            payoutPercent
        }
    }

    const normalizedNums = normalizeNumber(numbers, betType)
    const key = `${betType}|${normalizedNums}`
    const currentTotal = currentTotals.get(key) || 0
    const maxAllowed = parseFloat(limit.max_amount) || 0
    const remaining = Math.max(maxAllowed - currentTotal, 0)
    // Default to 'blocked' if limit_type column doesn't exist (pre-migration 113)
    const limitType = limit.limit_type || 'blocked'

    // Check if already at/over limit
    if (currentTotal >= maxAllowed) {
        if (limitType === 'blocked') {
            return {
                status: 'blocked',
                limit,
                currentTotal,
                maxAllowed,
                remaining: 0,
                overflow: amountNum,
                payoutPercent
            }
        }
        // limited type: still accept but mark as overflow
        return {
            status: 'overflow',
            limit,
            currentTotal,
            maxAllowed,
            remaining: 0,
            overflow: amountNum,
            payoutPercent
        }
    }

    // Check if this submission would exceed the limit
    if (currentTotal + amountNum > maxAllowed) {
        const overflowAmt = (currentTotal + amountNum) - maxAllowed

        if (limitType === 'blocked') {
            // For blocked: allow partial up to remaining
            return {
                status: 'blocked',
                limit,
                currentTotal,
                maxAllowed,
                remaining,
                overflow: overflowAmt,
                payoutPercent
            }
        }

        // For limited: accept full amount but mark overflow
        return {
            status: 'overflow',
            limit,
            currentTotal,
            maxAllowed,
            remaining,
            overflow: overflowAmt,
            payoutPercent
        }
    }

    // Within limit but has a limit record (could still have reduced payout)
    return {
        status: payoutPercent < 100 ? 'limited' : 'ok',
        limit,
        currentTotal,
        maxAllowed,
        remaining,
        overflow: 0,
        payoutPercent
    }
}

/**
 * Check multiple submission lines against number limits
 * Accumulates amounts as we process each line
 * Returns array of check results, one per line
 */
export function checkBatchSubmissions(numberLimits, currentTotals, lines) {
    // Create a mutable copy of totals so we can accumulate as we check each line
    const runningTotals = new Map(currentTotals)
    const results = []

    for (const line of lines) {
        const { betType, numbers, amount } = line
        const result = checkSingleSubmission(numberLimits, runningTotals, betType, numbers, amount)
        results.push({ ...result, betType, numbers, amount })

        // Update running totals (normalized for permutation bet types)
        const normalizedNums = normalizeNumber(numbers, betType)
        const key = `${betType}|${normalizedNums}`
        const amountNum = parseFloat(amount) || 0
        runningTotals.set(key, (runningTotals.get(key) || 0) + amountNum)
    }

    return results
}

/**
 * Generate summary message for limit warnings
 * Returns null if no warnings
 */
export function generateLimitWarnings(checkResults) {
    const blocked = checkResults.filter(r => r.status === 'blocked')
    const overflow = checkResults.filter(r => r.status === 'overflow')
    const limited = checkResults.filter(r => r.status === 'limited')

    if (blocked.length === 0 && overflow.length === 0 && limited.length === 0) {
        return null
    }

    const warnings = []

    if (blocked.length > 0) {
        const nums = [...new Set(blocked.map(r => r.numbers))].join(', ')
        warnings.push(`🔴 เลขปิด: ${nums} (ไม่สามารถรับได้)`)
    }

    if (overflow.length > 0) {
        const items = overflow.map(r => `${r.numbers} (เกิน ${r.overflow.toLocaleString()})`)
        warnings.push(`🔶 เลขอั้น (เกินวงเงิน): ${items.join(', ')}`)
    }

    if (limited.length > 0) {
        const items = limited.map(r => `${r.numbers} (จ่าย ${r.payoutPercent}%)`)
        warnings.push(`⚠️ เลขอั้น (จ่ายลด): ${items.join(', ')}`)
    }

    return warnings
}
