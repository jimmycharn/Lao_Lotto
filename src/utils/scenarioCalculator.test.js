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

describe('scenarioCalculator - Malaysia 4D risk & layoff', () => {
    it('evaluates cumulative 4_small and 4_big wins across Prize A, B, C', () => {
        const winNums = {
            w4a: '1234',
            w4b: '1234',
            w4c: '5678',
            w3top: '234',
            w3topSorted: '234',
            w2top: '34',
            w2bottom: '34'
        }
        // 1234 hits both A (3000) and B (2000) on 4_small => 5000 * 10 = 50,000
        const resSmall = checkBetWin('4_small', '1234', winNums, 3000, 10, 120, { payout_a: 3000, payout_b: 2000, payout_c: 1000 })
        expect(resSmall).toEqual({ wins: true, payout: 50000 })

        // 5678 hits C (500) on 4_big => 500 * 20 = 10,000
        const resBig = checkBetWin('4_big', '5678', winNums, 2000, 20, 120, { payout_a: 2000, payout_b: 1000, payout_c: 500 })
        expect(resBig).toEqual({ wins: true, payout: 10000 })

        // 1234 hits A1 (4500) => 4500 * 10 = 45,000
        const resA1 = checkBetWin('4_a1', '1234', winNums, 4500, 10)
        expect(resA1).toEqual({ wins: true, payout: 45000 })
    })

    it('calculates Malaysia 4D combined A+B+C scenarios and brings worst_case_net within budget', () => {
        const submissions = [
            { user_id: 'u1', bet_type: '4_a1', numbers: '4589', amount: 100 },     // 450,000 if A=4589
            { user_id: 'u1', bet_type: '4_small', numbers: '4589', amount: 50 },   // +150,000 if A=4589
            { user_id: 'u2', bet_type: '3_top', numbers: '589', amount: 200 },     // +110,000 if A=4589
            { user_id: 'u2', bet_type: '4_b1', numbers: '1122', amount: 50 },      // 225,000 if B=1122
            { user_id: 'u3', bet_type: '2_bottom', numbers: '22', amount: 1000 },  // +70,000 if B=1122
            { user_id: 'u3', bet_type: '4_c1', numbers: '7788', amount: 20 }       // 90,000 if C=7788
        ]

        const budget = 100000
        const res = runScenarioAnalysis({
            submissions,
            transfers: [],
            userSettingsMap: {},
            lotteryType: 'malay_magnum',
            budget,
            setPrice: 120
        })

        // Pre-transfer worst case combines A:4589 (450k+150k+110k=710k) + B:1122 (225k+70k=295k) + C:7788 (90k) = 1,095,000
        expect(res.pre_transfer.worst_case_payout).toBe(1095000)
        expect(res.recommendations.length).toBeGreaterThan(0)
        expect(res.post_transfer.scenarios_over_budget).toBe(0)
        expect(res.post_transfer.worst_case_net).toBeGreaterThanOrEqual(-budget)
    })
})
