import { getTransactionLotteryType } from './creditTransactionDisplay'

const round2 = (val) => Math.round((Number(val) + Number.EPSILON) * 100) / 100

const LOTTERY_TYPE_ORDER = ['thai', 'lao', 'hanoi', 'stock', 'yeekee', 'other', 'unknown']

export const LOTTERY_TYPE_META = {
    thai: { shortLabel: 'ไทย', fullLabel: 'หวยไทย' },
    lao: { shortLabel: 'ลาว', fullLabel: 'หวยลาว' },
    hanoi: { shortLabel: 'ฮานอย', fullLabel: 'หวยฮานอย' },
    stock: { shortLabel: 'หุ้น', fullLabel: 'หวยหุ้น' },
    yeekee: { shortLabel: 'ยี่กี่', fullLabel: 'จับยี่กี่' },
    other: { shortLabel: 'อื่นๆ', fullLabel: 'หวยอื่นๆ' },
    unknown: { shortLabel: 'ไม่ระบุ', fullLabel: 'ไม่ระบุประเภท' }
}

const MS_30_DAYS = 30 * 24 * 60 * 60 * 1000

function isWithinPeriod(createdAt, period, now) {
    if (period === 'all') return true
    if (!createdAt) return false
    const dt = new Date(createdAt)
    if (Number.isNaN(dt.getTime())) return false

    if (period === 'this_month') {
        return dt.getMonth() === now.getMonth() && dt.getFullYear() === now.getFullYear()
    }
    if (period === '30d') {
        return dt.getTime() >= now.getTime() - MS_30_DAYS
    }
    return true
}

/**
 * Aggregate net platform revenue (deduction - refund) per dealer and per lottery type.
 *
 * @param {Array} creditTransactions - Enriched credit_transactions list from SuperAdmin
 * @param {Object} options
 * @param {'all'|'this_month'|'30d'} [options.period='all']
 * @param {Date} [options.now=new Date()]
 * @returns {{ byDealer: Map<string, Object>, grandTotalRevenue: number }}
 */
export function buildDealerRevenueMap(creditTransactions = [], { period = 'all', now = new Date() } = {}) {
    const byDealer = new Map()
    if (!Array.isArray(creditTransactions) || creditTransactions.length === 0) {
        return { byDealer, grandTotalRevenue: 0 }
    }

    // Build round_id -> lottery_type lookup across all transactions so refunds
    // referencing the same round inherit the round's lottery_type even if metadata is sparse.
    const roundTypeLookup = new Map()
    for (const tx of creditTransactions) {
        if (tx?.reference_type === 'round' && tx?.reference_id) {
            const lt = getTransactionLotteryType(tx)
            if (lt && !roundTypeLookup.has(tx.reference_id)) {
                roundTypeLookup.set(tx.reference_id, lt)
            }
        }
    }

    const accumulators = new Map()

    for (const tx of creditTransactions) {
        if (!tx) continue
        if (tx.transaction_type !== 'deduction' && tx.transaction_type !== 'refund') continue
        if (!isWithinPeriod(tx.created_at, period, now)) continue

        const dealerId = tx.dealer_id || tx.dealer?.id
        if (!dealerId) continue

        const absAmt = Math.abs(Number(tx.amount || 0))
        if (!Number.isFinite(absAmt) || absAmt === 0) continue

        const signed = tx.transaction_type === 'deduction' ? absAmt : -absAmt

        const resolvedType =
            getTransactionLotteryType(tx) ||
            (tx.reference_type === 'round' && tx.reference_id ? roundTypeLookup.get(tx.reference_id) : null) ||
            'unknown'

        if (!accumulators.has(dealerId)) {
            accumulators.set(dealerId, {
                totalRevenue: 0,
                roundIds: new Set(),
                typeMap: new Map()
            })
        }

        const acc = accumulators.get(dealerId)
        acc.totalRevenue += signed
        if (tx.reference_type === 'round' && tx.reference_id && tx.transaction_type === 'deduction') {
            acc.roundIds.add(tx.reference_id)
        }

        if (!acc.typeMap.has(resolvedType)) {
            acc.typeMap.set(resolvedType, {
                type: resolvedType,
                revenue: 0,
                roundIds: new Set()
            })
        }
        const typeAcc = acc.typeMap.get(resolvedType)
        typeAcc.revenue += signed
        if (tx.reference_type === 'round' && tx.reference_id && tx.transaction_type === 'deduction') {
            typeAcc.roundIds.add(tx.reference_id)
        }
    }

    let grandTotalRevenue = 0
    for (const acc of accumulators.values()) {
        const net = round2(acc.totalRevenue)
        if (net > 0) {
            grandTotalRevenue += net
        }
    }
    grandTotalRevenue = round2(grandTotalRevenue)

    for (const [dealerId, acc] of accumulators.entries()) {
        const totalRevenue = round2(acc.totalRevenue)
        const positiveBreakdownTotal = [...acc.typeMap.values()].reduce(
            (sum, t) => sum + (t.revenue > 0 ? t.revenue : 0),
            0
        )

        const byType = [...acc.typeMap.values()]
            .map(t => {
                const rev = round2(t.revenue)
                const meta = LOTTERY_TYPE_META[t.type] || { shortLabel: t.type, fullLabel: t.type }
                const sharePct =
                    positiveBreakdownTotal > 0 && rev > 0
                        ? Math.round((rev / positiveBreakdownTotal) * 1000) / 10
                        : 0
                return {
                    type: t.type,
                    shortLabel: meta.shortLabel,
                    fullLabel: meta.fullLabel,
                    revenue: rev,
                    roundCount: t.roundIds.size,
                    sharePct
                }
            })
            .filter(t => t.revenue > 0)
            .sort((a, b) => {
                if (b.revenue !== a.revenue) return b.revenue - a.revenue
                const idxA = LOTTERY_TYPE_ORDER.indexOf(a.type)
                const idxB = LOTTERY_TYPE_ORDER.indexOf(b.type)
                const rankA = idxA === -1 ? 999 : idxA
                const rankB = idxB === -1 ? 999 : idxB
                return rankA - rankB
            })

        const systemSharePct =
            grandTotalRevenue > 0 && totalRevenue > 0
                ? Math.round((totalRevenue / grandTotalRevenue) * 1000) / 10
                : 0

        byDealer.set(dealerId, {
            totalRevenue,
            roundCount: acc.roundIds.size,
            systemSharePct,
            byType
        })
    }

    return { byDealer, grandTotalRevenue }
}

/**
 * Sort dealers list according to the selected sort mode.
 */
export function sortDealers(
    dealers = [],
    { sortBy = 'revenue_desc', revenueByDealer = new Map(), creditByDealerId = new Map() } = {}
) {
    const getRev = (d) => revenueByDealer.get(d.id)?.totalRevenue ?? 0
    const getAvailCredit = (d) => {
        const c = creditByDealerId.get(d.id)
        return (c?.balance || 0) - (c?.pending_deduction || 0)
    }
    const compareName = (a, b) =>
        (a.full_name || '').localeCompare(b.full_name || '', 'th')

    return [...dealers].sort((a, b) => {
        if (sortBy === 'revenue_desc') {
            const diff = getRev(b) - getRev(a)
            if (diff !== 0) return diff
            const creditDiff = getAvailCredit(b) - getAvailCredit(a)
            if (creditDiff !== 0) return creditDiff
            return compareName(a, b)
        }
        if (sortBy === 'revenue_asc') {
            const diff = getRev(a) - getRev(b)
            if (diff !== 0) return diff
            return compareName(a, b)
        }
        if (sortBy === 'credit_desc') {
            const diff = getAvailCredit(b) - getAvailCredit(a)
            if (diff !== 0) return diff
            const revDiff = getRev(b) - getRev(a)
            if (revDiff !== 0) return revDiff
            return compareName(a, b)
        }
        if (sortBy === 'name_asc') {
            return compareName(a, b)
        }
        return 0
    })
}

/**
 * Format Baht amounts compactly for lottery-type chips (e.g. ฿85.2k, ฿1.2M, ฿1,250).
 */
export function formatCompactBaht(amount) {
    const val = Number(amount || 0)
    const sign = val < 0 ? '-' : ''
    const abs = Math.abs(val)

    if (abs >= 1_000_000) {
        const m = Math.round((abs / 1_000_000) * 100) / 100
        return `${sign}฿${m}M`
    }
    if (abs >= 10_000) {
        const k = Math.round((abs / 1_000) * 10) / 10
        return `${sign}฿${k}k`
    }
    if (abs >= 100) {
        return `${sign}฿${Math.round(abs).toLocaleString('th-TH')}`
    }
    return `${sign}฿${abs.toLocaleString('th-TH', { maximumFractionDigits: 2 })}`
}
