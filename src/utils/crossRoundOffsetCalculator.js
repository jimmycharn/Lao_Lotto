import {
    calculateMemberInitialBalance,
    calculateMemberCurrentBalance,
    calculateUpstreamInitialBalance,
    calculateUpstreamCurrentBalance
} from './memberSettlementCalculator'
import { THAI_BANKS } from '../constants/bankConstants'

export {
    THAI_BANKS,
    matchBankOption,
    BOT_BANK_CODE_MAP,
    getSenderBankShortName,
    getSlipTransferTime,
    isPromptPayReceiver,
    isDealerBankMatchingSlip,
    getSlipDestinationAccountNote
} from '../constants/bankConstants'

/**
 * Extracts and formats the true round date (YYYY-MM-DD) which ALWAYS corresponds
 * to the draw/closing date (close_time / close_date), NOT open_time / open_date.
 * Uses 'Asia/Bangkok' timezone formatting to guarantee local lottery day consistency.
 *
 * @param {Object|string|Date} roundOrVal - Round object or timestamp
 * @returns {string} Formatted date YYYY-MM-DD
 */
export function getRoundCloseDate(roundOrVal) {
    if (!roundOrVal) return ''

    let raw = roundOrVal
    if (typeof roundOrVal === 'object' && !(roundOrVal instanceof Date)) {
        // Strict priority: close_time > close_date > round_date > open_time > created_at
        raw = roundOrVal.close_time || roundOrVal.close_date || roundOrVal.round_date || roundOrVal.open_time || roundOrVal.created_at || ''
    }

    if (!raw) return ''
    if (typeof raw === 'string') {
        const trimmed = raw.trim()
        if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
            return trimmed.slice(0, 10)
        }
    }

    try {
        const d = new Date(raw)
        if (!isNaN(d.getTime())) {
            return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' })
        }
    } catch {
        // Fallback
    }

    return typeof raw === 'string' ? raw.slice(0, 10) : ''
}

/**
 * Formats a round or date string to Thai Day-Month-Year format ("วันที่-เดือน-ปี", e.g. "10 ก.ย. 2569").
 * Uses direct component parsing on the resolved Bangkok round date to avoid UTC/local timezone shifts.
 *
 * @param {Object|string|Date} roundOrVal - Round object, ISO date string, or Date
 * @returns {string} Formatted Thai date string, e.g. "10 ก.ย. 2569"
 */
export function formatThaiDate(roundOrVal) {
    const isoDate = getRoundCloseDate(roundOrVal)
    if (!isoDate) return '-'

    const parts = isoDate.split('-')
    if (parts.length === 3) {
        const [y, m, d] = parts.map(Number)
        if (!isNaN(y) && !isNaN(m) && !isNaN(d)) {
            const thaiYear = y > 2500 ? y : y + 543
            const thaiMonthsShort = [
                'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
                'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'
            ]
            const monthText = thaiMonthsShort[m - 1] || `${m}`
            return `${d} ${monthText} ${thaiYear}`
        }
    }

    try {
        const d = new Date(isoDate)
        if (!isNaN(d.getTime())) {
            return d.toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: 'numeric' })
        }
    } catch {
        // Fallback
    }

    return isoDate
}

/**
 * Formats a round or date string to numeric Thai Day-Month-Year format ("วันที่-เดือน-ปี", e.g. "10-09-2569" or "10/09/2569").
 *
 * @param {Object|string|Date} roundOrVal - Round object, ISO date string, or Date
 * @param {string} [separator='-'] - Separator character, default '-'
 * @returns {string} Formatted Thai numeric date string
 */
export function formatThaiDateDDMMYYYY(roundOrVal, separator = '-') {
    const isoDate = getRoundCloseDate(roundOrVal)
    if (!isoDate) return '-'

    const parts = isoDate.split('-')
    if (parts.length === 3) {
        const [y, m, d] = parts.map(Number)
        if (!isNaN(y) && !isNaN(m) && !isNaN(d)) {
            const thaiYear = y > 2500 ? y : y + 543
            const dd = String(d).padStart(2, '0')
            const mm = String(m).padStart(2, '0')
            return `${dd}${separator}${mm}${separator}${thaiYear}`
        }
    }

    return isoDate
}

/**
 * Calculates net difference and direction between past debt total and current prize amount.
 * 
 * @param {Object} params
 * @param {number|string} [params.pastDebtTotal=0] - Total debt from selected past rounds
 * @param {number|string} [params.prizeAmount=0] - Prize winnings available from current round
 * @param {number|string} [params.slipAmount=0] - User-input or suggested slip amount
 * @returns {Object} summary
 */
export function calculateOffsetSummary({ pastDebtTotal = 0, prizeAmount = 0, slipAmount = 0 }) {
    const debt = Number(pastDebtTotal) || 0
    const prize = Math.max(0, Number(prizeAmount) || 0)
    const netDifference = Math.round(debt - prize)

    let direction = 'even'
    if (netDifference > 0) {
        direction = 'member_to_dealer'
    } else if (netDifference < 0) {
        direction = 'dealer_to_member'
    }

    return {
        pastDebtTotal: debt,
        prizeAmount: prize,
        netDifference,
        direction,
        isExactMatch: netDifference === 0,
        suggestedSlipAmount: Math.abs(netDifference)
    }
}

/**
 * Allocates offset funds across selected past rounds sequentially (FIFO).
 * Generates records ready to be inserted into member_round_payments or upstream_round_payments.
 * Supports both debt clearance and past prize credit clearance.
 * 
 * @param {Object} params
 * @param {Array<Object>} params.selectedPastRounds - List of past unpaid rounds [{ roundId, roundDate, lotteryType, debt }]
 * @param {number|string} params.offsetPrizeAmount - Prize amount from current round used for offset
 * @param {number|string} params.actualSlipAmount - Actual bank slip transferred
 * @param {string} [params.paidAt] - ISO date string (YYYY-MM-DD)
 * @param {Object} params.currentRound - Current lottery round object
 * @param {string|null} [params.memberUserId=null] - Target member user_id (null if upstream)
 * @param {string|null} [params.dealerId=null] - Dealer user_id
 * @param {boolean} [params.isUpstream=false] - Whether this offset is for an upstream layoff
 * @param {string|null} [params.upstreamDealerName=null] - Upstream dealer name (if upstream)
 * @param {string|null} [params.upstreamDealerId=null] - Upstream dealer ID (if upstream)
 * @returns {Object} { currentRoundPayment, pastRoundPayments }
 */
export function allocateCrossRoundOffsetPayments({
    selectedPastRounds = [],
    offsetPrizeAmount = 0,
    actualSlipAmount = 0,
    paidAt = new Date().toISOString().split('T')[0],
    currentRound = {},
    memberUserId = null,
    dealerId = null,
    isUpstream = false,
    upstreamDealerName = null,
    upstreamDealerId = null
}) {
    const curRoundPrize = Math.max(0, Number(offsetPrizeAmount) || 0)
    const slip = Math.max(0, Number(actualSlipAmount) || 0)

    const curRoundId = currentRound.round_id || currentRound.id
    const curRoundDateIso = getRoundCloseDate(currentRound) || (/^\d{4}-\d{2}-\d{2}$/.test(String(currentRound.round_date)) ? currentRound.round_date : null)
    const curRoundDateLabel = curRoundDateIso || currentRound.round_date || 'งวดปัจจุบัน'

    const pastDateList = selectedPastRounds.map(r => r.roundDate || getRoundCloseDate(r) || r.round_date || 'งวดก่อน').join(', ')

    // Separate past rounds into debts (> 0) and unpaid prize credits (< 0)
    const pastDebts = selectedPastRounds.filter(r => Number(r.debt || 0) > 0)
    const pastPrizes = selectedPastRounds.filter(r => Number(r.debt || 0) < 0)

    const pastRoundPayments = []

    // 1. For each past round with unpaid prize credit (debt < 0), record prize payout to clear it
    let totalPastPrizeCredit = 0
    for (const past of pastPrizes) {
        const prizeAmt = Math.abs(Number(past.debt || 0))
        totalPastPrizeCredit += prizeAmt

        const pastPrizeRoundDateIso = getRoundCloseDate(past) || (/^\d{4}-\d{2}-\d{2}$/.test(String(past.roundDate || past.round_date)) ? (past.roundDate || past.round_date) : null)

        const pastPrizePayment = {
            dealer_id: dealerId,
            round_id: past.roundId || past.round_id,
            lottery_type: past.lotteryType || past.lottery_type || null,
            round_date: pastPrizeRoundDateIso,
            payment_type: isUpstream ? 'prize_collection' : 'prize_payout',
            direction: isUpstream ? 'upstream_to_dealer' : 'dealer_to_member',
            amount: prizeAmt,
            paid_at: paidAt,
            notes: `นำรางวัลไปหักล้างยอดข้ามงวด (งวด ${curRoundDateLabel})`,
            created_by: dealerId
        }

        if (isUpstream) {
            pastPrizePayment.upstream_dealer_name = upstreamDealerName || past.upstreamDealerName || 'เจ้ามือรับตีออก'
            pastPrizePayment.upstream_dealer_id = upstreamDealerId || past.upstreamDealerId || null
        } else {
            pastPrizePayment.user_id = memberUserId
        }

        pastRoundPayments.push(pastPrizePayment)
    }

    // 1. Calculate how much current round prize is actually needed to offset past debts
    const totalPastDebts = pastDebts.reduce((sum, d) => sum + Math.max(0, Number(d.debt || 0)), 0)
    const prizeUsedForPast = Math.min(curRoundPrize, totalPastDebts)

    // 2. Current round prize record (if current round has prize actually used to offset past debts)
    let currentRoundPayment = null
    if (prizeUsedForPast > 0) {
        // When curRoundPrize > totalPastDebts, the remaining excess prize (or the slip amount transferred)
        // is paid directly to the member (or collected from upstream).
        // The total prize settled/paid in the current round is therefore prizeUsedForPast + slip.
        const slipForCurrentPrize = (curRoundPrize > totalPastDebts) ? slip : 0
        const totalCurPrizeSettled = prizeUsedForPast + slipForCurrentPrize

        currentRoundPayment = {
            dealer_id: dealerId,
            round_id: curRoundId,
            lottery_type: currentRound.lottery_type || null,
            round_date: curRoundDateIso,
            amount: totalCurPrizeSettled,
            paid_at: paidAt,
            notes: `หักล้างหนี้งวดเก่า (${pastDateList}) ฿${prizeUsedForPast.toLocaleString()}${slip > 0 ? ` [สลิปโอน ฿${slip.toLocaleString()}]` : ''}`,
            created_by: dealerId
        }

        if (isUpstream) {
            currentRoundPayment.upstream_dealer_name = upstreamDealerName || 'เจ้ามือรับตีออก'
            currentRoundPayment.upstream_dealer_id = upstreamDealerId || null
            currentRoundPayment.payment_type = 'prize_collection'
            currentRoundPayment.direction = 'upstream_to_dealer'
        } else {
            currentRoundPayment.user_id = memberUserId
            currentRoundPayment.payment_type = 'prize_payout'
            currentRoundPayment.direction = 'dealer_to_member'
        }
    }

    // 3. Allocate total available clearing funds to past debts
    // Note: If curRoundPrize > totalPastDebts, the slip was transferred in the opposite direction (dealer to member)
    // for the excess prize and is NOT funds for clearing past debt. Only when curRoundPrize < totalPastDebts does
    // a slip from member to dealer help clear past debts.
    const slipForPastDebts = (curRoundPrize < totalPastDebts) ? slip : 0
    let remainingToAllocate = Math.round(prizeUsedForPast + totalPastPrizeCredit + slipForPastDebts)

    for (const past of pastDebts) {
        if (remainingToAllocate <= 0) break
        const roundDebt = Math.max(0, Number(past.debt || 0))
        const allocatedAmount = Math.min(roundDebt, remainingToAllocate)

        if (allocatedAmount > 0) {
            const pastRoundDateIso = getRoundCloseDate(past) || (/^\d{4}-\d{2}-\d{2}$/.test(String(past.roundDate || past.round_date)) ? (past.roundDate || past.round_date) : null)
            let noteDesc = ''
            if (curRoundPrize > 0) {
                noteDesc = `หักล้างรางวัลจากงวด ${curRoundDateLabel} (฿${curRoundPrize.toLocaleString()})`
            } else if (totalPastPrizeCredit > 0) {
                noteDesc = `หักล้างยอดค้างจ่ายรางวัลงวดเก่า (฿${totalPastPrizeCredit.toLocaleString()})`
            }
            if (slip > 0) {
                noteDesc = noteDesc ? `${noteDesc} + สลิปโอน ฿${slip.toLocaleString()}` : `ชำระตามสลิปโอน ฿${slip.toLocaleString()}`
            }
            if (!noteDesc) {
                noteDesc = `หักล้างยอดข้ามงวด`
            }

            const pastPayment = {
                dealer_id: dealerId,
                round_id: past.roundId || past.round_id,
                lottery_type: past.lotteryType || past.lottery_type || null,
                round_date: pastRoundDateIso,
                payment_type: 'net_settlement',
                amount: allocatedAmount,
                paid_at: paidAt,
                notes: noteDesc,
                created_by: dealerId
            }

            if (isUpstream) {
                pastPayment.upstream_dealer_name = upstreamDealerName || past.upstreamDealerName || 'เจ้ามือรับตีออก'
                pastPayment.upstream_dealer_id = upstreamDealerId || past.upstreamDealerId || null
                pastPayment.direction = 'dealer_to_upstream'
            } else {
                pastPayment.user_id = memberUserId
                pastPayment.direction = 'member_to_dealer'
            }

            pastRoundPayments.push(pastPayment)
            remainingToAllocate -= allocatedAmount
        }
    }

    return {
        currentRoundPayment,
        pastRoundPayments
    }
}

/**
 * Normalizes lottery type string (handles thai/lao/hanoi in both English and Thai text).
 */
export function normalizeLotteryType(t) {
    if (!t) return ''
    const s = String(t).trim().toLowerCase()
    if (s.includes('lao') || s.includes('ลาว')) return 'lao'
    if (s.includes('thai') || s.includes('ไทย')) return 'thai'
    if (s.includes('hanoi') || s.includes('ฮานอย')) return 'hanoi'
    if (s.includes('stock') || s.includes('หุ้น')) return 'stock'
    if (s.includes('yeekee') || s.includes('ยี่กี')) return 'yeekee'
    return s
}

/**
 * Checks if a payment object matches a target round by direct ID, aliases, or multi-date / lottery type fallback.
 * Supports:
 * - Direct ID / canonical ID / alias matching
 * - Multi-date matching: paid_at, round_date, close_time, open_time, or roundCloseDateMap
 * - Robust lottery type normalization and null tolerance
 */
export function isPaymentMatchingRound(p, targetRound, { idToCanonicalMap = new Map(), roundCloseDateMap = {}, roundLotteryTypeMap = {} } = {}) {
    if (!p || !targetRound) return false

    const pRoundId = p.round_id || p.roundId
    const targetRoundId = targetRound.round_id || targetRound.id || targetRound.roundId

    // 1. Direct ID or alias match
    if (pRoundId) {
        const pStr = String(pRoundId)
        const pCanonical = idToCanonicalMap?.get?.(pStr)
        const pClose = roundCloseDateMap[pStr] || (pCanonical ? roundCloseDateMap[pCanonical] : null)
        const targetClose = getRoundCloseDate(targetRound) || (targetRoundId ? roundCloseDateMap[String(targetRoundId)] : null)

        // Critical Domain Rule #1: If both the payment round's closing date and the target round's closing date are known
        // and they do NOT match, this payment belongs to a completely different round and cannot match this target round!
        if (pClose && targetClose && pClose !== targetClose) {
            return false
        }

        if (targetRoundId && pStr === String(targetRoundId)) return true
        if (targetRound.id && pStr === String(targetRound.id)) return true
        if (targetRound.round_id && pStr === String(targetRound.round_id)) return true
        if (targetRound.roundId && pStr === String(targetRound.roundId)) return true

        const aliases = targetRound.aliases instanceof Set ? targetRound.aliases : null
        if (aliases && aliases.has(pStr)) return true

        if (pCanonical) {
            if (targetRoundId && pCanonical === String(targetRoundId)) return true
            if (aliases && aliases.has(pCanonical)) return true
            // Guard: pRoundId belongs to a known canonical round different from targetRound
            return false
        }
    }

    // 2. Date + Lottery Type fallback match
    const rawPType = p.lottery_type || p.lotteryType || (pRoundId ? roundLotteryTypeMap[String(pRoundId)] : null)
    const rawRoundType = targetRound.lottery_type || targetRound.lotteryType || (targetRoundId ? roundLotteryTypeMap[String(targetRoundId)] : null)
    const pType = normalizeLotteryType(rawPType)
    const roundType = normalizeLotteryType(rawRoundType)

    // If lottery types conflict, they do not match
    if (pType && roundType && pType !== roundType) {
        return false
    }

    // Fast cached round dates collection (attached to targetRound so it only builds once per round)
    let roundDates = targetRound._matchedDates
    if (!roundDates) {
        roundDates = new Set()
        const rClose = getRoundCloseDate(targetRound)
        if (rClose) roundDates.add(rClose)
        if (targetRound.roundDate) roundDates.add(String(targetRound.roundDate).slice(0, 10))
        if (targetRound.round_date) roundDates.add(String(targetRound.round_date).slice(0, 10))
        if (targetRound.open_time) roundDates.add(String(targetRound.open_time).slice(0, 10))
        if (targetRound.close_time) roundDates.add(String(targetRound.close_time).slice(0, 10))
        if (targetRound.openDate) roundDates.add(String(targetRound.openDate).slice(0, 10))
        if (targetRound.aliases instanceof Set) {
            for (const a of targetRound.aliases) {
                if (roundCloseDateMap[a]) roundDates.add(roundCloseDateMap[a])
            }
        }
        if (targetRoundId && roundCloseDateMap[String(targetRoundId)]) {
            roundDates.add(roundCloseDateMap[String(targetRoundId)])
        }
        try { targetRound._matchedDates = roundDates } catch { }
    }

    // Check payment round_date against roundDates
    if (p.round_date) {
        const d = String(p.round_date).slice(0, 10)
        if (d && roundDates.has(d)) return true
        const cd = getRoundCloseDate(p.round_date)
        if (cd && roundDates.has(cd)) return true
    }
    if (pRoundId && roundCloseDateMap[String(pRoundId)]) {
        const pClose = roundCloseDateMap[String(pRoundId)]
        const targetClose = getRoundCloseDate(targetRound) || (targetRoundId ? roundCloseDateMap[String(targetRoundId)] : null)
        if (targetClose && pClose === targetClose) return true
        if (!targetClose && roundDates.has(pClose)) return true
    }

    // Check payment paid_at against roundDates:
    // Only if p has no conflicting round_date (null or matches target within open-close window),
    // and pRoundId does not belong to a known different round date in roundCloseDateMap
    if (p.paid_at) {
        const d = String(p.paid_at).slice(0, 10)
        if (d && roundDates.has(d)) {
            // Guard: If p has an explicit round_date that points to a DIFFERENT round
            // (more than 2 days away from any date in roundDates), it belongs to that other round!
            if (p.round_date) {
                const pDateStr = String(p.round_date).slice(0, 10)
                if (pDateStr && !roundDates.has(pDateStr)) {
                    let isCloseWindow = false
                    for (const rd of roundDates) {
                        const diff = Math.abs((new Date(pDateStr) - new Date(rd)) / (1000 * 60 * 60 * 24))
                        if (diff <= 2) {
                            isCloseWindow = true
                            break
                        }
                    }
                    if (!isCloseWindow) {
                        return false // Definitely a different round!
                    }
                }
            }

            // Guard: If pRoundId belongs to a known round in roundCloseDateMap that does NOT match roundDates
            if (pRoundId && roundCloseDateMap[String(pRoundId)]) {
                const knownDate = roundCloseDateMap[String(pRoundId)]
                if (knownDate && !roundDates.has(knownDate)) {
                    return false // Known to belong to another round!
                }
            }

            return true
        }
    }

    return false
}

/**
 * Finds all past rounds where a member has an outstanding balance (currentBalance !== 0).
 * This includes both unpaid debts (currentBalance > 0) and unpaid prize credits (currentBalance < 0).
 * Prioritizes the true round closing date from roundHistory.
 * Results are sorted descending (most recent past round on top, down to oldest).
 * 
 * @param {Object} params
 * @param {string} params.userId
 * @param {string} [params.currentRoundId]
 * @param {string} [params.currentRoundDate]
 * @param {Array<Object>} [params.userHistories=[]]
 * @param {Array<Object>} [params.memberPayments=[]]
 * @param {Array<Object>} [params.roundHistory=[]]
 * @param {string} [params.lotteryType] - Optional lottery type filter (e.g. 'lao', 'thai', or 'all')
 * @returns {Array<{ roundId: string, roundDate: string, lotteryType: string, debt: number }>}
 */
export function findMemberPastUnpaidRounds({
    userId,
    currentRoundId,
    currentRoundDate,
    userHistories = [],
    memberPayments = [],
    roundHistory = [],
    lotteryType = null
}) {
    if (!userId) return []
    const results = []

    const historiesList = Array.isArray(userHistories) ? userHistories : (Array.isArray(userHistories?.data) ? userHistories.data : [])
    const paymentsList = Array.isArray(memberPayments) ? memberPayments : (Array.isArray(memberPayments?.data) ? memberPayments.data : [])
    const roundList = Array.isArray(roundHistory) ? roundHistory : (Array.isArray(roundHistory?.data) ? roundHistory.data : [])

    const normalizedLotteryFilter = (lotteryType && lotteryType !== 'all')
        ? normalizeLotteryType(lotteryType)
        : null

    const roundCloseDateMap = {}
    const roundLotteryTypeMap = {}
    const idToAliasesMap = new Map()
    const idToCanonicalMap = new Map()
    const dateTypeToCanonicalMap = new Map()
    const dateTypeToAliasesMap = new Map()

    const registerRoundInfo = (rawId, cDate, lType, targetCanonicalId = null) => {
        if (!rawId) return
        const strId = String(rawId)
        const normType = normalizeLotteryType(lType)
        const dtKey = (cDate && normType) ? `${normType}|${cDate}` : null

        let canonicalId = targetCanonicalId || idToCanonicalMap.get(strId)
        if (!canonicalId && dtKey && dateTypeToCanonicalMap.has(dtKey)) {
            canonicalId = dateTypeToCanonicalMap.get(dtKey)
        }
        if (!canonicalId) {
            canonicalId = strId
        }

        if (dtKey && !dateTypeToCanonicalMap.has(dtKey)) {
            dateTypeToCanonicalMap.set(dtKey, canonicalId)
        }

        let aliases = idToAliasesMap.get(canonicalId)
        if (!aliases) {
            aliases = new Set([canonicalId])
            idToAliasesMap.set(canonicalId, aliases)
        }
        aliases.add(strId)
        idToAliasesMap.set(strId, aliases)
        idToCanonicalMap.set(strId, canonicalId)

        if (dtKey) {
            const existingCanonical = dateTypeToCanonicalMap.get(dtKey)
            if (!existingCanonical) {
                dateTypeToCanonicalMap.set(dtKey, canonicalId)
                dateTypeToAliasesMap.set(dtKey, aliases)
            } else if (existingCanonical === canonicalId) {
                if (dateTypeToAliasesMap.has(dtKey)) {
                    const existing = dateTypeToAliasesMap.get(dtKey)
                    for (const a of aliases) existing.add(a)
                    aliases = existing
                } else {
                    dateTypeToAliasesMap.set(dtKey, aliases)
                }
            }
        }

        if (cDate && !roundCloseDateMap[strId]) roundCloseDateMap[strId] = cDate
        if (normType && !roundLotteryTypeMap[strId]) roundLotteryTypeMap[strId] = normType
        if (cDate && !roundCloseDateMap[canonicalId]) roundCloseDateMap[canonicalId] = cDate
        if (normType && !roundLotteryTypeMap[canonicalId]) roundLotteryTypeMap[canonicalId] = normType
    }

    for (const r of roundList) {
        const cDate = getRoundCloseDate(r) || (r.round_date ? String(r.round_date).split('T')[0] : '')
        const lType = r.lottery_type || r.lotteryType
        const canonicalId = String(r.round_id || r.id)

        if (r.id) registerRoundInfo(r.id, cDate, lType, canonicalId)
        if (r.round_id) registerRoundInfo(r.round_id, cDate, lType, canonicalId)
    }

    for (const h of historiesList) {
        const rawId = h.round_id || h.id
        const hDate = (rawId && roundCloseDateMap[String(rawId)]) || getRoundCloseDate(h) || (h.round_date ? String(h.round_date).split('T')[0] : '')
        const hType = h.lottery_type || h.lotteryType
        if (rawId) registerRoundInfo(rawId, hDate, hType)
    }

    const currentRoundAliases = new Set()
    if (currentRoundId) {
        currentRoundAliases.add(String(currentRoundId))
        const curAliases = idToAliasesMap.get(String(currentRoundId))
        if (curAliases) {
            for (const a of curAliases) currentRoundAliases.add(a)
        }
        const curCanonical = idToCanonicalMap.get(String(currentRoundId))
        if (curCanonical) currentRoundAliases.add(curCanonical)
    }

    // Group userHistories by canonical roundId to avoid duplicate calculations
    const roundMap = {}
    for (const h of historiesList) {
        const hUid = h.user_id || h.userId
        if (!hUid || (userId && String(hUid) !== String(userId))) continue
        const rawRoundId = h.round_id || h.id
        if (!rawRoundId) continue

        const hDate = (rawRoundId && roundCloseDateMap[String(rawRoundId)]) || getRoundCloseDate(h) || (h.round_date ? String(h.round_date).split('T')[0] : '')
        const hType = normalizeLotteryType(h.lottery_type || h.lotteryType || '')
        const dtKey = (hDate && hType) ? `${hType}|${hDate}` : null

        let canonicalRoundId = idToCanonicalMap.get(String(rawRoundId))
        if (!canonicalRoundId && dtKey && dateTypeToCanonicalMap.has(dtKey)) {
            canonicalRoundId = dateTypeToCanonicalMap.get(dtKey)
        }
        if (!canonicalRoundId) {
            canonicalRoundId = String(rawRoundId)
        }

        if (currentRoundId && (currentRoundAliases.has(String(rawRoundId)) || currentRoundAliases.has(canonicalRoundId))) {
            continue
        }

        const roundDate = roundCloseDateMap[canonicalRoundId] || roundCloseDateMap[String(rawRoundId)] || hDate || ''
        if (currentRoundDate && roundDate && roundDate > currentRoundDate) continue

        const itemLotteryType = roundLotteryTypeMap[canonicalRoundId] || roundLotteryTypeMap[String(rawRoundId)] || hType || ''
        if (normalizedLotteryFilter) {
            if (normalizeLotteryType(itemLotteryType) !== normalizedLotteryFilter) {
                continue
            }
        }

        if (!roundMap[canonicalRoundId]) {
            const aliases = new Set(idToAliasesMap.get(canonicalRoundId) || [canonicalRoundId])
            aliases.add(String(rawRoundId))
            if (dtKey && dateTypeToAliasesMap.has(dtKey) && dateTypeToCanonicalMap.get(dtKey) === canonicalRoundId) {
                for (const a of dateTypeToAliasesMap.get(dtKey)) aliases.add(a)
            }

            roundMap[canonicalRoundId] = {
                roundId: canonicalRoundId,
                aliases,
                roundDate,
                openDate: (h.open_time ? String(h.open_time).split('T')[0] : (h.round_date ? String(h.round_date).split('T')[0] : '')),
                lotteryType: itemLotteryType,
                total_amount: Number(h.total_amount || 0),
                total_commission: (h.total_commission !== undefined && h.total_commission !== null && Number(h.total_commission) > 0)
                    ? Number(h.total_commission)
                    : (Number(h.total_amount || 0) > 0 ? Math.round(Number(h.total_amount) * 0.20) : 0),
                total_winnings: Number(h.total_winnings || 0),
                seenRawIds: new Set([String(rawRoundId)])
            }
        } else {
            roundMap[canonicalRoundId].aliases.add(String(rawRoundId))
            if (!roundMap[canonicalRoundId].seenRawIds) {
                roundMap[canonicalRoundId].seenRawIds = new Set()
            }
            if (!roundMap[canonicalRoundId].seenRawIds.has(String(rawRoundId))) {
                roundMap[canonicalRoundId].seenRawIds.add(String(rawRoundId))
                const itemAmt = Number(h.total_amount || 0)
                const itemComm = (h.total_commission !== undefined && h.total_commission !== null && Number(h.total_commission) > 0)
                    ? Number(h.total_commission)
                    : (itemAmt > 0 ? Math.round(itemAmt * 0.20) : 0)
                const itemWin = Number(h.total_winnings || 0)

                if (roundMap[canonicalRoundId].total_amount === 0) {
                    roundMap[canonicalRoundId].total_amount = itemAmt
                    roundMap[canonicalRoundId].total_commission = itemComm
                    roundMap[canonicalRoundId].total_winnings = itemWin
                } else if (itemAmt !== roundMap[canonicalRoundId].total_amount || itemWin !== roundMap[canonicalRoundId].total_winnings) {
                    roundMap[canonicalRoundId].total_amount += itemAmt
                    roundMap[canonicalRoundId].total_commission += itemComm
                    roundMap[canonicalRoundId].total_winnings += itemWin
                }
            }
        }

        idToCanonicalMap.set(String(rawRoundId), canonicalRoundId)
        idToAliasesMap.set(String(rawRoundId), roundMap[canonicalRoundId].aliases)
        if (dtKey && dateTypeToCanonicalMap.get(dtKey) === canonicalRoundId) {
            dateTypeToAliasesMap.set(dtKey, roundMap[canonicalRoundId].aliases)
        }

        if (!roundMap[canonicalRoundId].roundDate && roundDate) {
            roundMap[canonicalRoundId].roundDate = roundDate
        }
        if (!roundMap[canonicalRoundId].lotteryType && itemLotteryType) {
            roundMap[canonicalRoundId].lotteryType = itemLotteryType
        }
    }

    for (const roundId of Object.keys(roundMap)) {
        const aggregated = roundMap[roundId]
        const initial = calculateMemberInitialBalance(aggregated)
        const roundPayments = paymentsList.filter(p => {
            const pUid = p.user_id || p.userId
            if (!pUid || (userId && String(pUid) !== String(userId))) return false
            return isPaymentMatchingRound(p, aggregated, {
                idToCanonicalMap,
                roundCloseDateMap,
                roundLotteryTypeMap
            })
        })
        const currentBalance = calculateMemberCurrentBalance(initial, roundPayments)

        if (Math.round(currentBalance) !== 0) {
            results.push({
                roundId,
                roundDate: aggregated.roundDate,
                lotteryType: aggregated.lotteryType,
                debt: currentBalance
            })
        }
    }

    // Sort descending: most recent past round first (top to bottom)
    return results.sort((a, b) => (b.roundDate || '').localeCompare(a.roundDate || ''))
}

/**
 * Finds all past rounds where there is an outstanding balance between dealer and upstream dealer (currentBalance !== 0).
 * Prioritizes the true round closing date from roundHistory.
 * Results are sorted descending (most recent past round on top, down to oldest).
 * 
 * @param {Object} params
 * @param {string} params.dealerName
 * @param {string} [params.currentRoundId]
 * @param {string} [params.currentRoundDate]
 * @param {Array<Object>} [params.transfers=[]]
 * @param {Array<Object>} [params.upstreamPayments=[]]
 * @param {Array<Object>} [params.roundHistory=[]]
 * @param {string} [params.lotteryType] - Optional lottery type filter (e.g. 'lao', 'thai', or 'all')
/**
 * Normalizes a Thai name for robust comparison by:
 * - Converting to lower case and trimming
 * - Removing all whitespace
 * - Removing Thai tone marks: ไม้เอก (\u0E48), ไม้โท (\u0E49), ไม้ตรี (\u0E4A), ไม้จัตวา (\u0E4B), ทัณฑฆาต/การันต์ (\u0E4C)
 * - Normalizing upper vowels (ิ \u0E34, ี \u0E35, ึ \u0E36, ื \u0E37) so variations like จิ๋ม, จิ้ม, จึ๋ม evaluate identically
 */
export function normalizeThaiName(str) {
    if (!str) return ''
    return String(str)
        .toLowerCase()
        .replace(/\s+/g, '')
        .replace(/[\u0E48-\u0E4C]/g, '')
        .replace(/[\u0E34-\u0E37]/g, '\u0E34')
}

/**
 * Robustly matches an upstream transfer / payment / record with a target dealer name or transfer object.
 * Handles:
 * - ID match (upstream_dealer_id, connection_id)
 * - Exact name match
 * - Whitespace differences
 * - Thai tone-mark differences (e.g. พี่จิ๋ม vs พี่จิ้ม)
 * - Thai vowel variations (e.g. พี่จิ๋ม vs พี่จึ๋ม)
 * - Substring matching (e.g. "พี่จิ๋ม" in "พี่จิ๋ม อ้อมค่าย")
 * - Significant keyword matching (words >= 3 chars, e.g. "อ้อมค่าย")
 * - Joined table full_name (upstream_dealer: { full_name })
 * - Fallback for generic summary names ('เจ้ามือ (สรุปในประวัติ)', 'เจ้ามือรับตีออก', 'เจ้ามือ')
 */
export function isMatchingUpstreamDealer(candidate, targetDealerName, targetTransfer = null) {
    if (!candidate) return false

    // 1. Match by upstream_dealer_id if available
    const candUpstreamId = candidate.upstream_dealer_id || candidate.upstream_dealer?.id
    const targetUpstreamId = targetTransfer?.upstream_dealer_id || candidate.upstreamDealerId || null
    if (candUpstreamId && targetUpstreamId && String(candUpstreamId) === String(targetUpstreamId)) {
        return true
    }

    // 2. Match by connection_id if available
    const candConnId = candidate.connection_id
    const targetConnId = targetTransfer?.connection_id
    if (candConnId && targetConnId && String(candConnId) === String(targetConnId)) {
        return true
    }

    if (!targetDealerName) return false

    const cleanTarget = String(targetDealerName).trim().toLowerCase()
    const targetNoSpace = cleanTarget.replace(/\s+/g, '')
    const targetNormalizedThai = normalizeThaiName(cleanTarget)

    // Collect candidate name strings
    const nameCandidates = [
        candidate.target_dealer_name,
        candidate.upstream_dealer_name,
        candidate.dealerName,
        candidate.upstreamDealerName,
        candidate.upstream_dealer?.full_name,
        candidate.target_dealer?.full_name,
        typeof candidate === 'string' ? candidate : null
    ].filter(Boolean).map(n => String(n).trim())

    if (nameCandidates.length === 0) {
        return false
    }

    const ignoredPrefixes = new Set(['พี่', 'ป้า', 'น้า', 'อา', 'ลุง', 'คุณ', 'เฮีย', 'เจ๊', 'เจ้ามือ', 'รับตีออก'])
    const targetWords = cleanTarget.split(/\s+/).filter(w => w.length >= 3 && !ignoredPrefixes.has(w))

    for (const c of nameCandidates) {
        const cleanC = c.toLowerCase()
        const cNoSpace = cleanC.replace(/\s+/g, '')
        const cNormalizedThai = normalizeThaiName(cleanC)

        // Exact match
        if (cleanC === cleanTarget) return true

        // Whitespace-insensitive match
        if (cNoSpace === targetNoSpace) return true

        // Thai tone-mark & vowel variant match
        if (cNormalizedThai === targetNormalizedThai) return true

        // Substring match if meaningful length
        if (cleanC.length >= 3 && cleanTarget.length >= 3) {
            if (cleanTarget.includes(cleanC) || cleanC.includes(cleanTarget)) return true
            if (targetNormalizedThai.includes(cNormalizedThai) || cNormalizedThai.includes(targetNormalizedThai)) return true
        }

        // Significant keyword match (e.g. "อ้อมค่าย")
        const cWords = cleanC.split(/\s+/).filter(w => w.length >= 3 && !ignoredPrefixes.has(w))
        for (const tw of targetWords) {
            const twNorm = normalizeThaiName(tw)
            for (const cw of cWords) {
                const cwNorm = normalizeThaiName(cw)
                if (cw === tw || cwNorm === twNorm || (twNorm.length >= 3 && cwNorm.includes(twNorm)) || (cwNorm.length >= 3 && twNorm.includes(cwNorm))) {
                    return true
                }
            }
        }

        // Generic fallback names when single upstream or summary
        if (cleanC === 'เจ้ามือ (สรุปในประวัติ)' || cleanC === 'เจ้ามือรับตีออก' || cleanC === 'เจ้ามือ') {
            return true
        }
    }

    return false
}

/**
 * Finds all past rounds where there is an outstanding balance between dealer and upstream dealer (currentBalance !== 0).
 * Prioritizes the true round closing date from roundHistory.
 * Results are sorted descending (most recent past round on top, down to oldest).
 * 
 * @param {Object} params
 * @param {string} params.dealerName
 * @param {string} [params.currentRoundId]
 * @param {string} [params.currentRoundDate]
 * @param {Array<Object>} [params.transfers=[]]
 * @param {Array<Object>} [params.upstreamPayments=[]]
 * @param {Array<Object>} [params.roundHistory=[]]
 * @param {string} [params.lotteryType] - Optional lottery type filter (e.g. 'lao', 'thai', or 'all')
 * @param {Object} [params.targetTransfer=null] - Optional current transfer object for ID matching
 * @returns {Array<{ roundId: string, roundDate: string, lotteryType: string, debt: number, upstreamDealerName: string, upstreamDealerId: string|null }>}
 */
export function findUpstreamPastUnpaidRounds({
    dealerName,
    currentRoundId,
    currentRoundDate,
    transfers = [],
    upstreamPayments = [],
    roundHistory = [],
    lotteryType = null,
    targetTransfer = null
}) {
    if (!dealerName) return []
    const results = []

    const transfersList = Array.isArray(transfers) ? transfers : (Array.isArray(transfers?.data) ? transfers.data : [])
    const paymentsList = Array.isArray(upstreamPayments) ? upstreamPayments : (Array.isArray(upstreamPayments?.data) ? upstreamPayments.data : [])
    const roundList = Array.isArray(roundHistory) ? roundHistory : (Array.isArray(roundHistory?.data) ? roundHistory.data : [])

    const normalizedLotteryFilter = (lotteryType && lotteryType !== 'all')
        ? String(lotteryType).trim().toLowerCase()
        : null

    const roundCloseDateMap = {}
    const roundLotteryTypeMap = {}
    const idToAliasesMap = new Map()
    const idToCanonicalMap = new Map()
    const dateTypeToCanonicalMap = new Map()
    const dateTypeToAliasesMap = new Map()

    for (const r of roundList) {
            const cDate = getRoundCloseDate(r) || (r.round_date ? String(r.round_date).split('T')[0] : '')
            const lType = r.lottery_type || r.lotteryType

            const canonicalId = String(r.round_id || r.id)
            let aliases = new Set()
            if (r.id) aliases.add(String(r.id))
            if (r.round_id) aliases.add(String(r.round_id))

            const dtKey = (cDate && lType) ? `${String(lType).trim().toLowerCase()}|${cDate}` : null
            if (dtKey) {
                const existingCanonical = dateTypeToCanonicalMap.get(dtKey)
                if (!existingCanonical) {
                    dateTypeToCanonicalMap.set(dtKey, canonicalId)
                    dateTypeToAliasesMap.set(dtKey, aliases)
                } else if (existingCanonical === canonicalId) {
                    if (dateTypeToAliasesMap.has(dtKey)) {
                        const existingAliases = dateTypeToAliasesMap.get(dtKey)
                        for (const a of aliases) existingAliases.add(a)
                        aliases = existingAliases
                    } else {
                        dateTypeToAliasesMap.set(dtKey, aliases)
                    }
                }
            }

            for (const alias of aliases) {
                idToCanonicalMap.set(alias, canonicalId)
                idToAliasesMap.set(alias, aliases)
                if (cDate) roundCloseDateMap[alias] = cDate
                if (lType) roundLotteryTypeMap[alias] = lType
            }
        }

    const currentRoundAliases = new Set()
    if (currentRoundId) {
        currentRoundAliases.add(String(currentRoundId))
        const curAliases = idToAliasesMap.get(String(currentRoundId))
        if (curAliases) {
            for (const a of curAliases) currentRoundAliases.add(a)
        }
        const curCanonical = idToCanonicalMap.get(String(currentRoundId))
        if (curCanonical) currentRoundAliases.add(curCanonical)
    }

    // Group transfers by canonical round_id
    const roundMap = {}
    for (const t of transfersList) {
        if (!isMatchingUpstreamDealer(t, dealerName, targetTransfer)) continue

        const rawRoundId = t.round_id || t.id
        if (!rawRoundId) continue

        const tDate = (rawRoundId && roundCloseDateMap[String(rawRoundId)]) || getRoundCloseDate(t) || (t.round_date ? String(t.round_date).split('T')[0] : '')
        const tType = t.lottery_type || t.lotteryType || ''
        const dtKey = (tDate && tType) ? `${String(tType).trim().toLowerCase()}|${tDate}` : null

        let canonicalRoundId = idToCanonicalMap.get(String(rawRoundId))
        if (!canonicalRoundId && dtKey && dateTypeToCanonicalMap.has(dtKey)) {
            canonicalRoundId = dateTypeToCanonicalMap.get(dtKey)
        }
        if (!canonicalRoundId) {
            canonicalRoundId = String(rawRoundId)
        }

        if (currentRoundId && (currentRoundAliases.has(String(rawRoundId)) || currentRoundAliases.has(canonicalRoundId))) continue

        const resolvedDate = roundCloseDateMap[canonicalRoundId] || roundCloseDateMap[String(rawRoundId)] || tDate || ''
        if (currentRoundDate && resolvedDate && resolvedDate > currentRoundDate) continue

        const roundLotteryType = roundLotteryTypeMap[canonicalRoundId] || roundLotteryTypeMap[String(rawRoundId)] || tType || ''
        if (normalizedLotteryFilter && roundLotteryType) {
            if (String(roundLotteryType).trim().toLowerCase() !== normalizedLotteryFilter) {
                continue
            }
        }

        if (!roundMap[canonicalRoundId]) {
            const aliases = new Set(idToAliasesMap.get(canonicalRoundId) || [canonicalRoundId])
            aliases.add(String(rawRoundId))
            if (dtKey && dateTypeToAliasesMap.has(dtKey) && dateTypeToCanonicalMap.get(dtKey) === canonicalRoundId) {
                for (const a of dateTypeToAliasesMap.get(dtKey)) aliases.add(a)
            }

            roundMap[canonicalRoundId] = {
                roundId: canonicalRoundId,
                aliases,
                roundDate: resolvedDate,
                lotteryType: roundLotteryType,
                upstreamDealerName: t.target_dealer_name || t.upstream_dealer_name || t.upstream_dealer?.full_name || dealerName,
                upstreamDealerId: t.upstream_dealer_id || targetTransfer?.upstream_dealer_id || null,
                amount: 0,
                commission_earned: 0,
                winnings: 0
            }
        } else {
            roundMap[canonicalRoundId].aliases.add(String(rawRoundId))
        }

        idToCanonicalMap.set(String(rawRoundId), canonicalRoundId)
        idToAliasesMap.set(String(rawRoundId), roundMap[canonicalRoundId].aliases)
        if (dtKey && dateTypeToCanonicalMap.get(dtKey) === canonicalRoundId) {
            dateTypeToAliasesMap.set(dtKey, roundMap[canonicalRoundId].aliases)
        }

        roundMap[canonicalRoundId].amount += Number(t.amount || 0)
        roundMap[canonicalRoundId].commission_earned += Number(t.commission_earned || 0)
        roundMap[canonicalRoundId].winnings += Number(t.winnings || 0)
        if (!roundMap[canonicalRoundId].roundDate && resolvedDate) {
            roundMap[canonicalRoundId].roundDate = resolvedDate
        }
        if (!roundMap[canonicalRoundId].lotteryType && roundLotteryType) {
            roundMap[canonicalRoundId].lotteryType = roundLotteryType
        }
    }

    // Also inspect past rounds from roundList that had transfers (transferred_amount > 0)
    // but might not be in transfers array (e.g. archived rounds where bet_transfers was deleted)
    for (const rh of roundList) {
            const rhRoundId = rh.round_id || rh.id
            if (!rhRoundId) continue

            const canonicalRoundId = idToCanonicalMap.get(String(rhRoundId)) || String(rhRoundId)
            if (currentRoundId && (currentRoundAliases.has(String(rhRoundId)) || currentRoundAliases.has(canonicalRoundId))) continue

            // Look up whether this round is already in roundMap
            const targetMapKey = roundMap[canonicalRoundId] ? canonicalRoundId : null

            if (targetMapKey) {
                const existing = roundMap[targetMapKey]
                if (rh.id) existing.aliases?.add(String(rh.id))
                if (rh.round_id) existing.aliases?.add(String(rh.round_id))

                const isRhThai = String(rh.lottery_type || rh.lotteryType || '').toLowerCase().includes('thai')
                const histAmt = Number(rh.transferred_amount || 0)
                const histComm = Number(rh.upstream_commission || 0) > 0
                    ? Number(rh.upstream_commission)
                    : (histAmt > 0 ? Math.round(histAmt * (isRhThai ? 0.30 : (25 / 120))) : 0)
                const histWin = Number(rh.upstream_winnings || 0)

                // If roundHistory has authoritative or calculated upstream_commission > 0, align commission_earned
                if (histComm > 0) {
                    const roundTransfers = transfersList.filter(tr => {
                        const trId = tr.round_id || tr.id
                        if (!trId) return false
                        const trStr = String(trId)
                        return trStr === canonicalRoundId || existing.aliases?.has(trStr) || (idToCanonicalMap.get(trStr) === canonicalRoundId)
                    })
                    const totalRoundAmt = roundTransfers.reduce((s, tr) => s + Number(tr.amount || 0), 0)
                    const totalRoundComm = roundTransfers.reduce((s, tr) => s + Number(tr.commission_earned || 0), 0)
                    if (totalRoundAmt > 0 && Math.abs(totalRoundAmt - existing.amount) > 1 && histAmt > 0) {
                        if (totalRoundComm > 0 && existing.commission_earned > 0) {
                            existing.commission_earned = Math.round(histComm * (existing.commission_earned / totalRoundComm))
                        } else {
                            existing.commission_earned = Math.round(histComm * (existing.amount / histAmt))
                        }
                    } else {
                        existing.commission_earned = histComm
                    }
                }

                // If roundHistory has authoritative upstream_winnings > 0 and transfers had 0 winnings
                if (histWin > 0 && (!existing.winnings || Number(existing.winnings) === 0)) {
                    const roundTransfers = transfersList.filter(tr => {
                        const trId = tr.round_id || tr.id
                        if (!trId) return false
                        const trStr = String(trId)
                        return trStr === canonicalRoundId || existing.aliases?.has(trStr) || (idToCanonicalMap.get(trStr) === canonicalRoundId)
                    })
                    const totalRoundAmt = roundTransfers.reduce((s, tr) => s + Number(tr.amount || 0), 0)
                    if (totalRoundAmt > 0 && Math.abs(totalRoundAmt - existing.amount) > 1 && histAmt > 0) {
                        existing.winnings = Math.round(histWin * (existing.amount / histAmt))
                    } else {
                        existing.winnings = histWin
                    }
                }

                if (histAmt > 0 && (!existing.amount || Number(existing.amount) === 0)) {
                    existing.amount = histAmt
                }

                continue
            }

            const outAmt = Number(rh.transferred_amount || 0)
            if (outAmt <= 0) continue

            const resolvedDate = getRoundCloseDate(rh) || (rh.round_date ? String(rh.round_date).split('T')[0] : '')
            if (currentRoundDate && resolvedDate && resolvedDate > currentRoundDate) continue

            const roundLotteryType = rh.lottery_type || rh.lotteryType || roundLotteryTypeMap[canonicalRoundId] || roundLotteryTypeMap[String(rhRoundId)] || ''
            if (normalizedLotteryFilter && roundLotteryType) {
                if (String(roundLotteryType).trim().toLowerCase() !== normalizedLotteryFilter) {
                    continue
                }
            }

            // Check if this archived round had payments to this upstream dealer
            const hasMatchingPayment = paymentsList.some(p => {
                const pRound = p.round_id || p.roundId
                const isIdMatch = pRound && (
                    String(pRound) === canonicalRoundId ||
                    (idToAliasesMap.get(canonicalRoundId) && idToAliasesMap.get(canonicalRoundId).has(String(pRound))) ||
                    idToCanonicalMap.get(String(pRound)) === canonicalRoundId
                )
                const isDateMatch = resolvedDate && roundLotteryType && (getRoundCloseDate(p) || (p.round_date ? String(p.round_date).split('T')[0] : '')) === resolvedDate && (p.lottery_type || p.lotteryType) === roundLotteryType
                return (isIdMatch || isDateMatch) && isMatchingUpstreamDealer(p, dealerName, targetTransfer)
            })

            const hasOtherDealerInRound = paymentsList.some(p => {
                const pRound = p.round_id || p.roundId
                const isIdMatch = pRound && (
                    String(pRound) === canonicalRoundId ||
                    (idToAliasesMap.get(canonicalRoundId) && idToAliasesMap.get(canonicalRoundId).has(String(pRound))) ||
                    idToCanonicalMap.get(String(pRound)) === canonicalRoundId
                )
                return isIdMatch && p.upstream_dealer_name && !isMatchingUpstreamDealer(p, dealerName, targetTransfer)
            })

            if (hasMatchingPayment || !hasOtherDealerInRound) {
                const isRhThai = String(rh.lottery_type || rh.lotteryType || roundLotteryType || '').toLowerCase().includes('thai')
                const outComm = Number(rh.upstream_commission || 0) > 0
                    ? Number(rh.upstream_commission)
                    : Math.round(outAmt * (isRhThai ? 0.30 : (25 / 120)))
                const outWin = Number(rh.upstream_winnings || 0)

                roundMap[canonicalRoundId] = {
                    roundId: canonicalRoundId,
                    aliases: new Set(idToAliasesMap.get(canonicalRoundId) || [canonicalRoundId]),
                    roundDate: resolvedDate,
                    lotteryType: roundLotteryType,
                    upstreamDealerName: dealerName,
                    upstreamDealerId: targetTransfer?.upstream_dealer_id || null,
                    amount: outAmt,
                    commission_earned: outComm,
                    winnings: outWin
                }
            }
        }

    for (const roundId of Object.keys(roundMap)) {
        const aggregatedTransfer = roundMap[roundId]
        const initial = calculateUpstreamInitialBalance(aggregatedTransfer)
        const roundPayments = paymentsList.filter(p => {
            const isRoundMatch = isPaymentMatchingRound(p, aggregatedTransfer, {
                idToCanonicalMap,
                roundCloseDateMap,
                roundLotteryTypeMap
            })
            if (!isRoundMatch) return false
            if (!p.upstream_dealer_name) return true
            return isMatchingUpstreamDealer(p, dealerName, aggregatedTransfer)
        })
        const currentBalance = calculateUpstreamCurrentBalance(initial, roundPayments)

        if (Math.round(currentBalance) !== 0) {
            results.push({
                roundId,
                roundDate: aggregatedTransfer.roundDate,
                lotteryType: aggregatedTransfer.lotteryType,
                debt: currentBalance,
                upstreamDealerName: aggregatedTransfer.upstreamDealerName,
                upstreamDealerId: aggregatedTransfer.upstreamDealerId
            })
        }
    }

    // Sort descending: most recent past round first (top to bottom)
    return results.sort((a, b) => (b.roundDate || '').localeCompare(a.roundDate || ''))
}

/**
 * Calculates payment summary according to the 5 settlement modes:
 * - 'current_debt': Pay debt of current round only
 * - 'current_prize': Payout prize of current round only
 * - 'offset_prize_past_debt': Offset current prize against selected past debt
 * - 'combine_all': Combine current round balance with all selected past debt
 * - 'other_discount': Additional discount given by dealer to reduce current round balance
 *
 * @param {Object} params
 * @param {'current_debt' | 'current_prize' | 'offset_prize_past_debt' | 'combine_all' | 'other_discount'} [params.mode='offset_prize_past_debt']
 * @param {number} [params.currentBalance=0]
 * @param {number} [params.currentWinnings=0]
 * @param {number} [params.availableWinnings=0]
 * @param {Array<Object>} [params.selectedPastRounds=[]]
 * @param {boolean} [params.isUpstream=false]
 * @returns {Object} summary
 */
export function calculateCrossRoundPaymentSummary({
    mode = 'offset_prize_past_debt',
    currentBalance = 0,
    currentWinnings = 0,
    availableWinnings,
    selectedPastRounds = [],
    isUpstream = false
}) {
    const curBal = Number(currentBalance || 0)
    const effectiveWinnings = (availableWinnings !== undefined && availableWinnings !== null)
        ? availableWinnings
        : currentWinnings
    const prize = Math.max(0, Number(effectiveWinnings) || 0)

    const pastDebts = selectedPastRounds.filter(r => Number(r.debt || 0) > 0)
    const pastPrizes = selectedPastRounds.filter(r => Number(r.debt || 0) < 0)

    const pastDebtsTotal = pastDebts.reduce((sum, r) => sum + Number(r.debt || 0), 0)
    const pastPrizesTotal = pastPrizes.reduce((sum, r) => sum + Math.abs(Number(r.debt || 0)), 0)
    const pastNetTotal = selectedPastRounds.reduce((sum, r) => sum + Number(r.debt || 0), 0)

    if (mode === 'other_discount') {
        const direction = isUpstream ? 'dealer_to_upstream' : 'member_to_dealer'
        return {
            mode,
            modeLabel: 'ส่วนลดอื่น',
            currentRoundDebt: curBal > 0 ? curBal : 0,
            currentRoundPrize: curBal < 0 ? Math.abs(curBal) : 0,
            pastDebtsTotal: 0,
            pastPrizesTotal: 0,
            pastNetTotal: 0,
            netDifference: 0,
            direction,
            suggestedSlipAmount: 0
        }
    }

    if (mode === 'current_debt') {
        let direction = 'even'
        if (curBal > 0) {
            direction = isUpstream ? 'dealer_to_upstream' : 'member_to_dealer'
        } else if (curBal < 0) {
            direction = isUpstream ? 'upstream_to_dealer' : 'dealer_to_member'
        }
        return {
            mode,
            modeLabel: 'จ่ายหนี้งวดนี้',
            currentRoundDebt: curBal > 0 ? curBal : 0,
            currentRoundPrize: curBal < 0 ? Math.abs(curBal) : 0,
            pastDebtsTotal: 0,
            pastPrizesTotal: 0,
            pastNetTotal: 0,
            netDifference: Math.abs(curBal),
            direction,
            suggestedSlipAmount: Math.abs(curBal)
        }
    }

    if (mode === 'current_prize') {
        const direction = isUpstream ? 'upstream_to_dealer' : 'dealer_to_member'
        return {
            mode,
            modeLabel: isUpstream ? 'รับคืนรางวัลงวดนี้' : 'รางวัลงวดนี้',
            currentRoundDebt: 0,
            currentRoundPrize: prize,
            pastDebtsTotal: 0,
            pastPrizesTotal: 0,
            pastNetTotal: 0,
            netDifference: prize,
            direction,
            suggestedSlipAmount: prize
        }
    }

    if (mode === 'offset_prize_past_debt') {
        const netDiff = pastNetTotal - prize
        let direction = 'even'
        if (netDiff > 0) {
            direction = isUpstream ? 'dealer_to_upstream' : 'member_to_dealer'
        } else if (netDiff < 0) {
            direction = isUpstream ? 'upstream_to_dealer' : 'dealer_to_member'
        }
        return {
            mode,
            modeLabel: 'หักลบรางวัลกับหนี้เก่า',
            currentRoundDebt: curBal > 0 ? curBal : 0,
            currentRoundPrize: prize,
            pastDebtsTotal,
            pastPrizesTotal,
            pastNetTotal,
            netDifference: Math.abs(netDiff),
            direction,
            suggestedSlipAmount: Math.abs(netDiff)
        }
    }

    // combine_all
    const totalCombined = curBal + pastNetTotal
    let direction = 'even'
    if (totalCombined > 0) {
        direction = isUpstream ? 'dealer_to_upstream' : 'member_to_dealer'
    } else if (totalCombined < 0) {
        direction = isUpstream ? 'upstream_to_dealer' : 'dealer_to_member'
    }
    return {
        mode,
        modeLabel: 'หักลบหนี้ทั้งหมด',
        currentRoundDebt: curBal > 0 ? curBal : 0,
        currentRoundPrize: curBal < 0 ? Math.abs(curBal) : 0,
        pastDebtsTotal,
        pastPrizesTotal,
        pastNetTotal,
        netDifference: Math.abs(totalCombined),
        direction,
        suggestedSlipAmount: Math.abs(totalCombined)
    }
}

/**
 * Allocates payments according to selected mode:
 * - 'current_debt': Generates single net_settlement for current round
 * - 'current_prize': Generates single prize_payout/prize_collection for current round
 * - 'offset_prize_past_debt': Uses allocateCrossRoundOffsetPayments
 * - 'combine_all': Clears past debts (FIFO) and current round debt/prize with slip amount
 */
export function allocateSettlementPaymentsByMode({
    mode = 'offset_prize_past_debt',
    selectedPastRounds = [],
    currentBalance = 0,
    currentWinnings = 0,
    availableWinnings,
    actualSlipAmount = 0,
    paidAt = new Date().toISOString().split('T')[0],
    paidTime = '',
    referenceDoc = '',
    currentRound = {},
    memberUserId = null,
    dealerId = null,
    isUpstream = false,
    upstreamDealerName = null,
    upstreamDealerId = null,
    customNotes = '',
    senderBank = ''
}) {
    const curBal = Number(currentBalance || 0)
    const effectiveWinnings = (availableWinnings !== undefined && availableWinnings !== null)
        ? availableWinnings
        : currentWinnings
    const prize = Math.max(0, Number(effectiveWinnings) || 0)
    const slip = Math.max(0, Number(actualSlipAmount) || 0)
    const curRoundId = currentRound.round_id || currentRound.id
    const curRoundDateIso = getRoundCloseDate(currentRound) || (/^\d{4}-\d{2}-\d{2}$/.test(String(currentRound.round_date)) ? currentRound.round_date : null)

    const cleanSender = senderBank ? String(senderBank).replace(/^ธนาคาร\s*/, '').trim() : ''
    let fullCustomNote = customNotes && customNotes.trim() ? customNotes.trim() : ''
    if (cleanSender) {
        const existingBankMatch = extractLeadingSenderBank(fullCustomNote)
        if (existingBankMatch) {
            const existingClean = existingBankMatch.matchedBank.replace(/^ธนาคาร\s*/, '').trim()
            if (existingClean.toLowerCase() !== cleanSender.toLowerCase()) {
                fullCustomNote = existingBankMatch.rest ? `${cleanSender} ${existingBankMatch.rest}`.trim() : cleanSender
            }
        } else if (shouldPrependSenderBank(fullCustomNote, cleanSender)) {
            fullCustomNote = `${cleanSender} ${fullCustomNote}`.trim()
        }
    }

    const noteDetails = [
        fullCustomNote,
        paidTime && paidTime.trim() ? `เวลา ${paidTime.trim()}` : '',
        referenceDoc && referenceDoc.trim() ? `#${referenceDoc.trim()}` : ''
    ].filter(Boolean).join(' ')

    const noteSuffix = noteDetails ? ` (${noteDetails})` : ''

    if (mode === 'other_discount') {
        const discountDetails = [
            customNotes && customNotes.trim() ? customNotes.trim() : '',
            paidTime && paidTime.trim() ? `เวลา ${paidTime.trim()}` : '',
            referenceDoc && referenceDoc.trim() ? `#${referenceDoc.trim()}` : ''
        ].filter(Boolean).join(' ')
        const discountSuffix = discountDetails ? ` (${discountDetails})` : ''

        const curPayment = {
            dealer_id: dealerId,
            round_id: curRoundId,
            lottery_type: currentRound.lottery_type || null,
            round_date: curRoundDateIso,
            payment_type: 'net_settlement',
            direction: isUpstream ? 'dealer_to_upstream' : 'member_to_dealer',
            amount: slip,
            paid_at: paidAt,
            notes: `ส่วนลดอื่น${discountSuffix}`,
            created_by: dealerId
        }
        if (isUpstream) {
            curPayment.upstream_dealer_name = upstreamDealerName || 'เจ้ามือรับตีออก'
            curPayment.upstream_dealer_id = upstreamDealerId || null
        } else {
            curPayment.user_id = memberUserId
        }
        return {
            currentRoundPayment: curPayment,
            pastRoundPayments: []
        }
    }

    if (mode === 'current_debt') {
        const curDirection = isUpstream
            ? (curBal >= 0 ? 'dealer_to_upstream' : 'upstream_to_dealer')
            : (curBal >= 0 ? 'member_to_dealer' : 'dealer_to_member')
        const isDebtPayment = isUpstream ? (curBal >= 0) : (curBal >= 0)
        const basePrefix = isDebtPayment ? 'ชำระหนี้งวดนี้' : 'เคลียร์ยอดคงค้าง'

        const curPayment = {
            dealer_id: dealerId,
            round_id: curRoundId,
            lottery_type: currentRound.lottery_type || null,
            round_date: curRoundDateIso,
            payment_type: 'net_settlement',
            direction: curDirection,
            amount: slip,
            paid_at: paidAt,
            notes: `${basePrefix}${noteSuffix}`,
            created_by: dealerId
        }
        if (isUpstream) {
            curPayment.upstream_dealer_name = upstreamDealerName || 'เจ้ามือรับตีออก'
            curPayment.upstream_dealer_id = upstreamDealerId || null
        } else {
            curPayment.user_id = memberUserId
        }
        return {
            currentRoundPayment: curPayment,
            pastRoundPayments: []
        }
    }

    if (mode === 'current_prize') {
        const curPayment = {
            dealer_id: dealerId,
            round_id: curRoundId,
            lottery_type: currentRound.lottery_type || null,
            round_date: curRoundDateIso,
            payment_type: isUpstream ? 'prize_collection' : 'prize_payout',
            direction: isUpstream ? 'upstream_to_dealer' : 'dealer_to_member',
            amount: slip,
            paid_at: paidAt,
            notes: `${isUpstream ? 'รับคืนเงินถูกรางวัลงวดนี้' : 'จ่ายเงินถูกรางวัลงวดนี้'}${noteSuffix}`,
            created_by: dealerId
        }
        if (isUpstream) {
            curPayment.upstream_dealer_name = upstreamDealerName || 'เจ้ามือรับตีออก'
            curPayment.upstream_dealer_id = upstreamDealerId || null
        } else {
            curPayment.user_id = memberUserId
        }
        return {
            currentRoundPayment: curPayment,
            pastRoundPayments: []
        }
    }

    if (mode === 'offset_prize_past_debt') {
        const allocations = allocateCrossRoundOffsetPayments({
            selectedPastRounds,
            offsetPrizeAmount: prize,
            actualSlipAmount: slip,
            paidAt,
            currentRound,
            memberUserId,
            dealerId,
            isUpstream,
            upstreamDealerName,
            upstreamDealerId
        })
        if (noteSuffix) {
            if (allocations.currentRoundPayment) {
                allocations.currentRoundPayment.notes += noteSuffix
            }
            allocations.pastRoundPayments.forEach(p => {
                p.notes += noteSuffix
            })
        }
        return allocations
    }

    // combine_all:
    // First, clear any past prize credits (< 0)
    const pastDebts = selectedPastRounds.filter(r => Number(r.debt || 0) > 0)
    const pastPrizes = selectedPastRounds.filter(r => Number(r.debt || 0) < 0)

    const pastRoundPayments = []
    let totalPastPrizeCredit = 0
    for (const past of pastPrizes) {
        const prizeAmt = Math.abs(Number(past.debt || 0))
        totalPastPrizeCredit += prizeAmt

        const pastPrizeRoundDateIso = getRoundCloseDate(past) || (/^\d{4}-\d{2}-\d{2}$/.test(String(past.roundDate || past.round_date)) ? (past.roundDate || past.round_date) : null)
        const pastPrizePayment = {
            dealer_id: dealerId,
            round_id: past.roundId || past.round_id,
            lottery_type: past.lotteryType || past.lottery_type || null,
            round_date: pastPrizeRoundDateIso,
            payment_type: isUpstream ? 'prize_collection' : 'prize_payout',
            direction: isUpstream ? 'upstream_to_dealer' : 'dealer_to_member',
            amount: prizeAmt,
            paid_at: paidAt,
            notes: `หักล้างหนี้รวม (รางวัลเก่า)${noteSuffix}`,
            created_by: dealerId
        }
        if (isUpstream) {
            pastPrizePayment.upstream_dealer_name = upstreamDealerName || past.upstreamDealerName || 'เจ้ามือรับตีออก'
            pastPrizePayment.upstream_dealer_id = upstreamDealerId || past.upstreamDealerId || null
        } else {
            pastPrizePayment.user_id = memberUserId
        }
        pastRoundPayments.push(pastPrizePayment)
    }

    // When curBal < 0 (dealer owes member in current round), that amount acts as
    // additional funds available to clear past debts (it offsets against past debt
    // instead of being paid out separately as a prize).
    const curBalCredit = curBal < 0 ? Math.abs(curBal) : 0
    let remainingFunds = Math.round(slip + totalPastPrizeCredit + curBalCredit)

    // Allocate to past debts FIFO
    for (const past of pastDebts) {
        if (remainingFunds <= 0) break
        const debtAmt = Math.max(0, Number(past.debt || 0))
        const allocated = Math.min(debtAmt, remainingFunds)
        if (allocated > 0) {
            const pastRoundDateIso = getRoundCloseDate(past) || (/^\d{4}-\d{2}-\d{2}$/.test(String(past.roundDate || past.round_date)) ? (past.roundDate || past.round_date) : null)
            const pastPayment = {
                dealer_id: dealerId,
                round_id: past.roundId || past.round_id,
                lottery_type: past.lotteryType || past.lottery_type || null,
                round_date: pastRoundDateIso,
                payment_type: 'net_settlement',
                amount: allocated,
                paid_at: paidAt,
                notes: `ชำระหนี้รวม (งวด ${pastRoundDateIso || 'งวดก่อน'})${noteSuffix}`,
                created_by: dealerId
            }
            if (isUpstream) {
                pastPayment.upstream_dealer_name = upstreamDealerName || past.upstreamDealerName || 'เจ้ามือรับตีออก'
                pastPayment.upstream_dealer_id = upstreamDealerId || past.upstreamDealerId || null
                pastPayment.direction = 'dealer_to_upstream'
            } else {
                pastPayment.user_id = memberUserId
                pastPayment.direction = 'member_to_dealer'
            }
            pastRoundPayments.push(pastPayment)
            remainingFunds -= allocated
        }
    }

    // Allocate remaining funds to current round
    let currentRoundPayment = null
    if (curBal > 0 && remainingFunds > 0) {
        const curAllocated = Math.min(curBal, remainingFunds)
        currentRoundPayment = {
            dealer_id: dealerId,
            round_id: curRoundId,
            lottery_type: currentRound.lottery_type || null,
            round_date: curRoundDateIso,
            payment_type: 'net_settlement',
            direction: isUpstream ? 'dealer_to_upstream' : 'member_to_dealer',
            amount: curAllocated,
            paid_at: paidAt,
            notes: `ชำระหนี้รวม (งวดปัจจุบัน)${noteSuffix}`,
            created_by: dealerId
        }
        if (isUpstream) {
            currentRoundPayment.upstream_dealer_name = upstreamDealerName || 'เจ้ามือรับตีออก'
            currentRoundPayment.upstream_dealer_id = upstreamDealerId || null
        } else {
            currentRoundPayment.user_id = memberUserId
        }
        remainingFunds -= curAllocated
    } else if (curBal < 0) {
        // In combine_all mode, a negative current balance means the dealer owes the member.
        // This is recorded as 'net_settlement' (เคลียร์ยอดสุทธิ) — NOT 'prize_payout' —
        // because it's part of a combined cross-round settlement, not a standalone prize payout.
        currentRoundPayment = {
            dealer_id: dealerId,
            round_id: curRoundId,
            lottery_type: currentRound.lottery_type || null,
            round_date: curRoundDateIso,
            payment_type: 'net_settlement',
            direction: isUpstream ? 'upstream_to_dealer' : 'dealer_to_member',
            amount: Math.abs(curBal),
            paid_at: paidAt,
            notes: `หักล้างหนี้รวม (งวดปัจจุบัน)${noteSuffix}`,
            created_by: dealerId
        }
        if (isUpstream) {
            currentRoundPayment.upstream_dealer_name = upstreamDealerName || 'เจ้ามือรับตีออก'
            currentRoundPayment.upstream_dealer_id = upstreamDealerId || null
        } else {
            currentRoundPayment.user_id = memberUserId
        }
    }

    return {
        currentRoundPayment,
        pastRoundPayments
    }
}

export const KNOWN_BANK_PREFIXES = [
    { token: 'ธนาคารเพื่อการเกษตรและสหกรณ์การเกษตร (ธ.ก.ส.)', bank: 'ธนาคารเพื่อการเกษตรและสหกรณ์การเกษตร (ธ.ก.ส.)' },
    { token: 'เพื่อการเกษตรและสหกรณ์การเกษตร (ธ.ก.ส.)', bank: 'ธนาคารเพื่อการเกษตรและสหกรณ์การเกษตร (ธ.ก.ส.)' },
    { token: 'ธนาคารทหารไทยธนชาต (ttb)', bank: 'ธนาคารทหารไทยธนชาต (ttb)' },
    { token: 'ทหารไทยธนชาต (ttb)', bank: 'ธนาคารทหารไทยธนชาต (ttb)' },
    { token: 'ทหารไทยธนชาต', bank: 'ธนาคารทหารไทยธนชาต (ttb)' },
    { token: 'ธนาคารกรุงศรีอยุธยา', bank: 'ธนาคารกรุงศรีอยุธยา' },
    { token: 'กรุงศรีอยุธยา', bank: 'ธนาคารกรุงศรีอยุธยา' },
    { token: 'ธนาคารเกียรตินาคินภัทร', bank: 'ธนาคารเกียรตินาคินภัทร' },
    { token: 'เกียรตินาคินภัทร', bank: 'ธนาคารเกียรตินาคินภัทร' },
    { token: 'ธนาคารแลนด์ แอนด์ เฮ้าส์', bank: 'ธนาคารแลนด์ แอนด์ เฮ้าส์' },
    { token: 'แลนด์ แอนด์ เฮ้าส์', bank: 'ธนาคารแลนด์ แอนด์ เฮ้าส์' },
    { token: 'ธนาคารอาคารสงเคราะห์', bank: 'ธนาคารอาคารสงเคราะห์' },
    { token: 'อาคารสงเคราะห์', bank: 'ธนาคารอาคารสงเคราะห์' },
    { token: 'ธนาคารไทยพาณิชย์', bank: 'ธนาคารไทยพาณิชย์' },
    { token: 'ไทยพาณิชย์', bank: 'ธนาคารไทยพาณิชย์' },
    { token: 'ธนาคารกสิกรไทย', bank: 'ธนาคารกสิกรไทย' },
    { token: 'กสิกรไทย', bank: 'ธนาคารกสิกรไทย' },
    { token: 'ธนาคารกรุงไทย', bank: 'ธนาคารกรุงไทย' },
    { token: 'กรุงไทย', bank: 'ธนาคารกรุงไทย' },
    { token: 'ธนาคารกรุงเทพ', bank: 'ธนาคารกรุงเทพ' },
    { token: 'กรุงเทพ', bank: 'ธนาคารกรุงเทพ' },
    { token: 'ธนาคารซีไอเอ็มบี', bank: 'ธนาคารซีไอเอ็มบี' },
    { token: 'ซีไอเอ็มบี', bank: 'ธนาคารซีไอเอ็มบี' },
    { token: 'ธนาคารออมสิน', bank: 'ธนาคารออมสิน' },
    { token: 'ออมสิน', bank: 'ธนาคารออมสิน' },
    { token: 'ธนาคารยูโอบี', bank: 'ธนาคารยูโอบี' },
    { token: 'ยูโอบี', bank: 'ธนาคารยูโอบี' },
    { token: 'พร้อมเพย์', bank: 'พร้อมเพย์' },
    { token: 'ธ.ก.ส.', bank: 'ธนาคารเพื่อการเกษตรและสหกรณ์การเกษตร (ธ.ก.ส.)' },
    { token: 'ธกส', bank: 'ธนาคารเพื่อการเกษตรและสหกรณ์การเกษตร (ธ.ก.ส.)' },
    { token: 'ธอส.', bank: 'ธนาคารอาคารสงเคราะห์' },
    { token: 'กสิกร', bank: 'ธนาคารกสิกรไทย' },
    { token: 'กรุงศรี', bank: 'ธนาคารกรุงศรีอยุธยา' },
    { token: 'ttb', bank: 'ธนาคารทหารไทยธนชาต (ttb)' }
]

/**
 * Extracts leading sender bank from notes string if it starts with any known bank.
 *
 * @param {string} notes
 * @returns {{ matchedBank: string, matchedToken: string, rest: string } | null}
 */
export function extractLeadingSenderBank(notes) {
    if (!notes || typeof notes !== 'string') return null
    const trimmed = notes.trim()
    if (!trimmed) return null

    for (const item of KNOWN_BANK_PREFIXES) {
        const escaped = item.token.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')
        const pattern = new RegExp(`^(?:จาก\\s*)?(?:ธนาคาร\\s*)?${escaped}(?:\\s+|$)(.*)$`, 'i')
        const match = trimmed.match(pattern)
        if (match) {
            return {
                matchedBank: item.bank,
                matchedToken: item.token,
                rest: (match[1] || '').trim()
            }
        }
    }
    return null
}

/**
 * Determines if senderBank should be prepended to customNotes.
 * Returns false if customNotes already starts with senderBank (with or without 'จาก' or 'ธนาคาร').
 */
export function shouldPrependSenderBank(notes, senderBank) {
    const cleanSender = senderBank ? String(senderBank).replace(/^ธนาคาร\s*/, '').trim() : ''
    if (!cleanSender) return false
    if (!notes || !notes.trim()) return true
    const trimmed = notes.trim()
    const escaped = cleanSender.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')
    const startPattern = new RegExp(`^(จาก\\s*)?(ธนาคาร\\s*)?${escaped}(\\s+|$)`, 'i')
    return !startPattern.test(trimmed)
}

/**
 * Checks whether a payment record or notes string represents an "other discount" (ส่วนลดอื่น).
 *
 * @param {Object|string} paymentOrNotes - Payment object or notes string
 * @returns {boolean}
 */
export function isOtherDiscountPayment(paymentOrNotes) {
    if (!paymentOrNotes) return false
    if (typeof paymentOrNotes === 'object') {
        if (paymentOrNotes.payment_type === 'other_discount') return true
        const notes = paymentOrNotes.notes
        return typeof notes === 'string' && notes.trim().startsWith('ส่วนลดอื่น')
    }
    return typeof paymentOrNotes === 'string' && paymentOrNotes.trim().startsWith('ส่วนลดอื่น')
}

/**
 * Determines whether a payment was automatically recorded by LINE Bot / SlipOK
 * vs manually entered by the dealer.
 *
 * @param {string} notes - Full payment notes string
 * @param {string} [direction=null] - Optional payment direction ('member_to_dealer', 'dealer_to_member', etc.)
 * @returns {boolean}
 */
export function isAutoSlipPayment(notes, direction = null) {
    if (!notes || typeof notes !== 'string') return false
    const n = notes.trim()

    // 1. Explicit bot auto slip indicators
    if (n.includes('สลิปอัตโนมัติ') || n.includes('SlipOK') || n.includes('slipok')) {
        return true
    }

    // 2. Exclude manual offset notes that just have "สลิปโอน" (entered by dealer in CrossRoundOffsetModal)
    // e.g. "[สลิปโอน ฿50,290]", "สลิปโอน ฿...", "ชำระตามสลิปโอน"
    if (n.includes('[สลิปโอน') || n.includes('สลิปโอน ฿') || n.includes('ชำระตามสลิปโอน')) {
        return false
    }

    // 3. Payments where dealer pays member/upstream are NEVER auto-slips unless explicitly tagged with "สลิปอัตโนมัติ"
    if (direction === 'dealer_to_member' || direction === 'dealer_to_upstream') {
        return false
    }

    // 4. Bot slip pattern: bot generates "(... โอนไป ... เวลา HH:mm #[Ref])"
    // e.g. "#KSA0000000100065358947980" or "#MTI0037367115628917179584"
    // Genuine bot auto slips MUST contain "โอนไป" AND a transaction reference "#..."
    if (/#([A-Za-z0-9_-]{8,})/.test(n) && n.includes('โอนไป') && (n.includes('ชำระหนี้งวดนี้') || n.includes('หักล้างหนี้งวดเก่า'))) {
        return true
    }

    return false
}

/**
 * Parses a payment record note string into its constituent parts:
 * customNotes, paidTime (HH:mm), referenceDoc (without '#'), prefix, and senderBank.
 *
 * @param {string} notes - Full payment notes string
 * @returns {{ customNotes: string, paidTime: string, referenceDoc: string, prefix: string, senderBank: string }}
 */
export function parsePaymentNotes(notes) {
    if (!notes || typeof notes !== 'string') {
        return { customNotes: '', paidTime: '', referenceDoc: '', prefix: '', senderBank: '' }
    }
    const raw = notes.trim()
    if (!raw) {
        return { customNotes: '', paidTime: '', referenceDoc: '', prefix: '', senderBank: '' }
    }

    let prefix = ''
    let detailsPart = raw

    // Look for outermost/last parentheses: e.g. "Prefix (...)"
    const matchSuffix = raw.match(/^(.*?)\s*\((.*)\)$/)
    if (matchSuffix) {
        prefix = matchSuffix[1].trim()
        detailsPart = matchSuffix[2].trim()
    }

    let ref = ''
    let time = ''

    // Extract reference: #[something] or fallback Ref:\s*([^\s\)]+)
    const refMatch = detailsPart.match(/#([^\s\)]+)/)
    if (refMatch) {
        ref = refMatch[1].trim()
        detailsPart = detailsPart.replace(/#([^\s\)]+)/, '').trim()
    } else {
        const legacyRefMatch = detailsPart.match(/\bRef:\s*([^\s\)]+)/i)
        if (legacyRefMatch) {
            ref = legacyRefMatch[1].trim()
            detailsPart = detailsPart.replace(/\bRef:\s*[^\s\)]+/i, '').trim()
        }
    }

    // Extract time: เวลา [HH:mm]
    const timeMatch = detailsPart.match(/เวลา\s*(\d{1,2}:\d{2})/)
    if (timeMatch) {
        time = timeMatch[1].padStart(5, '0')
        detailsPart = detailsPart.replace(/เวลา\s*\d{1,2}:\d{2}/, '').trim()
    }

    let customNotes = detailsPart.replace(/\s+/g, ' ').trim()
    let senderBank = ''

    // If there was no parenthesized suffix and no extracted tokens, the entire string is customNotes
    // except for standalone known prefixes like "ส่วนลดอื่น"
    if (!matchSuffix && !ref && !time) {
        if (raw === 'ส่วนลดอื่น') {
            prefix = 'ส่วนลดอื่น'
            customNotes = ''
        } else {
            customNotes = raw
            prefix = ''
        }
    } else {
        // Handle unparenthesized bot slip notes: e.g. "หักล้างหนี้งวดเก่า [สลิปอัตโนมัติ] #20261017..."
        if (!matchSuffix && customNotes.includes('[สลิปอัตโนมัติ]')) {
            prefix = customNotes
            customNotes = ''
        }

        // Fallback for legacy bot format: "[สลิปอัตโนมัติ] นาย ธีระเดช บ (Ref: ...)"
        if (!customNotes && prefix && prefix.startsWith('[สลิปอัตโนมัติ]')) {
            const destPart = prefix.replace(/^\[สลิปอัตโนมัติ\]\s*/, '').trim()
            if (destPart) {
                customNotes = destPart.startsWith('โอนไป') ? destPart : `โอนไป ${destPart}`
            }
            prefix = 'ชำระหนี้งวดนี้'
        }

        // 1. If detailsPart has "... โอนไป ..." pattern, extract senderBank
        const transferMatch = customNotes.match(/^(.*?)\s+(โอนไป\s+.*)$/)
        if (transferMatch) {
            senderBank = transferMatch[1].replace(/^จาก\s*/, '').trim()
            customNotes = transferMatch[2].trim()
        } else {
            // 2. Check if customNotes starts with a known bank (e.g. "ออมสิน น.ส.มุกจริญา...") or is a bank name
            const leadingBankMatch = extractLeadingSenderBank(customNotes)
            if (leadingBankMatch) {
                senderBank = leadingBankMatch.matchedBank
            } else {
                const matchedExactBank = THAI_BANKS.find(b => {
                    const clean = b.replace(/^ธนาคาร\s*/, '').trim().toLowerCase()
                    const cleanNote = customNotes.replace(/^ธนาคาร\s*/, '').trim().toLowerCase()
                    return clean === cleanNote
                })
                if (matchedExactBank) {
                    senderBank = matchedExactBank
                }
            }
        }
    }

    return { customNotes, paidTime: time, referenceDoc: ref, prefix, senderBank }
}

/**
 * Reconstructs the full note string from constituent parts in the standard system format:
 * [prefix] ([customNotes] เวลา [paidTime] #[referenceDoc])
 *
 * @param {Object} params
 * @param {string} [params.paymentType]
 * @param {string} [params.direction]
 * @param {boolean} [params.isUpstream=false]
 * @param {string} [params.customNotes='']
 * @param {string} [params.paidTime='']
 * @param {string} [params.referenceDoc='']
 * @param {string} [params.originalPrefix='']
 * @param {string} [params.senderBank='']
 * @returns {string} Formatted full note string
 */
export function buildPaymentNotes({
    paymentType,
    direction = 'member_to_dealer',
    isUpstream = false,
    customNotes = '',
    paidTime = '',
    referenceDoc = '',
    originalPrefix = '',
    senderBank = ''
}) {
    let basePrefix = originalPrefix ? originalPrefix.trim() : ''
    if (!basePrefix) {
        if (paymentType === 'prize_payout' || paymentType === 'prize_collection') {
            basePrefix = isUpstream ? 'รับคืนเงินถูกรางวัลงวดนี้' : 'จ่ายเงินถูกรางวัลงวดนี้'
        } else {
            if (!isUpstream) {
                basePrefix = direction === 'member_to_dealer' ? 'ชำระหนี้งวดนี้' : 'เคลียร์ยอดคงค้าง'
            } else {
                basePrefix = direction === 'dealer_to_upstream' ? 'ชำระหนี้งวดนี้' : 'เคลียร์ยอดคงค้าง'
            }
        }
    }

    const cleanSender = senderBank ? String(senderBank).replace(/^ธนาคาร\s*/, '').trim() : ''
    let fullCustomNote = customNotes && customNotes.trim() ? customNotes.trim() : ''
    if (cleanSender) {
        const existingBankMatch = extractLeadingSenderBank(fullCustomNote)
        if (existingBankMatch) {
            const existingClean = existingBankMatch.matchedBank.replace(/^ธนาคาร\s*/, '').trim()
            if (existingClean.toLowerCase() !== cleanSender.toLowerCase()) {
                fullCustomNote = existingBankMatch.rest ? `${cleanSender} ${existingBankMatch.rest}`.trim() : cleanSender
            }
        } else if (shouldPrependSenderBank(fullCustomNote, cleanSender)) {
            fullCustomNote = `${cleanSender} ${fullCustomNote}`.trim()
        }
    }

    const noteDetails = [
        fullCustomNote,
        paidTime && paidTime.trim() ? `เวลา ${paidTime.trim()}` : '',
        referenceDoc && referenceDoc.trim() ? `#${referenceDoc.trim()}` : ''
    ].filter(Boolean).join(' ')

    if (noteDetails) {
        return `${basePrefix} (${noteDetails})`
    }
    return basePrefix
}


