import { describe, it, expect } from 'vitest'
import {
  findMatchingNumberLimit,
  resolveEffectivePayoutPercent,
  calculateFallbackSubmissionWin,
} from './payoutLimitHelper'

describe('payoutLimitHelper (LINE Bot /สรุป & /โพยถูก payout resolution)', () => {
  const thaiRoundLimits = [
    {
      id: '8f2dc2df-0001',
      bet_type: '3_top',
      numbers: '357',
      limit_type: 'rate_limit',
      payout_percent: 50,
      include_reversed: true,
      reversed_numbers: ['375', '537', '573', '735', '753'],
      use_default_limit: true,
      is_active: true,
    },
    {
      id: 'c5b55c0f-0002',
      bet_type: '3_tod',
      numbers: '357',
      limit_type: 'rate_limit',
      payout_percent: 50,
      include_reversed: true,
      reversed_numbers: ['375', '537', '573', '735', '753'],
      use_default_limit: true,
      is_active: true,
    },
  ]

  it('reproduces พี่อิ๋ว (10028) bill DUKSRR 3_tod 357=20 where DB actual_payout_percent is 100 and resolves 50% (฿1,000 instead of ฿2,000)', () => {
    const dukSrrSub = {
      id: '179efc94-e51c-48c8-898d-c3135879093c',
      bill_id: 'DUKSRR',
      bet_type: '3_tod',
      numbers: '357',
      amount: 20,
      is_winner: false,
      prize_amount: 0,
      actual_payout_percent: 100,
      created_at: '2026-12-01T04:43:00.000Z',
    }

    expect(resolveEffectivePayoutPercent(dukSrrSub, thaiRoundLimits)).toBe(50)
    expect(
      calculateFallbackSubmissionWin({
        sub: dukSrrSub,
        basePayout: 20 * 100,
        customPayoutRate: 100,
        numberLimits: thaiRoundLimits,
      })
    ).toBe(1000)
  })

  it('sums all 5 winning bills for พี่อิ๋ว (10028) to ฿7,800 instead of ฿8,800', () => {
    const bills = [
      { sub: { bet_type: '2_bottom', numbers: '83', amount: 50, actual_payout_percent: 100 }, customRate: 70, defaultBase: 50 * 65 },
      { sub: { bet_type: '2_bottom', numbers: '83', amount: 20, actual_payout_percent: 100 }, customRate: 70, defaultBase: 20 * 65 },
      { sub: { bet_type: '3_tod', numbers: '357', amount: 20, actual_payout_percent: 100 }, customRate: 100, defaultBase: 20 * 100 },
      { sub: { bet_type: '2_run', numbers: '53', amount: 50, actual_payout_percent: 100 }, customRate: 10, defaultBase: 50 * 10 },
      { sub: { bet_type: '2_bottom', numbers: '83', amount: 20, actual_payout_percent: 100 }, customRate: 70, defaultBase: 20 * 65 },
    ]

    const total = bills.reduce(
      (sum, item) =>
        sum +
        calculateFallbackSubmissionWin({
          sub: item.sub,
          basePayout: item.defaultBase,
          customPayoutRate: item.customRate,
          numberLimits: thaiRoundLimits,
        }),
      0
    )

    expect(total).toBe(7800)
  })

  it('matches 3_top limit via reversed_numbers when include_reversed is true, and respects include_reversed=false', () => {
    const sub3Top375 = { bet_type: '3_top', numbers: '375', amount: 50, actual_payout_percent: 100 }
    expect(resolveEffectivePayoutPercent(sub3Top375, thaiRoundLimits)).toBe(50)
    expect(
      calculateFallbackSubmissionWin({
        sub: sub3Top375,
        basePayout: 50 * 550,
        customPayoutRate: 550,
        numberLimits: thaiRoundLimits,
      })
    ).toBe(13750)

    const directOnlyLimits = [
      { bet_type: '3_top', numbers: '357', payout_percent: 50, include_reversed: false, is_active: true },
    ]
    expect(resolveEffectivePayoutPercent(sub3Top375, directOnlyLimits)).toBe(100)
  })

  it('matches permutation bet types like 3_tod even if limit has no reversed_numbers array', () => {
    const permLimitOnly = [
      { bet_type: '3_tod', numbers: '375', payout_percent: 50, include_reversed: false, is_active: true },
    ]
    const sub = { bet_type: '3_tod', numbers: '573', amount: 10, actual_payout_percent: 100 }
    expect(findMatchingNumberLimit(permLimitOnly, '3_tod', '573')?.numbers).toBe('375')
    expect(resolveEffectivePayoutPercent(sub, permLimitOnly)).toBe(50)
  })

  it('ignores inactive limits (is_active: false)', () => {
    const inactiveLimits = [
      { bet_type: '3_tod', numbers: '357', payout_percent: 50, include_reversed: true, reversed_numbers: ['375'], is_active: false },
    ]
    expect(resolveEffectivePayoutPercent({ bet_type: '3_tod', numbers: '357', actual_payout_percent: 100 }, inactiveLimits)).toBe(100)
  })

  it('uses sub.actual_payout_percent when already reduced (< 100) even without matching number_limits row', () => {
    expect(
      resolveEffectivePayoutPercent(
        { bet_type: '2_top', numbers: '75', actual_payout_percent: 50 },
        []
      )
    ).toBe(50)
  })

  it('evaluates time_condition.after_time against sub.created_at in Asia/Bangkok timezone', () => {
    const timedLimits = [
      {
        bet_type: '2_top',
        numbers: '75',
        payout_percent: 100,
        is_active: true,
        time_condition: { after_time: '14:00', payout_percent: 50 },
      },
    ]

    // 13:30 Asia/Bangkok = 06:30 UTC -> before 14:00 -> 100%
    const beforeCutoff = { bet_type: '2_top', numbers: '75', amount: 10, actual_payout_percent: 100, created_at: '2026-12-01T06:30:00.000Z' }
    expect(resolveEffectivePayoutPercent(beforeCutoff, timedLimits)).toBe(100)

    // 14:05 Asia/Bangkok = 07:05 UTC -> at/after 14:00 -> 50%
    const afterCutoff = { bet_type: '2_top', numbers: '75', amount: 10, actual_payout_percent: 100, created_at: '2026-12-01T07:05:00.000Z' }
    expect(resolveEffectivePayoutPercent(afterCutoff, timedLimits)).toBe(50)
  })
})
