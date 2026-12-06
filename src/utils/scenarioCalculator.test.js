import { describe, it, expect } from 'vitest'
import { checkBetWin, buildBetItems, runScenarioAnalysis } from './scenarioCalculator.js'

describe('checkBetWin - 3_tod and 3_tod_single', () => {
    it('should return wins = true when 3_tod bet numbers match w3top in exact order (e.g. 479 vs 479)', () => {
        const winNums = {
            w3top: '479',
            w3topSorted: '479'
        }
        const result = checkBetWin('3_tod', '479', winNums, 100, 50)
        expect(result).toEqual({ wins: true, payout: 5000 })
    })

    it('should return wins = true when 3_tod bet numbers match w3top in permuted order (e.g. 974 vs 479)', () => {
        const winNums = {
            w3top: '479',
            w3topSorted: '479'
        }
        const result = checkBetWin('3_tod', '974', winNums, 100, 50)
        expect(result).toEqual({ wins: true, payout: 5000 })
    })

    it('should return wins = true when 3_tod_single bet numbers match w3top in exact order', () => {
        const winNums = {
            w3top: '479',
            w3topSorted: '479'
        }
        const result = checkBetWin('3_tod_single', '479', winNums, 100, 50)
        expect(result).toEqual({ wins: true, payout: 5000 })
    })

    it('should return wins = false when 3_tod bet numbers do not match w3top digits', () => {
        const winNums = {
            w3top: '479',
            w3topSorted: '479'
        }
        const result = checkBetWin('3_tod', '123', winNums, 100, 50)
        expect(result?.wins).toBeFalsy()
    })
})

describe('scenarioCalculator - layoff budget and row filtering', () => {
    it('ignores deleted submissions and returned transfers in buildBetItems', () => {
        const submissions = [
            { user_id: 'u1', bet_type: '3_top', numbers: '123', amount: 1000, is_deleted: false },
            { user_id: 'u1', bet_type: '3_top', numbers: '123', amount: 500, is_deleted: true },
            { user_id: 'u2', bet_type: '2_bottom', numbers: '05', amount: 200 }
        ]
        const transfers = [
            { bet_type: '3_top', numbers: '123', amount: 300, status: 'active' },
            { bet_type: '3_top', numbers: '123', amount: 400, status: 'returned' }
        ]

        const items = buildBetItems(submissions, transfers, {}, 'thai', 120)
        const item123 = items.find(i => i.bet_type === '3_top' && i.numbers === '123')
        expect(item123.total_amount).toBe(1000)
        expect(item123.transferred).toBe(300)
        expect(item123.net_amount).toBe(700)
    })

    it('guarantees post-transfer worst_case_net stays within -budget even after deducting transferred_out cost', () => {
        const submissions = [
            { user_id: 'u1', bet_type: '3_top', numbers: '980', amount: 1500 },
            { user_id: 'u1', bet_type: '3_top', numbers: '705', amount: 1200 },
            { user_id: 'u2', bet_type: '2_bottom', numbers: '05', amount: 3000 },
            { user_id: 'u2', bet_type: '2_top', numbers: '80', amount: 2000 }
        ]

        const budget = 100000
        const res = runScenarioAnalysis({
            submissions,
            transfers: [],
            userSettingsMap: {},
            lotteryType: 'thai',
            budget,
            setPrice: 120
        })

        expect(res.recommendations.length).toBeGreaterThan(0)
        expect(res.recommendations[0].reason).toMatch(/^ลดความเสี่ยง \d+ กรณี • ลดจ่ายสูงสุด ฿[\d,]+$/)
        expect(res.post_transfer.scenarios_over_budget).toBe(0)
        expect(res.post_transfer.worst_case_net).toBeGreaterThanOrEqual(-budget)
    })

    it('applies reduced payout percentage in actual mode vs 100% in full mode', () => {
        const submissions = [
            // 2,000 baht on 2_bottom 05 at 50% half-pay (base payout 70 -> 35x in actual mode vs 70x in full mode)
            { user_id: 'u1', bet_type: '2_bottom', numbers: '05', amount: 2000, effective_payout_percent: 50 }
        ]

        const actualRes = runScenarioAnalysis({
            submissions,
            transfers: [],
            userSettingsMap: {},
            lotteryType: 'thai',
            budget: 100000,
            setPrice: 120,
            payoutMode: 'actual'
        })

        const fullRes = runScenarioAnalysis({
            submissions,
            transfers: [],
            userSettingsMap: {},
            lotteryType: 'thai',
            budget: 100000,
            setPrice: 120,
            payoutMode: 'full'
        })

        expect(actualRes.pre_transfer.worst_case_payout).toBe(fullRes.pre_transfer.worst_case_payout / 2)
        // Actual mode is within 100k budget (payout ~70k or 90k), while full mode exceeds 100k budget
        expect(actualRes.recommendations.length).toBeLessThanOrEqual(fullRes.recommendations.length)
    })
})
