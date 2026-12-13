import { describe, it, expect } from 'vitest'
import { extractMalay4DLines, isMalayLotteryType } from './malay4dParser'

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
      '3456=25 C1'
    ].join('\n'))

    expect(res.errors).toEqual([])
    expect(res.remainingText).toBe('')
    expect(res.malayBets).toEqual([
      { bet_type: '4_small', numbers: '4589', amount: 20 },
      { bet_type: '4_big', numbers: '1234', amount: 10 },
      { bet_type: '4_a1', numbers: '5678', amount: 15 },
      { bet_type: '4_b1', numbers: '2345', amount: 10 },
      { bet_type: '4_c1', numbers: '3456', amount: 25 }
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

    expect(res.malayBets).toEqual([{ bet_type: '4_small', numbers: '4589', amount: 20 }])
    expect(res.remainingText).toBe('589 บน = 50x50\n78 ล่าง = 20')
  })
})
