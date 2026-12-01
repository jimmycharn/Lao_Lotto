import { checkBetWin } from './scenarioCalculator'
import { resolveEffectivePayoutPercent } from './numberLimits'

/**
 * Resolve win status and payout amount for a submission item.
 *
 * Priority:
 * 1. Official DB `prize_amount` when `sub.is_winner` is true and `prize_amount > 0`
 *    (scaling `4_set` single-set DB prize by `numSets`).
 * 2. Dynamic `checkBetWin` fallback when `prize_amount` is missing or 0, scaled by
 *    `resolveEffectivePayoutPercent(sub, numberLimits) / 100`.
 *
 * @returns {{ amount: number, payout: number } | null}
 */
export function resolveSubmissionWinInfo({
    sub,
    round,
    winNums,
    payoutRate,
    setPrizes,
    numberLimits = []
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
        return {
            amount: sub.amount,
            payout: Math.round(Number(sub.prize_amount))
        }
    }

    // 2. Fallback: evaluate dynamically against derived winning numbers & scale by effective payout %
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
