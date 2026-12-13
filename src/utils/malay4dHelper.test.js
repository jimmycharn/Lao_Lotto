import { describe, it, expect } from 'vitest'
import {
    isMalayLottery,
    getLotterySettingsKey,
    isFourOfAKind,
    generateUnique4DPermutations,
    buildMalayWinningNumbers,
    parseQuickPasteMalay23,
    calculateMalaySubmissionPrize
} from './malay4dHelper'

describe('malay4dHelper', () => {
    it('identifies all 3 Malay providers and maps them to shared malay settings key', () => {
        expect(isMalayLottery('malay_magnum')).toBe(true)
        expect(isMalayLottery('malay_toto')).toBe(true)
        expect(isMalayLottery('malay_damacai')).toBe(true)
        expect(isMalayLottery('thai')).toBe(false)
        expect(isMalayLottery('lao')).toBe(false)

        expect(getLotterySettingsKey('malay_magnum')).toBe('malay')
        expect(getLotterySettingsKey('malay_toto')).toBe('malay')
        expect(getLotterySettingsKey('malay_damacai')).toBe('malay')
        expect(getLotterySettingsKey('hanoi')).toBe('lao')
        expect(getLotterySettingsKey('thai')).toBe('thai')
    })

    it('generates exact unique 4D permutations (24 / 12 / 6 / 4 / 1) and flags 4-of-a-kind', () => {
        expect(generateUnique4DPermutations('1234')).toHaveLength(24)
        expect(generateUnique4DPermutations('1123')).toHaveLength(12)
        expect(generateUnique4DPermutations('1122')).toHaveLength(6)
        expect(generateUnique4DPermutations('8889')).toEqual(['8889', '8898', '8988', '9888'])
        expect(generateUnique4DPermutations('9999')).toEqual(['9999'])

        expect(isFourOfAKind('9999')).toBe(true)
        expect(isFourOfAKind('0000')).toBe(true)
        expect(isFourOfAKind('8889')).toBe(false)
        expect(isFourOfAKind('1122')).toBe(false)
    })

    it('builds 23-prize winning_numbers and derives 3_top, 2_top, 2_bottom', () => {
        const wn = buildMalayWinningNumbers({
            prize_1: '5678',
            prize_2: '1234',
            prize_3: '9012',
            special: ['1111', '2222'],
            consolation: ['3333']
        })
        expect(wn['3_top']).toBe('678')
        expect(wn['2_top']).toBe('78')
        expect(wn['2_bottom']).toBe('34')
        expect(wn.special).toEqual(['1111', '2222'])
        expect(wn.consolation).toEqual(['3333'])
    })

    it('parses 23 4-digit numbers from quick-paste text', () => {
        const raw = [
            '1st: 5678  2nd: 1234  3rd: 9012',
            'Special: 1001 1002 1003 1004 1005 1006 1007 1008 1009 1010',
            'Consolation: 2001 2002 2003 2004 2005 2006 2007 2008 2009 2010'
        ].join('\n')
        const parsed = parseQuickPasteMalay23(raw)
        expect(parsed.totalFound).toBe(23)
        expect(parsed.prize_1).toBe('5678')
        expect(parsed.prize_2).toBe('1234')
        expect(parsed.prize_3).toBe('9012')
        expect(parsed.special).toHaveLength(10)
        expect(parsed.special[0]).toBe('1001')
        expect(parsed.consolation[9]).toBe('2010')
    })

    it('calculates Example 1 (1123 ชญ = 10 -> 12 gates, 3 hits across B + Special + Consolation = 13,250)', () => {
        const wn = buildMalayWinningNumbers({
            prize_1: '9999',
            prize_2: '1213',
            prize_3: '8888',
            special: ['3112', '4444', '5555', '6666', '7777', '0001', '0002', '0003', '0004', '0005'],
            consolation: ['2131', '0011', '0012', '0013', '0014', '0015', '0016', '0017', '0018', '0019']
        })
        const gates = generateUnique4DPermutations('1123')
        expect(gates).toHaveLength(12)

        const totalPrize = gates.reduce((sum, num) => {
            const res = calculateMalaySubmissionPrize({ bet_type: '4_big', numbers: num, amount: 10 }, wn)
            return sum + res.prizeAmount
        }, 0)
        // 10*1000 + 10*250 + 10*75 = 13,250
        expect(totalPrize).toBe(13250)
    })

    it('calculates Example 2 (8889 ชญ = 20 -> 4 gates, hits Prize 1 + Special = 45,000)', () => {
        const wn = buildMalayWinningNumbers({
            prize_1: '9888',
            prize_2: '1234',
            prize_3: '5678',
            special: ['8898'],
            consolation: []
        })
        const gates = generateUnique4DPermutations('8889')
        expect(gates).toHaveLength(4)

        const totalPrize = gates.reduce((sum, num) => {
            const res = calculateMalaySubmissionPrize({ bet_type: '4_big', numbers: num, amount: 20 }, wn)
            return sum + res.prizeAmount
        }, 0)
        // 20*2000 + 20*250 = 45,000
        expect(totalPrize).toBe(45000)
    })

    it('pays cumulatively when the exact same number appears twice in the 23-prize draw (Prize 3 + Consolation)', () => {
        const wn = buildMalayWinningNumbers({
            prize_1: '5678',
            prize_2: '9999',
            prize_3: '1234',
            special: [],
            consolation: ['1234']
        })
        const res = calculateMalaySubmissionPrize({ bet_type: '4_big', numbers: '1234', amount: 10 }, wn)
        expect(res.isWinner).toBe(true)
        expect(res.hits).toHaveLength(2)
        // 10*500 + 10*75 = 5,750
        expect(res.prizeAmount).toBe(5750)
    })

    it('calculates A1/B1/C1, 4_small, and Thai-style 3D/2D/run correctly', () => {
        const wn = buildMalayWinningNumbers({
            prize_1: '5678',
            prize_2: '1234',
            prize_3: '9012',
            special: ['1234'],
            consolation: []
        })

        expect(calculateMalaySubmissionPrize({ bet_type: '4_a1', numbers: '5678', amount: 10 }, wn).prizeAmount).toBe(45000)
        expect(calculateMalaySubmissionPrize({ bet_type: '4_a1', numbers: '1234', amount: 10 }, wn).isWinner).toBe(false)
        expect(calculateMalaySubmissionPrize({ bet_type: '4_b1', numbers: '1234', amount: 10 }, wn).prizeAmount).toBe(45000)
        expect(calculateMalaySubmissionPrize({ bet_type: '4_c1', numbers: '9012', amount: 10 }, wn).prizeAmount).toBe(45000)

        // 4_small ignores special/consolation — only matches Prize 2 (2000)
        expect(calculateMalaySubmissionPrize({ bet_type: '4_small', numbers: '1234', amount: 10 }, wn).prizeAmount).toBe(20000)

        // Lao/Thai-style derived from Prize 1 (5678 -> 3_top=678, 2_top=78) and Prize 2 (1234 -> 2_bottom=34)
        expect(calculateMalaySubmissionPrize({ bet_type: '3_top', numbers: '678', amount: 50 }, wn).prizeAmount).toBe(27500)
        expect(calculateMalaySubmissionPrize({ bet_type: '3_tod', numbers: '876', amount: 50 }, wn).prizeAmount).toBe(5000)
        expect(calculateMalaySubmissionPrize({ bet_type: '2_top', numbers: '78', amount: 20 }, wn).prizeAmount).toBe(1400)
        expect(calculateMalaySubmissionPrize({ bet_type: '2_front', numbers: '67', amount: 20 }, wn).prizeAmount).toBe(1400)
        expect(calculateMalaySubmissionPrize({ bet_type: '2_center', numbers: '68', amount: 20 }, wn).prizeAmount).toBe(1400)
        expect(calculateMalaySubmissionPrize({ bet_type: '2_run', numbers: '86', amount: 20 }, wn).prizeAmount).toBe(200)
        expect(calculateMalaySubmissionPrize({ bet_type: '2_bottom', numbers: '34', amount: 20 }, wn).prizeAmount).toBe(1400)
        expect(calculateMalaySubmissionPrize({ bet_type: 'run_top', numbers: '6', amount: 100 }, wn).prizeAmount).toBe(300)
        expect(calculateMalaySubmissionPrize({ bet_type: 'run_bottom', numbers: '4', amount: 100 }, wn).prizeAmount).toBe(400)
        expect(calculateMalaySubmissionPrize({ bet_type: 'front_top_1', numbers: '6', amount: 100 }, wn).prizeAmount).toBe(800)
        expect(calculateMalaySubmissionPrize({ bet_type: 'middle_top_1', numbers: '7', amount: 100 }, wn).prizeAmount).toBe(800)
        expect(calculateMalaySubmissionPrize({ bet_type: 'pak_top', numbers: '8', amount: 100 }, wn).prizeAmount).toBe(800)
        expect(calculateMalaySubmissionPrize({ bet_type: 'front_bottom_1', numbers: '3', amount: 100 }, wn).prizeAmount).toBe(600)
        expect(calculateMalaySubmissionPrize({ bet_type: 'pak_bottom', numbers: '4', amount: 100 }, wn).prizeAmount).toBe(600)
        expect(calculateMalaySubmissionPrize({ bet_type: '4_float', numbers: '1678', amount: 100 }, wn).prizeAmount).toBe(2000)
        expect(calculateMalaySubmissionPrize({ bet_type: '5_float', numbers: '12678', amount: 100 }, wn).prizeAmount).toBe(1000)
    })
})
