const round2 = (val) => Math.round((Number(val) + Number.EPSILON) * 100) / 100

/**
 * Check if a credit transaction is a post-result adjustment (edit/recalculation)
 * rather than an initial fee charge.
 */
function isAdjustmentTx(tx) {
    const meta = tx?.metadata || {}
    return (
        meta.adjusted_from !== undefined ||
        meta.alreadyCharged !== undefined ||
        meta.type === 'profit_percentage_edit_adjustment' ||
        meta.type === 'additional_deduction'
    )
}

/**
 * Group credit_transactions so entries belonging to the same round
 * (`reference_type === 'round' && reference_id`) merge into one summary row.
 * Non-round entries (topup, debt_recovery, manual) remain separate rows.
 */
export function groupCreditTransactions(transactions = []) {
    if (!Array.isArray(transactions) || transactions.length === 0) return []

    const groupedMap = new Map()
    const items = []

    // Walk chronologically oldest -> newest so order inside each round is deterministic
    const indexed = transactions.map((tx, idx) => ({ tx, idx }))
    indexed.sort((a, b) => {
        const diff = new Date(a.tx.created_at).getTime() - new Date(b.tx.created_at).getTime()
        if (diff !== 0) return diff
        return b.idx - a.idx
    })

    for (const { tx } of indexed) {
        const isRoundTx = tx.reference_type === 'round' && Boolean(tx.reference_id)
        if (!isRoundTx) {
            items.push({
                id: tx.id,
                isRoundGroup: false,
                txIds: [tx.id],
                transactions: [tx],
                transaction_type: tx.transaction_type,
                dealer: tx.dealer || null,
                performer: tx.performer || null,
                round: tx.round || null,
                created_at: tx.created_at,
                balance_after: tx.balance_after,
                amount: Number(tx.amount || 0),
                description: tx.description || '-',
                metadata: tx.metadata || null,
                initialFee: Math.abs(Number(tx.amount || 0)),
                netFee: Math.abs(Number(tx.amount || 0)),
                feeDiff: 0,
                isFeeAdjusted: false,
                initialProfit: tx.metadata?.profit ?? null,
                editedProfit: null
            })
            continue
        }

        const key = `round:${tx.reference_id}`
        if (!groupedMap.has(key)) {
            groupedMap.set(key, [])
        }
        groupedMap.get(key).push(tx)
    }

    for (const [key, roundTxs] of groupedMap.entries()) {
        const firstTx = roundTxs[0]
        const latestTx = roundTxs[roundTxs.length - 1]

        // Locate if a temporary pre-announcement percentage fee was refunded when settling profit fee
        const profitRefundIdx = roundTxs.findIndex(
            t => t.metadata?.type === 'profit_percentage_refund'
        )
        const effectiveStartIdx = profitRefundIdx >= 0 ? profitRefundIdx + 1 : 0
        const postSettlementTxs = roundTxs.slice(effectiveStartIdx)
        const baseTxs = postSettlementTxs.length > 0 ? postSettlementTxs : roundTxs

        // Compute net fee from transactions (deductions add to fee, refunds reduce fee)
        const netFromTxs = round2(
            roundTxs.reduce((sum, t) => {
                const absAmt = Math.abs(Number(t.amount || 0))
                return t.transaction_type === 'deduction' ? sum + absAmt : sum - absAmt
            }, 0)
        )

        const firstBaseTx = baseTxs[0]
        let initialFee = 0
        let netFee = Math.max(0, netFromTxs)

        if (isAdjustmentTx(firstBaseTx) && (firstBaseTx.metadata?.adjusted_from !== undefined || firstBaseTx.metadata?.alreadyCharged !== undefined)) {
            // Original pre-adjustment transaction wasn't present in this list; reconstruct from adjusted_from/alreadyCharged
            const priorCharged = Number(
                firstBaseTx.metadata?.adjusted_from ?? firstBaseTx.metadata?.alreadyCharged ?? 0
            )
            const postDiff = round2(
                baseTxs.reduce((sum, t) => {
                    const absAmt = Math.abs(Number(t.amount || 0))
                    return t.transaction_type === 'deduction' ? sum + absAmt : sum - absAmt
                }, 0)
            )
            initialFee = round2(priorCharged)
            netFee = Math.max(0, round2(priorCharged + postDiff))
        } else {
            const firstDeduction = baseTxs.find(t => t.transaction_type === 'deduction') || firstBaseTx
            initialFee = round2(Math.abs(Number(firstDeduction?.amount || 0)))
        }

        const feeDiff = round2(netFee - initialFee)
        const isFeeAdjusted = Math.abs(feeDiff) >= 0.01

        // Extract initial and edited profit
        const profitEntries = baseTxs.filter(
            t => t.metadata?.profit !== undefined && t.metadata?.profit !== null
        )
        const initialProfit = profitEntries.length > 0 ? Number(profitEntries[0].metadata.profit) : null
        const latestProfit = profitEntries.length > 0 ? Number(profitEntries[profitEntries.length - 1].metadata.profit) : null
        const editedProfit =
            profitEntries.length > 1 &&
            initialProfit !== null &&
            latestProfit !== null &&
            Math.abs(latestProfit - initialProfit) >= 0.01
                ? latestProfit
                : null

        // Pick best metadata/description source (prefer initial profit_percentage_deduction if present)
        const descSource =
            baseTxs.find(t => t.metadata?.profitPercentageRate !== undefined || t.metadata?.details?.percentage_rate !== undefined) ||
            baseTxs[0] ||
            latestTx

        const metaLotteryType = roundTxs.find(t => t.metadata?.lottery_type)?.metadata?.lottery_type || null
        const roundInfo = roundTxs.find(t => t.round)?.round || (metaLotteryType ? { lottery_type: metaLotteryType } : null)
        const performerInfo =
            [...roundTxs].reverse().find(t => t.performer)?.performer || null
        const dealerInfo =
            [...roundTxs].reverse().find(t => t.dealer)?.dealer || null

        items.push({
            id: key,
            isRoundGroup: true,
            referenceId: firstTx.reference_id,
            txIds: roundTxs.map(t => t.id),
            transactions: roundTxs,
            transaction_type: 'deduction',
            dealer: dealerInfo,
            performer: performerInfo,
            round: roundInfo,
            created_at: latestTx.created_at,
            balance_after: latestTx.balance_after,
            amount: -netFee,
            description: descSource?.description || '-',
            metadata: descSource?.metadata || null,
            initialFee,
            netFee,
            feeDiff,
            isFeeAdjusted,
            initialProfit,
            editedProfit
        })
    }

    // Sort newest first by latest activity timestamp
    items.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    return items
}

/**
 * Calculate net credit fee revenue from deduction & refund transactions.
 */
export function calculateNetCreditRevenue(transactions = [], now = new Date()) {
    let total = 0
    let thisMonth = 0
    const targetMonth = now.getMonth()
    const targetYear = now.getFullYear()

    for (const tx of transactions) {
        if (tx.transaction_type !== 'deduction' && tx.transaction_type !== 'refund') continue
        const absAmt = Math.abs(Number(tx.amount || 0))
        const signed = tx.transaction_type === 'deduction' ? absAmt : -absAmt
        total += signed

        const dt = new Date(tx.created_at)
        if (dt.getMonth() === targetMonth && dt.getFullYear() === targetYear) {
            thisMonth += signed
        }
    }

    return {
        total: round2(total),
        thisMonth: round2(thisMonth)
    }
}

const LOTTERY_TYPE_ORDER = ['thai', 'lao', 'hanoi', 'stock', 'yeekee', 'other']
const LOTTERY_FILTER_LABELS = {
    thai: 'หวยไทย',
    lao: 'หวยลาว',
    hanoi: 'หวยฮานอย',
    stock: 'หวยหุ้น',
    yeekee: 'จับยี่กี่',
    other: 'หวยอื่นๆ'
}

/**
 * Resolve lottery_type from a grouped/ungrouped credit transaction row.
 */
export function getTransactionLotteryType(row, deductionMap = null) {
    if (!row) return null
    const fallbackDed = !row.isRoundGroup && deductionMap ? deductionMap.get(row.id) : null
    return row.round?.lottery_type || fallbackDed?.round?.lottery_type || row.metadata?.lottery_type || null
}

/**
 * Build ordered lottery filter options strictly from existing deduction rows
 * so unused lottery types never clutter the dropdown.
 */
export function getAvailableLotteryFilterTypes(rows = [], deductionMap = null) {
    const counts = new Map()
    for (const row of rows) {
        const isDeductionRow = row.isRoundGroup || row.transaction_type === 'deduction'
        if (!isDeductionRow) continue
        const lt = getTransactionLotteryType(row, deductionMap)
        if (!lt) continue
        counts.set(lt, (counts.get(lt) || 0) + 1)
    }

    return [...counts.entries()]
        .sort(([a], [b]) => {
            const idxA = LOTTERY_TYPE_ORDER.indexOf(a)
            const idxB = LOTTERY_TYPE_ORDER.indexOf(b)
            if (idxA !== -1 && idxB !== -1) return idxA - idxB
            if (idxA !== -1) return -1
            if (idxB !== -1) return 1
            return a.localeCompare(b)
        })
        .map(([type, count]) => ({
            type,
            label: LOTTERY_FILTER_LABELS[type] || type,
            count
        }))
}

