import { describe, it, expect } from 'vitest'
import { resolveEffectivePayoutPercent } from '../numberLimits'
import { resolveSubmissionWinInfo } from '../submissionPayoutHelper'
import { deriveWinningNumbers } from '../scenarioCalculator'

describe('submissionPayoutHelper & resolveEffectivePayoutPercent', () => {
    const round = {
        id: 'round-thai-1',
        lottery_type: 'thai',
        is_result_announced: true,
        winning_numbers: {
            '6_top': '272375',
            '3_top': '375',
            '2_top': '75',
            '2_bottom': '83'
        }
    }

    const winNums = deriveWinningNumbers('272375', 'thai', '83')

    const numberLimits357 = [
        {
            bet_type: '3_top',
            numbers: '357',
            max_amount: 0,
            limit_type: 'rate_limit',
            payout_percent: 50,
            include_reversed: true,
            reversed_numbers: ['375', '537', '573', '735', '753'],
            use_default_limit: true,
            is_active: true
        },
        {
            bet_type: '3_tod',
            numbers: '357',
            max_amount: 0,
            limit_type: 'rate_limit',
            payout_percent: 50,
            include_reversed: true,
            reversed_numbers: ['375', '537', '573', '735', '753'],
            use_default_limit: true,
            is_active: true
        }
    ]

    it('uses official DB prize_amount when present (375=50*50 with 10% bonus -> 55 on 3_top, 50 on 3_tod, 50% rate limit)', () => {
        const subTop = {
            id: 'sub-top',
            bet_type: '3_top',
            numbers: '375',
            amount: 55,
            is_winner: true,
            prize_amount: 15125,
            actual_payout_percent: 100
        }
        const subTod = {
            id: 'sub-tod',
            bet_type: '3_tod',
            numbers: '357',
            amount: 50,
            is_winner: true,
            prize_amount: 2500,
            actual_payout_percent: 100
        }

        const winTop = resolveSubmissionWinInfo({
            sub: subTop,
            round,
            winNums,
            payoutRate: 550,
            numberLimits: numberLimits357
        })
        const winTod = resolveSubmissionWinInfo({
            sub: subTod,
            round,
            winNums,
            payoutRate: 100,
            numberLimits: numberLimits357
        })

        expect(winTop).toEqual({ amount: 55, payout: 15125 })
        expect(winTod).toEqual({ amount: 50, payout: 2500 })
        expect(winTop.payout + winTod.payout).toBe(17625)
    })

    it('applies 50% payout limit in dynamic fallback even when prize_amount is 0 and actual_payout_percent is 100 (legacy LINE Bot row)', () => {
        const subTop = {
            id: 'sub-top-fallback',
            bet_type: '3_top',
            numbers: '375',
            amount: 55,
            is_winner: false,
            prize_amount: 0,
            actual_payout_percent: 100
        }
        const subTod = {
            id: 'sub-tod-fallback',
            bet_type: '3_tod',
            numbers: '357',
            amount: 50,
            is_winner: false,
            prize_amount: 0,
            actual_payout_percent: 100
        }

        const winTop = resolveSubmissionWinInfo({
            sub: subTop,
            round,
            winNums,
            payoutRate: 550,
            numberLimits: numberLimits357
        })
        const winTod = resolveSubmissionWinInfo({
            sub: subTod,
            round,
            winNums,
            payoutRate: 100,
            numberLimits: numberLimits357
        })

        expect(winTop).toEqual({ amount: 55, payout: 15125 })
        expect(winTod).toEqual({ amount: 50, payout: 2500 })
        expect(winTop.payout + winTod.payout).toBe(17625)
    })

    it('applies actual_payout_percent in fallback when numberLimits is empty', () => {
        const sub = {
            id: 'sub-sai',
            bet_type: '3_tod',
            numbers: '357',
            amount: 10,
            is_winner: false,
            prize_amount: 0,
            actual_payout_percent: 50
        }

        const wi = resolveSubmissionWinInfo({
            sub,
            round,
            winNums,
            payoutRate: 100,
            numberLimits: []
        })
        expect(wi).toEqual({ amount: 10, payout: 500 })
    })

    it('resolves time_condition payout_percent against submission created_at in Asia/Bangkok timezone', () => {
        const timedLimits = [
            {
                bet_type: '3_top',
                numbers: '375',
                payout_percent: 100,
                include_reversed: false,
                is_active: true,
                time_condition: {
                    after_time: '12:00',
                    payout_percent: 50
                }
            }
        ]

        // 11:30 Bangkok time (04:30 UTC) -> before 12:00 -> 100%
        expect(resolveEffectivePayoutPercent({
            bet_type: '3_top',
            numbers: '375',
            actual_payout_percent: 100,
            created_at: '2026-12-01T04:30:00Z'
        }, timedLimits)).toBe(100)

        // 12:30 Bangkok time (05:30 UTC) -> at/after 12:00 -> 50%
        expect(resolveEffectivePayoutPercent({
            bet_type: '3_top',
            numbers: '375',
            actual_payout_percent: 100,
            created_at: '2026-12-01T05:30:00Z'
        }, timedLimits)).toBe(50)
    })

    it('handles 4_set official prize_amount scaled by numSets', () => {
        const laoRound = {
            id: 'round-lao-1',
            lottery_type: 'lao',
            is_result_announced: true,
            winning_numbers: { '4_set': '0375' },
            set_prices: { '4_top': 120 }
        }
        const sub4Set = {
            id: 'sub-4set',
            bet_type: '4_set',
            numbers: '0375',
            amount: 240,
            is_winner: true,
            prize_amount: 100000
        }

        const wi = resolveSubmissionWinInfo({
            sub: sub4Set,
            round: laoRound,
            winNums: deriveWinningNumbers('0375', 'lao'),
            payoutRate: 1,
            numberLimits: []
        })

        expect(wi).toEqual({ amount: 240, payout: 200000 })
    })
})
