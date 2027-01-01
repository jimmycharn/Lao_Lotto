import { describe, it, expect } from 'vitest'
import {
    calculateOffsetSummary,
    allocateCrossRoundOffsetPayments,
    findMemberPastUnpaidRounds,
    findUpstreamPastUnpaidRounds,
    getRoundCloseDate,
    calculateCrossRoundPaymentSummary,
    allocateSettlementPaymentsByMode,
    parsePaymentNotes,
    buildPaymentNotes,
    extractLeadingSenderBank,
    formatThaiDate,
    formatThaiDateDDMMYYYY,
    normalizeThaiName,
    isMatchingUpstreamDealer,
    isAutoSlipPayment,
    isOtherDiscountPayment,
    getSenderBankShortName,
    getSlipTransferTime,
    isPromptPayReceiver,
    getSlipDestinationAccountNote,
    isPaymentMatchingRound
} from './crossRoundOffsetCalculator'

describe('crossRoundOffsetCalculator', () => {
    describe('getRoundCloseDate', () => {
        it('prioritizes close_time over round_date and open_time', () => {
            const round = {
                id: 'r-1',
                open_date: '2026-04-15',
                open_time: '2026-04-15T08:00:00+07:00',
                round_date: '2026-04-15', // incorrectly set to open_date
                close_time: '2026-04-16T15:30:00+07:00'
            }
            expect(getRoundCloseDate(round)).toBe('2026-04-16')
        })

        it('prioritizes close_date over round_date', () => {
            const round = {
                id: 'r-2',
                round_date: '2026-05-15',
                close_date: '2026-05-16'
            }
            expect(getRoundCloseDate(round)).toBe('2026-05-16')
        })

        it('extracts date in Asia/Bangkok timezone correctly', () => {
            // 2026-04-16 08:30:00 UTC is 2026-04-16 15:30:00 Bangkok
            expect(getRoundCloseDate('2026-04-16T08:30:00Z')).toBe('2026-04-16')
            // Exact YYYY-MM-DD string returns directly
            expect(getRoundCloseDate('2026-06-01')).toBe('2026-06-01')
        })

        it('falls back to round_date if no close_time or close_date', () => {
            expect(getRoundCloseDate({ round_date: '2026-07-01' })).toBe('2026-07-01')
        })

        it('returns empty string for empty or invalid input', () => {
            expect(getRoundCloseDate(null)).toBe('')
            expect(getRoundCloseDate(undefined)).toBe('')
            expect(getRoundCloseDate('')).toBe('')
        })
    })
    describe('calculateOffsetSummary', () => {
        it('calculates debt > prize correctly (member pays dealer difference)', () => {
            const result = calculateOffsetSummary({
                pastDebtTotal: 4000,
                prizeAmount: 3000,
                slipAmount: 1000
            })
            expect(result.netDifference).toBe(1000)
            expect(result.direction).toBe('member_to_dealer')
            expect(result.isExactMatch).toBe(false)
            expect(result.suggestedSlipAmount).toBe(1000)
        })

        it('calculates prize > debt correctly (dealer pays member difference)', () => {
            const result = calculateOffsetSummary({
                pastDebtTotal: 2000,
                prizeAmount: 5000,
                slipAmount: 3000
            })
            expect(result.netDifference).toBe(-3000)
            expect(result.direction).toBe('dealer_to_member')
            expect(result.isExactMatch).toBe(false)
            expect(result.suggestedSlipAmount).toBe(3000)
        })

        it('calculates exact match debt === prize correctly', () => {
            const result = calculateOffsetSummary({
                pastDebtTotal: 3000,
                prizeAmount: 3000,
                slipAmount: 0
            })
            expect(result.netDifference).toBe(0)
            expect(result.direction).toBe('even')
            expect(result.isExactMatch).toBe(true)
            expect(result.suggestedSlipAmount).toBe(0)
        })

        it('handles null, undefined, or string inputs gracefully', () => {
            const result = calculateOffsetSummary({
                pastDebtTotal: '4000',
                prizeAmount: null,
                slipAmount: undefined
            })
            expect(result.pastDebtTotal).toBe(4000)
            expect(result.prizeAmount).toBe(0)
            expect(result.netDifference).toBe(4000)
            expect(result.direction).toBe('member_to_dealer')
        })
    })

    describe('allocateCrossRoundOffsetPayments', () => {
        it('allocates payment across single past round for member', () => {
            const pastRounds = [
                { roundId: 'round-1', roundDate: '2026-08-16', debt: 4000, lotteryType: 'lao' }
            ]
            const currentRound = { id: 'round-2', roundDate: '2026-09-01', lotteryType: 'lao' }

            const allocation = allocateCrossRoundOffsetPayments({
                selectedPastRounds: pastRounds,
                offsetPrizeAmount: 3000,
                actualSlipAmount: 1000,
                paidAt: '2026-09-10',
                currentRound,
                memberUserId: 'user-1',
                dealerId: 'dealer-1',
                isUpstream: false
            })

            expect(allocation.currentRoundPayment).toMatchObject({
                round_id: 'round-2',
                payment_type: 'prize_payout',
                direction: 'dealer_to_member',
                amount: 3000,
                paid_at: '2026-09-10'
            })
            expect(allocation.pastRoundPayments).toHaveLength(1)
            expect(allocation.pastRoundPayments[0]).toMatchObject({
                round_id: 'round-1',
                payment_type: 'net_settlement',
                direction: 'member_to_dealer',
                amount: 4000,
                paid_at: '2026-09-10'
            })
        })

        it('allocates payment sequentially (FIFO) across multiple past rounds', () => {
            const pastRounds = [
                { roundId: 'round-1', roundDate: '2026-08-01', debt: 1500, lotteryType: 'lao' },
                { roundId: 'round-2', roundDate: '2026-08-16', debt: 2500, lotteryType: 'lao' }
            ]
            const currentRound = { id: 'round-3', roundDate: '2026-09-01', lotteryType: 'lao' }

            const allocation = allocateCrossRoundOffsetPayments({
                selectedPastRounds: pastRounds,
                offsetPrizeAmount: 3000,
                actualSlipAmount: 1000, // Total funds = 4000
                paidAt: '2026-09-10',
                currentRound,
                memberUserId: 'user-1',
                dealerId: 'dealer-1',
                isUpstream: false
            })

            expect(allocation.pastRoundPayments).toHaveLength(2)
            expect(allocation.pastRoundPayments[0].amount).toBe(1500)
            expect(allocation.pastRoundPayments[0].round_id).toBe('round-1')
            expect(allocation.pastRoundPayments[1].amount).toBe(2500)
            expect(allocation.pastRoundPayments[1].round_id).toBe('round-2')
        })

        it('allocates partial payment when funds are less than total debt', () => {
            const pastRounds = [
                { roundId: 'round-1', roundDate: '2026-08-01', debt: 2000, lotteryType: 'lao' },
                { roundId: 'round-2', roundDate: '2026-08-16', debt: 3000, lotteryType: 'lao' }
            ]
            const currentRound = { id: 'round-3', roundDate: '2026-09-01', lotteryType: 'lao' }

            // Available funds = 3000 (prize 3000 + slip 0)
            const allocation = allocateCrossRoundOffsetPayments({
                selectedPastRounds: pastRounds,
                offsetPrizeAmount: 3000,
                actualSlipAmount: 0,
                paidAt: '2026-09-10',
                currentRound,
                memberUserId: 'user-1',
                dealerId: 'dealer-1',
                isUpstream: false
            })

            expect(allocation.pastRoundPayments).toHaveLength(2)
            expect(allocation.pastRoundPayments[0].amount).toBe(2000) // Clears round-1 completely
            expect(allocation.pastRoundPayments[1].amount).toBe(1000) // Partially clears round-2
        })

        it('does NOT create currentRoundPayment (prize_payout) when selectedPastRounds has 0 debt (Pee Rung case)', () => {
            const currentRound = { id: 'round-22', roundDate: '2026-10-22', lotteryType: 'lao' }

            const allocation = allocateCrossRoundOffsetPayments({
                selectedPastRounds: [], // No past debts
                offsetPrizeAmount: 3000,
                actualSlipAmount: 254,
                paidAt: '2026-10-23',
                currentRound,
                memberUserId: 'u-rung',
                dealerId: 'dealer-1',
                isUpstream: false
            })

            // When no past debts are being offset, prizeUsedForPast is 0, so NO prize_payout should be created!
            expect(allocation.currentRoundPayment).toBeNull()
            expect(allocation.pastRoundPayments).toHaveLength(0)
        })

        it('handles upstream cross-round offset correctly with prize_collection and dealer_to_upstream', () => {
            const pastRounds = [
                { roundId: 'round-1', roundDate: '2026-08-16', debt: 2500, lotteryType: 'lao' }
            ]
            const currentRound = { id: 'round-2', roundDate: '2026-09-01', lotteryType: 'lao' }

            const allocation = allocateCrossRoundOffsetPayments({
                selectedPastRounds: pastRounds,
                offsetPrizeAmount: 2500,
                actualSlipAmount: 0,
                paidAt: '2026-09-10',
                currentRound,
                memberUserId: null,
                dealerId: 'dealer-1',
                isUpstream: true,
                upstreamDealerName: 'เจ๊ณี'
            })

            expect(allocation.currentRoundPayment).toMatchObject({
                round_id: 'round-2',
                payment_type: 'prize_collection',
                direction: 'upstream_to_dealer',
                amount: 2500
            })
            expect(allocation.pastRoundPayments[0]).toMatchObject({
                round_id: 'round-1',
                payment_type: 'net_settlement',
                direction: 'dealer_to_upstream',
                amount: 2500
            })
        })

        it('prioritizes round_id over history id and ensures valid ISO round_date', () => {
            const pastRounds = [
                { roundId: 'round-1', roundDate: '2026-08-01', debt: 2600, lotteryType: 'thai' }
            ]
            const currentRound = {
                id: 'history-row-id-123',
                round_id: 'actual-round-uuid-456',
                close_time: '2026-08-16T15:30:00+07:00',
                round_date: '2026-08-15',
                lottery_type: 'thai'
            }

            const allocation = allocateCrossRoundOffsetPayments({
                selectedPastRounds: pastRounds,
                offsetPrizeAmount: 12000,
                actualSlipAmount: 9400,
                paidAt: '2026-08-16',
                currentRound,
                memberUserId: 'user-ja-kuza',
                dealerId: 'dealer-main',
                isUpstream: false
            })

            expect(allocation.currentRoundPayment.round_id).toBe('actual-round-uuid-456')
            expect(allocation.currentRoundPayment.round_date).toBe('2026-08-16')
            expect(allocation.pastRoundPayments[0].round_id).toBe('round-1')
            expect(allocation.pastRoundPayments[0].round_date).toBe('2026-08-01')
            expect(allocation.pastRoundPayments[0].amount).toBe(2600)
            expect(allocation.pastRoundPayments[0].notes).toContain('หักล้างรางวัลจากงวด 2026-08-16')
        })

        it('allocates full prize in currentRoundPayment when current round prize > past debts and excess is paid via slip (Khun Nam case)', () => {
            const pastRounds = [
                { roundId: 'round-16-oct', roundDate: '2026-10-16', debt: 41331, lotteryType: 'thai' }
            ]
            const currentRound = {
                id: 'round-01-nov',
                round_id: 'round-01-nov',
                round_date: '2026-11-01',
                lottery_type: 'thai'
            }

            const allocation = allocateCrossRoundOffsetPayments({
                selectedPastRounds: pastRounds,
                offsetPrizeAmount: 48500,
                actualSlipAmount: 7169, // 48,500 - 41,331 = 7,169
                paidAt: '2026-11-01',
                currentRound,
                memberUserId: 'user-nam-10039',
                dealerId: 'dealer-game',
                isUpstream: false
            })

            // Current round must record full prize payout of ฿48,500 (฿41,331 offset + ฿7,169 slip)
            expect(allocation.currentRoundPayment).toMatchObject({
                round_id: 'round-01-nov',
                payment_type: 'prize_payout',
                direction: 'dealer_to_member',
                amount: 48500,
                paid_at: '2026-11-01'
            })

            // Past round must record debt clearance of ฿41,331
            expect(allocation.pastRoundPayments).toHaveLength(1)
            expect(allocation.pastRoundPayments[0]).toMatchObject({
                round_id: 'round-16-oct',
                payment_type: 'net_settlement',
                direction: 'member_to_dealer',
                amount: 41331,
                paid_at: '2026-11-01'
            })
        })
    })

    describe('findMemberPastUnpaidRounds', () => {
        it('returns only past rounds where member has positive unpaid debt', () => {
            const userHistories = [
                // Past round 1: Sales 5000, comm 1000, win 0 -> Debt 4000. No payments -> Still owes 4000
                { round_id: 'r-1', user_id: 'u-1', total_amount: 5000, total_commission: 1000, total_winnings: 0, round_date: '2026-08-01', lottery_type: 'lao' },
                // Past round 2: Sales 3000, comm 500, win 2500 -> Initial 0 -> Settled
                { round_id: 'r-2', user_id: 'u-1', total_amount: 3000, total_commission: 500, total_winnings: 2500, round_date: '2026-08-16', lottery_type: 'lao' },
                // Past round 3: Sales 2000, comm 200, win 0 -> Initial 1800. Paid 1800 -> Settled
                { round_id: 'r-3', user_id: 'u-1', total_amount: 2000, total_commission: 200, total_winnings: 0, round_date: '2026-08-20', lottery_type: 'lao' },
                // Current round (should be excluded)
                { round_id: 'r-4', user_id: 'u-1', total_amount: 2000, total_commission: 200, total_winnings: 3000, round_date: '2026-09-01', lottery_type: 'lao' },
                // Other user
                { round_id: 'r-1', user_id: 'u-2', total_amount: 5000, total_commission: 0, total_winnings: 0, round_date: '2026-08-01', lottery_type: 'lao' }
            ]

            const memberPayments = [
                { round_id: 'r-3', user_id: 'u-1', amount: 1800, direction: 'member_to_dealer' }
            ]

            const unpaid = findMemberPastUnpaidRounds({
                userId: 'u-1',
                currentRoundId: 'r-4',
                currentRoundDate: '2026-09-01',
                userHistories,
                memberPayments
            })

            expect(unpaid).toHaveLength(1)
            expect(unpaid[0]).toEqual({
                roundId: 'r-1',
                roundDate: '2026-08-01',
                lotteryType: 'lao',
                debt: 4000
            })
        })

        it('calculates member debt with 20% commission fallback when past round has 0 or null commission (e.g. 510 -> 408)', () => {
            const userHistories = [
                // พี่แตง: Sales 510, comm 0 (from older round history), win 0 -> debt should be 510 - 102 = 408
                { round_id: 'r-24jan', user_id: 'u-tang', total_amount: 510, total_commission: 0, total_winnings: 0, round_date: '2026-01-24', lottery_type: 'lao' }
            ]

            const unpaid = findMemberPastUnpaidRounds({
                userId: 'u-tang',
                currentRoundId: 'r-26jan',
                currentRoundDate: '2026-01-26',
                userHistories,
                memberPayments: []
            })

            expect(unpaid).toHaveLength(1)
            expect(unpaid[0]).toEqual({
                roundId: 'r-24jan',
                roundDate: '2026-01-24',
                lotteryType: 'lao',
                debt: 408
            })
        })

        it('includes past rounds where member has negative balance (unpaid prize credit) like จา คูซ่า (-7533)', () => {
            const userHistories = [
                // Round 2026-08-01: Debt 4000
                { round_id: 'r-1', user_id: 'u-jakusa', total_amount: 5000, total_commission: 1000, total_winnings: 0, round_date: '2026-08-01', lottery_type: 'thai' },
                // Round 2026-08-16 (16-8-69): Sales 5020, comm 553, win 12000 -> Initial -7533 (Dealer owes member)
                { round_id: 'r-2', user_id: 'u-jakusa', total_amount: 5020, total_commission: 553, total_winnings: 12000, round_date: '2026-08-16', lottery_type: 'thai' }
            ]

            const unpaid = findMemberPastUnpaidRounds({
                userId: 'u-jakusa',
                currentRoundId: 'r-current',
                currentRoundDate: '2026-09-01',
                userHistories,
                memberPayments: []
            })

            expect(unpaid).toHaveLength(2)
            // Must be sorted descending (most recent 2026-08-16 first, then 2026-08-01)
            expect(unpaid[0].roundDate).toBe('2026-08-16')
            expect(unpaid[0].debt).toBe(-7533)
            expect(unpaid[1].roundDate).toBe('2026-08-01')
            expect(unpaid[1].debt).toBe(4000)
        })

        it('sorts past unpaid rounds descending (most recent past round on top)', () => {
            const userHistories = [
                { round_id: 'r-1', user_id: 'u-1', total_amount: 1000, total_commission: 0, total_winnings: 0, round_date: '2026-07-01' },
                { round_id: 'r-2', user_id: 'u-1', total_amount: 1000, total_commission: 0, total_winnings: 0, round_date: '2026-08-16' },
                { round_id: 'r-3', user_id: 'u-1', total_amount: 1000, total_commission: 0, total_winnings: 0, round_date: '2026-07-16' }
            ]

            const unpaid = findMemberPastUnpaidRounds({
                userId: 'u-1',
                userHistories
            })

            expect(unpaid.map(r => r.roundDate)).toEqual([
                '2026-08-16',
                '2026-07-16',
                '2026-07-01'
            ])
        })

        it('resolves correct close date from roundHistory if user_round_history had open_date', () => {
            const userHistories = [
                { round_id: 'r-1', user_id: 'u-1', total_amount: 5000, total_commission: 1000, total_winnings: 0, round_date: '2026-04-15', lottery_type: 'thai' }
            ]
            const roundHistory = [
                { id: 'r-1', round_date: '2026-04-15', close_time: '2026-04-16T15:30:00+07:00' }
            ]

            const unpaid = findMemberPastUnpaidRounds({
                userId: 'u-1',
                userHistories,
                roundHistory
            })

            expect(unpaid).toHaveLength(1)
            expect(unpaid[0].roundDate).toBe('2026-04-16')
        })

        it('filters past unpaid rounds by specified lotteryType (e.g. only lao)', () => {
            const userHistories = [
                { round_id: 'r-lao-1', user_id: 'u-1', total_amount: 5000, total_commission: 1000, total_winnings: 0, round_date: '2026-08-01', lottery_type: 'lao' },
                { round_id: 'r-thai-1', user_id: 'u-1', total_amount: 3000, total_commission: 600, total_winnings: 0, round_date: '2026-08-16', lottery_type: 'thai' },
                { round_id: 'r-lao-2', user_id: 'u-1', total_amount: 2000, total_commission: 400, total_winnings: 0, round_date: '2026-08-20', lottery_type: 'lao' }
            ]

            const laoOnly = findMemberPastUnpaidRounds({
                userId: 'u-1',
                userHistories,
                lotteryType: 'lao'
            })

            expect(laoOnly).toHaveLength(2)
            expect(laoOnly.every(r => r.lotteryType === 'lao')).toBe(true)
            expect(laoOnly.map(r => r.roundId)).toEqual(['r-lao-2', 'r-lao-1'])

            const thaiOnly = findMemberPastUnpaidRounds({
                userId: 'u-1',
                userHistories,
                lotteryType: 'thai'
            })

            expect(thaiOnly).toHaveLength(1)
            expect(thaiOnly[0].roundId).toBe('r-thai-1')

            const allRounds = findMemberPastUnpaidRounds({
                userId: 'u-1',
                userHistories,
                lotteryType: 'all'
            })

            expect(allRounds).toHaveLength(3)
        })

        it('resolves lotteryType from roundHistory when filtering if userHistories item lacks lottery_type', () => {
            const userHistories = [
                { round_id: 'r-lao-1', user_id: 'u-1', total_amount: 1000, total_commission: 200, total_winnings: 0, round_date: '2026-08-01' },
                { round_id: 'r-thai-1', user_id: 'u-1', total_amount: 2000, total_commission: 400, total_winnings: 0, round_date: '2026-08-16' }
            ]
            const roundHistory = [
                { id: 'r-lao-1', lottery_type: 'lao' },
                { id: 'r-thai-1', lottery_type: 'thai' }
            ]

            const filtered = findMemberPastUnpaidRounds({
                userId: 'u-1',
                userHistories,
                roundHistory,
                lotteryType: 'lao'
            })

            expect(filtered).toHaveLength(1)
            expect(filtered[0].roundId).toBe('r-lao-1')
            expect(filtered[0].lotteryType).toBe('lao')
        })
    })

    describe('findUpstreamPastUnpaidRounds', () => {
        it('returns only past rounds where dealer owes upstream debt and sorts descending', () => {
            const transfers = [
                // Past round 1: amount 5000, comm 500, win 0 -> Layoff 4500 - 0 = 4500 debt
                { round_id: 'r-1', target_dealer_name: 'เฮียเบิร์ด', amount: 5000, commission_earned: 500, winnings: 0, round_date: '2026-08-01', lottery_type: 'lao' },
                // Past round 2: more recent
                { round_id: 'r-3', target_dealer_name: 'เฮียเบิร์ด', amount: 3000, commission_earned: 300, winnings: 0, round_date: '2026-08-16', lottery_type: 'lao' },
                // Current round (should be excluded)
                { round_id: 'r-2', target_dealer_name: 'เฮียเบิร์ด', amount: 3000, commission_earned: 300, winnings: 5000, round_date: '2026-09-01', lottery_type: 'lao' }
            ]

            const upstreamPayments = []

            const unpaid = findUpstreamPastUnpaidRounds({
                dealerName: 'เฮียเบิร์ด',
                currentRoundId: 'r-2',
                currentRoundDate: '2026-09-01',
                transfers,
                upstreamPayments
            })

            expect(unpaid).toHaveLength(2)
            expect(unpaid[0].roundDate).toBe('2026-08-16')
            expect(unpaid[1].roundDate).toBe('2026-08-01')
        })

        it('resolves correct close date from roundHistory for upstream rounds', () => {
            const transfers = [
                { round_id: 'r-1', target_dealer_name: 'เฮียเบิร์ด', amount: 5000, commission_earned: 500, winnings: 0, round_date: '2026-05-15', lottery_type: 'thai' }
            ]
            const roundHistory = [
                { id: 'r-1', round_date: '2026-05-15', close_time: '2026-05-16T15:30:00+07:00' }
            ]

            const unpaid = findUpstreamPastUnpaidRounds({
                dealerName: 'เฮียเบิร์ด',
                transfers,
                roundHistory
            })

            expect(unpaid).toHaveLength(1)
            expect(unpaid[0].roundDate).toBe('2026-05-16')
        })

        it('filters past upstream unpaid rounds by specified lotteryType (e.g. only thai)', () => {
            const transfers = [
                { round_id: 'r-lao-1', target_dealer_name: 'เฮียเบิร์ด', amount: 5000, commission_earned: 500, winnings: 0, round_date: '2026-08-01', lottery_type: 'lao' },
                { round_id: 'r-thai-1', target_dealer_name: 'เฮียเบิร์ด', amount: 4000, commission_earned: 400, winnings: 0, round_date: '2026-08-16', lottery_type: 'thai' }
            ]

            const thaiOnly = findUpstreamPastUnpaidRounds({
                dealerName: 'เฮียเบิร์ด',
                transfers,
                lotteryType: 'thai'
            })

            expect(thaiOnly).toHaveLength(1)
            expect(thaiOnly[0].roundId).toBe('r-thai-1')
            expect(thaiOnly[0].lotteryType).toBe('thai')

            const allRounds = findUpstreamPastUnpaidRounds({
                dealerName: 'เฮียเบิร์ด',
                transfers,
                lotteryType: 'all'
            })

            expect(allRounds).toHaveLength(2)
        })

        it('matches upstream dealer with tone mark and vowel variations (e.g. พี่จิ๋ม vs พี่จิ้ม)', () => {
            const transfers = [
                { round_id: 'r-past-1', target_dealer_name: 'พี่จิ้ม อ้อมค่าย', amount: 7447, commission_earned: 2561, winnings: 0, round_date: '2026-09-16', lottery_type: 'thai' }
            ]

            const unpaid = findUpstreamPastUnpaidRounds({
                dealerName: 'พี่จิ๋ม อ้อมค่าย',
                currentRoundId: 'r-current',
                currentRoundDate: '2026-10-01',
                transfers
            })

            expect(unpaid).toHaveLength(1)
            expect(unpaid[0].roundId).toBe('r-past-1')
            expect(unpaid[0].debt).toBe(4886) // 7447 - 2561 = 4886
        })

        it('matches upstream dealer via joined upstream_dealer.full_name', () => {
            const transfers = [
                {
                    round_id: 'r-past-2',
                    upstream_dealer_id: 'up-123',
                    upstream_dealer: { full_name: 'พี่จิ๋ม อ้อมค่าย' },
                    amount: 5000,
                    commission_earned: 1000,
                    winnings: 0,
                    round_date: '2026-09-16',
                    lottery_type: 'thai'
                }
            ]

            const unpaid = findUpstreamPastUnpaidRounds({
                dealerName: 'พี่จิ้ม อ้อมค่าย',
                currentRoundId: 'r-current',
                transfers,
                targetTransfer: { upstream_dealer_id: 'up-123' }
            })

            expect(unpaid).toHaveLength(1)
            expect(unpaid[0].roundId).toBe('r-past-2')
            expect(unpaid[0].debt).toBe(4000)
        })

        it('discovers past unpaid rounds from roundHistory when bet_transfers was deleted/archived', () => {
            const roundHistory = [
                {
                    round_id: 'r-archived-1',
                    round_date: '2026-09-01',
                    lottery_type: 'thai',
                    transferred_amount: 10000,
                    upstream_commission: 2000,
                    upstream_winnings: 0
                }
            ]
            const upstreamPayments = [
                {
                    round_id: 'r-archived-1',
                    upstream_dealer_name: 'พี่จิ๋ม อ้อมค่าย',
                    amount: 3000,
                    payment_type: 'net_settlement',
                    direction: 'dealer_to_upstream'
                }
            ]

            const unpaid = findUpstreamPastUnpaidRounds({
                dealerName: 'พี่จิ๋ม อ้อมค่าย',
                currentRoundId: 'r-current',
                currentRoundDate: '2026-10-01',
                transfers: [], // bet_transfers was cleaned up/archived
                upstreamPayments,
                roundHistory
            })

            expect(unpaid).toHaveLength(1)
            expect(unpaid[0].roundId).toBe('r-archived-1')
            // Initial balance = 10000 - 2000 = 8000; paid = 3000; remaining debt = 5000
            expect(unpaid[0].debt).toBe(5000)
        })

        it('reconciles commission_earned and winnings from roundHistory when dynamic transfers commission differs (e.g. 13232 vs 13189)', () => {
            const transfers = [
                {
                    round_id: 'r-16mar',
                    target_dealer_name: 'เจ้ามือ (สรุปในประวัติ)',
                    amount: 17643,
                    commission_earned: 4454, // Dynamic ticket recalculation
                    winnings: 0,
                    round_date: '2026-03-16',
                    lottery_type: 'thai'
                }
            ]
            const roundHistory = [
                {
                    round_id: 'r-16mar',
                    round_date: '2026-03-16',
                    lottery_type: 'thai',
                    transferred_amount: 17643,
                    upstream_commission: 4411, // Authoritative archived round snapshot
                    upstream_winnings: 9000
                }
            ]
            const upstreamPayments = [
                {
                    round_id: 'r-16mar',
                    upstream_dealer_name: 'เจ้ามือ (สรุปในประวัติ)',
                    amount: 9000,
                    payment_type: 'prize_collection',
                    direction: 'upstream_to_dealer'
                }
            ]

            const unpaid = findUpstreamPastUnpaidRounds({
                dealerName: 'เจ้ามือ (สรุปในประวัติ)',
                currentRoundId: 'r-1apr',
                currentRoundDate: '2026-04-01',
                transfers,
                upstreamPayments,
                roundHistory
            })

            expect(unpaid).toHaveLength(1)
            expect(unpaid[0].roundId).toBe('r-16mar')
            expect(unpaid[0].debt).toBe(13232) // Not 13189
        })
    })

    describe('normalizeThaiName & isMatchingUpstreamDealer', () => {
        it('normalizes Thai tone marks and upper vowels consistently', () => {
            expect(normalizeThaiName('พี่จิ๋ม')).toBe(normalizeThaiName('พี่จิ้ม'))
            expect(normalizeThaiName('พี่จิ๋ม อ้อมค่าย')).toBe(normalizeThaiName('พี่จิ้มอ้อมค่าย'))
            expect(normalizeThaiName('พี่จึ๋ม')).toBe(normalizeThaiName('พี่จิ๋ม'))
            expect(normalizeThaiName('')).toBe('')
            expect(normalizeThaiName(null)).toBe('')
        })

        it('matches candidates across tone marks, prefixes, and keywords', () => {
            expect(isMatchingUpstreamDealer({ target_dealer_name: 'พี่จิ้ม อ้อมค่าย' }, 'พี่จิ๋ม อ้อมค่าย')).toBe(true)
            expect(isMatchingUpstreamDealer({ upstream_dealer_name: 'อ้อมค่าย' }, 'พี่จิ๋ม อ้อมค่าย')).toBe(true)
            expect(isMatchingUpstreamDealer({ upstream_dealer: { full_name: 'พี่จิ้ม อ้อมค่าย' } }, 'พี่จิ๋ม')).toBe(true)
            expect(isMatchingUpstreamDealer({ target_dealer_name: 'เจ้ามือรับตีออก' }, 'พี่จิ๋ม')).toBe(true)
            expect(isMatchingUpstreamDealer({ target_dealer_name: 'คนละคน' }, 'พี่จิ๋ม')).toBe(false)
        })
    })

    describe('calculateCrossRoundPaymentSummary', () => {
        const pastRounds = [
            { roundId: 'r-1', debt: 1000 },
            { roundId: 'r-2', debt: 500 }
        ]

        it('calculates current_debt mode correctly', () => {
            const summary = calculateCrossRoundPaymentSummary({
                mode: 'current_debt',
                currentBalance: 2500,
                currentWinnings: 1000,
                selectedPastRounds: pastRounds
            })
            expect(summary.mode).toBe('current_debt')
            expect(summary.suggestedSlipAmount).toBe(2500)
            expect(summary.direction).toBe('member_to_dealer')
            expect(summary.pastDebtsTotal).toBe(0)
        })

        it('calculates current_prize mode correctly', () => {
            const summary = calculateCrossRoundPaymentSummary({
                mode: 'current_prize',
                currentBalance: 2500,
                currentWinnings: 3000,
                selectedPastRounds: pastRounds
            })
            expect(summary.mode).toBe('current_prize')
            expect(summary.suggestedSlipAmount).toBe(3000)
            expect(summary.direction).toBe('dealer_to_member')
        })

        it('respects availableWinnings = 0 when prize was already paid in full (does NOT fallback to currentWinnings)', () => {
            const summary = calculateCrossRoundPaymentSummary({
                mode: 'current_prize',
                currentBalance: 1064,
                currentWinnings: 7000,
                availableWinnings: 0,
                selectedPastRounds: []
            })
            expect(summary.mode).toBe('current_prize')
            expect(summary.currentRoundPrize).toBe(0)
            expect(summary.suggestedSlipAmount).toBe(0)
            expect(summary.netDifference).toBe(0)
        })

        it('respects partial availableWinnings (e.g. 2000 of 7000 remaining)', () => {
            const summary = calculateCrossRoundPaymentSummary({
                mode: 'current_prize',
                currentBalance: 0,
                currentWinnings: 7000,
                availableWinnings: 2000,
                selectedPastRounds: []
            })
            expect(summary.mode).toBe('current_prize')
            expect(summary.currentRoundPrize).toBe(2000)
            expect(summary.suggestedSlipAmount).toBe(2000)
            expect(summary.direction).toBe('dealer_to_member')
        })

        it('calculates offset_prize_past_debt mode correctly', () => {
            const summary = calculateCrossRoundPaymentSummary({
                mode: 'offset_prize_past_debt',
                currentBalance: 500,
                currentWinnings: 1000,
                selectedPastRounds: pastRounds // total debt = 1500
            })
            expect(summary.mode).toBe('offset_prize_past_debt')
            expect(summary.suggestedSlipAmount).toBe(500) // 1500 - 1000 = 500
            expect(summary.direction).toBe('member_to_dealer')
        })

        it('calculates combine_all mode correctly', () => {
            const summary = calculateCrossRoundPaymentSummary({
                mode: 'combine_all',
                currentBalance: 2000,
                currentWinnings: 0,
                selectedPastRounds: pastRounds // total debt = 1500
            })
            expect(summary.mode).toBe('combine_all')
            expect(summary.suggestedSlipAmount).toBe(3500) // 2000 + 1500 = 3500
            expect(summary.direction).toBe('member_to_dealer')
        })

        it('calculates isUpstream modes with correct labels and directions', () => {
            const prizeSummary = calculateCrossRoundPaymentSummary({
                mode: 'current_prize',
                currentBalance: 0,
                currentWinnings: 2000,
                isUpstream: true
            })
            expect(prizeSummary.modeLabel).toBe('รับคืนรางวัลงวดนี้')
            expect(prizeSummary.direction).toBe('upstream_to_dealer')

            const combineSummary = calculateCrossRoundPaymentSummary({
                mode: 'combine_all',
                currentBalance: 4886,
                currentWinnings: 0,
                selectedPastRounds: [{ roundId: 'past-1', debt: 3000 }],
                isUpstream: true
            })
            expect(combineSummary.suggestedSlipAmount).toBe(7886)
            expect(combineSummary.direction).toBe('dealer_to_upstream')
        })
    })

    describe('allocateSettlementPaymentsByMode', () => {
        const curRound = { round_id: 'cur-1', round_date: '2026-09-11', lottery_type: 'lao' }
        const pastRounds = [
            { roundId: 'past-1', debt: 1000, round_date: '2026-08-01', lottery_type: 'lao' },
            { roundId: 'past-2', debt: 500, round_date: '2026-08-16', lottery_type: 'lao' }
        ]

        it('allocates current_debt correctly', () => {
            const alloc = allocateSettlementPaymentsByMode({
                mode: 'current_debt',
                currentBalance: 1200,
                actualSlipAmount: 1200,
                paidAt: '2026-09-11',
                currentRound: curRound,
                memberUserId: 'm-1',
                dealerId: 'd-1'
            })
            expect(alloc.currentRoundPayment).toBeDefined()
            expect(alloc.currentRoundPayment.amount).toBe(1200)
            expect(alloc.currentRoundPayment.payment_type).toBe('net_settlement')
            expect(alloc.pastRoundPayments).toHaveLength(0)
        })

        it('allocates current_prize correctly', () => {
            const alloc = allocateSettlementPaymentsByMode({
                mode: 'current_prize',
                currentWinnings: 3000,
                actualSlipAmount: 3000,
                paidAt: '2026-09-11',
                currentRound: curRound,
                memberUserId: 'm-1',
                dealerId: 'd-1'
            })
            expect(alloc.currentRoundPayment).toBeDefined()
            expect(alloc.currentRoundPayment.amount).toBe(3000)
            expect(alloc.currentRoundPayment.payment_type).toBe('prize_payout')
            expect(alloc.pastRoundPayments).toHaveLength(0)
        })

        it('allocates combine_all correctly covering past debts and current debt', () => {
            const alloc = allocateSettlementPaymentsByMode({
                mode: 'combine_all',
                currentBalance: 1500,
                selectedPastRounds: pastRounds, // 1000 + 500 = 1500
                actualSlipAmount: 3000, // covers 1500 past + 1500 current
                paidAt: '2026-09-11',
                currentRound: curRound,
                memberUserId: 'm-1',
                dealerId: 'd-1'
            })
            expect(alloc.pastRoundPayments).toHaveLength(2)
            expect(alloc.pastRoundPayments[0].amount).toBe(1000)
            expect(alloc.pastRoundPayments[1].amount).toBe(500)
            expect(alloc.currentRoundPayment).toBeDefined()
            expect(alloc.currentRoundPayment.amount).toBe(1500)
        })

        it('merges customNotes, paidTime, and referenceDoc into notes', () => {
            const alloc = allocateSettlementPaymentsByMode({
                mode: 'current_debt',
                currentBalance: 1200,
                actualSlipAmount: 1200,
                paidAt: '2026-09-11',
                paidTime: '14:20',
                referenceDoc: 'SLIP-9988',
                customNotes: 'ไทยพาณิชย์ 9972081291 (ยุทธศักดิ์)',
                currentRound: curRound,
                memberUserId: 'm-1',
                dealerId: 'd-1'
            })
            expect(alloc.currentRoundPayment.notes).toBe('ชำระหนี้งวดนี้ (ไทยพาณิชย์ 9972081291 (ยุทธศักดิ์) เวลา 14:20 #SLIP-9988)')
        })

        it('merges senderBank, customNotes with "โอนไป", paidTime, and referenceDoc into notes', () => {
            const alloc = allocateSettlementPaymentsByMode({
                mode: 'current_debt',
                currentBalance: 832,
                actualSlipAmount: 832,
                paidAt: '2026-09-11',
                paidTime: '18:09',
                referenceDoc: 'Aa7bf7ec966354829',
                senderBank: 'ธนาคารกสิกรไทย',
                customNotes: 'โอนไป ออมสิน 020432578092 (นายธีรเดช บรรจงแก้ว)',
                currentRound: curRound,
                memberUserId: 'm-1',
                dealerId: 'd-1'
            })
            expect(alloc.currentRoundPayment.notes).toBe('ชำระหนี้งวดนี้ (กสิกรไทย โอนไป ออมสิน 020432578092 (นายธีรเดช บรรจงแก้ว) เวลา 18:09 #Aa7bf7ec966354829)')
        })

        it('uses เคลียร์ยอดคงค้าง when currentBalance < 0 (dealer pays member)', () => {
            const alloc = allocateSettlementPaymentsByMode({
                mode: 'current_debt',
                currentBalance: -6314,
                actualSlipAmount: 6314,
                paidAt: '2026-10-21',
                senderBank: 'ธนาคารออมสิน',
                customNotes: 'น.ส.มุกจริญา แก้วผ่อง ธนาคารกรุงไทย 98xxx...',
                currentRound: curRound,
                memberUserId: 'm-1',
                dealerId: 'd-1'
            })
            expect(alloc.currentRoundPayment.direction).toBe('dealer_to_member')
            expect(alloc.currentRoundPayment.notes).toBe('เคลียร์ยอดคงค้าง (ออมสิน น.ส.มุกจริญา แก้วผ่อง ธนาคารกรุงไทย 98xxx...)')
        })

        it('allocates offset_prize_past_debt correctly with full prize when prize > past debt and slip covers remainder', () => {
            const alloc = allocateSettlementPaymentsByMode({
                mode: 'offset_prize_past_debt',
                currentWinnings: 48500,
                selectedPastRounds: [{ roundId: 'r-past', roundDate: '2026-10-16', debt: 41331 }],
                actualSlipAmount: 7169,
                paidAt: '2026-11-01',
                currentRound: curRound,
                memberUserId: 'm-1',
                dealerId: 'd-1',
                senderBank: 'ธนาคารออมสิน',
                customNotes: 'โอนไป พร้อมเพย์'
            })

            expect(alloc.currentRoundPayment.amount).toBe(48500)
            expect(alloc.currentRoundPayment.payment_type).toBe('prize_payout')
            expect(alloc.currentRoundPayment.direction).toBe('dealer_to_member')
            expect(alloc.currentRoundPayment.notes).toContain('หักล้างหนี้งวดเก่า (2026-10-16) ฿41,331 [สลิปโอน ฿7,169]')
            expect(alloc.currentRoundPayment.notes).toContain('ออมสิน โอนไป พร้อมเพย์')

            expect(alloc.pastRoundPayments).toHaveLength(1)
            expect(alloc.pastRoundPayments[0].amount).toBe(41331)
            expect(alloc.pastRoundPayments[0].payment_type).toBe('net_settlement')
            expect(alloc.pastRoundPayments[0].direction).toBe('member_to_dealer')
            expect(alloc.pastRoundPayments[0].notes).toContain('หักล้างรางวัลจากงวด 2026-09-11 (฿48,500) + สลิปโอน ฿7,169')
            expect(alloc.pastRoundPayments[0].notes).toContain('ออมสิน โอนไป พร้อมเพย์')
        })
    })

    describe('parsePaymentNotes & buildPaymentNotes', () => {
        it('parses user screenshot note correctly with bank name, nested parentheses, time and ref', () => {
            const note = 'ชำระหนี้งวดนี้ (ออมสิน 020432578092 (นายธีรเดช บรรจงแก้ว) เวลา 18:09 #Aa7bf7ec966354829)'
            const parsed = parsePaymentNotes(note)
            expect(parsed.prefix).toBe('ชำระหนี้งวดนี้')
            expect(parsed.customNotes).toBe('ออมสิน 020432578092 (นายธีรเดช บรรจงแก้ว)')
            expect(parsed.paidTime).toBe('18:09')
            expect(parsed.referenceDoc).toBe('Aa7bf7ec966354829')

            // Rebuilding should match exactly
            const rebuilt = buildPaymentNotes({
                originalPrefix: parsed.prefix,
                customNotes: parsed.customNotes,
                paidTime: parsed.paidTime,
                referenceDoc: parsed.referenceDoc
            })
            expect(rebuilt).toBe(note)
        })

        it('parses note without custom bank info but with time and ref', () => {
            const note = 'จ่ายเงินถูกรางวัลงวดนี้ (เวลา 14:00 #TX-12345)'
            const parsed = parsePaymentNotes(note)
            expect(parsed.prefix).toBe('จ่ายเงินถูกรางวัลงวดนี้')
            expect(parsed.customNotes).toBe('')
            expect(parsed.paidTime).toBe('14:00')
            expect(parsed.referenceDoc).toBe('TX-12345')
        })

        it('parses simple text note without prefix or parens', () => {
            const note = 'โอนแล้ว'
            const parsed = parsePaymentNotes(note)
            expect(parsed.prefix).toBe('')
            expect(parsed.customNotes).toBe('โอนแล้ว')
            expect(parsed.paidTime).toBe('')
            expect(parsed.referenceDoc).toBe('')
        })

        it('builds default prefix based on paymentType and direction if originalPrefix is missing', () => {
            const rebuilt = buildPaymentNotes({
                paymentType: 'net_settlement',
                direction: 'member_to_dealer',
                customNotes: 'กสิกรไทย 111-222 (สมชาย)',
                paidTime: '15:30',
                referenceDoc: 'REF99'
            })
            expect(rebuilt).toBe('ชำระหนี้งวดนี้ (กสิกรไทย 111-222 (สมชาย) เวลา 15:30 #REF99)')
        })

        it('parses note with senderBank and "โอนไป" destination bank correctly', () => {
            const note = 'ชำระหนี้งวดนี้ (กสิกรไทย โอนไป ออมสิน 020432578092 (นายธีรเดช บรรจงแก้ว) เวลา 18:09 #Aa7bf7ec966354829)'
            const parsed = parsePaymentNotes(note)
            expect(parsed.prefix).toBe('ชำระหนี้งวดนี้')
            expect(parsed.senderBank).toBe('กสิกรไทย')
            expect(parsed.customNotes).toBe('โอนไป ออมสิน 020432578092 (นายธีรเดช บรรจงแก้ว)')
            expect(parsed.paidTime).toBe('18:09')
            expect(parsed.referenceDoc).toBe('Aa7bf7ec966354829')

            const rebuilt = buildPaymentNotes({
                originalPrefix: parsed.prefix,
                senderBank: parsed.senderBank,
                customNotes: parsed.customNotes,
                paidTime: parsed.paidTime,
                referenceDoc: parsed.referenceDoc
            })
            expect(rebuilt).toBe(note)
        })

        it('correctly handles same senderBank and destination bank (e.g. ออมสิน -> ออมสิน)', () => {
            const note = 'ชำระหนี้งวดนี้ (ออมสิน โอนไป ออมสิน 020432578092 (นายธีรเดช บรรจงแก้ว) เวลา 18:09 #Aa7bf7ec966354829)'
            const parsed = parsePaymentNotes(note)
            expect(parsed.prefix).toBe('ชำระหนี้งวดนี้')
            expect(parsed.senderBank).toBe('ออมสิน')
            expect(parsed.customNotes).toBe('โอนไป ออมสิน 020432578092 (นายธีรเดช บรรจงแก้ว)')

            const built = buildPaymentNotes({
                originalPrefix: 'ชำระหนี้งวดนี้',
                senderBank: 'ธนาคารออมสิน',
                customNotes: 'โอนไป ออมสิน 020432578092 (นายธีรเดช บรรจงแก้ว)',
                paidTime: '18:09',
                referenceDoc: 'Aa7bf7ec966354829'
            })
            expect(built).toBe(note)
        })

        it('handles null and undefined gracefully', () => {
            expect(parsePaymentNotes(null)).toEqual({ customNotes: '', paidTime: '', referenceDoc: '', prefix: '', senderBank: '' })
            expect(parsePaymentNotes(undefined)).toEqual({ customNotes: '', paidTime: '', referenceDoc: '', prefix: '', senderBank: '' })
            expect(buildPaymentNotes({})).toBe('ชำระหนี้งวดนี้')
        })

        it('parses legacy automated slip note with Ref: correctly', () => {
            const legacyNote = '[สลิปอัตโนมัติ] นาย ธีระเดช บ (Ref: 016287203327BOR03490)'
            const parsed = parsePaymentNotes(legacyNote)
            expect(parsed.referenceDoc).toBe('016287203327BOR03490')
            expect(parsed.customNotes).toBe('โอนไป นาย ธีระเดช บ')
            expect(parsed.prefix).toBe('ชำระหนี้งวดนี้')
        })

        it('parses full standard note with time, sender bank, destination bank, and ref', () => {
            const note = 'ชำระหนี้งวดนี้ (กสิกรไทย โอนไป ออมสิน 020432578092 (นายธีรเดช บรรจงแก้ว) เวลา 20:33 #016287203327BOR03490)'
            const parsed = parsePaymentNotes(note)
            expect(parsed.prefix).toBe('ชำระหนี้งวดนี้')
            expect(parsed.senderBank).toBe('กสิกรไทย')
            expect(parsed.customNotes).toBe('โอนไป ออมสิน 020432578092 (นายธีรเดช บรรจงแก้ว)')
            expect(parsed.paidTime).toBe('20:33')
            expect(parsed.referenceDoc).toBe('016287203327BOR03490')
        })

        it('parses note starting with bank name without "โอนไป" (e.g. พี่มุก screenshot)', () => {
            const note = 'ชำระหนี้งวดนี้ (ออมสิน น.ส.มุกจริญา แก้วผ่อง ธนาคารกรุงไทย 98xxxx3306 เวลา 09:24 #6294092096541000002B9790)'
            const parsed = parsePaymentNotes(note)
            expect(parsed.prefix).toBe('ชำระหนี้งวดนี้')
            expect(parsed.senderBank).toBe('ธนาคารออมสิน')
            expect(parsed.customNotes).toBe('ออมสิน น.ส.มุกจริญา แก้วผ่อง ธนาคารกรุงไทย 98xxxx3306')
            expect(parsed.paidTime).toBe('09:24')
            expect(parsed.referenceDoc).toBe('6294092096541000002B9790')

            // Rebuilding with same senderBank should not duplicate the bank
            const rebuilt = buildPaymentNotes({
                originalPrefix: parsed.prefix,
                senderBank: parsed.senderBank,
                customNotes: parsed.customNotes,
                paidTime: parsed.paidTime,
                referenceDoc: parsed.referenceDoc
            })
            expect(rebuilt).toBe(note)
        })

        it('replaces leading bank cleanly when sender bank is changed in dropdown', () => {
            const originalNote = 'ชำระหนี้งวดนี้ (ออมสิน น.ส.มุกจริญา แก้วผ่อง ธนาคารกรุงไทย 98xxxx3306 เวลา 09:24 #6294092096541000002B9790)'
            const parsed = parsePaymentNotes(originalNote)

            // User changes dropdown to ธนาคารกสิกรไทย
            const updated = buildPaymentNotes({
                originalPrefix: parsed.prefix,
                senderBank: 'ธนาคารกสิกรไทย',
                customNotes: parsed.customNotes,
                paidTime: parsed.paidTime,
                referenceDoc: parsed.referenceDoc
            })
            expect(updated).toBe('ชำระหนี้งวดนี้ (กสิกรไทย น.ส.มุกจริญา แก้วผ่อง ธนาคารกรุงไทย 98xxxx3306 เวลา 09:24 #6294092096541000002B9790)')

            // Parsing the updated note extracts the new senderBank
            const reparsed = parsePaymentNotes(updated)
            expect(reparsed.senderBank).toBe('ธนาคารกสิกรไทย')
            expect(reparsed.customNotes).toBe('กสิกรไทย น.ส.มุกจริญา แก้วผ่อง ธนาคารกรุงไทย 98xxxx3306')
        })

        it('extractLeadingSenderBank correctly detects bank aliases and prefixes', () => {
            expect(extractLeadingSenderBank('ออมสิน 12345')).toEqual({
                matchedBank: 'ธนาคารออมสิน',
                matchedToken: 'ออมสิน',
                rest: '12345'
            })
            expect(extractLeadingSenderBank('ธนาคารกสิกรไทย 555')).toEqual({
                matchedBank: 'ธนาคารกสิกรไทย',
                matchedToken: 'ธนาคารกสิกรไทย',
                rest: '555'
            })
            expect(extractLeadingSenderBank('จากไทยพาณิชย์ โอนเข้าบัญชี')).toEqual({
                matchedBank: 'ธนาคารไทยพาณิชย์',
                matchedToken: 'ไทยพาณิชย์',
                rest: 'โอนเข้าบัญชี'
            })
            expect(extractLeadingSenderBank('กสิกร จ่ายแล้ว')).toEqual({
                matchedBank: 'ธนาคารกสิกรไทย',
                matchedToken: 'กสิกร',
                rest: 'จ่ายแล้ว'
            })
            expect(extractLeadingSenderBank('พร้อมเพย์ 0812345678')).toEqual({
                matchedBank: 'พร้อมเพย์',
                matchedToken: 'พร้อมเพย์',
                rest: '0812345678'
            })
            expect(extractLeadingSenderBank('ไม่ระบุธนาคาร')).toBeNull()
            expect(extractLeadingSenderBank(null)).toBeNull()
        })
    })

    describe('formatThaiDate and formatThaiDateDDMMYYYY', () => {
        it('formats ISO date string YYYY-MM-DD into Thai Day-Month-Year format', () => {
            expect(formatThaiDate('2026-09-10')).toBe('10 ก.ย. 2569')
            expect(formatThaiDate('2026-08-07')).toBe('7 ส.ค. 2569')
            expect(formatThaiDate('2026-01-01')).toBe('1 ม.ค. 2569')
            expect(formatThaiDate('2026-12-31')).toBe('31 ธ.ค. 2569')
        })

        it('formats round object using close_time priority', () => {
            const round = {
                open_date: '2026-09-08',
                close_time: '2026-09-09T17:00:00+07:00',
                round_date: '2026-09-08'
            }
            expect(formatThaiDate(round)).toBe('9 ก.ย. 2569')
        })

        it('formats numeric Day-Month-Year via formatThaiDateDDMMYYYY', () => {
            expect(formatThaiDateDDMMYYYY('2026-09-10')).toBe('10-09-2569')
            expect(formatThaiDateDDMMYYYY('2026-08-07', '/')).toBe('07/08/2569')
        })

        it('handles null, undefined, and empty string gracefully', () => {
            expect(formatThaiDate(null)).toBe('-')
            expect(formatThaiDate('')).toBe('-')
            expect(formatThaiDate(undefined)).toBe('-')
        })
    })

    describe('isAutoSlipPayment', () => {
        it('returns false for manual offset entries from CrossRoundOffsetModal (Khun Tang case)', () => {
            const khunTangNote = 'หักล้างหนี้งวดเก่า (2026-10-01) ฿62,450 [สลิปโอน ฿50,290] (ออมสิน)'
            expect(isAutoSlipPayment(khunTangNote)).toBe(false)
        })

        it('returns false for dealer manual slip notes', () => {
            expect(isAutoSlipPayment('สลิปโอน ฿500')).toBe(false)
            expect(isAutoSlipPayment('ชำระตามสลิปโอน 1,200 บาท')).toBe(false)
            expect(isAutoSlipPayment('เงินสด')).toBe(false)
            expect(isAutoSlipPayment('โอนเงิน')).toBe(false)
            expect(isAutoSlipPayment('')).toBe(false)
            expect(isAutoSlipPayment(null)).toBe(false)
            expect(isAutoSlipPayment(undefined)).toBe(false)
        })

        it('returns true for genuine bot automated slips with transaction reference', () => {
            // Free Dom Man note (immediate slip payment)
            const botNote1 = 'ชำระหนี้งวดนี้ (กรุงศรีอยุธยา โอนไป ออมสิน นาย ธีระเดช... เวลา 17:44 #KSA0000000100065358947980)'
            expect(isAutoSlipPayment(botNote1)).toBe(true)

            // TonTe note (cross-round net settlement slip)
            const botNote2 = 'ชำระหนี้งวดนี้ (กสิกรไทย โอนไป ออมสิน... เวลา 18:00 #MTI0037367115628917179584)'
            expect(isAutoSlipPayment(botNote2)).toBe(true)

            // Cross round debt offset by bot slip
            const botNote3 = 'หักล้างหนี้งวดเก่า (ไทยพาณิชย์ โอนไป กสิกรไทย... #2026101612345678)'
            expect(isAutoSlipPayment(botNote3)).toBe(true)
        })

        it('returns true when explicit automated slip tags exist', () => {
            // Bot prize offset
            expect(isAutoSlipPayment('หักล้างเงินรางวัล [สลิปอัตโนมัติ]')).toBe(true)
            expect(isAutoSlipPayment('หักล้างหนี้งวดเก่า [สลิปอัตโนมัติ] #2026101720290723000077408')).toBe(true)
            expect(isAutoSlipPayment('[สลิปอัตโนมัติ] นาย ธีระเดช บ (Ref: 016287203327BOR03490)')).toBe(true)
            expect(isAutoSlipPayment('ตรวจสลิปอัตโนมัติ เรียบร้อย')).toBe(true)
            expect(isAutoSlipPayment('SlipOK Topup')).toBe(true)
        })

        it('returns false for manual dealer-to-member payment with slip reference (Khun Mook case)', () => {
            const mookNote = 'ชำระหนี้งวดนี้ (ออมสิน น.ส.มุกจริญา แก้วผ่อง ธนาคารกรุงไทย 98xxx... #016287203327BOR03490)'
            expect(isAutoSlipPayment(mookNote)).toBe(false)
            expect(isAutoSlipPayment(mookNote, 'dealer_to_member')).toBe(false)
        })

        it('returns false for manual dealer-to-member payments even if they contain references or account info', () => {
            expect(isAutoSlipPayment('เคลียร์ยอดคงค้าง (ออมสิน น.ส.มุกจริญา แก้วผ่อง ธนาคารกรุงไทย 98xxx... #1234567890)', 'dealer_to_member')).toBe(false)
            expect(isAutoSlipPayment('เคลียร์ยอดคงค้าง (โอนเงินให้สมาชิก เวลา 12:00 #REF12345678)', 'dealer_to_member')).toBe(false)
        })
    })

    describe('parsePaymentNotes with bot auto slip formats', () => {
        it('parses unparenthesized auto slip note from existing DB records', () => {
            const rawNote = 'หักล้างหนี้งวดเก่า [สลิปอัตโนมัติ] #2026101720290723000077408'
            const parsed = parsePaymentNotes(rawNote)
            expect(parsed.prefix).toBe('หักล้างหนี้งวดเก่า [สลิปอัตโนมัติ]')
            expect(parsed.referenceDoc).toBe('2026101720290723000077408')
            expect(parsed.customNotes).toBe('')
            expect(parsed.paidTime).toBe('')
            expect(parsed.senderBank).toBe('')
        })

        it('parses full auto slip note with Bangkok Bank to PromptPay', () => {
            const fullNote = 'หักล้างหนี้งวดเก่า [สลิปอัตโนมัติ] (กรุงเทพ โอนไป พร้อมเพย์ 099-xxx-9307 (นาย ธีระเดช บรรจงแก้ว) เวลา 20:29 #2026101720290723000077408)'
            const parsed = parsePaymentNotes(fullNote)
            expect(parsed.prefix).toBe('หักล้างหนี้งวดเก่า [สลิปอัตโนมัติ]')
            expect(parsed.senderBank).toBe('กรุงเทพ')
            expect(parsed.customNotes).toBe('โอนไป พร้อมเพย์ 099-xxx-9307 (นาย ธีระเดช บรรจงแก้ว)')
            expect(parsed.paidTime).toBe('20:29')
            expect(parsed.referenceDoc).toBe('2026101720290723000077408')
        })
    })

    describe('bankConstants slip helpers', () => {
        it('extracts Bangkok Bank (002 / bbl) sender correctly', () => {
            expect(getSenderBankShortName({ sendingBank: '002' })).toBe('กรุงเทพ')
            expect(getSenderBankShortName({ sender: { bank: { id: '002' } } })).toBe('กรุงเทพ')
            expect(getSenderBankShortName({ sender: { bank: { name: 'ธนาคารกรุงเทพ' } } })).toBe('กรุงเทพ')
            expect(getSenderBankShortName({ sender: { bank: { name: 'BANGKOK BANK' } } })).toBe('กรุงเทพ')
        })

        it('extracts slip transfer time correctly', () => {
            expect(getSlipTransferTime({ transTime: '20:29:07' })).toBe('20:29')
            expect(getSlipTransferTime({ transTime: '08:05' })).toBe('08:05')
        })

        it('detects PromptPay receiver and generates destination note correctly', () => {
            const receiverData = {
                proxy: { type: 'MSISDN', value: '099-xxx-9307' },
                account: { name: 'นาย ธีระเดช บรรจงแก้ว' }
            }
            expect(isPromptPayReceiver(receiverData)).toBe(true)
            const destNote = getSlipDestinationAccountNote(receiverData, [
                { bank_name: 'ธนาคารออมสิน', bank_account: '020432578092', account_name: 'นายธีระเดช บรรจงแก้ว' }
            ])
            expect(destNote).toBe('โอนไป พร้อมเพย์ 099-xxx-9307 (นาย ธีระเดช บรรจงแก้ว)')
        })
    })

    describe('findMemberPastUnpaidRounds & findUpstreamPastUnpaidRounds alias & fallback matching', () => {
        it('matches member payment when payment uses round_history.id and user history uses lottery_rounds.id', () => {
            const roundHistory = [
                {
                    id: 'rh-uuid-2807',
                    round_id: 'lr-uuid-2807',
                    round_date: '2026-07-28',
                    close_time: '2026-07-28T13:30:00Z',
                    lottery_type: 'lao'
                }
            ]

            const userHistories = [
                {
                    id: 'urh-1',
                    round_id: 'lr-uuid-2807',
                    user_id: 'user-10040',
                    total_amount: 3745,
                    total_commission: 557,
                    total_winnings: 0,
                    lottery_type: 'lao',
                    round_date: '2026-07-28'
                }
            ]

            const memberPayments = [
                {
                    id: 'pay-1',
                    round_id: 'rh-uuid-2807',
                    user_id: 'user-10040',
                    amount: 3188,
                    direction: 'member_to_dealer',
                    payment_type: 'net_settlement',
                    round_date: '2026-07-28',
                    lottery_type: 'lao'
                }
            ]

            const result = findMemberPastUnpaidRounds({
                userId: 'user-10040',
                currentRoundId: 'current-round-id',
                currentRoundDate: '2026-11-24',
                userHistories,
                memberPayments,
                roundHistory,
                lotteryType: 'lao'
            })

            // Because 3188 was paid, remaining debt is 0, so result should be empty!
            expect(result).toEqual([])
        })

        it('matches member payment via fallback date and lottery_type if IDs differ', () => {
            const userHistories = [
                {
                    id: 'urh-1',
                    round_id: 'round-a',
                    user_id: 'user-1',
                    total_amount: 1000,
                    total_commission: 200,
                    total_winnings: 0,
                    lottery_type: 'lao',
                    round_date: '2026-07-28'
                }
            ]

            const memberPayments = [
                {
                    id: 'pay-1',
                    round_id: 'round-b-different',
                    user_id: 'user-1',
                    amount: 800,
                    direction: 'member_to_dealer',
                    payment_type: 'net_settlement',
                    round_date: '2026-07-28',
                    lottery_type: 'lao'
                }
            ]

            const result = findMemberPastUnpaidRounds({
                userId: 'user-1',
                currentRoundId: 'current-round-id',
                currentRoundDate: '2026-11-24',
                userHistories,
                memberPayments,
                roundHistory: [],
                lotteryType: 'lao'
            })

            expect(result).toEqual([])
        })

        it('matches upstream payment when payment uses round_history.id and transfer uses lottery_rounds.id', () => {
            const roundHistory = [
                {
                    id: 'rh-uuid-up-1',
                    round_id: 'lr-uuid-up-1',
                    round_date: '2026-07-28',
                    close_time: '2026-07-28T13:30:00Z',
                    lottery_type: 'lao'
                }
            ]

            const transfers = [
                {
                    id: 'tr-1',
                    round_id: 'lr-uuid-up-1',
                    target_dealer_name: 'เฮียไก่',
                    amount: 5000,
                    commission_earned: 500,
                    winnings: 0,
                    lottery_type: 'lao',
                    round_date: '2026-07-28'
                }
            ]

            const upstreamPayments = [
                {
                    id: 'up-pay-1',
                    round_id: 'rh-uuid-up-1',
                    upstream_dealer_name: 'เฮียไก่',
                    amount: 4500,
                    direction: 'dealer_to_upstream',
                    payment_type: 'net_settlement',
                    round_date: '2026-07-28',
                    lottery_type: 'lao'
                }
            ]

            const result = findUpstreamPastUnpaidRounds({
                dealerName: 'เฮียไก่',
                currentRoundId: 'current-round-id',
                currentRoundDate: '2026-11-24',
                transfers,
                upstreamPayments,
                roundHistory,
                lotteryType: 'lao'
            })

            expect(result).toEqual([])
        })

        it('matches member payment when round_history.round_id is null and payment has null round_date / lottery_type', () => {
            const roundHistory = [
                {
                    id: 'rh-uuid-2807',
                    round_id: null, // round_id is NULL in round_history
                    round_date: '2026-07-28',
                    close_time: '2026-07-28T13:30:00Z',
                    lottery_type: 'lao'
                }
            ]

            const userHistories = [
                {
                    id: 'urh-1',
                    round_id: 'lr-uuid-2807', // user_round_history has lr-uuid-2807
                    user_id: 'user-10040',
                    total_amount: 3745,
                    total_commission: 557,
                    total_winnings: 0,
                    lottery_type: 'lao',
                    round_date: '2026-07-28'
                }
            ]

            const memberPayments = [
                {
                    id: 'pay-1',
                    round_id: 'rh-uuid-2807', // payment saved with round_history.id
                    user_id: 'user-10040',
                    amount: 3188,
                    direction: 'member_to_dealer',
                    payment_type: 'net_settlement',
                    round_date: null, // round_date is NULL in payment table
                    paid_at: '2026-07-28',
                    lottery_type: null // lottery_type is NULL in payment table
                }
            ]

            const result = findMemberPastUnpaidRounds({
                userId: 'user-10040',
                currentRoundId: 'current-round-id',
                currentRoundDate: '2026-11-24',
                userHistories,
                memberPayments,
                roundHistory,
                lotteryType: 'lao'
            })

            expect(result).toEqual([])
        })

        it('reproduces failure when payment has unknown round_id and null lottery_type', () => {
            const roundHistory = [
                {
                    id: 'rh-uuid-2807',
                    round_id: 'lr-uuid-2807',
                    round_date: '2026-07-28',
                    close_time: '2026-07-28T13:30:00Z',
                    lottery_type: 'lao'
                }
            ]

            const userHistories = [
                {
                    id: 'urh-1',
                    round_id: 'lr-uuid-2807',
                    user_id: 'user-10040',
                    total_amount: 3745,
                    total_commission: 557,
                    total_winnings: 0,
                    lottery_type: 'lao',
                    round_date: '2026-07-28'
                }
            ]

            // Payment has an unknown round_id (e.g. from an old orphaned ID or different round_id) and null lottery_type
            const memberPayments = [
                {
                    id: 'pay-1',
                    round_id: 'unknown-payment-round-id',
                    user_id: 'user-10040',
                    amount: 3188,
                    direction: 'member_to_dealer',
                    payment_type: 'net_settlement',
                    round_date: null,
                    paid_at: '2026-07-28',
                    lottery_type: null
                }
            ]

            const result = findMemberPastUnpaidRounds({
                userId: 'user-10040',
                currentRoundId: 'current-round-id',
                currentRoundDate: '2026-11-24',
                userHistories,
                memberPayments,
                roundHistory,
                lotteryType: 'lao'
            })

            console.log('TEST RESULT with unknown-payment-round-id:', JSON.stringify(result))
            expect(result).toEqual([])
        })

        it('case 1: payment round_date is 2026-07-27 (open date) while round close_time is 2026-07-28 (close date)', () => {
            const roundHistory = [
                {
                    id: 'rh-uuid-2807',
                    round_id: 'lr-uuid-2807',
                    round_date: '2026-07-27',
                    close_time: '2026-07-28T13:30:00Z',
                    lottery_type: 'lao'
                }
            ]

            const userHistories = [
                {
                    id: 'urh-1',
                    round_id: 'lr-uuid-2807',
                    user_id: 'user-10040',
                    total_amount: 3745,
                    total_commission: 557,
                    total_winnings: 0,
                    lottery_type: 'lao',
                    round_date: '2026-07-27',
                    close_time: '2026-07-28T13:30:00Z'
                }
            ]

            const memberPayments = [
                {
                    id: 'pay-1',
                    round_id: 'some-other-or-unknown-id',
                    user_id: 'user-10040',
                    amount: 3188,
                    direction: 'member_to_dealer',
                    payment_type: 'net_settlement',
                    round_date: '2026-07-27', // saved as open date!
                    paid_at: '2026-07-28',
                    lottery_type: 'lao'
                }
            ]

            const result = findMemberPastUnpaidRounds({
                userId: 'user-10040',
                currentRoundId: 'current-round-id',
                currentRoundDate: '2026-11-24',
                userHistories,
                memberPayments,
                roundHistory,
                lotteryType: null
            })

            console.log('TEST RESULT Case 1 (round_date 27 vs close 28):', JSON.stringify(result))
            expect(result).toEqual([])
        })

        it('case 2: payment paid_at is next day (2026-07-29) and round_date is null', () => {
            const roundHistory = [
                {
                    id: 'rh-uuid-2807',
                    round_id: 'lr-uuid-2807',
                    round_date: '2026-07-28',
                    close_time: '2026-07-28T13:30:00Z',
                    lottery_type: 'lao'
                }
            ]

            const userHistories = [
                {
                    id: 'urh-1',
                    round_id: 'lr-uuid-2807',
                    user_id: 'user-10040',
                    total_amount: 3745,
                    total_commission: 557,
                    total_winnings: 0,
                    lottery_type: 'lao',
                    round_date: '2026-07-28'
                }
            ]

            // Member paid on the next day (2026-07-29) and round_date in payment is null
            const memberPayments = [
                {
                    id: 'pay-1',
                    round_id: 'lr-uuid-2807',
                    user_id: 'user-10040',
                    amount: 3188,
                    direction: 'member_to_dealer',
                    payment_type: 'net_settlement',
                    round_date: null,
                    paid_at: '2026-07-29',
                    lottery_type: 'lao'
                }
            ]

            const result = findMemberPastUnpaidRounds({
                userId: 'user-10040',
                currentRoundId: 'current-round-id',
                currentRoundDate: '2026-11-24',
                userHistories,
                memberPayments,
                roundHistory,
                lotteryType: null
            })

            console.log('TEST RESULT Case 2 (paid next day with matching round_id):', JSON.stringify(result))
            expect(result).toEqual([])
        })

        it('case 3: userHistories has TWO entries for user on same round (duplicate / orphan split)', () => {
            const roundHistory = [
                {
                    id: 'rh-uuid-2807',
                    round_id: 'lr-uuid-2807',
                    round_date: '2026-07-28',
                    close_time: '2026-07-28T13:30:00Z',
                    lottery_type: 'lao'
                }
            ]

            const userHistories = [
                {
                    id: 'urh-1',
                    round_id: 'lr-uuid-2807',
                    user_id: 'user-10040',
                    total_amount: 3745,
                    total_commission: 557,
                    total_winnings: 0,
                    lottery_type: 'lao',
                    round_date: '2026-07-28'
                },
                {
                    id: 'urh-orphan',
                    round_id: 'orphan-uuid-2807',
                    user_id: 'user-10040',
                    total_amount: 3745,
                    total_commission: 557,
                    total_winnings: 0,
                    lottery_type: 'lao',
                    round_date: '2026-07-28'
                }
            ]

            const memberPayments = [
                {
                    id: 'pay-1',
                    round_id: 'lr-uuid-2807',
                    user_id: 'user-10040',
                    amount: 3188,
                    direction: 'member_to_dealer',
                    payment_type: 'net_settlement',
                    round_date: '2026-07-28',
                    paid_at: '2026-07-28',
                    lottery_type: 'lao'
                }
            ]

            const result = findMemberPastUnpaidRounds({
                userId: 'user-10040',
                currentRoundId: 'current-round-id',
                currentRoundDate: '2026-11-24',
                userHistories,
                memberPayments,
                roundHistory,
                lotteryType: null
            })

            console.log('TEST RESULT Case 3 (duplicate round entries on same date):', JSON.stringify(result))
            expect(result).toEqual([])
        })

        it('case 4: roundHistory is empty and userHistories has round_id not matching payment round_id', () => {
            const userHistories = [
                {
                    id: 'urh-1',
                    round_id: 'user-history-round-id-1',
                    user_id: 'user-10040',
                    total_amount: 3745,
                    total_commission: 557,
                    total_winnings: 0,
                    lottery_type: 'lao',
                    round_date: '2026-07-28',
                    close_time: '2026-07-28T13:30:00Z'
                }
            ]

            const memberPayments = [
                {
                    id: 'pay-1',
                    round_id: 'payment-round-id-2',
                    user_id: 'user-10040',
                    amount: 3188,
                    direction: 'member_to_dealer',
                    payment_type: 'net_settlement',
                    round_date: '2026-07-27', // open date
                    paid_at: '2026-07-28',
                    lottery_type: null
                }
            ]

            const result = findMemberPastUnpaidRounds({
                userId: 'user-10040',
                currentRoundId: 'current-round-id',
                currentRoundDate: '2026-11-24',
                userHistories,
                memberPayments,
                roundHistory: [], // empty!
                lotteryType: null
            })

            console.log('TEST RESULT Case 4 (empty roundHistory + payment round_date 27 vs close 28):', JSON.stringify(result))
            expect(result).toEqual([])
        })

        it('case 5: payment paid_at on 2026-10-16 for debt of 2026-10-01 round does NOT attach to 2026-10-16 round', () => {
            const round1Oct = {
                id: 'rh-1-oct',
                round_id: 'lr-1-oct',
                round_date: '2026-10-01',
                close_time: '2026-10-01T15:30:00Z',
                lottery_type: 'thai'
            }
            const round16Oct = {
                id: 'rh-16-oct',
                round_id: 'lr-16-oct',
                round_date: '2026-10-16',
                close_time: '2026-10-16T15:30:00Z',
                lottery_type: 'thai'
            }

            // Payment made on 16 Oct to settle debt from 1 Oct
            const paymentFor1Oct = {
                id: 'pay-1-oct',
                round_id: 'lr-1-oct',
                user_id: 'user-1',
                amount: 10000,
                direction: 'member_to_dealer',
                payment_type: 'net_settlement',
                round_date: '2026-10-01',
                paid_at: '2026-10-16',
                lottery_type: 'thai'
            }

            const roundCloseDateMap = {
                'lr-1-oct': '2026-10-01',
                'rh-1-oct': '2026-10-01',
                'lr-16-oct': '2026-10-16',
                'rh-16-oct': '2026-10-16'
            }

            // Must match round 1 Oct
            expect(isPaymentMatchingRound(paymentFor1Oct, round1Oct, { roundCloseDateMap })).toBe(true)

            // Must NOT match round 16 Oct despite paid_at being 2026-10-16
            expect(isPaymentMatchingRound(paymentFor1Oct, round16Oct, { roundCloseDateMap })).toBe(false)
        })

        it('case 6: February scenario with consecutive rounds (11 Feb and 13 Feb) where round 13 Feb has open_date 11 Feb in user_round_history', () => {
            const roundHistory = [
                {
                    id: 'rh-11-feb',
                    round_id: 'lr-11-feb',
                    round_date: '2026-02-11',
                    close_time: '2026-02-11T14:00:00Z',
                    lottery_type: 'lao'
                },
                {
                    id: 'rh-13-feb',
                    round_id: 'lr-13-feb',
                    round_date: '2026-02-11',
                    close_time: '2026-02-13T13:30:00Z',
                    lottery_type: 'lao'
                }
            ]

            const userHistories = [
                {
                    id: 'urh-11-feb',
                    round_id: 'lr-11-feb',
                    user_id: 'user-ice',
                    total_amount: 970,
                    total_commission: 194,
                    total_winnings: 0,
                    lottery_type: 'lao',
                    round_date: '2026-02-11',
                    close_time: '2026-02-11T14:00:00Z'
                },
                {
                    id: 'urh-13-feb',
                    round_id: 'lr-13-feb',
                    user_id: 'user-ice',
                    total_amount: 110,
                    total_commission: 22,
                    total_winnings: 0,
                    lottery_type: 'lao',
                    round_date: '2026-02-11', // open date stored in legacy user_round_history!
                    close_time: null // null close_time in legacy user_round_history!
                }
            ]

            const memberPayments = [
                {
                    id: 'pay-11-feb',
                    round_id: 'lr-11-feb',
                    user_id: 'user-ice',
                    amount: 776,
                    direction: 'member_to_dealer',
                    payment_type: 'net_settlement',
                    round_date: '2026-02-11',
                    paid_at: '2026-02-11',
                    lottery_type: 'lao'
                },
                {
                    id: 'pay-13-feb',
                    round_id: 'lr-13-feb',
                    user_id: 'user-ice',
                    amount: 88,
                    direction: 'member_to_dealer',
                    payment_type: 'net_settlement',
                    round_date: '2026-02-11',
                    paid_at: '2026-02-13',
                    lottery_type: 'lao'
                }
            ]

            const result = findMemberPastUnpaidRounds({
                userId: 'user-ice',
                currentRoundId: 'current-round-23-nov',
                currentRoundDate: '2026-11-23',
                userHistories,
                memberPayments,
                roundHistory,
                lotteryType: 'lao'
            })

            console.log('TEST RESULT Case 6 (Feb consecutive rounds):', JSON.stringify(result))
            expect(result).toEqual([])
        })
    })

    describe('other_discount mode (ส่วนลดอื่น)', () => {
        it('calculateCrossRoundPaymentSummary returns other_discount summary with 0 suggested amount', () => {
            const summary = calculateCrossRoundPaymentSummary({
                mode: 'other_discount',
                currentBalance: 2636,
                currentWinnings: 0,
                selectedPastRounds: [],
                isUpstream: false
            })
            expect(summary.mode).toBe('other_discount')
            expect(summary.modeLabel).toBe('ส่วนลดอื่น')
            expect(summary.direction).toBe('member_to_dealer')
            expect(summary.suggestedSlipAmount).toBe(0)
            expect(summary.currentRoundDebt).toBe(2636)
        })

        it('allocateSettlementPaymentsByMode creates net_settlement payment with ส่วนลดอื่น prefix and no bank prefix', () => {
            const result = allocateSettlementPaymentsByMode({
                mode: 'other_discount',
                currentBalance: 2636,
                actualSlipAmount: 136,
                paidAt: '2026-12-17',
                paidTime: '14:30',
                referenceDoc: 'DISC01',
                currentRound: {
                    id: 'round-1',
                    lottery_type: 'lao',
                    close_time: '2026-12-17T20:00:00+07:00'
                },
                memberUserId: 'member-1',
                dealerId: 'dealer-1',
                isUpstream: false,
                customNotes: 'ลดพิเศษลูกค้าประจำ',
                senderBank: 'ธนาคารกสิกรไทย'
            })

            expect(result.pastRoundPayments).toEqual([])
            expect(result.currentRoundPayment).toEqual({
                dealer_id: 'dealer-1',
                round_id: 'round-1',
                lottery_type: 'lao',
                round_date: '2026-12-17',
                payment_type: 'net_settlement',
                direction: 'member_to_dealer',
                amount: 136,
                paid_at: '2026-12-17',
                notes: 'ส่วนลดอื่น (ลดพิเศษลูกค้าประจำ เวลา 14:30 #DISC01)',
                created_by: 'dealer-1',
                user_id: 'member-1'
            })
        })

        it('allocateSettlementPaymentsByMode creates clean ส่วนลดอื่น note when no remarks provided', () => {
            const result = allocateSettlementPaymentsByMode({
                mode: 'other_discount',
                currentBalance: 500,
                actualSlipAmount: 50,
                paidAt: '2026-12-17',
                currentRound: {
                    id: 'round-2',
                    lottery_type: 'thai',
                    round_date: '2026-12-17'
                },
                memberUserId: 'member-2',
                dealerId: 'dealer-1'
            })

            expect(result.currentRoundPayment.notes).toBe('ส่วนลดอื่น')
            expect(isOtherDiscountPayment(result.currentRoundPayment)).toBe(true)

            const parsed = parsePaymentNotes(result.currentRoundPayment.notes)
            expect(parsed.prefix).toBe('ส่วนลดอื่น')
            expect(parsed.customNotes).toBe('')
        })

        it('isOtherDiscountPayment detects discount payments and ignores normal payments', () => {
            expect(isOtherDiscountPayment({ payment_type: 'net_settlement', notes: 'ส่วนลดอื่น' })).toBe(true)
            expect(isOtherDiscountPayment({ payment_type: 'net_settlement', notes: 'ส่วนลดอื่น (แถมพิเศษ)' })).toBe(true)
            expect(isOtherDiscountPayment({ payment_type: 'other_discount', notes: '' })).toBe(true)
            expect(isOtherDiscountPayment('ส่วนลดอื่น')).toBe(true)
            expect(isOtherDiscountPayment({ payment_type: 'net_settlement', notes: 'ชำระหนี้งวดนี้' })).toBe(false)
            expect(isOtherDiscountPayment({ payment_type: 'prize_payout', notes: 'จ่ายเงินถูกรางวัลงวดนี้' })).toBe(false)
            expect(isOtherDiscountPayment(null)).toBe(false)
        })
    })
})


