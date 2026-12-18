import {
    DEFAULT_PAYOUTS,
    DEFAULT_COMMISSIONS,
    calculate4SetPrizes,
    getLotteryTypeKey,
    normalizeBetType
} from '../constants/lotteryTypes'

/**
 * Calculates the initial dealer profit / net balance for a member in a round.
 * Initial Balance = (total_amount - total_commission) - total_winnings
 * Positive (+) => Member owes dealer
 * Negative (-) => Dealer owes member
 * Zero (0) => Even
 */
export function calculateMemberInitialBalance(uh) {
    if (!uh) return 0
    const amount = Math.round(Number(uh.total_amount || 0))
    const comm = Math.round(Number(uh.total_commission || 0))
    const win = Math.round(Number(uh.total_winnings || 0))
    return amount - comm - win
}

/**
 * Calculates current outstanding balance after applying payment logs.
 * Current = Initial - paid_by_member + paid_by_dealer
 */
export function calculateMemberCurrentBalance(initialBalance, payments = []) {
    const init = Number(initialBalance || 0)
    if (!Array.isArray(payments) || payments.length === 0) return init

    let paidByMember = 0
    let paidByDealer = 0

    payments.forEach(p => {
        const amt = Number(p.amount || 0)
        if (p.direction === 'member_to_dealer') {
            paidByMember += amt
        } else if (p.direction === 'dealer_to_member') {
            paidByDealer += amt
        }
    })

    return Math.round(init - paidByMember + paidByDealer)
}

/**
 * Returns formatted settlement status metadata
 */
export function getMemberSettlementStatus(currentBalance) {
    const bal = Math.round(Number(currentBalance || 0))
    if (bal === 0) {
        return {
            balance: 0,
            isSettled: true,
            owesDealer: false,
            owesMember: false,
            formattedText: '฿0',
            label: 'ชำระครบแล้ว',
            color: 'var(--color-success, #10b981)',
            badgeBg: 'rgba(16, 185, 129, 0.15)',
            badgeBorder: 'rgba(16, 185, 129, 0.3)'
        }
    }

    if (bal > 0) {
        return {
            balance: bal,
            isSettled: false,
            owesDealer: true,
            owesMember: false,
            formattedText: `+฿${bal.toLocaleString()}`,
            label: 'คนส่งค้างเจ้ามือ',
            color: 'var(--color-warning, #f59e0b)',
            badgeBg: 'rgba(245, 158, 11, 0.15)',
            badgeBorder: 'rgba(245, 158, 11, 0.3)'
        }
    }

    const absBal = Math.abs(bal)
    return {
        balance: bal,
        isSettled: false,
        owesDealer: false,
        owesMember: true,
        formattedText: `-฿${absBal.toLocaleString()}`,
        label: 'เจ้ามือค้างคนส่ง',
        color: 'var(--color-danger, #ef4444)',
        badgeBg: 'rgba(239, 68, 68, 0.15)',
        badgeBorder: 'rgba(239, 68, 68, 0.3)'
    }
}

/**
 * Checks if a payment record is specifically a prize payout to member
 */
export function isPrizePayment(p) {
    if (!p) return false
    if (p.payment_type === 'prize_payout') return true
    if (p.payment_type === 'net_settlement') return false
    if (p.notes && (p.notes.includes('รางวัล') || p.notes.includes('prize') || p.notes.includes('ถูกรางวัล'))) return true
    if (p.direction === 'dealer_to_member') return true
    return false
}

/**
 * Calculates total prize amount already paid out to the member in a round
 */
export function calculateMemberPrizePaid(payments = []) {
    if (!Array.isArray(payments) || payments.length === 0) return 0
    return payments
        .filter(isPrizePayment)
        .reduce((sum, p) => sum + Number(p.amount || 0), 0)
}

/**
 * Calculates preset amount for payment form
 */
export function getPaymentPresetAmount(memberHistory, payments = [], paymentType = 'net_settlement', direction = 'member_to_dealer') {
    if (paymentType === 'prize_payout') {
        const totalWinnings = Number(memberHistory?.total_winnings || 0)
        // Check how much prize was already paid
        const prizePaid = calculateMemberPrizePaid(payments)
        return Math.max(0, Math.round(totalWinnings - prizePaid))
    }

    const initial = calculateMemberInitialBalance(memberHistory)
    const current = calculateMemberCurrentBalance(initial, payments)
    return Math.abs(current)
}

/**
 * ==========================================
 * Upstream Layoff Settlement Calculations
 * ==========================================
 */

/**
 * Calculates commission earned on an upstream layoff transfer based on bet type and upstream dealer settings.
 * If upstream settings (lottery_settings) are provided, uses the exact commission rates configured for that upstream dealer.
 * Otherwise falls back to defaults:
 * 4_set is fixed Baht per set (default 25 Baht / 120 Baht set).
 * 3 digits = 30%, 2 digits = 28%, 1 digit / run = 12%, other = 25%.
 */
export function calculateTransferCommission(t, setPrice = 120, upstreamSource = null, lotteryType = 'thai') {
    // If t is an archived summary or has no bet_type with pre-computed commission_earned, preserve it
    if ((t?.is_archived_summary || !t?.bet_type || !upstreamSource) && t?.commission_earned !== undefined && t?.commission_earned !== null && Number(t.commission_earned) > 0) {
        return Number(t.commission_earned)
    }
    const amt = Number(t?.amount || 0)
    if (amt <= 0) return 0

    // Resolve upstream settings
    const pickNonEmpty = (obj) => {
        if (!obj || typeof obj !== 'object') return null
        const inner = obj.lottery_settings && typeof obj.lottery_settings === 'object' ? obj.lottery_settings : obj
        return Object.keys(inner).length > 0 ? inner : null
    }
    let connSettings = null
    const dName = (t?.upstream_dealer?.full_name || t?.target_dealer_name || t?.dealerName || '').trim()
    const targetName = (t?.target_dealer_name || '').trim()
    const dId = t?.upstream_dealer_id

    if (upstreamSource) {
        if (upstreamSource.lottery_settings && Object.keys(upstreamSource.lottery_settings).length > 0) {
            connSettings = upstreamSource.lottery_settings
        } else if (upstreamSource.thai || upstreamSource.lao || upstreamSource.hanoi || upstreamSource.stock) {
            connSettings = upstreamSource
        } else if (Array.isArray(upstreamSource)) {
            const found = (t?.is_linked && dId
                ? upstreamSource.find(d => d.upstream_dealer_id === dId || d.id === dId)
                : null) || upstreamSource.find(d =>
                    (d.upstream_name && (d.upstream_name.trim() === dName || (targetName && d.upstream_name.trim() === targetName))) ||
                    (dId && d.upstream_dealer_id === dId) ||
                    (d.id === dId)
                )
            connSettings = pickNonEmpty(found?.lottery_settings)
        } else if (typeof upstreamSource === 'object') {
            if (t?.is_linked && dId) {
                connSettings = pickNonEmpty(upstreamSource[dId]) ||
                               (dName && pickNonEmpty(upstreamSource[dName])) ||
                               (targetName && pickNonEmpty(upstreamSource[targetName])) ||
                               null
            } else {
                connSettings = (dName && pickNonEmpty(upstreamSource[dName])) ||
                               (targetName && pickNonEmpty(upstreamSource[targetName])) ||
                               (dId && pickNonEmpty(upstreamSource[dId])) ||
                               null
            }
        }
    }
    if (!connSettings && t?.upstream_settings) {
        connSettings = pickNonEmpty(t.upstream_settings)
    }
    if (!connSettings && t?.lottery_settings) {
        connSettings = pickNonEmpty(t.lottery_settings)
    }

    // Resolve lotteryKey (thai | lao | hanoi | stock)
    const rawType = String(lotteryType || t?.lottery_type || 'thai').toLowerCase()
    let lKey = 'thai'
    if (rawType.includes('lao')) lKey = 'lao'
    else if (rawType.includes('hanoi')) lKey = 'hanoi'
    else if (rawType.includes('stock')) lKey = 'stock'
    else lKey = 'thai'

    // Map bet_type to settings key (matching UpstreamDealerSettingsInline.jsx)
    const POSITION_MAP = {
        'front_top_1': 'pak_top', 'middle_top_1': 'pak_top', 'back_top_1': 'pak_top',
        'front_bottom_1': 'pak_bottom', 'back_bottom_1': 'pak_bottom',
        '2_spread': '2_center', '2_tang': '2_center',
        '2_teng': '2_run', '2_have': '2_run',
        '2_back': '2_top', '2_front_single': '2_front',
        '1_top': 'run_top', '1_bottom': 'run_bottom'
    }
    let settingsKey = POSITION_MAP[t?.bet_type] || t?.bet_type
    if (lKey === 'lao' || lKey === 'hanoi') {
        const LAO_MAP = { '3_top': '3_straight', '3_tod': '3_tod_single' }
        settingsKey = LAO_MAP[settingsKey] || settingsKey
    }

    const betSettings = connSettings?.[lKey]?.[settingsKey]

    if (t?.bet_type === '4_set') {
        const setPriceToUse = Number(betSettings?.setPrice || setPrice || 120)
        const numSets = Math.max(1, Math.floor(amt / setPriceToUse))
        const commPerSet = betSettings?.commission !== undefined && betSettings?.commission !== null
            ? Number(betSettings.commission)
            : 25
        return numSets * commPerSet
    }

    if (betSettings?.commission !== undefined && betSettings?.commission !== null && !isNaN(Number(betSettings.commission))) {
        const rate = Number(betSettings.commission) / 100
        return amt * rate
    }

    // Fallback if no custom settings configured — must match RoundAccordionItem.getFallbackCommission & line-bot
    if (!t?.bet_type && (lKey === 'lao' || lKey === 'hanoi')) {
        return Math.round(amt * (25 / 120))
    }
    const normalizedBt = normalizeBetType(t?.bet_type)
    if (lKey === 'lao' || lKey === 'hanoi') {
        const LAO_DEFAULTS = {
            'run_top': 10, 'run_bottom': 10,
            'pak_top': 20, 'pak_bottom': 20,
            '2_top': 20, '2_bottom': 20, '2_front': 20, '2_center': 20, '2_spread': 20, '2_run': 20,
            '3_top': 20, '3_tod': 20, '3_bottom': 20,
            '4_top': 25, '4_set': 25, '4_float': 20,
            '5_float': 20
        }
        const rate = LAO_DEFAULTS[normalizedBt] !== undefined
            ? LAO_DEFAULTS[normalizedBt]
            : (LAO_DEFAULTS[t?.bet_type] !== undefined ? LAO_DEFAULTS[t?.bet_type] : 20)
        return amt * (rate / 100)
    }
    const thaiRate = DEFAULT_COMMISSIONS[normalizedBt] !== undefined
        ? DEFAULT_COMMISSIONS[normalizedBt]
        : (DEFAULT_COMMISSIONS[t?.bet_type] !== undefined ? DEFAULT_COMMISSIONS[t?.bet_type] : 15)
    return amt * (thaiRate / 100)
}

/**
 * Calculates winning prize for an upstream transfer ticket against winning numbers.
 * Matches RoundAccordionItem and database calculate_round_transfers_summary logic.
 */
export function calculateTransferWinning(t, winningNumbers, lotteryType = 'thai', setPrice = 120, setPrizes = null, upstreamSettings = null) {
    if (!t || !winningNumbers) return 0
    const wn = winningNumbers
    const lt = lotteryType || t.lottery_type || 'thai'
    const w4set = wn['4_set'] || ''
    const w3top = wn['3_top'] || (lt !== 'thai' && w4set.length >= 3 ? w4set.slice(1) : '') || ''
    const w2top = wn['2_top'] || (lt !== 'thai' && w4set.length >= 2 ? w4set.slice(2) : '') || ''
    const w2bottom = wn['2_bottom'] || (lt === 'lao' && w4set.length >= 2 ? w4set.slice(0, 2) : '') || ''
    const w3topSorted = w3top ? w3top.split('').sort().join('') : ''

    const floatCheck = (src, target) => {
        let temp = target
        for (const ch of src) {
            const idx = temp.indexOf(ch)
            if (idx === -1) return false
            temp = temp.slice(0, idx) + temp.slice(idx + 1)
        }
        return true
    }

    const num = String(t.numbers || '').trim()
    const bt = t.bet_type
    let isWinner = false
    let prize = 0

    // Resolve payout rate: check upstreamSettings, then fallback to DEFAULT_PAYOUTS
    let payoutRate = DEFAULT_PAYOUTS[bt] || 1
    if (upstreamSettings) {
        let connSettings = null
        const dName = (t?.upstream_dealer?.full_name || t?.target_dealer_name || t?.dealerName || '').trim()
        const dId = t?.upstream_dealer_id
        if (upstreamSettings.lottery_settings) {
            connSettings = upstreamSettings.lottery_settings
        } else if (upstreamSettings.thai || upstreamSettings.lao || upstreamSettings.hanoi || upstreamSettings.stock) {
            connSettings = upstreamSettings
        } else if (Array.isArray(upstreamSettings)) {
            const found = upstreamSettings.find(d =>
                (d.upstream_name && d.upstream_name.trim() === dName) ||
                (dId && d.upstream_dealer_id === dId) ||
                (d.id === dId)
            )
            connSettings = found?.lottery_settings || null
        } else if (typeof upstreamSettings === 'object') {
            connSettings = (dName && (upstreamSettings[dName]?.lottery_settings || upstreamSettings[dName])) ||
                           (dId && (upstreamSettings[dId]?.lottery_settings || upstreamSettings[dId])) ||
                           null
        }
        if (connSettings) {
            const lKey = getLotteryTypeKey(lt)
            const s = connSettings[lKey] || connSettings[lt] || connSettings
            const POSITION_MAP = {
                'front_top_1': 'pak_top', 'middle_top_1': 'pak_top', 'back_top_1': 'pak_top',
                'front_bottom_1': 'pak_bottom', 'back_bottom_1': 'pak_bottom'
            }
            let settingsKey = POSITION_MAP[bt] || bt
            if (lKey === 'lao' || lKey === 'hanoi') {
                const LAO_MAP = { '3_top': '3_straight', '3_tod': '3_tod_single' }
                settingsKey = LAO_MAP[settingsKey] || settingsKey
            }
            const betSetting = s?.[settingsKey] || s?.[bt]
            if (betSetting && betSetting.payout !== undefined && betSetting.payout !== null && !isNaN(Number(betSetting.payout))) {
                payoutRate = Number(betSetting.payout)
            }
            if (betSetting?.prizes) {
                setPrizes = betSetting.prizes
            }
        }
    }

    if (bt === 'run_top' && w3top && num.length === 1) {
        isWinner = w3top.includes(num)
    } else if (bt === 'run_bottom' && w2bottom && num.length === 1) {
        isWinner = w2bottom.includes(num)
    } else if (bt === 'front_top_1' && w3top && w3top.length === 3 && num.length === 1) {
        isWinner = num === w3top[0]
    } else if (bt === 'middle_top_1' && w3top && w3top.length === 3 && num.length === 1) {
        isWinner = num === w3top[1]
    } else if (bt === 'back_top_1' && w3top && w3top.length === 3 && num.length === 1) {
        isWinner = num === w3top[2]
    } else if (bt === 'front_bottom_1' && w2bottom && w2bottom.length === 2 && num.length === 1) {
        isWinner = num === w2bottom[0]
    } else if (bt === 'back_bottom_1' && w2bottom && w2bottom.length === 2 && num.length === 1) {
        isWinner = num === w2bottom[1]
    } else if (bt === 'pak_top' && w3top && w3top.length === 3 && num.length === 1) {
        isWinner = w3top.includes(num)
    } else if (bt === 'pak_bottom' && w2bottom && w2bottom.length === 2 && num.length === 1) {
        isWinner = w2bottom.includes(num)
    } else if (bt === '2_bottom' && w2bottom && num.length === 2) {
        isWinner = num === w2bottom
    } else if (bt === '2_top' && w2top && num.length === 2) {
        isWinner = num === w2top
    } else if (bt === '2_front' && w3top && w3top.length === 3 && num.length === 2) {
        isWinner = num === w3top.slice(0, 2)
    } else if ((bt === '2_center' || bt === '2_spread') && w3top && w3top.length === 3 && num.length === 2) {
        isWinner = num === (w3top[0] + w3top[2])
    } else if (bt === '2_run' && w3top && num.length === 2) {
        isWinner = w3top.includes(num[0]) && w3top.includes(num[1])
    } else if ((bt === '3_top' || bt === '3_straight') && w3top && num.length === 3) {
        isWinner = num === w3top
    } else if ((bt === '3_tod' || bt === '3_tod_single') && w3top && num.length === 3) {
        isWinner = num.split('').sort().join('') === w3topSorted
    } else if (bt === '4_float' && w3top && w3top.length === 3 && num.length === 4) {
        isWinner = floatCheck(w3top, num)
    } else if (bt === '5_float' && w3top && w3top.length === 3 && num.length === 5) {
        isWinner = floatCheck(w3top, num)
    } else if (bt === '4_set' && w4set && num.length === 4) {
        const { totalPrize } = calculate4SetPrizes(num, w4set, setPrizes || undefined)
        if (totalPrize > 0) {
            isWinner = true
            prize = totalPrize
        }
    }

    if (isWinner) {
        if (bt === '4_set') {
            const numSets = Math.max(1, Math.floor((t.amount || 0) / (setPrice || 120)))
            return Math.round(prize * numSets)
        } else {
            return Math.round((t.amount || 0) * payoutRate)
        }
    }

    return 0
}

/**
 * Calculates initial balance for an upstream dealer layoff:
 * Net Layoff = (amount - commission_earned)
 * Initial Balance = Net Layoff - winnings
 * Positive = Dealer owes Upstream (เราค้างเจ้ามือ)
 * Negative = Upstream owes Dealer (เจ้ามือค้างเรา)
 */
export function calculateUpstreamInitialBalance(transfer) {
    const amount = Number(transfer?.amount || 0)
    const comm = Number(transfer?.commission_earned || 0)
    const netLayoff = Math.round(amount - comm)
    const winnings = Number(transfer?.winnings || 0)
    return Math.round(netLayoff - winnings)
}

/**
 * Calculates current balance based on initial balance and payment transactions:
 * Current = Initial - paid_by_dealer + paid_by_upstream
 */
export function calculateUpstreamCurrentBalance(initialBalance, payments = []) {
    const paidByDealer = payments
        .filter(p => p.direction === 'dealer_to_upstream')
        .reduce((sum, p) => sum + Number(p.amount || 0), 0)
    
    const paidByUpstream = payments
        .filter(p => p.direction === 'upstream_to_dealer')
        .reduce((sum, p) => sum + Number(p.amount || 0), 0)
    
    return Math.round(initialBalance - paidByDealer + paidByUpstream)
}

/**
 * Returns settlement status, formatted text, and UI badges for upstream dealer
 */
export function getUpstreamSettlementStatus(currentBalance) {
    if (Math.abs(currentBalance) <= 0.01) {
        return {
            isSettled: true,
            formattedText: '฿0',
            color: 'var(--color-success, #10b981)',
            badgeBg: 'rgba(16, 185, 129, 0.15)',
            badgeBorder: 'rgba(16, 185, 129, 0.3)',
            partyWhoOwes: 'none'
        }
    }

    if (currentBalance > 0) {
        // Dealer owes Upstream (เราค้างเจ้ามือ)
        return {
            isSettled: false,
            formattedText: `-฿${Math.round(currentBalance).toLocaleString()}`,
            color: '#ef4444',
            badgeBg: 'rgba(239, 68, 68, 0.15)',
            badgeBorder: 'rgba(239, 68, 68, 0.3)',
            partyWhoOwes: 'dealer'
        }
    }

    // Upstream owes Dealer (เจ้ามือค้างเรา)
    return {
        isSettled: false,
        formattedText: `+฿${Math.abs(Math.round(currentBalance)).toLocaleString()}`,
        color: 'var(--color-success, #10b981)',
        badgeBg: 'rgba(16, 185, 129, 0.15)',
        badgeBorder: 'rgba(16, 185, 129, 0.3)',
        partyWhoOwes: 'upstream'
    }
}

/**
 * Checks if a payment record is specifically a prize collection from upstream dealer
 */
export function isUpstreamPrizePayment(p) {
    if (!p) return false
    if (p.payment_type === 'prize_collection') return true
    if (p.payment_type === 'net_settlement') return false
    if (p.notes && (p.notes.includes('รางวัล') || p.notes.includes('prize') || p.notes.includes('ถูกรางวัล') || p.notes.includes('คืนรางวัล'))) return true
    if (p.direction === 'upstream_to_dealer') return true
    return false
}

/**
 * Calculates total prize amount already collected/received from upstream dealer in a round
 */
export function calculateUpstreamPrizeCollected(payments = []) {
    if (!Array.isArray(payments) || payments.length === 0) return 0
    return payments
        .filter(isUpstreamPrizePayment)
        .reduce((sum, p) => sum + Number(p.amount || 0), 0)
}

/**
 * Calculates preset amount for upstream payment form
 */
export function getUpstreamPaymentPresetAmount(transfer, payments = [], paymentType = 'net_settlement') {
    if (paymentType === 'prize_collection') {
        const totalWinnings = Number(transfer?.winnings || 0)
        const prizeCollected = calculateUpstreamPrizeCollected(payments)
        return Math.max(0, Math.round(totalWinnings - prizeCollected))
    }

    const initial = calculateUpstreamInitialBalance(transfer)
    const current = calculateUpstreamCurrentBalance(initial, payments)
    return Math.abs(current)
}

/**
 * Determines whether an upstream payment matches a given transfer.
 * Handles fallback cases when a transfer is synthesized from round_history (e.g. 'เจ้ามือ (สรุปในประวัติ)'),
 * when payments use generic names (e.g. 'เจ้ามือรับตีออก', 'เจ้ามือ'),
 * or when there is only a single transfer in the round.
 *
 * @param {Object} payment - Payment record from upstream_round_payments
 * @param {string} upstreamName - Name of the dealer/transfer (e.g. t.dealerName)
 * @param {number} [effectiveTransfersCount=1] - Total number of transfers for this round
 * @returns {boolean}
 */
export function isUpstreamPaymentMatch(payment, upstreamName = '', effectiveTransfersCount = 1) {
    if (!payment) return false
    const pName = (payment.upstream_dealer_name || '').trim()
    const uName = (upstreamName || '').trim()

    // 1. Exact match (case-insensitive)
    if (pName && uName && pName.toLowerCase() === uName.toLowerCase()) {
        return true
    }

    // 2. If there is only 1 effective transfer in the round, or this is the fallback summary transfer,
    // all upstream payments for this round belong to this transfer
    if (effectiveTransfersCount === 1 || uName === 'เจ้ามือ (สรุปในประวัติ)' || pName === 'เจ้ามือ (สรุปในประวัติ)') {
        return true
    }

    // 3. Fallback name matches when no specific name or generic name is provided
    if (!pName && (uName === 'เจ้ามือรับตีออก' || uName === 'เจ้ามือ')) {
        return true
    }

    return false
}

/**
 * Filters upstream payments for a given transfer using unified matching logic.
 *
 * @param {Array<Object>} payments - Array of upstream payments
 * @param {string} upstreamName - Name of the dealer/transfer
 * @param {number} [effectiveTransfersCount=1] - Total number of transfers for this round
 * @returns {Array<Object>}
 */
export function filterUpstreamPaymentsForTransfer(payments = [], upstreamName = '', effectiveTransfersCount = 1) {
    if (!Array.isArray(payments) || payments.length === 0) return []
    return payments.filter(p => isUpstreamPaymentMatch(p, upstreamName, effectiveTransfersCount))
}

/**
 * Calculates comprehensive settlement and outstanding balances for an entire lottery round.
 * Sums up:
 * - Members who owe dealer (memberOwesDealer)
 * - Dealer owes members (dealerOwesMember)
 * - Dealer owes upstream layoff dealers (dealerOwesUpstream)
 * - Upstream layoff dealers owe dealer (upstreamOwesDealer)
 * 
 * Net Outstanding from Dealer's perspective:
 * netOutstanding = (memberOwesDealer - dealerOwesMember) - (dealerOwesUpstream - upstreamOwesDealer)
 * Positive (+) => Dealer has net money to collect
 * Negative (-) => Dealer has net money to pay out
 * Zero (0) => Completely even / settled
 */
export function calculateRoundOutstandingDetails({
    history,
    userHistories = [],
    memberPayments = [],
    transfers = [],
    upstreamPayments = [],
    upstreamSettings = null
} = {}) {
    if (!history) {
        return {
            isSettled: false,
            netOutstanding: 0,
            memberOwesDealer: 0,
            dealerOwesMember: 0,
            dealerOwesUpstream: 0,
            upstreamOwesDealer: 0,
            hasActivity: false
        }
    }

    const hasActivity = (
        Number(history?.total_entries || 0) > 0 ||
        Number(history?.total_amount || 0) > 0 ||
        Number(history?.transferred_amount || 0) > 0 ||
        userHistories.length > 0 ||
        transfers.length > 0
    )

    if (!hasActivity) {
        return {
            isSettled: false,
            netOutstanding: 0,
            memberOwesDealer: 0,
            dealerOwesMember: 0,
            dealerOwesUpstream: 0,
            upstreamOwesDealer: 0,
            hasActivity: false
        }
    }

    let memberOwesDealer = 0
    let dealerOwesMember = 0

    // 1. Check member balances
    if (userHistories.length > 0) {
        for (const uh of userHistories) {
            const mPayments = memberPayments.filter(p => p.user_id === uh.user_id)
            const comm = (uh.total_commission !== undefined && uh.total_commission !== null)
                ? Number(uh.total_commission)
                : (Number(uh.total_amount || 0) > 0 ? Math.round(Number(uh.total_amount) * 0.20) : 0)
            const initBal = calculateMemberInitialBalance({ ...uh, total_commission: comm })
            const currBal = calculateMemberCurrentBalance(initBal, mPayments)
            if (currBal > 0.01) {
                memberOwesDealer += currBal
            } else if (currBal < -0.01) {
                dealerOwesMember += Math.abs(currBal)
            }
        }
    } else if (Number(history?.total_amount || 0) > 0) {
        // Fallback if individual user histories are missing
        const inAmt = Number(history.total_amount || 0)
        const inComm = Number(history.total_commission || 0) > 0 ? Number(history.total_commission) : Math.round(inAmt * 0.20)
        const inPay = Number(history.total_payout || 0)
        const initInBal = inAmt - inComm - inPay
        const paidByMembers = memberPayments
            .filter(p => p.direction === 'member_to_dealer')
            .reduce((s, p) => s + Number(p.amount || 0), 0)
        const paidToMembers = memberPayments
            .filter(p => p.direction === 'dealer_to_member')
            .reduce((s, p) => s + Number(p.amount || 0), 0)
        const currInBal = initInBal - paidByMembers + paidToMembers
        if (currInBal > 0.01) {
            memberOwesDealer += currInBal
        } else if (currInBal < -0.01) {
            dealerOwesMember += Math.abs(currInBal)
        }
    }

    // 2. Check upstream transfers
    const groupedMap = {}
    if (transfers.length > 0) {
        transfers.forEach(t => {
            const dName = t.upstream_dealer?.full_name || t.target_dealer_name || t.dealerName || "เจ้ามือ"
            if (!groupedMap[dName]) {
                groupedMap[dName] = {
                    dealerName: dName,
                    amount: 0,
                    commission_earned: 0,
                    winnings: 0
                }
            }
            groupedMap[dName].amount += Number(t.amount || 0)
            const comm = calculateTransferCommission(t, 120, upstreamSettings || t.upstream_settings, history?.lottery_type)
            groupedMap[dName].commission_earned += comm
            const transferWin = Number(t.winnings || 0) || calculateTransferWinning(t, history?.winning_numbers, history?.lottery_type, 120, null, upstreamSettings || t.upstream_settings)
            groupedMap[dName].winnings += transferWin
        })
    }

    const outAmt = Number(history?.transferred_amount || 0)
    const rawLotteryType = String(history?.lottery_type || history?.id || (transfers[0]?.lottery_type) || '').toLowerCase()
    const isThai = rawLotteryType.includes('thai')
    const hasAuthoritativeComm = Number(history?.upstream_commission || 0) > 0
    const outComm = hasAuthoritativeComm
        ? Number(history.upstream_commission)
        : Math.round(outAmt * (isThai ? 0.30 : (25 / 120)))
    const outWin = Number(history?.upstream_winnings || 0)

    // Fallback: If grouped transfers did not compute winnings but round history has upstream_winnings > 0,
    // preserve and distribute outWin so upstream settlement balance remains accurate
    const totalGroupedWin = Object.values(groupedMap).reduce((s, g) => s + (g.winnings || 0), 0)
    if (totalGroupedWin === 0 && outWin > 0) {
        const groupKeys = Object.keys(groupedMap)
        if (groupKeys.length === 1) {
            groupedMap[groupKeys[0]].winnings = outWin
        } else if (groupKeys.length > 1) {
            const totalAmt = Object.values(groupedMap).reduce((s, g) => s + (g.amount || 0), 0)
            if (totalAmt > 0) {
                let assigned = 0
                groupKeys.forEach((k, idx) => {
                    if (idx === groupKeys.length - 1) {
                        groupedMap[k].winnings = outWin - assigned
                    } else {
                        const share = Math.round(outWin * (groupedMap[k].amount / totalAmt))
                        groupedMap[k].winnings = share
                        assigned += share
                    }
                })
            }
        }
    }

    // Reconcile commission_earned from round_history if recorded, or if transfers are archived summaries / had 0 commission
    const totalGroupedComm = Object.values(groupedMap).reduce((s, g) => s + (g.commission_earned || 0), 0)
    const shouldReconcileComm = hasAuthoritativeComm || (totalGroupedComm === 0 && outComm > 0) || (transfers.length > 0 && transfers.every(t => t.is_archived_summary) && outComm > 0)

    if (shouldReconcileComm && outComm > 0) {
        const groupKeys = Object.keys(groupedMap)
        if (groupKeys.length === 1) {
            groupedMap[groupKeys[0]].commission_earned = outComm
        } else if (groupKeys.length > 1) {
            const totalAmt = Object.values(groupedMap).reduce((s, g) => s + (g.amount || 0), 0)
            const useCommWeight = totalGroupedComm > 0
            const weightDenom = useCommWeight ? totalGroupedComm : totalAmt
            if (weightDenom > 0) {
                let assigned = 0
                groupKeys.forEach((k, idx) => {
                    if (idx === groupKeys.length - 1) {
                        groupedMap[k].commission_earned = outComm - assigned
                    } else {
                        const weight = useCommWeight ? (groupedMap[k].commission_earned || 0) : (groupedMap[k].amount || 0)
                        const share = Math.round(outComm * (weight / weightDenom))
                        groupedMap[k].commission_earned = share
                        assigned += share
                    }
                })
            }
        }
    }

    const effectiveTransfers = Object.values(groupedMap).length > 0
        ? Object.values(groupedMap)
        : (outAmt > 0 ? [{
            dealerName: "เจ้ามือ (สรุปในประวัติ)",
            amount: outAmt,
            commission_earned: outComm,
            winnings: outWin
        }] : [])

    let dealerOwesUpstream = 0
    let upstreamOwesDealer = 0

    if (effectiveTransfers.length > 0) {
        for (const t of effectiveTransfers) {
            const upstreamName = t.dealerName || "เจ้ามือ"
            const upPayments = filterUpstreamPaymentsForTransfer(upstreamPayments, upstreamName, effectiveTransfers.length)
            const initBal = calculateUpstreamInitialBalance(t)
            const currBal = calculateUpstreamCurrentBalance(initBal, upPayments)
            if (currBal > 0.01) {
                dealerOwesUpstream += currBal
            } else if (currBal < -0.01) {
                upstreamOwesDealer += Math.abs(currBal)
            }
        }
    } else if (outAmt > 0) {
        const initBal = Math.round((outAmt - outComm) - outWin)
        const paidByDealer = upstreamPayments
            .filter(p => p.direction === 'dealer_to_upstream')
            .reduce((s, p) => s + Number(p.amount || 0), 0)
        const paidByUpstream = upstreamPayments
            .filter(p => p.direction === 'upstream_to_dealer')
            .reduce((s, p) => s + Number(p.amount || 0), 0)
        const currBal = initBal - paidByDealer + paidByUpstream
        if (currBal > 0.01) {
            dealerOwesUpstream += currBal
        } else if (currBal < -0.01) {
            upstreamOwesDealer += Math.abs(currBal)
        }
    }

    const isSettled = (
        memberOwesDealer <= 0.01 &&
        dealerOwesMember <= 0.01 &&
        dealerOwesUpstream <= 0.01 &&
        upstreamOwesDealer <= 0.01
    )

    const netOutstanding = (memberOwesDealer - dealerOwesMember) - (dealerOwesUpstream - upstreamOwesDealer)

    return {
        isSettled,
        netOutstanding: Math.round(netOutstanding),
        memberOwesDealer: Math.round(memberOwesDealer),
        dealerOwesMember: Math.round(dealerOwesMember),
        dealerOwesUpstream: Math.round(dealerOwesUpstream),
        upstreamOwesDealer: Math.round(upstreamOwesDealer),
        hasActivity
    }
}

/**
 * Determines whether an entire lottery round is fully settled (no outstanding balances).
 */
export function isRoundFullySettled(params = {}) {
    return calculateRoundOutstandingDetails(params).isSettled
}

/**
 * Synthesizes round history cards from user_round_history for any rounds
 * that exist in user_round_history but are missing from round_history / activeClosedRounds.
 * Ensures historical rounds with member activity are visible and settleable in the UI.
 *
 * @param {Array<Object>} userHistories - Rows from user_round_history
 * @param {Set<string>|Array<string>} existingRoundIds - Set or array of known round IDs
 * @param {string} dealerId - Dealer's user ID
 * @param {Object} [lotteryTypesMap={}] - Optional mapping for lottery type names
 * @returns {Array<Object>} Array of synthesized round_history items
 */
export function synthesizeMissingRoundHistory(userHistories = [], existingRoundIds = new Set(), dealerId = '', lotteryTypesMap = {}) {
    if (!Array.isArray(userHistories) || userHistories.length === 0) return []

    const existingSet = existingRoundIds instanceof Set
        ? existingRoundIds
        : new Set((existingRoundIds || []).map(String))
    const orphanGroups = {}

    userHistories.forEach(uh => {
        const roundId = uh.round_id
        if (!roundId || existingSet.has(String(roundId))) return

        if (!orphanGroups[roundId]) {
            orphanGroups[roundId] = {
                id: roundId,
                round_id: roundId,
                dealer_id: dealerId || uh.dealer_id,
                lottery_type: uh.lottery_type || 'thai',
                lottery_name: uh.lottery_name || lotteryTypesMap[uh.lottery_type] || uh.lottery_type,
                round_date: uh.round_date,
                open_time: uh.open_time || null,
                close_time: uh.close_time || (uh.round_date ? `${uh.round_date}T16:00:00+07:00` : null),
                winning_numbers: uh.winning_numbers || null,
                total_entries: 0,
                total_amount: 0,
                total_commission: 0,
                total_payout: 0,
                transferred_amount: 0,
                upstream_commission: 0,
                upstream_winnings: 0,
                is_archived: true,
                is_synthesized: true
            }
        }

        orphanGroups[roundId].total_entries += Number(uh.total_entries || 0)
        orphanGroups[roundId].total_amount += Number(uh.total_amount || 0)
        orphanGroups[roundId].total_commission += Number(uh.total_commission || 0)
        orphanGroups[roundId].total_payout += Number(uh.total_winnings || 0)

        if (!orphanGroups[roundId].close_time && uh.close_time) {
            orphanGroups[roundId].close_time = uh.close_time
        }
        if (!orphanGroups[roundId].round_date && uh.round_date) {
            orphanGroups[roundId].round_date = uh.round_date
        }
        if (!orphanGroups[roundId].winning_numbers && uh.winning_numbers) {
            orphanGroups[roundId].winning_numbers = uh.winning_numbers
        }
    })

    return Object.values(orphanGroups).map(item => ({
        ...item,
        profit: item.total_amount - item.total_commission - item.total_payout
    }))
}

/**
 * Calculates member financial summary (total amount, commission, winnings, profit/loss)
 * for a round's submissions, respecting user custom settings or default rates.
 *
 * @param {Object} round - Round object (lottery_type, set_prices, etc.)
 * @param {Array<Object>} submissions - Member submissions for this round
 * @param {Object} [userSettings] - Optional member settings containing custom lottery_settings
 * @returns {Object} { totalEntries, totalAmount, totalCommission, totalWinnings, profitLoss, winCount }
 */
export function calculateUserRoundSummary(round, submissions = [], userSettings = null) {
    if (!Array.isArray(submissions) || submissions.length === 0) {
        return {
            totalEntries: 0,
            totalAmount: 0,
            totalCommission: 0,
            totalWinnings: 0,
            profitLoss: 0,
            winCount: 0
        }
    }

    const lotteryType = round?.lottery_type || 'thai'
    const lotteryKey = getLotteryTypeKey(lotteryType)

    const POSITION_MAP = {
        'front_top_1': 'pak_top', 'middle_top_1': 'pak_top', 'back_top_1': 'pak_top',
        'front_bottom_1': 'pak_bottom', 'back_bottom_1': 'pak_bottom'
    }

    const resolveSettingsKey = (betType) => {
        const normalized = typeof normalizeBetType === 'function' ? normalizeBetType(betType) : betType
        let key = POSITION_MAP[normalized] || normalized
        if (lotteryKey === 'lao' || lotteryKey === 'hanoi') {
            const LAO_MAP = { '3_top': '3_straight', '3_tod': '3_tod_single' }
            key = LAO_MAP[key] || key
        }
        return key
    }

    const calcCommission = (s) => {
        const normalized = typeof normalizeBetType === 'function' ? normalizeBetType(s.bet_type) : s.bet_type
        const settingsKey = resolveSettingsKey(s.bet_type)
        const settings = userSettings?.lottery_settings?.[lotteryKey]?.[settingsKey]

        if (s.bet_type === '4_set' || s.bet_type === '4_top') {
            if (settings?.isSet && settings?.commission !== undefined) {
                const setPrice = settings.setPrice || round?.set_prices?.['4_top'] || 120
                return Math.floor((s.amount || 0) / setPrice) * settings.commission
            }
            const defaultSetPrice = round?.set_prices?.['4_top'] || 120
            return Math.floor((s.amount || 0) / defaultSetPrice) * 25
        }

        if (s.commission_amount != null && !isNaN(Number(s.commission_amount)) && Number(s.commission_amount) > 0) {
            return Number(s.commission_amount)
        }

        if (settings?.commission !== undefined) {
            return settings.isFixed ? settings.commission : (s.amount || 0) * (settings.commission / 100)
        }

        let defaultRate = DEFAULT_COMMISSIONS?.[normalized] || DEFAULT_COMMISSIONS?.[s.bet_type] || 15
        if (lotteryKey === 'lao' || lotteryKey === 'hanoi') {
            const LAO_DEFAULTS = {
                'run_top': 10, 'run_bottom': 10,
                'pak_top': 20, 'pak_bottom': 20,
                '2_top': 20, '2_bottom': 20, '2_front': 20, '2_center': 20, '2_spread': 20, '2_run': 20,
                '3_top': 20, '3_tod': 20, '3_bottom': 20,
                '4_float': 20, '5_float': 20
            }
            defaultRate = LAO_DEFAULTS[normalized] !== undefined ? LAO_DEFAULTS[normalized] : (LAO_DEFAULTS[s.bet_type] !== undefined ? LAO_DEFAULTS[s.bet_type] : 20)
        }
        return (s.amount || 0) * (defaultRate / 100)
    }

    const calcPrize = (s) => {
        if (!s.is_winner) return 0

        if (s.bet_type === '4_set') {
            const setPrice = round?.set_prices?.['4_top'] || 120
            const numSets = Math.max(1, Math.floor((s.amount || 0) / setPrice))
            return (s.prize_amount || 0) * numSets
        }

        if (s.prize_amount !== undefined && s.prize_amount !== null && Number(s.prize_amount) > 0) {
            return Number(s.prize_amount)
        }

        const normalized = typeof normalizeBetType === 'function' ? normalizeBetType(s.bet_type) : s.bet_type
        const settingsKey = resolveSettingsKey(s.bet_type)
        const settings = userSettings?.lottery_settings?.[lotteryKey]?.[settingsKey]

        if (settings && settings.payout !== undefined) {
            return (s.amount || 0) * settings.payout
        }

        let defaultRate = DEFAULT_PAYOUTS?.[normalized] || DEFAULT_PAYOUTS?.[s.bet_type] || 1
        if (lotteryKey === 'lao' || lotteryKey === 'hanoi') {
            if (['2_top', '2_front', '2_center', '2_spread', '2_bottom'].includes(normalized)) {
                defaultRate = 70
            }
        }
        return (s.amount || 0) * defaultRate
    }

    let totalAmount = 0
    let totalCommission = 0
    let totalWinnings = 0
    let winCount = 0

    submissions.forEach(s => {
        totalAmount += Number(s.amount || 0)
        totalCommission += calcCommission(s)
        const prize = calcPrize(s)
        totalWinnings += prize
        if (s.is_winner) winCount += 1
    })

    const profitLoss = totalWinnings + totalCommission - totalAmount

    return {
        totalEntries: submissions.length,
        totalAmount,
        totalCommission,
        totalWinnings,
        profitLoss,
        winCount
    }
}


