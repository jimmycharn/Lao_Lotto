import { describe, it, expect } from 'vitest'
import {
    groupCreditTransactions,
    calculateNetCreditRevenue,
    getTransactionLotteryType,
    getAvailableLotteryFilterTypes
} from './creditTransactionDisplay'

describe('groupCreditTransactions', () => {
    it('groups initial deduction and post-result refund for the same round into one row', () => {
        const txs = [
            {
                id: 'tx-refund',
                transaction_type: 'refund',
                amount: 320.36,
                balance_after: 87552.13,
                reference_type: 'round',
                reference_id: 'round-thai-1',
                created_at: '2026-12-05T03:05:00Z',
                dealer: { id: 'd1', full_name: 'เสี่ยเกมส์' },
                performer: { id: 'admin1', full_name: 'ยุทธศักดิ์ ทองมั่นคง' },
                round: { id: 'round-thai-1', lottery_type: 'thai' },
                description: 'คืนส่วนต่างค่าบริการหลังตรวจผล (เดิม ฿10145.80 -> จริง ฿9825.44)',
                metadata: {
                    type: 'profit_percentage_deduction',
                    profit: 196508.8,
                    profitPercentageRate: 5,
                    adjusted_from: 10145.8,
                    expected_fee: 9825.44,
                    fee_diff: -320.36
                }
            },
            {
                id: 'tx-init',
                transaction_type: 'deduction',
                amount: -10145.8,
                balance_after: 87231.77,
                reference_type: 'round',
                reference_id: 'round-thai-1',
                created_at: '2026-12-01T08:30:00Z',
                dealer: { id: 'd1', full_name: 'เสี่ยเกมส์' },
                round: { id: 'round-thai-1', lottery_type: 'thai' },
                description: 'ค่าบริการจากกำไร (5%) กำไร ฿202,916.00',
                metadata: {
                    type: 'profit_percentage_deduction',
                    profit: 202916.0,
                    profitPercentageRate: 5
                }
            }
        ]

        const grouped = groupCreditTransactions(txs)
        expect(grouped).toHaveLength(1)
        const row = grouped[0]
        expect(row.isRoundGroup).toBe(true)
        expect(row.txIds).toEqual(['tx-init', 'tx-refund'])
        expect(row.initialFee).toBe(10145.8)
        expect(row.netFee).toBe(9825.44)
        expect(row.feeDiff).toBe(-320.36)
        expect(row.isFeeAdjusted).toBe(true)
        expect(row.initialProfit).toBe(202916.0)
        expect(row.editedProfit).toBe(196508.8)
        expect(row.balance_after).toBe(87552.13)
        expect(row.performer?.full_name).toBe('ยุทธศักดิ์ ทองมั่นคง')
    })

    it('collapses back-and-forth recalculations on the same round cleanly', () => {
        const txs = [
            {
                id: 'tx-5',
                transaction_type: 'deduction',
                amount: -103.91,
                balance_after: 87231.77,
                reference_type: 'round',
                reference_id: 'round-lao-1',
                created_at: '2026-12-05T02:32:00Z',
                metadata: { type: 'profit_percentage_deduction', profit: 2078.1, profitPercentageRate: 5, adjusted_from: 0, expected_fee: 103.91 }
            },
            {
                id: 'tx-4',
                transaction_type: 'refund',
                amount: 103.91,
                balance_after: 87335.68,
                reference_type: 'round',
                reference_id: 'round-lao-1',
                created_at: '2026-12-05T02:31:30Z',
                metadata: { type: 'profit_percentage_deduction', profit: 0, profitPercentageRate: 5, adjusted_from: 103.91, expected_fee: 0 }
            },
            {
                id: 'tx-3',
                transaction_type: 'deduction',
                amount: -103.91,
                balance_after: 87231.77,
                reference_type: 'round',
                reference_id: 'round-lao-1',
                created_at: '2026-12-05T02:31:15Z',
                metadata: { type: 'profit_percentage_deduction', profit: 2078.1, profitPercentageRate: 5, adjusted_from: 0, expected_fee: 103.91 }
            },
            {
                id: 'tx-2',
                transaction_type: 'refund',
                amount: 103.91,
                balance_after: 87335.68,
                reference_type: 'round',
                reference_id: 'round-lao-1',
                created_at: '2026-12-05T02:31:00Z',
                metadata: { type: 'profit_percentage_deduction', profit: 0, profitPercentageRate: 5, adjusted_from: 103.91, expected_fee: 0 }
            },
            {
                id: 'tx-1',
                transaction_type: 'deduction',
                amount: -103.91,
                balance_after: 87231.77,
                reference_type: 'round',
                reference_id: 'round-lao-1',
                created_at: '2026-12-04T13:30:00Z',
                metadata: { type: 'profit_percentage_deduction', profit: 2078.1, profitPercentageRate: 5 }
            }
        ]

        const grouped = groupCreditTransactions(txs)
        expect(grouped).toHaveLength(1)
        expect(grouped[0].initialFee).toBe(103.91)
        expect(grouped[0].netFee).toBe(103.91)
        expect(grouped[0].isFeeAdjusted).toBe(false)
        expect(grouped[0].initialProfit).toBe(2078.1)
        expect(grouped[0].editedProfit).toBeNull()
    })

    it('reconstructs initial and net fee when only adjustment transaction is present', () => {
        const txs = [
            {
                id: 'tx-adj',
                transaction_type: 'deduction',
                amount: -29.46,
                balance_after: 93781.03,
                reference_type: 'round',
                reference_id: 'round-thai-2',
                created_at: '2026-12-05T03:07:00Z',
                metadata: {
                    type: 'profit_percentage_deduction',
                    profit: 14144.6,
                    profitPercentageRate: 5,
                    adjusted_from: 677.77,
                    expected_fee: 707.23,
                    fee_diff: 29.46
                }
            }
        ]

        const grouped = groupCreditTransactions(txs)
        expect(grouped).toHaveLength(1)
        expect(grouped[0].initialFee).toBe(677.77)
        expect(grouped[0].netFee).toBe(707.23)
        expect(grouped[0].feeDiff).toBe(29.46)
        expect(grouped[0].isFeeAdjusted).toBe(true)
        expect(grouped[0].initialProfit).toBe(14144.6)
        expect(grouped[0].editedProfit).toBeNull()
    })

    it('ignores temporary pre-charge refund when finding initial profit fee', () => {
        const txs = [
            {
                id: 'tx-profit',
                transaction_type: 'deduction',
                amount: -500,
                balance_after: 9500,
                reference_type: 'round',
                reference_id: 'round-hanoi-1',
                created_at: '2026-12-05T12:00:02Z',
                metadata: { type: 'profit_percentage_deduction', profit: 10000, profitPercentageRate: 5 }
            },
            {
                id: 'tx-pre-refund',
                transaction_type: 'refund',
                amount: 100,
                balance_after: 10000,
                reference_type: 'round',
                reference_id: 'round-hanoi-1',
                created_at: '2026-12-05T12:00:01Z',
                metadata: { type: 'profit_percentage_refund' }
            },
            {
                id: 'tx-pre',
                transaction_type: 'deduction',
                amount: -100,
                balance_after: 9900,
                reference_type: 'round',
                reference_id: 'round-hanoi-1',
                created_at: '2026-12-05T11:30:00Z',
                metadata: { details: { percentage_rate: 1 } }
            }
        ]

        const grouped = groupCreditTransactions(txs)
        expect(grouped).toHaveLength(1)
        expect(grouped[0].initialFee).toBe(500)
        expect(grouped[0].netFee).toBe(500)
        expect(grouped[0].isFeeAdjusted).toBe(false)
        expect(grouped[0].initialProfit).toBe(10000)
        expect(grouped[0].editedProfit).toBeNull()
    })

    it('keeps non-round transactions separate and calculates net credit revenue properly', () => {
        const txs = [
            { id: 't1', transaction_type: 'topup', amount: 5000, balance_after: 15000, created_at: '2026-12-05T01:00:00Z' },
            { id: 't2', transaction_type: 'deduction', amount: -200, balance_after: 14800, created_at: '2026-12-05T02:00:00Z' },
            { id: 't3', transaction_type: 'refund', amount: 50, balance_after: 14850, created_at: '2026-12-05T03:00:00Z' },
            { id: 't4', transaction_type: 'debt_recovery', amount: -300, balance_after: 14550, created_at: '2026-12-05T04:00:00Z' }
        ]

        const grouped = groupCreditTransactions(txs)
        expect(grouped).toHaveLength(4)
        const rev = calculateNetCreditRevenue(txs, new Date('2026-12-05T10:00:00Z'))
        expect(rev.total).toBe(150)
        expect(rev.thisMonth).toBe(150)
    })

    it('falls back to metadata.lottery_type when round record was deleted', () => {
        const txs = [
            {
                id: 'tx-archived',
                transaction_type: 'deduction',
                amount: -89.22,
                balance_after: 87736.83,
                reference_type: 'round',
                reference_id: 'deleted-round-uuid',
                created_at: '2026-12-01T13:28:00Z',
                round: null,
                metadata: { type: 'profit_percentage_deduction', lottery_type: 'lao', profit: 1784.4 }
            }
        ]

        const grouped = groupCreditTransactions(txs)
        expect(grouped).toHaveLength(1)
        expect(grouped[0].round?.lottery_type).toBe('lao')
    })
})

describe('getAvailableLotteryFilterTypes', () => {
    it('returns only lottery types that actually exist in deduction rows, ordered properly', () => {
        const rows = [
            { id: '1', isRoundGroup: true, transaction_type: 'deduction', round: { lottery_type: 'lao' } },
            { id: '2', isRoundGroup: true, transaction_type: 'deduction', round: { lottery_type: 'thai' } },
            { id: '3', isRoundGroup: true, transaction_type: 'deduction', round: { lottery_type: 'lao' } },
            { id: '4', isRoundGroup: false, transaction_type: 'topup', round: null },
            { id: '5', isRoundGroup: false, transaction_type: 'deduction', round: null, metadata: { lottery_type: 'yeekee' } }
        ]

        const options = getAvailableLotteryFilterTypes(rows)
        expect(options).toEqual([
            { type: 'thai', label: 'หวยไทย', count: 1 },
            { type: 'lao', label: 'หวยลาว', count: 2 },
            { type: 'yeekee', label: 'จับยี่กี่', count: 1 }
        ])
    })

    it('resolves lottery_type from fallback deductionMap when round is absent on row', () => {
        const rows = [
            { id: 'tx-1', isRoundGroup: false, transaction_type: 'deduction', round: null }
        ]
        const dedMap = new Map([['tx-1', { id: 'tx-1', round: { lottery_type: 'hanoi' } }]])

        expect(getTransactionLotteryType(rows[0], dedMap)).toBe('hanoi')
        expect(getAvailableLotteryFilterTypes(rows, dedMap)).toEqual([
            { type: 'hanoi', label: 'หวยฮานอย', count: 1 }
        ])
    })
})
