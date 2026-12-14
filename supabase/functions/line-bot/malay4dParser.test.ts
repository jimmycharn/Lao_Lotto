import { describe, it, expect } from 'vitest'
import { extractMalay4DLines, isMalayLotteryType, formatMalayWinningBillLines } from './malay4dParser'

describe('malay4dParser', () => {
  it('identifies all 3 Malay provider lottery types', () => {
    expect(isMalayLotteryType('malay_magnum')).toBe(true)
    expect(isMalayLotteryType('malay_toto')).toBe(true)
    expect(isMalayLotteryType('malay_damacai')).toBe(true)
    expect(isMalayLotteryType('thai')).toBe(false)
    expect(isMalayLotteryType('lao')).toBe(false)
  })

  it('parses direct Malay 4D bets (ล, ญ, A1, B1, C1) with or without provider prefix', () => {
    const res = extractMalay4DLines([
      'Magnum 4589 ล = 20',
      '1234 ญ = 10',
      '5678 A1 = 15',
      '2345 B1 10',
      '3456=25 C1',
      '7958 20 A',
      '7958 20 b',
      '7958 c = 10'
    ].join('\n'))

    expect(res.errors).toEqual([])
    expect(res.remainingText).toBe('')
    expect(res.malayBets).toEqual([
      { bet_type: '4_small', numbers: '4589', amount: 20, typeLabel: 'เล็ก (ล)', formattedLine: '4589=20 เล็ก (ล)' },
      { bet_type: '4_big', numbers: '1234', amount: 10, typeLabel: 'ใหญ่ (ญ)', formattedLine: '1234=10 ใหญ่ (ญ)' },
      { bet_type: '4_a1', numbers: '5678', amount: 15, typeLabel: 'A1', formattedLine: '5678=15 A1' },
      { bet_type: '4_b1', numbers: '2345', amount: 10, typeLabel: 'B1', formattedLine: '2345=10 B1' },
      { bet_type: '4_c1', numbers: '3456', amount: 25, typeLabel: 'C1', formattedLine: '3456=25 C1' },
      { bet_type: '4_a1', numbers: '7958', amount: 20, typeLabel: 'A1', formattedLine: '7958=20 A1' },
      { bet_type: '4_b1', numbers: '7958', amount: 20, typeLabel: 'B1', formattedLine: '7958=20 B1' },
      { bet_type: '4_c1', numbers: '7958', amount: 10, typeLabel: 'C1', formattedLine: '7958=10 C1' }
    ])
  })

  it('expands ชญ / ชล / ชุด A1 to exact unique permutations (24 / 12 / 6 / 4 gates)', () => {
    const res24 = extractMalay4DLines('Magnum 4589 ชญ = 5')
    expect(res24.malayBets).toHaveLength(24)
    expect(res24.malayBets[0].bet_type).toBe('4_big')
    expect(res24.malayBets[0].amount).toBe(5)

    const res12 = extractMalay4DLines('1123 ชล = 10')
    expect(res12.malayBets).toHaveLength(12)
    expect(res12.malayBets[0].bet_type).toBe('4_small')

    const res6 = extractMalay4DLines('1122 ชุด A1 = 10')
    expect(res6.malayBets).toHaveLength(6)
    expect(res6.malayBets[0].bet_type).toBe('4_a1')

    const res4 = extractMalay4DLines('8889=20 ชญ')
    expect(res4.malayBets).toHaveLength(4)

    // Space-separated `<num> <amount> <type>` (no `=`) and type-first `<type> <num> <amount>`
    const resSpace = extractMalay4DLines('8547 20 ชญ')
    expect(resSpace.malayBets).toHaveLength(24)
    expect(resSpace.malayBets[0].bet_type).toBe('4_big')
    expect(resSpace.malayBets[0].formattedLine).toBe('8547=20 ชญ')
    expect(resSpace.remainingText).toBe('')

    const resTypeFirst = extractMalay4DLines('ชล 1122 15')
    expect(resTypeFirst.malayBets).toHaveLength(6)
    expect(resTypeFirst.malayBets[0].bet_type).toBe('4_small')
    expect(resTypeFirst.malayBets[0].formattedLine).toBe('1122=15 ชล')
  })

  it('rejects four-of-a-kind permutation sets (e.g. 9999 ชญ) with a clear error', () => {
    const res = extractMalay4DLines('9999 ชญ = 10')
    expect(res.malayBets).toHaveLength(0)
    expect(res.errors).toHaveLength(1)
    expect(res.errors[0]).toContain('9999')
  })

  it('keeps non-4D Thai/Lao lines untouched in remainingText for mixed messages', () => {
    const res = extractMalay4DLines([
      'Magnum 4589 ล = 20',
      '589 บน = 50x50',
      '78 ล่าง = 20'
    ].join('\n'))

    expect(res.malayBets).toEqual([
      { bet_type: '4_small', numbers: '4589', amount: 20, typeLabel: 'เล็ก (ล)', formattedLine: '4589=20 เล็ก (ล)' }
    ])
    expect(res.remainingText).toBe('589 บน = 50x50\n78 ล่าง = 20')
  })

  it('formats multi-hit (2 เด้ง) and multi-door permutation set winners with tier breakdown', () => {
    const wn = {
      prize_1: '1234',
      prize_2: '1213',
      prize_3: '8459',
      special: ['1234', '3112'],
      consolation: ['2131']
    }
    const labels = { '4_big': '4 ตัวใหญ่ (ญ)', '4_small': '4 ตัวเล็ก (ล)' }

    // 2 เด้ง on 1234 (Prize 1 + Special)
    const lines2Hit = formatMalayWinningBillLines(
      [{
        sub: { id: 's1', bet_type: '4_big', numbers: '1234', amount: 20, display_bet_type: 'ชญ', entry_id: 'e1' },
        payout: 45000
      }],
      wn,
      {},
      labels,
      '  • '
    )
    expect(lines2Hit).toEqual([
      '  • 1234=20 (ชุดใหญ่ ชญ • ถูก 2 เด้ง) [฿45,000]',
      '    ↳ รางวัลที่ 1 (A): ฿40,000',
      '    ↳ พิเศษ (Special): ฿5,000'
    ])

    // 3 winning doors in the same ชญ permutation set (1123=10)
    const lines3Door = formatMalayWinningBillLines(
      [
        { sub: { id: 'd1', bet_type: '4_big', numbers: '1213', amount: 10, display_bet_type: 'ชญ', display_numbers: '1123', entry_id: 'e2' }, payout: 10000 },
        { sub: { id: 'd2', bet_type: '4_big', numbers: '3112', amount: 10, display_bet_type: 'ชญ', display_numbers: '1123', entry_id: 'e2' }, payout: 2500 },
        { sub: { id: 'd3', bet_type: '4_big', numbers: '2131', amount: 10, display_bet_type: 'ชญ', display_numbers: '1123', entry_id: 'e2' }, payout: 750 }
      ],
      wn,
      {},
      labels,
      '  • '
    )
    expect(lines3Door).toEqual([
      '  • ชุดใหญ่ ชญ เลข 1123=10 (ถูก 3 ประตู / 3 เด้ง) [฿13,250]',
      '    ↳ 1213 — รางวัลที่ 2 (B): ฿10,000',
      '    ↳ 3112 — พิเศษ (Special): ฿2,500',
      '    ↳ 2131 — ปลอบใจ (Consolation): ฿750'
    ])
  })
})
