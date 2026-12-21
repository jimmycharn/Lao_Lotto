import { getPermutations, getUnique3DigitPermsFrom4, getUnique3DigitPermsFrom5, PERMUTATION_BET_TYPES } from '../constants/lotteryTypes'
import { parseMultiLinePaste } from './pasteParser'

/**
 * Normalize a bet number for canonical matching (sorts digits for permutation bet types).
 */
export function normalizeAdvanceNumber(betType, numbers) {
    const clean = String(numbers || '').trim()
    if (!clean) return ''
    if (PERMUTATION_BET_TYPES.includes(betType)) {
        return clean.split('').sort().join('')
    }
    return clean
}

/**
 * Normalize bet_type aliases from pasteParser into canonical bet_transfers bet_type keys.
 */
export function canonicalizeTransferBetType(betType) {
    const map = {
        '3_straight': '3_top',
        '3_tod_single': '3_tod',
        '2_back': '2_top',
        '2_front_single': '2_front',
        '2_spread': '2_center',
        '2_tang': '2_center',
        '2_teng': '2_run',
        '2_have': '2_run',
    }
    return map[betType] || betType
}

/**
 * Expand a single parsed entry from parseMultiLinePaste into flat transfer rows:
 * [{ bet_type, numbers, amount }]
 */
export function expandParsedEntryForTransfer(entry, lotteryType = 'thai', setPrice = 120) {
    if (!entry || !entry.numbers) return []
    const numbers = String(entry.numbers).trim()
    const amount1 = Number(entry.amount) || 0
    const amount2 = entry.amount2 !== null && entry.amount2 !== undefined ? Number(entry.amount2) : null
    const baseType = canonicalizeTransferBetType(entry.betType)
    const special = entry.specialType || null

    if (amount1 <= 0) return []

    // 4_set (Lao/Hanoi) — amount1 is number of sets in pasteParser; convert to baht
    if (baseType === '4_set' && ['lao', 'hanoi'].includes(lotteryType)) {
        const sets = amount1
        const baht = sets >= setPrice ? sets : sets * setPrice
        return [{ bet_type: '4_set', numbers, amount: baht }]
    }

    // 3-digit teng-tod (e.g. 123=100*50)
    if (special === 'tengTod' && numbers.length === 3) {
        const rows = [{ bet_type: '3_top', numbers, amount: amount1 }]
        if (amount2 && amount2 > 0) {
            rows.push({ bet_type: '3_tod', numbers: normalizeAdvanceNumber('3_tod', numbers), amount: amount2 })
        }
        return rows
    }

    // 3-digit set6 / set3 / set1 (คูณชุด 3 ตัว)
    if ((special === 'set6' || special === 'set3' || special === 'set1') && numbers.length === 3) {
        return getPermutations(numbers).map(p => ({
            bet_type: '3_top',
            numbers: p,
            amount: amount1
        }))
    }

    // 4-digit or 5-digit 3xPerm (คูณชุด 4-5 ตัว)
    if (special === '3xPerm') {
        const perms = numbers.length === 4
            ? getUnique3DigitPermsFrom4(numbers)
            : numbers.length === 5
                ? getUnique3DigitPermsFrom5(numbers)
                : []
        return perms.map(p => ({
            bet_type: '3_top',
            numbers: p,
            amount: amount1
        }))
    }

    // Reverse bets (2-digit or 3-digit)
    if (special === 'reverse') {
        if (numbers.length === 2) {
            const rev = numbers[1] + numbers[0]
            if (rev === numbers) {
                // Double digit (e.g. 66=50*50 -> single 66 with combined amount or amount1)
                const total = amount2 !== null ? amount1 + amount2 : amount1
                return [{ bet_type: baseType, numbers, amount: total }]
            }
            const rows = [{ bet_type: baseType, numbers, amount: amount1 }]
            const revAmt = amount2 !== null && amount2 > 0 ? amount2 : amount1
            rows.push({ bet_type: baseType, numbers: rev, amount: revAmt })
            return rows
        }
        if (numbers.length === 3) {
            const perms = getPermutations(numbers)
            const rows = [{ bet_type: baseType, numbers, amount: amount1 }]
            const revAmt = amount2 !== null && amount2 > 0 ? amount2 : amount1
            perms.filter(p => p !== numbers).forEach(p => {
                rows.push({ bet_type: baseType, numbers: p, amount: revAmt })
            })
            return rows
        }
    }

    // Default single entry
    const finalNum = normalizeAdvanceNumber(baseType, numbers)
    return [{ bet_type: baseType, numbers: finalNum, amount: amount1 }]
}

/**
 * Parse multiline text into merged transfer items [{ bet_type, numbers, amount }]
 * suitable for AdvanceTransferModal preview & insertion into bet_transfers.
 */
export function parseAdvanceTransferText(text, lotteryType = 'thai', setPrice = 120) {
    if (!text || !String(text).trim()) return []
    const parsed = parseMultiLinePaste(text, lotteryType)
    const expanded = []
    parsed.forEach(entry => {
        expanded.push(...expandParsedEntryForTransfer(entry, lotteryType, setPrice))
    })
    return mergeTransferItems(expanded)
}

/**
 * Merge duplicate (bet_type, numbers) transfer rows by summing amounts.
 */
export function mergeTransferItems(items = []) {
    const map = new Map()
    items.forEach(item => {
        if (!item || !item.bet_type || !item.numbers) return
        const bt = canonicalizeTransferBetType(item.bet_type)
        const num = normalizeAdvanceNumber(bt, item.numbers)
        const amt = Number(item.amount) || 0
        if (!num || amt <= 0) return
        const key = `${bt}|${num}`
        if (map.has(key)) {
            map.get(key).amount += amt
        } else {
            map.set(key, { bet_type: bt, numbers: num, amount: amt })
        }
    })
    return Array.from(map.values())
}

/**
 * Compute coverage metrics for a (bet_type, numbers) pair:
 * - received: total incoming member submission amount
 * - transferred: total active transfer amount (regular + advance)
 * - remainingAfterOffset: Math.max(0, received - transferred) (what shows in ยอดเหลือ)
 * - unusedCredit: Math.max(0, transferred - received) (pre-layoff buffer still unused)
 */
export function computeAdvanceCoverage(receivedAmount, transferredAmount) {
    const received = Math.max(0, Number(receivedAmount) || 0)
    const transferred = Math.max(0, Number(transferredAmount) || 0)
    const remainingAfterOffset = Math.max(0, received - transferred)
    const unusedCredit = Math.max(0, transferred - received)
    return {
        received,
        transferred,
        remainingAfterOffset,
        unusedCredit,
        isFullyCovered: received <= transferred
    }
}

/**
 * Build a lookup map of incoming received amounts keyed by `${canonicalBetType}|${normalizedNumber}`.
 */
export function buildReceivedAmountMap(submissions = []) {
    const map = {}
    ;(submissions || []).forEach(s => {
        if (!s || s.is_deleted) return
        const bt = canonicalizeTransferBetType(s.bet_type)
        const num = normalizeAdvanceNumber(bt, s.numbers)
        if (!bt || !num) return
        const key = `${bt}|${num}`
        map[key] = (map[key] || 0) + (Number(s.amount) || 0)
    })
    return map
}
