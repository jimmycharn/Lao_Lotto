import { describe, it, expect } from 'vitest'
import {
    buildDealerRevenueMap,
    sortDealers,
    formatCompactBaht
} from './dealerRevenueHelper'

describe('buildDealerRevenueMap', () => {
    const now = new Date('2026-12-05T12:00:00+07:00')

    const sampleTxs = [
        // Dealer A: Thai (2 rounds, one with partial refund) + Lao (1 round)
        {
            id: 'tx-1',
            dealer_id: 'dealer-a',
            transaction_type: 'deduction',
            amount: -1000,
            reference_type: 'round',
            reference_id: 'r-thai-1',
            round: { lottery_type: 'thai' },
            created_at: '2026-12-04T10:00:00+07:00'
        },
        {
            id: 'tx-2',
            dealer_id: 'dealer-a',
            transaction_type: 'refund',
            amount: 200,
            reference_type: 'round',
            reference_id: 'r-thai-1',
            // intentionally omit round.lottery_type to verify roundTypeLookup fallback
            created_at: '2026-12-04T11:00:00+07:00'
        },
        {
            id: 'tx-3',
            dealer_id: 'dealer-a',
            transaction_type: 'deduction',
            amount: -500,
            reference_type: 'round',
            reference_id: 'r-thai-2',
            metadata: { lottery_type: 'thai' },
            created_at: '2026-11-20T10:00:00+07:00' // within 30d, not this_month
        },
        {
            id: 'tx-4',
            dealer_id: 'dealer-a',
            transaction_type: 'deduction',
            amount: -700,
            reference_type: 'round',
            reference_id: 'r-lao-1',
            round: { lottery_type: 'lao' },
            created_at: '2026-12-02T10:00:00+07:00'
        },
        // Non-revenue topup must be ignored
        {
            id: 'tx-5',
            dealer_id: 'dealer-a',
            transaction_type: 'topup',
            amount: 5000,
            created_at: '2026-12-01T10:00:00+07:00'
        },
        // Dealer B: Hanoi (old, > 30 days ago)
        {
            id: 'tx-6',
            dealer_id: 'dealer-b',
            transaction_type: 'deduction',
            amount: -500,
            reference_type: 'round',
            reference_id: 'r-hanoi-1',
            round: { lottery_type: 'hanoi' },
            created_at: '2026-10-01T10:00:00+07:00'
        }
    ]

    it('aggregates net revenue (deduction - refund) per dealer and per lottery type for period=all', () => {
        const { byDealer, grandTotalRevenue } = buildDealerRevenueMap(sampleTxs, { period: 'all', now })

        // Dealer A: Thai = 1000 - 200 + 500 = 1300; Lao = 700 -> total 2000
        // Dealer B: Hanoi = 500 -> total 500
        // Grand total = 2500
        expect(grandTotalRevenue).toBe(2500)

        const a = byDealer.get('dealer-a')
        expect(a.totalRevenue).toBe(2000)
        expect(a.roundCount).toBe(3)
        expect(a.systemSharePct).toBe(80)
        expect(a.byType).toHaveLength(2)
        expect(a.byType[0]).toMatchObject({
            type: 'thai',
            shortLabel: 'ไทย',
            fullLabel: 'หวยไทย',
            revenue: 1300,
            roundCount: 2,
            sharePct: 65
        })
        expect(a.byType[1]).toMatchObject({
            type: 'lao',
            shortLabel: 'ลาว',
            fullLabel: 'หวยลาว',
            revenue: 700,
            roundCount: 1,
            sharePct: 35
        })

        const b = byDealer.get('dealer-b')
        expect(b.totalRevenue).toBe(500)
        expect(b.systemSharePct).toBe(20)
        expect(b.byType[0].type).toBe('hanoi')
    })

    it('filters by period=this_month accurately', () => {
        const { byDealer, grandTotalRevenue } = buildDealerRevenueMap(sampleTxs, { period: 'this_month', now })

        // Only Dec 2026 txs: Dealer A Thai (1000 - 200 = 800) + Lao (700) = 1500
        expect(grandTotalRevenue).toBe(1500)
        expect(byDealer.get('dealer-a').totalRevenue).toBe(1500)
        expect(byDealer.get('dealer-b')).toBeUndefined()
    })

    it('filters by period=30d accurately', () => {
        const { byDealer, grandTotalRevenue } = buildDealerRevenueMap(sampleTxs, { period: '30d', now })

        // Nov 20 + Dec txs included; Oct 1 excluded
        expect(grandTotalRevenue).toBe(2000)
        expect(byDealer.get('dealer-a').totalRevenue).toBe(2000)
        expect(byDealer.get('dealer-b')).toBeUndefined()
    })

    it('buckets missing lottery_type under unknown', () => {
        const { byDealer } = buildDealerRevenueMap([
            {
                id: 'tx-u',
                dealer_id: 'dealer-x',
                transaction_type: 'deduction',
                amount: -120,
                created_at: '2026-12-04T10:00:00+07:00'
            }
        ], { period: 'all', now })

        expect(byDealer.get('dealer-x').byType[0]).toMatchObject({
            type: 'unknown',
            shortLabel: 'ไม่ระบุ',
            fullLabel: 'ไม่ระบุประเภท',
            revenue: 120
        })
    })
})

describe('sortDealers', () => {
    const dealers = [
        { id: 'd1', full_name: 'ข ข่าย' },
        { id: 'd2', full_name: 'ก ไก่' },
        { id: 'd3', full_name: 'ค ควาย' }
    ]
    const revenueByDealer = new Map([
        ['d1', { totalRevenue: 1500 }],
        ['d2', { totalRevenue: 3000 }],
        ['d3', { totalRevenue: 0 }]
    ])
    const creditByDealerId = new Map([
        ['d1', { balance: 5000, pending_deduction: 0 }],
        ['d2', { balance: 1000, pending_deduction: 200 }],
        ['d3', { balance: 9000, pending_deduction: 0 }]
    ])

    it('sorts by revenue_desc', () => {
        const res = sortDealers(dealers, { sortBy: 'revenue_desc', revenueByDealer, creditByDealerId })
        expect(res.map(d => d.id)).toEqual(['d2', 'd1', 'd3'])
    })

    it('sorts by revenue_asc', () => {
        const res = sortDealers(dealers, { sortBy: 'revenue_asc', revenueByDealer, creditByDealerId })
        expect(res.map(d => d.id)).toEqual(['d3', 'd1', 'd2'])
    })

    it('sorts by credit_desc', () => {
        const res = sortDealers(dealers, { sortBy: 'credit_desc', revenueByDealer, creditByDealerId })
        expect(res.map(d => d.id)).toEqual(['d3', 'd1', 'd2'])
    })

    it('sorts by name_asc', () => {
        const res = sortDealers(dealers, { sortBy: 'name_asc', revenueByDealer, creditByDealerId })
        expect(res.map(d => d.id)).toEqual(['d2', 'd1', 'd3'])
    })
})

describe('formatCompactBaht', () => {
    it('formats millions, tens of thousands, hundreds, and small decimals cleanly', () => {
        expect(formatCompactBaht(1250000)).toBe('฿1.25M')
        expect(formatCompactBaht(85240)).toBe('฿85.2k')
        expect(formatCompactBaht(10000)).toBe('฿10k')
        expect(formatCompactBaht(1250.4)).toBe('฿1,250')
        expect(formatCompactBaht(45.5)).toBe('฿45.5')
    })
})
