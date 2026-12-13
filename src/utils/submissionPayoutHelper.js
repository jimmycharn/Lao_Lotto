import { checkBetWin } from './scenarioCalculator'
import { resolveEffectivePayoutPercent } from './numberLimits'
import { isMalayLottery, calculateMalaySubmissionPrize, MALAY_TIER_LABELS } from './malay4dHelper'

const MALAY_4D_TYPES = new Set(['4_a1', '4_b1', '4_c1', '4_small', '4_big'])

function buildMalayHits(sub, round, malaySettings, numberLimits) {
    if (!isMalayLottery(round?.lottery_type) || !MALAY_4D_TYPES.has(sub?.bet_type)) return undefined
    const res = calculateMalaySubmissionPrize(sub, round.winning_numbers, malaySettings || {})
    if (!res.isWinner || !res.hits?.length) return undefined
    const hasExplicitRate = Number.isFinite(Number(sub.payout_rate)) && Number(sub.payout_rate) > 0
    const pctFactor = hasExplicitRate ? 1 : (resolveEffectivePayoutPercent(sub, numberLimits) / 100)
    return res.hits.map(h => ({
        numbers: sub.numbers,
        tier: h.tier,
        label: MALAY_TIER_LABELS[h.tier] || h.tier,
        amount: Math.round(h.amount * pctFactor)
    }))
}

/**
 * Resolve win status and payout amount for a submission item.
 *
 * Priority:
 * 1. Official DB `prize_amount` when `sub.is_winner` is true and `prize_amount > 0`
 *    (scaling `4_set` single-set DB prize by `numSets`).
 * 2. For Malaysia 4D rounds: cumulative 23-prize evaluation via `calculateMalaySubmissionPrize`.
 * 3. Dynamic `checkBetWin` fallback when `prize_amount` is missing or 0, scaled by
 *    `resolveEffectivePayoutPercent(sub, numberLimits) / 100`.
 *
 * @returns {{ amount: number, payout: number, hits?: Array<{ numbers: string, tier: string, label: string, amount: number }> } | null}
 */
export function resolveSubmissionWinInfo({
    sub,
    round,
    winNums,
    payoutRate,
    setPrizes,
    numberLimits = [],
    malaySettings = {}
}) {
    if (!sub || !round?.is_result_announced || !round?.winning_numbers) return null

    const currentSetPrice = round?.set_prices?.['4_top'] || 120

    // 1. Prioritize official DB prize_amount when already calculated
    if (sub.is_winner && sub.prize_amount !== undefined && sub.prize_amount !== null && Number(sub.prize_amount) > 0) {
        if (sub.bet_type === '4_set') {
            const numSets = Math.max(1, Math.floor((sub.amount || 0) / currentSetPrice))
            return {
                amount: sub.amount,
                payout: Math.round(Number(sub.prize_amount) * numSets)
            }
        }
        const hits = buildMalayHits(sub, round, malaySettings, numberLimits)
        return hits
            ? { amount: sub.amount, payout: Math.round(Number(sub.prize_amount)), hits }
            : { amount: sub.amount, payout: Math.round(Number(sub.prize_amount)) }
    }

    // 2. Malaysia 4D cumulative 23-prize dynamic fallback (A, B, C, 10 Special, 10 Consolation + Lao/Thai types)
    if (isMalayLottery(round.lottery_type)) {
        const res = calculateMalaySubmissionPrize(sub, round.winning_numbers, malaySettings || {})
        if (res.isWinner && res.prizeAmount > 0) {
            const hasExplicitRate = Number.isFinite(Number(sub.payout_rate)) && Number(sub.payout_rate) > 0
            const pctFactor = hasExplicitRate ? 1 : (resolveEffectivePayoutPercent(sub, numberLimits) / 100)
            const hits = MALAY_4D_TYPES.has(sub.bet_type)
                ? res.hits.map(h => ({
                    numbers: sub.numbers,
                    tier: h.tier,
                    label: MALAY_TIER_LABELS[h.tier] || h.tier,
                    amount: Math.round(h.amount * pctFactor)
                }))
                : undefined
            return hits
                ? { amount: sub.amount, payout: Math.round(res.prizeAmount * pctFactor), hits }
                : { amount: sub.amount, payout: Math.round(res.prizeAmount * pctFactor) }
        }
        return null
    }

    // 3. Fallback: evaluate dynamically against derived winning numbers & scale by effective payout %
    if (!winNums) return null
    const result = checkBetWin(sub.bet_type, sub.numbers, winNums, payoutRate, sub.amount, currentSetPrice, setPrizes)
    if (result.wins) {
        const effectivePct = resolveEffectivePayoutPercent(sub, numberLimits)
        return {
            amount: sub.amount,
            payout: Math.round(result.payout * (effectivePct / 100))
        }
    }

    return null
}
