import { describe, it, expect } from 'vitest'
import {
    calculateMemberInitialBalance,
    calculateMemberCurrentBalance,
    getMemberSettlementStatus,
    getPaymentPresetAmount,
    isPrizePayment,
    calculateMemberPrizePaid,
    calculateUpstreamInitialBalance,
    calculateUpstreamCurrentBalance,
    getUpstreamSettlementStatus,
    getUpstreamPaymentPresetAmount,
    calculateRoundOutstandingDetails,
    calculateTransferCommission,
    calculateTransferWinning,
    isRoundFullySettled,
    synthesizeMissingRoundHistory,
    isUpstreamPaymentMatch,
    filterUpstreamPaymentsForTransfer,
    isUpstreamPrizePayment,
    calculateUpstreamPrizeCollected,
    calculateUserRoundSummary
} from './memberSettlementCalculator'

describe('memberSettlementCalculator', () => {
    it('calculates initial balance correctly: (total_amount - commission) - winnings', () => {
        // Member owes dealer: 2794 - 565 - 0 = 2229
        const uh1 = { total_amount: 2794, total_commission: 565, total_winnings: 0 }
        expect(calculateMemberInitialBalance(uh1)).toBe(2229)

        // Dealer owes member: 1000 - 200 - 10000 = -9200
        const uh2 = { total_amount: 1000, total_commission: 200, total_winnings: 10000 }
        expect(calculateMemberInitialBalance(uh2)).toBe(-9200)

        // Break even: 1000 - 200 - 800 = 0
        const uh3 = { total_amount: 1000, total_commission: 200, total_winnings: 800 }
        expect(calculateMemberInitialBalance(uh3)).toBe(0)
    })

    it('calculates current balance with payments: initial - member_paid + dealer_paid', () => {
        const initial = 2229
        // Member paid 1000
        const payments1 = [{ direction: 'member_to_dealer', amount: 1000 }]
        expect(calculateMemberCurrentBalance(initial, payments1)).toBe(1229)

        // Member paid remaining 1229
        const payments2 = [
            { direction: 'member_to_dealer', amount: 1000 },
            { direction: 'member_to_dealer', amount: 1229 }
        ]
        expect(calculateMemberCurrentBalance(initial, payments2)).toBe(0)

        // Initial was -9200 (dealer owes member), dealer paid 5000
        const initialNegative = -9200
        const paymentsDealer = [{ direction: 'dealer_to_member', amount: 5000 }]
        expect(calculateMemberCurrentBalance(initialNegative, paymentsDealer)).toBe(-4200)

        // Dealer paid full remaining
        const paymentsDealerFull = [
            { direction: 'dealer_to_member', amount: 5000 },
            { direction: 'dealer_to_member', amount: 4200 }
        ]
        expect(calculateMemberCurrentBalance(initialNegative, paymentsDealerFull)).toBe(0)
    })

    it('determines status correctly: owesDealer, owesMember, isSettled', () => {
        expect(getMemberSettlementStatus(2229)).toMatchObject({
            owesDealer: true,
            owesMember: false,
            isSettled: false,
            formattedText: '+฿2,229'
        })

        expect(getMemberSettlementStatus(-1400)).toMatchObject({
            owesDealer: false,
            owesMember: true,
            isSettled: false,
            formattedText: '-฿1,400'
        })

        expect(getMemberSettlementStatus(0)).toMatchObject({
            owesDealer: false,
            owesMember: false,
            isSettled: true,
            formattedText: '฿0'
        })
    })

    it('calculates payment presets for quick buttons', () => {
        const uh = { total_amount: 2511, total_commission: 504, total_winnings: 1400 }
        const initial = calculateMemberInitialBalance(uh) // 607

        // For net settlement, preset is remaining balance absolute value
        expect(getPaymentPresetAmount(uh, [], 'net_settlement', 'member_to_dealer')).toBe(607)

        // For prize payout only, preset is winnings amount
        expect(getPaymentPresetAmount(uh, [], 'prize_payout', 'dealer_to_member')).toBe(1400)
    })

    it('identifies prize payments correctly via isPrizePayment', () => {
        expect(isPrizePayment(null)).toBe(false)
        expect(isPrizePayment(undefined)).toBe(false)
        expect(isPrizePayment({ payment_type: 'prize_payout', amount: 500 })).toBe(true)
        expect(isPrizePayment({ payment_type: 'net_settlement', amount: 500 })).toBe(false)
        expect(isPrizePayment({ direction: 'dealer_to_member', amount: 1000 })).toBe(true)
        expect(isPrizePayment({ direction: 'member_to_dealer', notes: 'จ่ายเงินถูกรางวัล', amount: 1000 })).toBe(true)
        expect(isPrizePayment({ direction: 'member_to_dealer', notes: 'โอนปกติ', amount: 1000 })).toBe(false)
    })

    it('calculates total prize paid via calculateMemberPrizePaid', () => {
        expect(calculateMemberPrizePaid([])).toBe(0)
        expect(calculateMemberPrizePaid(null)).toBe(0)

        const payments = [
            { payment_type: 'prize_payout', amount: 3000 },
            { payment_type: 'net_settlement', amount: 1000 },
            { direction: 'dealer_to_member', amount: 3050, notes: 'จ่ายเงินถูกรางวัลงวดนี้' }
        ]
        expect(calculateMemberPrizePaid(payments)).toBe(6050)
    })
})

describe('upstreamSettlementCalculator', () => {
    it('calculates upstream initial balance correctly: (amount - commission) - winnings', () => {
        // Dealer owes upstream: 8600 - 2570 - 0 = 6030
        const t1 = { amount: 8600, commission_earned: 2570, winnings: 0 }
        expect(calculateUpstreamInitialBalance(t1)).toBe(6030)

        // Upstream owes dealer: 5000 - 1000 - 12000 = -8000
        const t2 = { amount: 5000, commission_earned: 1000, winnings: 12000 }
        expect(calculateUpstreamInitialBalance(t2)).toBe(-8000)

        // Break-even
        const t3 = { amount: 5000, commission_earned: 1000, winnings: 4000 }
        expect(calculateUpstreamInitialBalance(t3)).toBe(0)
    })

    it('calculates upstream current balance with payments: initial - paid_by_dealer + paid_by_upstream', () => {
        const initial = 6030
        // Dealer paid 2000 to upstream
        const p1 = [{ direction: 'dealer_to_upstream', amount: 2000 }]
        expect(calculateUpstreamCurrentBalance(initial, p1)).toBe(4030)

        // Dealer paid remaining 4030
        const p2 = [
            { direction: 'dealer_to_upstream', amount: 2000 },
            { direction: 'dealer_to_upstream', amount: 4030 }
        ]
        expect(calculateUpstreamCurrentBalance(initial, p2)).toBe(0)

        // Upstream owed dealer 8000 (initial = -8000)
        const initialNegative = -8000
        const pUpstream = [{ direction: 'upstream_to_dealer', amount: 5000 }]
        expect(calculateUpstreamCurrentBalance(initialNegative, pUpstream)).toBe(-3000)

        const pUpstreamFull = [
            { direction: 'upstream_to_dealer', amount: 5000 },
            { direction: 'upstream_to_dealer', amount: 3000 }
        ]
        expect(calculateUpstreamCurrentBalance(initialNegative, pUpstreamFull)).toBe(0)
    })

    it('determines upstream settlement status correctly', () => {
        // Dealer owes upstream (6030) -> -฿6,030
        expect(getUpstreamSettlementStatus(6030)).toMatchObject({
            isSettled: false,
            formattedText: '-฿6,030',
            partyWhoOwes: 'dealer'
        })

        // Upstream owes dealer (-8000) -> +฿8,000
        expect(getUpstreamSettlementStatus(-8000)).toMatchObject({
            isSettled: false,
            formattedText: '+฿8,000',
            partyWhoOwes: 'upstream'
        })

        // Break even / settled
        expect(getUpstreamSettlementStatus(0)).toMatchObject({
            isSettled: true,
            formattedText: '฿0',
            partyWhoOwes: 'none'
        })
    })

    it('calculates upstream payment presets for buttons', () => {
        const t = { amount: 8600, commission_earned: 2570, winnings: 2000 }
        // Net layoff: 6030, Winnings: 2000, Initial balance: 4030 (Dealer owes 4030)
        expect(getUpstreamPaymentPresetAmount(t, [], 'net_settlement')).toBe(4030)
        expect(getUpstreamPaymentPresetAmount(t, [], 'prize_collection')).toBe(2000)

        // If 1000 prize already collected
        const pPrize = [{ payment_type: 'prize_collection', amount: 1000 }]
        expect(getUpstreamPaymentPresetAmount(t, pPrize, 'prize_collection')).toBe(1000)
    })
})

describe('isRoundFullySettled', () => {
    it('returns false for empty round with no activity', () => {
        expect(isRoundFullySettled({ history: { total_entries: 0, total_amount: 0, transferred_amount: 0 } })).toBe(false)
        expect(isRoundFullySettled({})).toBe(false)
    })

    it('returns true when all members and upstream transfers have 0 outstanding balance', () => {
        const history = {
            id: 'round-1',
            total_entries: 10,
            total_amount: 5000,
            transferred_amount: 2000
        }
        const userHistories = [
            { user_id: 'u1', total_amount: 3000, total_commission: 600, total_winnings: 0 }, // init: 2400
            { user_id: 'u2', total_amount: 2000, total_commission: 400, total_winnings: 5000 } // init: -3400
        ]
        const memberPayments = [
            { user_id: 'u1', amount: 2400, direction: 'member_to_dealer' },
            { user_id: 'u2', amount: 3400, direction: 'dealer_to_member' }
        ]
        const transfers = [
            { dealerName: 'DealerA', amount: 2000, commission_earned: 500, winnings: 0 } // init: 1500
        ]
        const upstreamPayments = [
            { upstream_dealer_name: 'DealerA', amount: 1500, direction: 'dealer_to_upstream' }
        ]

        expect(isRoundFullySettled({
            history,
            userHistories,
            memberPayments,
            transfers,
            upstreamPayments
        })).toBe(true)
    })

    it('returns false if any member has an outstanding balance', () => {
        const history = {
            id: 'round-1',
            total_entries: 5,
            total_amount: 3000,
            transferred_amount: 0
        }
        const userHistories = [
            { user_id: 'u1', total_amount: 3000, total_commission: 600, total_winnings: 0 } // init: 2400
        ]
        // Member only paid 2000, 400 still pending
        const memberPayments = [
            { user_id: 'u1', amount: 2000, direction: 'member_to_dealer' }
        ]

        expect(isRoundFullySettled({
            history,
            userHistories,
            memberPayments
        })).toBe(false)
    })

    it('returns false if upstream dealer has an outstanding balance', () => {
        const history = {
            id: 'round-1',
            total_entries: 2,
            total_amount: 1000,
            transferred_amount: 8600
        }
        const userHistories = [
            { user_id: 'u1', total_amount: 1000, total_commission: 200, total_winnings: 800 } // balance 0
        ]
        const transfers = [
            { dealerName: 'UpstreamX', amount: 8600, commission_earned: 2570, winnings: 0 } // init: 6030
        ]
        // No upstream payments recorded yet
        expect(isRoundFullySettled({
            history,
            userHistories,
            transfers,
            upstreamPayments: []
        })).toBe(false)
    })

    it('calculates transfer commission accurately and settles round even with raw transfers lacking commission_earned', () => {
        const history = {
            id: 'round-thai-16aug',
            total_entries: 1,
            total_amount: 1000,
            transferred_amount: 8600
        }
        const userHistories = [
            { user_id: 'u1', total_amount: 1000, total_commission: 200, total_winnings: 800 }
        ]
        const memberPayments = [
            { user_id: 'u1', amount: 0, direction: 'member_to_dealer' }
        ]
        // Raw transfer from bet_transfers table (has bet_type, but no pre-computed commission_earned)
        const rawTransfers = [
            { target_dealer_name: 'พี่จึ๋ม อ้อมค่าย', amount: 8600, bet_type: '3_top', winnings: 0 }
        ]
        // Upstream payment recorded: 8600 - (8600 * 0.30 = 2580) = 6020 (or 6030)
        const upstreamPayments = [
            { upstream_dealer_name: 'พี่จึ๋ม อ้อมค่าย', amount: 6020, direction: 'dealer_to_upstream' }
        ]

        expect(isRoundFullySettled({
            history,
            userHistories,
            memberPayments,
            transfers: rawTransfers,
            upstreamPayments
        })).toBe(true)
    })

    it('settles round when synthesized transfer fallback matches upstream payment even with custom upstream dealer name', () => {
        const history = {
            id: 'round-thai-16aug-synth',
            lottery_type: 'thai',
            total_entries: 1,
            total_amount: 1000,
            transferred_amount: 8600,
            upstream_commission: 2570,
            upstream_winnings: 0
        }
        const userHistories = [
            { user_id: 'u1', total_amount: 1000, total_commission: 200, total_winnings: 800 }
        ]
        const memberPayments = [
            { user_id: 'u1', amount: 0, direction: 'member_to_dealer' }
        ]
        // transfers is empty (fallback to history.transferred_amount)
        const upstreamPayments = [
            { upstream_dealer_name: 'พี่จิ๋ม อ้อมค่าย', amount: 6030, direction: 'dealer_to_upstream' }
        ]

        expect(isRoundFullySettled({
            history,
            userHistories,
            memberPayments,
            transfers: [],
            upstreamPayments
        })).toBe(true)
    })
})

describe('calculateRoundOutstandingDetails', () => {
    it('returns empty details when history is null or has no activity', () => {
        expect(calculateRoundOutstandingDetails()).toEqual({
            isSettled: false,
            netOutstanding: 0,
            memberOwesDealer: 0,
            dealerOwesMember: 0,
            dealerOwesUpstream: 0,
            upstreamOwesDealer: 0,
            hasActivity: false
        })

        expect(calculateRoundOutstandingDetails({
            history: { total_entries: 0, total_amount: 0, transferred_amount: 0 }
        })).toEqual({
            isSettled: false,
            netOutstanding: 0,
            memberOwesDealer: 0,
            dealerOwesMember: 0,
            dealerOwesUpstream: 0,
            upstreamOwesDealer: 0,
            hasActivity: false
        })
    })

    it('calculates net outstanding correctly when members owe dealer and dealer owes upstream', () => {
        // Exactly matches the user's screenshot case:
        // Members owe: +20,041
        // Dealer owes upstream: 6,018
        // Net outstanding for dealer: +14,023
        const history = {
            id: 'round-1',
            lottery_type: 'thai',
            total_entries: 10,
            total_amount: 46182
        }
        const userHistories = [
            { user_id: 'u1', total_amount: 12480, total_commission: 3974, total_winnings: 0 }, // 12480 - 3974 = 8506 (or 8507 with rounding)
            { user_id: 'u2', total_amount: 8170, total_commission: 2402, total_winnings: 0 },  // 8170 - 2402 = 5768
            { user_id: 'u3', total_amount: 3000, total_commission: 300, total_winnings: 3000 } // 3000 - 300 - 3000 = -300
        ]
        // u3 pays 3000 or has payment, let's test specific balances:
        const transfers = [
            { target_dealer_name: 'พี่จิ๋ม', amount: 8608, commission_earned: 2590, winnings: 0 } // comm = 2590, balance = 8608 - 2590 = 6018
        ]

        const result = calculateRoundOutstandingDetails({
            history,
            userHistories,
            memberPayments: [],
            transfers,
            upstreamPayments: []
        })

        expect(result.hasActivity).toBe(true)
        expect(result.isSettled).toBe(false)
        expect(result.memberOwesDealer).toBe(8506 + 5768) // u1 + u2
        expect(result.dealerOwesMember).toBe(300) // u3
        expect(result.dealerOwesUpstream).toBe(6018) // 8608 - (Math.round(8608 * 0.30) = 2582 or calculated comm)
        // netOutstanding = (memberOwesDealer - dealerOwesMember) - (dealerOwesUpstream - upstreamOwesDealer)
        expect(result.netOutstanding).toBe((result.memberOwesDealer - result.dealerOwesMember) - result.dealerOwesUpstream)
    })

    it('returns isSettled: true and netOutstanding: 0 when all members and upstream are settled', () => {
        const history = {
            id: 'round-settled',
            lottery_type: 'thai',
            total_entries: 5,
            total_amount: 5000
        }
        const userHistories = [
            { user_id: 'u1', total_amount: 5000, total_commission: 1000, total_winnings: 0 }
        ]
        const memberPayments = [
            { user_id: 'u1', amount: 4000, direction: 'member_to_dealer' }
        ]
        const transfers = [
            { target_dealer_name: 'เจ้ามือ 1', amount: 2000, bet_type: '2_top', winnings: 0 }
        ]
        // 2000 * 0.15 (DEFAULT_COMMISSIONS['2_top']) = 300 comm -> init balance 1700
        const upstreamPayments = [
            { upstream_dealer_name: 'เจ้ามือ 1', amount: 1700, direction: 'dealer_to_upstream' }
        ]

        const result = calculateRoundOutstandingDetails({
            history,
            userHistories,
            memberPayments,
            transfers,
            upstreamPayments
        })

        expect(result.isSettled).toBe(true)
        expect(result.netOutstanding).toBe(0)
        expect(result.memberOwesDealer).toBe(0)
        expect(result.dealerOwesMember).toBe(0)
        expect(result.dealerOwesUpstream).toBe(0)
        expect(result.upstreamOwesDealer).toBe(0)
    })

    it('calculates transfer commission accurately using custom upstream dealer lottery_settings (user scenario 1 Sep 2569)', () => {
        // User scenario:
        // Upstream Dealer: "พี่จิ๋ม อ้อมค่าย"
        // 3 ตัวบน (3_top): 8,508 @ 35% = 2,977.8
        // 2 ตัวล่าง (2_bottom): 100 @ 25% = 25.0
        // Total commission: 2,977.8 + 25 = 3,002.8 (~3,003)
        const upstreamSettings = {
            'พี่จิ๋ม อ้อมค่าย': {
                thai: {
                    '3_top': { commission: 35, payout: 550 },
                    '2_bottom': { commission: 25, payout: 70 }
                }
            }
        }

        const t3top = {
            amount: 8508,
            bet_type: '3_top',
            target_dealer_name: 'พี่จิ๋ม อ้อมค่าย'
        }
        const t2bottom = {
            amount: 100,
            bet_type: '2_bottom',
            target_dealer_name: 'พี่จิ๋ม อ้อมค่าย'
        }

        const comm3top = calculateTransferCommission(t3top, 120, upstreamSettings, 'thai')
        expect(comm3top).toBeCloseTo(2977.8, 1)

        const comm2bottom = calculateTransferCommission(t2bottom, 120, upstreamSettings, 'thai')
        expect(comm2bottom).toBe(25)

        const totalCommission = comm3top + comm2bottom
        expect(totalCommission).toBeCloseTo(3002.8, 1)
        expect(Math.round(totalCommission)).toBe(3003)

        // Test in calculateRoundOutstandingDetails:
        // Total transfer: 8,608
        // Comm: 3,002.8 -> net layoff = 8608 - 3002.8 = 5605.2 -> dealer owes upstream 5,605
        // Member owes dealer: 20,041
        // Net outstanding: 20,041 - 5,605 = 14,436
        const history = {
            id: 'round-1-sep-2569',
            lottery_type: 'thai',
            total_entries: 80,
            total_amount: 46182
        }
        const userHistories = [
            { user_id: 'u1', total_amount: 20041, total_commission: 0, total_winnings: 0 }
        ]
        const transfers = [t3top, t2bottom]

        const details = calculateRoundOutstandingDetails({
            history,
            userHistories,
            transfers,
            upstreamSettings
        })

        expect(details.dealerOwesUpstream).toBe(5605)
        expect(details.memberOwesDealer).toBe(20041)
        expect(details.netOutstanding).toBe(14436)
    })

    describe('synthesizeMissingRoundHistory', () => {
        it('aggregates orphan user_round_history entries into round history items', () => {
            const userHistories = [
                {
                    round_id: 'orphan-round-1',
                    user_id: 'user-suphanee',
                    dealer_id: 'dealer-jimmy',
                    lottery_type: 'thai',
                    round_date: '2026-02-20',
                    total_entries: 48,
                    total_amount: 3169,
                    total_commission: 475,
                    total_winnings: 900
                },
                {
                    round_id: 'orphan-round-1',
                    user_id: 'user-2',
                    dealer_id: 'dealer-jimmy',
                    lottery_type: 'thai',
                    round_date: '2026-02-20',
                    total_entries: 20,
                    total_amount: 1140,
                    total_commission: 174,
                    total_winnings: 0
                },
                {
                    round_id: 'existing-round-1',
                    user_id: 'user-1',
                    total_amount: 5000
                }
            ]

            const existingRoundIds = new Set(['existing-round-1'])
            const result = synthesizeMissingRoundHistory(userHistories, existingRoundIds, 'dealer-jimmy', { thai: 'หวยไทย' })

            expect(result).toHaveLength(1)
            const item = result[0]
            expect(item.round_id).toBe('orphan-round-1')
            expect(item.round_date).toBe('2026-02-20')
            expect(item.close_time).toBe('2026-02-20T16:00:00+07:00')
            expect(item.lottery_type).toBe('thai')
            expect(item.lottery_name).toBe('หวยไทย')
            expect(item.total_entries).toBe(68)
            expect(item.total_amount).toBe(4309)
            expect(item.total_commission).toBe(649)
            expect(item.total_payout).toBe(900)
            expect(item.profit).toBe(4309 - 649 - 900)
            expect(item.is_archived).toBe(true)
            expect(item.is_synthesized).toBe(true)
        })

        it('ignores already existing round IDs in either Set or Array format', () => {
            const userHistories = [
                { round_id: 'r-1', total_amount: 100 },
                { round_id: 'r-2', total_amount: 200 }
            ]
            const existingArray = ['r-1', 'r-2']
            const result = synthesizeMissingRoundHistory(userHistories, existingArray, 'dealer-1')
            expect(result).toHaveLength(0)
        })

        it('returns empty array for empty inputs or null userHistories', () => {
            expect(synthesizeMissingRoundHistory([])).toEqual([])
            expect(synthesizeMissingRoundHistory(null)).toEqual([])
            expect(synthesizeMissingRoundHistory(undefined)).toEqual([])
        })
    })

    describe('isUpstreamPaymentMatch & filterUpstreamPaymentsForTransfer', () => {
        it('matches payments exactly by dealer name (case-insensitive)', () => {
            const payment = { upstream_dealer_name: 'พี่จิ๋ม อ้อมค่าย' }
            expect(isUpstreamPaymentMatch(payment, 'พี่จิ๋ม อ้อมค่าย', 2)).toBe(true)
            expect(isUpstreamPaymentMatch(payment, 'พี่จิ๋ม อ้อมค่าย  ', 2)).toBe(true)
            expect(isUpstreamPaymentMatch(payment, 'DealerB', 2)).toBe(false)
        })

        it('matches any round upstream payment when effectiveTransfersCount is 1', () => {
            const payment = { upstream_dealer_name: 'เจ้ามือรับตีออก', amount: 5605 }
            // Even if the transfer name is 'เจ้ามือ' or dealer name
            expect(isUpstreamPaymentMatch(payment, 'พี่จิ๋ม อ้อมค่าย', 1)).toBe(true)
            expect(isUpstreamPaymentMatch(payment, 'เจ้ามือ', 1)).toBe(true)
        })

        it('matches payments for fallback summary transfer "เจ้ามือ (สรุปในประวัติ)"', () => {
            const payment1 = { upstream_dealer_name: 'เจ้ามือรับตีออก', amount: 5605 }
            const payment2 = { upstream_dealer_name: 'พี่จิ๋ม', amount: 3000 }
            const payment3 = { upstream_dealer_name: null, amount: 2000 }

            expect(isUpstreamPaymentMatch(payment1, 'เจ้ามือ (สรุปในประวัติ)', 1)).toBe(true)
            expect(isUpstreamPaymentMatch(payment2, 'เจ้ามือ (สรุปในประวัติ)', 1)).toBe(true)
            expect(isUpstreamPaymentMatch(payment3, 'เจ้ามือ (สรุปในประวัติ)', 1)).toBe(true)
        })

        it('properly segregates payments when there are multiple transfers', () => {
            const payments = [
                { upstream_dealer_name: 'Dealer A', amount: 1000 },
                { upstream_dealer_name: 'Dealer B', amount: 2000 },
                { upstream_dealer_name: null, amount: 500 }
            ]

            const filteredA = filterUpstreamPaymentsForTransfer(payments, 'Dealer A', 2)
            expect(filteredA).toHaveLength(1)
            expect(filteredA[0].amount).toBe(1000)

            const filteredB = filterUpstreamPaymentsForTransfer(payments, 'Dealer B', 2)
            expect(filteredB).toHaveLength(1)
            expect(filteredB[0].amount).toBe(2000)
        })

        it('ensures calculateRoundOutstandingDetails and table row logic produce identical settled state for Thai historical round', () => {
            // Scenario from user screenshot:
            // Thai round 1 ก.ย. 2569
            // outAmt: 8608, comm: 3003, winnings: 0 -> net layoff = 5605 (Dealer owes upstream 5,605)
            // Recorded payment: 5,605 with upstream_dealer_name: 'เจ้ามือรับตีออก'
            const history = {
                id: 'history-thai-sep-1',
                lottery_type: 'thai',
                transferred_amount: 8608,
                upstream_commission: 3003,
                upstream_winnings: 0,
                total_amount: 46182,
                total_commission: 12621,
                total_payout: 3000
            }

            const userHistories = [
                { user_id: 'u1', total_amount: 46182, total_commission: 12621, total_winnings: 3000 }
            ]
            const memberPayments = [
                { user_id: 'u1', amount: 46182 - 12621 - 3000, direction: 'member_to_dealer' }
            ]
            const upstreamPayments = [
                {
                    upstream_dealer_name: 'เจ้ามือรับตีออก',
                    amount: 5605,
                    direction: 'dealer_to_upstream'
                }
            ]

            // 1. Header calculation: calculateRoundOutstandingDetails
            const headerResult = calculateRoundOutstandingDetails({
                history,
                userHistories,
                memberPayments,
                transfers: [], // Historical round has no individual transfers in bet_transfers
                upstreamPayments
            })

            expect(headerResult.isSettled).toBe(true)
            expect(headerResult.netOutstanding).toBe(0)
            expect(headerResult.dealerOwesUpstream).toBe(0)

            // 2. Table row calculation (simulating Dealer.jsx accordion row)
            const effectiveTransfers = [{
                dealerName: "เจ้ามือ (สรุปในประวัติ)",
                amount: 8608,
                commission_earned: 3003,
                winnings: 0
            }]

            const t = effectiveTransfers[0]
            const upstreamName = t.dealerName || "เจ้ามือ"
            const rowPayments = filterUpstreamPaymentsForTransfer(upstreamPayments, upstreamName, effectiveTransfers.length)
            const initBal = calculateUpstreamInitialBalance(t)
            const currBal = calculateUpstreamCurrentBalance(initBal, rowPayments)
            const status = getUpstreamSettlementStatus(currBal)

            // Both header and table MUST agree!
            expect(rowPayments).toHaveLength(1)
            expect(currBal).toBe(0)
            expect(status.isSettled).toBe(true)
            expect(status.formattedText).toBe('฿0')
        })

        it('preserves history.upstream_winnings when raw transfers exist but individual transfers have winnings: 0', () => {
            // Historical Thai round 1 Oct:
            // Outgoing total amount: 53,888, comm: 11,646, winnings: 1,500
            // Initial balance should be (53,888 - 11,646) - 1,500 = 40,742
            const history = {
                id: 'history-thai-oct-1',
                lottery_type: 'thai',
                transferred_amount: 53888,
                upstream_commission: 11646,
                upstream_winnings: 1500,
                total_amount: 531563,
                total_commission: 118332,
                total_payout: 231250
            }

            // Raw transfers from bet_transfers table (no winnings column in DB, so winnings = 0)
            const rawTransfers = [
                {
                    amount: 53888,
                    commission_earned: 11646,
                    bet_type: '2_top',
                    numbers: '01',
                    winnings: 0,
                    target_dealer_name: 'เจ้ามือรับส่ง'
                }
            ]

            const res = calculateRoundOutstandingDetails({
                history,
                userHistories: [],
                memberPayments: [],
                transfers: rawTransfers,
                upstreamPayments: []
            })

            // Dealer owes upstream 40,742 (NOT 42,242 which would happen if winnings were lost)
            expect(res.dealerOwesUpstream).toBe(40742)
        })

        it('correctly calculates Lao upstream fallback commission (25/120) and marks round as settled when fully paid', () => {
            // Scenario from user screenshots:
            // Lao round 26 Jan 2569: transferred_amount = 2760, upstream_commission in history is 0 or unrecorded.
            // Commission calculated with Lao fallback: 2760 * (25 / 120) = 575.
            // Upstream payment recorded: 2,185 (2760 - 575).
            const history = {
                id: 'round-lao-26-jan',
                lottery_type: 'lao',
                transferred_amount: 2760,
                upstream_commission: 0,
                upstream_winnings: 0
            }

            const transfers = [
                {
                    round_id: 'round-lao-26-jan',
                    amount: 2760,
                    dealerName: 'เจ้ามือ (สรุปในประวัติ)',
                    is_archived_summary: true,
                    commission_earned: 575,
                    winnings: 0
                }
            ]

            const upstreamPayments = [
                {
                    round_id: 'round-lao-26-jan',
                    amount: 2185,
                    upstream_dealer_name: 'เจ้ามือ (สรุปในประวัติ)',
                    direction: 'dealer_to_upstream'
                }
            ]

            const res = calculateRoundOutstandingDetails({
                history,
                userHistories: [],
                memberPayments: [],
                transfers,
                upstreamPayments
            })

            expect(res.dealerOwesUpstream).toBe(0)
            expect(res.upstreamOwesDealer).toBe(0)
            expect(res.netOutstanding).toBe(0)
            expect(res.isSettled).toBe(true)
        })

        it('correctly calculates Lao upstream fallback commission even when transfer has no commission_earned', () => {
            const history = {
                id: 'round-lao-7-feb',
                lottery_type: 'lao',
                transferred_amount: 240,
                upstream_commission: 0,
                upstream_winnings: 0
            }

            // Transfer without pre-computed commission
            const transfers = [
                {
                    round_id: 'round-lao-7-feb',
                    amount: 240,
                    target_dealer_name: 'เจ้ามือ (สรุปในประวัติ)',
                    winnings: 0
                }
            ]

            // 240 - Math.round(240 * (25 / 120) = 50) = 190
            const upstreamPayments = [
                {
                    round_id: 'round-lao-7-feb',
                    amount: 190,
                    upstream_dealer_name: 'เจ้ามือ (สรุปในประวัติ)',
                    direction: 'dealer_to_upstream'
                }
            ]

            const res = calculateRoundOutstandingDetails({
                history,
                userHistories: [],
                memberPayments: [],
                transfers,
                upstreamPayments
            })

            expect(res.dealerOwesUpstream).toBe(0)
            expect(res.upstreamOwesDealer).toBe(0)
            expect(res.netOutstanding).toBe(0)
            expect(res.isSettled).toBe(true)
        })
    })

    describe('calculateTransferWinning', () => {
        const winningNumbersThai = {
            '6_top': '402701',
            '3_top': '701',
            '2_top': '01',
            '2_bottom': '70'
        }

        it('calculates 2_top winning transfer correctly', () => {
            const transfer = { bet_type: '2_top', numbers: '01', amount: 10 }
            const win = calculateTransferWinning(transfer, winningNumbersThai, 'thai')
            expect(win).toBe(10 * 65) // 650
        })

        it('calculates 2_bottom winning transfer correctly', () => {
            const transfer = { bet_type: '2_bottom', numbers: '70', amount: 20 }
            const win = calculateTransferWinning(transfer, winningNumbersThai, 'thai')
            expect(win).toBe(20 * 65) // 1300
        })

        it('calculates 3_top winning transfer correctly with upstream custom payout', () => {
            const transfer = { bet_type: '3_top', numbers: '701', amount: 10 }
            const upstreamSettings = {
                thai: {
                    '3_top': { payout: 900 }
                }
            }
            const win = calculateTransferWinning(transfer, winningNumbersThai, 'thai', 120, null, upstreamSettings)
            expect(win).toBe(10 * 900) // 9000
        })

        it('calculates 2_bottom win with custom payout 70 (Thai lottery)', () => {
            const transfer = { bet_type: '2_bottom', numbers: '06', amount: 100, target_dealer_name: 'พี่จิ้ม อ้อมค่าย' }
            const upstreamSettings = [
                {
                    upstream_name: 'พี่จิ้ม อ้อมค่าย',
                    lottery_settings: {
                        thai: {
                            '2_bottom': { payout: 70, commission: 25 }
                        }
                    }
                }
            ]
            const win = calculateTransferWinning(transfer, { '2_bottom': '06' }, 'thai', 120, null, upstreamSettings)
            expect(win).toBe(7000) // 100 * 70 = 7000
        })

        it('returns 0 for non-winning transfer', () => {
            const transfer = { bet_type: '2_top', numbers: '99', amount: 100 }
            const win = calculateTransferWinning(transfer, winningNumbersThai, 'thai')
            expect(win).toBe(0)
        })
    })

    describe('isUpstreamPrizePayment & calculateUpstreamPrizeCollected', () => {
        it('identifies upstream prize payment correctly', () => {
            expect(isUpstreamPrizePayment(null)).toBe(false)
            expect(isUpstreamPrizePayment(undefined)).toBe(false)
            expect(isUpstreamPrizePayment({ payment_type: 'prize_collection', amount: 1500 })).toBe(true)
            expect(isUpstreamPrizePayment({ payment_type: 'net_settlement', amount: 1500 })).toBe(false)
            expect(isUpstreamPrizePayment({ notes: 'รับคืนเงินถูกรางวัลงวดนี้', amount: 1500 })).toBe(true)
            expect(isUpstreamPrizePayment({ notes: 'โอนเงิน prize payout', amount: 1500 })).toBe(true)
            expect(isUpstreamPrizePayment({ direction: 'upstream_to_dealer', amount: 1500 })).toBe(true)
            expect(isUpstreamPrizePayment({ direction: 'dealer_to_upstream', amount: 1500 })).toBe(false)
        })

        it('calculates total upstream prize collected correctly', () => {
            const payments = [
                { id: 1, payment_type: 'prize_collection', amount: 1500, direction: 'upstream_to_dealer' },
                { id: 2, payment_type: 'net_settlement', amount: 5000, direction: 'dealer_to_upstream' },
                { id: 3, notes: 'คืนรางวัลเพิ่ม', amount: 500, direction: 'upstream_to_dealer' }
            ]
            expect(calculateUpstreamPrizeCollected(payments)).toBe(2000)
            expect(calculateUpstreamPrizeCollected([])).toBe(0)
        })
    })

    describe('calculateUserRoundSummary', () => {
        it('returns zero values for empty or non-array submissions', () => {
            const empty = calculateUserRoundSummary({ lottery_type: 'lao' }, [])
            expect(empty).toEqual({
                totalEntries: 0,
                totalAmount: 0,
                totalCommission: 0,
                totalWinnings: 0,
                profitLoss: 0,
                winCount: 0
            })
            expect(calculateUserRoundSummary(null, null)).toEqual(empty)
        })

        it('calculates totals, commissions, winnings and profit/loss accurately', () => {
            const round = { lottery_type: 'thai' }
            const submissions = [
                {
                    amount: 100,
                    commission_amount: 15,
                    is_winner: false,
                    bet_type: '2_top'
                },
                {
                    amount: 200,
                    prize_amount: 14000,
                    is_winner: true,
                    bet_type: '2_bottom'
                }
            ]
            const summary = calculateUserRoundSummary(round, submissions, null)
            expect(summary.totalEntries).toBe(2)
            expect(summary.totalAmount).toBe(300)
            // Default commission for 2_top (15%) = 15; 2_bottom (15%) = 30 => total = 45 (or 15 + 30)
            expect(summary.totalCommission).toBe(45)
            expect(summary.totalWinnings).toBe(14000)
            expect(summary.winCount).toBe(1)
            // profitLoss = 14000 + 45 - 300 = 13745
            expect(summary.profitLoss).toBe(13745)
        })

        it('supports Lao 4_set prize calculation with multiple sets', () => {
            const round = { lottery_type: 'lao', set_prices: { '4_top': 120 } }
            const submissions = [
                {
                    amount: 240, // 2 sets
                    prize_amount: 100000, // per single set
                    is_winner: true,
                    bet_type: '4_set'
                }
            ]
            const summary = calculateUserRoundSummary(round, submissions, null)
            expect(summary.totalAmount).toBe(240)
            // 2 sets * 100000 = 200000
            expect(summary.totalWinnings).toBe(200000)
            // 2 sets * 25 default commission = 50
            expect(summary.totalCommission).toBe(50)
            expect(summary.profitLoss).toBe(200000 + 50 - 240)
        })
    })

    describe('Multi-upstream dealer commission reconciliation', () => {
        it('preserves each upstream dealer commission when multiple upstream dealers have different commission rates', () => {
            // Reproduces real-world Thai lottery round where:
            // - พี่จิมมี่: 2-digit (15%) + 3-digit (30%) => total 16,979, comm 3,893, winnings 304,150
            //   => net upstream owes dealer = 304,150 + 3,893 - 16,979 = 291,064
            // - เสี่ยเกมส์: 3-digit (30%) => total 10,914, comm 3,274, winnings 0
            //   => net dealer owes upstream = 10,914 - 3,274 = 7,640
            // Total upstream_commission in round_history = 3,893 + 3,274 = 7,167
            const history = {
                id: 'round-thai-17dec',
                lottery_type: 'thai',
                total_entries: 0,
                total_amount: 0,
                transferred_amount: 27893,
                upstream_commission: 7167,
                upstream_winnings: 304150
            }
            const upstreamSettings = {
                'พี่จิมมี่': {
                    thai: {
                        '2_top': { commission: 15, payout: 65 },
                        '3_top': { commission: 30, payout: 550 }
                    }
                },
                'เสี่ยเกมส์': {
                    thai: {
                        '3_top': { commission: 30, payout: 550 }
                    }
                }
            }
            const transfers = [
                { target_dealer_name: 'พี่จิมมี่', bet_type: '2_top', amount: 8000, winnings: 0 }, // 15% => 1200
                { target_dealer_name: 'พี่จิมมี่', bet_type: '3_top', amount: 8979, winnings: 304150 }, // 30% => 2693.7 => total 3893.7 -> 3893
                { target_dealer_name: 'เสี่ยเกมส์', bet_type: '3_top', amount: 10914, winnings: 0 } // 30% => 3274.2 -> 3274
            ]
            const details = calculateRoundOutstandingDetails({
                history,
                userHistories: [],
                memberPayments: [],
                transfers,
                upstreamPayments: [],
                upstreamSettings
            })
            // Before fix, amount-based split gave พี่จิมมี่ 4,363 (+470 error) -> upstreamOwesDealer = 291,534 instead of 291,064
            expect(details.upstreamOwesDealer).toBe(291064)
            expect(details.dealerOwesUpstream).toBe(7640)
        })
    })
})


