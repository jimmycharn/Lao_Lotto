import { BET_TYPES, BET_TYPES_BY_LOTTERY } from '../constants/lotteryTypes'

/**
 * Utility for converting 3-tod excess bets to 3-top permutations.
 */

/**
 * Returns user-friendly bet type display for remaining items table:
 * - '3_tod' -> 'โต๊ด'
 * - '3_top' -> lotteryType === 'thai' ? 'บน' : 'ตรง'
 * - Others -> BET_TYPES_BY_LOTTERY[lotteryType]?.[betType]?.label || BET_TYPES[betType]?.label || BET_TYPES[betType] || betType
 */
export function getRemainingBetTypeDisplay(betType, lotteryType) {
    if (betType === '3_tod') return 'โต๊ด'
    if (betType === '3_top') return lotteryType === 'thai' ? 'บน' : 'ตรง'
    const byLottery = BET_TYPES_BY_LOTTERY?.[lotteryType]?.[betType]
    if (byLottery?.label) return byLottery.label
    const generic = BET_TYPES?.[betType]
    if (generic?.label) return generic.label
    if (typeof generic === 'string') return generic
    return betType || ''
}

/**
 * Returns all unique permutations of a 3-digit string.
 * @param {string} numbers - 3 digit number string, e.g. "123", "122", "111"
 * @returns {string[]} Array of unique permutation strings
 */
export function get3DigitPermutations(numbers) {
    if (!numbers || typeof numbers !== 'string' || numbers.length !== 3) {
        return [numbers || '']
    }
    const chars = numbers.split('')
    const permutations = new Set()

    // Generate permutations
    for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) {
            if (j === i) continue
            for (let k = 0; k < 3; k++) {
                if (k === i || k === j) continue
                permutations.add(chars[i] + chars[j] + chars[k])
            }
        }
    }
    return Array.from(permutations)
}

/**
 * Converts a 3_tod excess item into an array of 3_top items.
 * Applies Math.ceil(excess / perms.length) for each permutation.
 * @param {object} todItem - Excess item with bet_type === '3_tod'
 * @param {string} [lotteryType] - Optional lottery type, e.g. 'thai', 'lao'
 * @returns {object[]} Array of converted 3_top items
 */
export function convertTodItemToTopItems(todItem, lotteryType) {
    const lType = lotteryType || todItem.lotteryType || todItem.lottery_type
    const perms = get3DigitPermutations(todItem.numbers)
    const perPermExcess = Math.ceil(todItem.excess / perms.length)

    return perms.map(num => {
        const isOriginalNumber = (num === todItem.numbers)
        return {
            ...todItem,
            bet_type: '3_top',
            display_bet_type: getRemainingBetTypeDisplay('3_top', lType),
            numbers: num,
            excess: perPermExcess,
            originalRemaining: isOriginalNumber ? (todItem.excess || 0) : 0,
            isConvertedFromTod: true,
            isMergedWithTod: false,
            originalTodNumbers: todItem.numbers,
            originalTodExcess: todItem.excess,
            originalTodFullExcess: todItem.excess,
            convertedTodExcess: perPermExcess,
            convertedPermutationsCount: perms.length
        }
    })
}

/**
 * Merges tod-converted 3_top items with existing 3_top items in the excessItems list.
 * Approach A: Same number is combined into a single row.
 * @param {object[]} excessItems - Full list of excess items
 * @param {string} [lotteryType] - Optional lottery type, e.g. 'thai', 'lao'
 * @returns {object[]} Transformed excess items
 */
export function mergeTodToTopExcessItems(excessItems, lotteryType) {
    const nonTodItems = []
    const todItems = []

    excessItems.forEach(item => {
        if (item.bet_type === '3_tod') {
            todItems.push(item)
        } else {
            nonTodItems.push({ ...item })
        }
    })

    const lType = lotteryType || todItems[0]?.lotteryType || todItems[0]?.lottery_type || nonTodItems[0]?.lotteryType || nonTodItems[0]?.lottery_type

    if (todItems.length === 0) {
        return nonTodItems
    }

    // Convert all tod items
    const convertedItems = []
    todItems.forEach(tod => {
        convertedItems.push(...convertTodItemToTopItems(tod, lType))
    })

    // Index non-tod items by bet_type|numbers
    const resultMap = new Map()
    nonTodItems.forEach(item => {
        resultMap.set(`${item.bet_type}|${item.numbers}`, item)
    })

    // Merge converted items
    const topDisplayType = getRemainingBetTypeDisplay('3_top', lType)
    convertedItems.forEach(conv => {
        const key = `3_top|${conv.numbers}`
        if (resultMap.has(key)) {
            const existing = resultMap.get(key)
            resultMap.set(key, {
                ...existing,
                display_bet_type: topDisplayType,
                excess: (existing.excess || 0) + conv.excess,
                originalRemaining: (existing.originalRemaining !== undefined ? existing.originalRemaining : (existing.remainingAmount !== undefined ? existing.remainingAmount : (existing.excess || 0))) + (conv.originalRemaining !== undefined ? conv.originalRemaining : 0),
                isMergedWithTod: true,
                isConvertedFromTod: true,
                originalTopExcess: existing.excess || 0,
                convertedTodExcess: conv.excess,
                originalTodNumbers: conv.originalTodNumbers,
                originalTodFullExcess: conv.originalTodFullExcess,
                convertedPermutationsCount: conv.convertedPermutationsCount
            })
        } else {
            resultMap.set(key, conv)
        }
    })

    return Array.from(resultMap.values())
}

const METADATA_PREFIX = '[TOD_CONV:'
const METADATA_SUFFIX = ']'

/**
 * Encodes tod conversion metadata into a transfer note string.
 * @param {object} item - Excess item
 * @param {string} userNote - Optional user notes
 * @returns {string} Combined note string
 */
export function encodeTodConversionNote(item, userNote = '') {
    if (!item.isConvertedFromTod) return userNote || ''
    const meta = {
        orig_num: item.originalTodNumbers,
        orig_excess: item.originalTodFullExcess || item.originalTodExcess,
        allocated: item.convertedTodExcess,
        is_merged: !!item.isMergedWithTod,
        top_excess: item.originalTopExcess || 0
    }
    const metaStr = `${METADATA_PREFIX}${JSON.stringify(meta)}${METADATA_SUFFIX}`
    return userNote ? `${metaStr} ${userNote}` : metaStr
}

/**
 * Parses tod conversion metadata from a transfer note string.
 * @param {string} note - Transfer note
 * @returns {object|null} Parsed metadata with userNote, or null
 */
export function parseTodConversionNote(note) {
    if (!note || typeof note !== 'string') return null
    const startIdx = note.indexOf(METADATA_PREFIX)
    const endIdx = note.indexOf(METADATA_SUFFIX)
    if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) return null

    try {
        const jsonStr = note.slice(startIdx + METADATA_PREFIX.length, endIdx)
        const parsed = JSON.parse(jsonStr)
        const remainingNote = (note.slice(0, startIdx) + note.slice(endIdx + METADATA_SUFFIX.length)).trim()
        return {
            originalTodNumbers: parsed.orig_num,
            originalTodExcess: parsed.orig_excess,
            convertedTodExcess: parsed.allocated,
            isMergedWithTod: parsed.is_merged,
            originalTopExcess: parsed.top_excess,
            userNote: remainingNote
        }
    } catch {
        return null
    }
}

/**
 * Calculates effective transferred amount for a specific bet group (e.g. 3_tod|123 or 3_top|123),
 * taking into account any transfers that were converted from 3_tod.
 * 
 * @param {object[]} transfers - Array of inlineTransfers
 * @param {string} targetBetType - e.g. '3_tod' or '3_top'
 * @param {string} targetNumbers - normalized numbers e.g. '123'
 * @returns {number} Effective transferred amount to deduct from excess
 */
export function calculateTransferDeduction(transfers, targetBetType, targetNumbers) {
    if (!Array.isArray(transfers) || transfers.length === 0) return 0

    const targetStr = String(targetNumbers ?? '')
    let total = 0
    transfers.forEach(t => {
        if (!t || t.status === 'returned') return

        const meta = parseTodConversionNote(t.notes)
        if (meta) {
            // Case A: Calculating for 3_tod
            if (targetBetType === '3_tod' && String(meta.originalTodNumbers ?? '') === targetStr) {
                total += (Number(meta.convertedTodExcess) || 0)
            }
            // Case B: Calculating for 3_top
            else if (targetBetType === '3_top' && String(t.numbers ?? '') === targetStr) {
                if (meta.isMergedWithTod) {
                    total += (Number(meta.originalTopExcess) || 0)
                }
                // If it was pure converted tod without merge, it was allocated for tod, not original 3_top
            }
        } else {
            // Standard non-converted transfer
            let tNum = String(t.numbers ?? '')
            if (t.bet_type === '3_tod' || t.bet_type === '4_tod') {
                tNum = tNum.split('').sort().join('')
            }
            if (t.bet_type === targetBetType && tNum === targetStr) {
                total += (Number(t.amount) || 0)
            }
        }
    })
    return total
}

/**
 * Calculates transferable amount and metadata for an item in the Remaining / Total Layoff Tab.
 * Supports retaining either a fixed amount ('amount') or a percentage ('percent') of remainingAmount.
 *
 * @param {object} item - Item with remainingAmount and bet_type
 * @param {number|string|null|undefined} retainVal - Amount (baht) or percentage (0-100) to keep for this bet type
 * @param {number|string|null|undefined} maxCapVal - Maximum amount to transfer per number in this round
 * @param {'amount'|'percent'} [retainMode='amount'] - Mode for retainVal
 * @returns {object} { transferAmount, retainAmount, keptAmount, hasRetain, retainMode, retainPercent, maxCap, hasCap, availableAfterRetain }
 */
export function calculateRemainingItemTransfer(item, retainVal, maxCapVal, retainMode = 'amount', percentRounding = 'floor') {
    const remaining = Number(item?.remainingAmount || 0)
    const hasRetain = retainVal !== undefined && retainVal !== null && retainVal !== '' && !isNaN(Number(retainVal)) && Number(retainVal) >= 0
    const hasCap = maxCapVal !== undefined && maxCapVal !== null && maxCapVal !== '' && !isNaN(Number(maxCapVal)) && Number(maxCapVal) > 0

    // Set-based bets (e.g. Lao/Hanoi 4_set / 4_top): retain & cap are strictly in whole sets (ชุด), never Baht or %.
    if (item?.isSetBased) {
        const setPrice = Number(item.setPrice) || 120
        const remainingSets = Math.floor(remaining / setPrice)
        const retainSets = hasRetain ? Math.floor(Number(retainVal)) : 0
        const availableSetsAfterRetain = hasRetain ? Math.max(0, remainingSets - retainSets) : remainingSets
        const capSets = hasCap ? Math.floor(Number(maxCapVal)) : null
        const transferSets = hasCap ? Math.min(availableSetsAfterRetain, capSets) : availableSetsAfterRetain
        const keptSets = Math.max(0, remainingSets - transferSets)

        const transferAmount = transferSets * setPrice
        const keptAmount = Math.max(0, remaining - transferAmount)

        return {
            transferAmount,
            transferSets,
            transferUnits: transferSets,
            retainAmount: retainSets,
            keptAmount,
            keptSets,
            remainingSets,
            hasRetain,
            retainMode: 'set',
            retainPercent: null,
            maxCap: capSets,
            hasCap,
            availableAfterRetain: availableSetsAfterRetain * setPrice,
            isSetBased: true
        }
    }

    const mode = retainMode === 'percent' ? 'percent' : 'amount'
    let retain = 0
    let retainPercent = null
    let availableAfterRetain = remaining

    if (hasRetain) {
        if (mode === 'percent') {
            retainPercent = Math.min(100, Math.max(0, Number(retainVal)))
            // Always calculate percentage retain against the full totalAmount (before prior transfers)
            // so splitting layoffs across multiple rounds still ends up keeping exactly retainPercent of the total.
            const baseForPercent = item?.totalAmount !== undefined && item?.totalAmount !== null
                ? Number(item.totalAmount)
                : remaining
            const rawTotalTransfer = Number(((baseForPercent * (100 - retainPercent)) / 100).toFixed(6))
            const targetTotalTransfer = percentRounding === 'ceil'
                ? Math.min(baseForPercent, Math.max(0, Math.ceil(rawTotalTransfer)))
                : Math.min(baseForPercent, Math.max(0, Math.floor(rawTotalTransfer)))
            retain = Math.max(0, baseForPercent - targetTotalTransfer)
            availableAfterRetain = Math.max(0, remaining - retain)
        } else {
            retain = Number(retainVal)
            availableAfterRetain = Math.max(0, remaining - retain)
        }
    }

    const cap = hasCap ? Number(maxCapVal) : null
    const transferAmount = hasCap ? Math.min(availableAfterRetain, cap) : availableAfterRetain
    const keptAmount = Math.max(0, remaining - transferAmount)

    return {
        transferAmount,
        transferSets: 0,
        transferUnits: transferAmount,
        retainAmount: retain,
        keptAmount,
        keptSets: 0,
        remainingSets: 0,
        hasRetain,
        retainMode: mode,
        retainPercent,
        maxCap: cap,
        hasCap,
        availableAfterRetain,
        isSetBased: false
    }
}

/**
 * Calculates transferable amount and metadata for an item in the Excess Tab.
 * @param {object} item - Item with excess and bet_type
 * @param {number|string|null|undefined} maxCapVal - Maximum amount (or sets) to transfer per number in this round
 * @returns {object} { transferAmount: number, maxCap: number|null, hasCap: boolean }
 */
export function calculateExcessItemTransfer(item, maxCapVal) {
    const excess = Number(item?.excess || 0)
    const hasCap = maxCapVal !== undefined && maxCapVal !== null && maxCapVal !== '' && !isNaN(Number(maxCapVal)) && Number(maxCapVal) > 0
    const cap = hasCap ? Number(maxCapVal) : null
    const transferAmount = hasCap ? Math.min(excess, cap) : excess

    return {
        transferAmount,
        maxCap: cap,
        hasCap
    }
}


