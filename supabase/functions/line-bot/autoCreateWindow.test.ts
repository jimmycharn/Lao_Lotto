import { describe, it, expect } from 'vitest'
import { resolveActiveRoundWindow, wasJobCreatedInWindow } from './autoCreateWindow'

describe('resolveActiveRoundWindow', () => {
  it('returns null on Dec 8 for monthly cross-month 17 -> 1 (outside window)', () => {
    const now = new Date('2026-12-08T10:00:00+07:00')
    const win = resolveActiveRoundWindow(
      { schedule_mode: 'monthly', schedule_days: [17], close_day: '1', close_day_offset: 15 },
      '16:00',
      '14:05',
      false,
      now
    )
    expect(win).toBeNull()
  })

  it('matches mid-window on Dec 8 for monthly 2 -> 16 (created mid-cycle)', () => {
    const now = new Date('2026-12-08T10:00:00+07:00')
    const win = resolveActiveRoundWindow(
      { schedule_mode: 'monthly', schedule_days: [2], close_day: '16', close_day_offset: 14 },
      '16:00',
      '15:00',
      false,
      now
    )
    expect(win).toEqual({
      openDateStr: '2026-12-02',
      closeDateStr: '2026-12-16',
      openTimestamp: '2026-12-02T16:00:00+07:00',
      closeTimestamp: '2026-12-16T15:00:00+07:00',
    })
  })

  it('matches cross-month 17 -> 1 both in Dec (Dec 25) and in Jan (Jan 1 before close)', () => {
    const dec25 = new Date('2026-12-25T10:00:00+07:00')
    const winDec = resolveActiveRoundWindow(
      { schedule_mode: 'monthly', schedule_days: [17], close_day: '1', close_day_offset: 15 },
      '16:00',
      '14:05',
      false,
      dec25
    )
    expect(winDec).toEqual({
      openDateStr: '2026-12-17',
      closeDateStr: '2027-01-01',
      openTimestamp: '2026-12-17T16:00:00+07:00',
      closeTimestamp: '2027-01-01T14:05:00+07:00',
    })

    const jan1Morning = new Date('2027-01-01T10:00:00+07:00')
    const winJan = resolveActiveRoundWindow(
      { schedule_mode: 'monthly', schedule_days: [17], close_day: '1', close_day_offset: 15 },
      '16:00',
      '14:05',
      false,
      jan1Morning
    )
    expect(winJan).toEqual(winDec)

    const jan1AfterClose = new Date('2027-01-01T14:06:00+07:00')
    expect(
      resolveActiveRoundWindow(
        { schedule_mode: 'monthly', schedule_days: [17], close_day: '1', close_day_offset: 15 },
        '16:00',
        '14:05',
        false,
        jan1AfterClose
      )
    ).toBeNull()
  })

  it('matches cross-month last -> 1 across February (Feb 28 -> Mar 1)', () => {
    const mar1Morning = new Date('2026-03-01T09:00:00+07:00')
    const win = resolveActiveRoundWindow(
      { schedule_mode: 'monthly', schedule_days: ['last'], close_day: '1', close_day_offset: 1 },
      '16:00',
      '15:00',
      false,
      mar1Morning
    )
    expect(win).toEqual({
      openDateStr: '2026-02-28',
      closeDateStr: '2026-03-01',
      openTimestamp: '2026-02-28T16:00:00+07:00',
      closeTimestamp: '2026-03-01T15:00:00+07:00',
    })
  })

  it('matches weekly same-day and cross-midnight schedules', () => {
    // 2026-12-08 is Tuesday (dayOfWeek = 2)
    const tueMorning = new Date('2026-12-08T10:00:00+07:00')
    const sameDay = resolveActiveRoundWindow(
      { schedule_mode: 'weekly', schedule_days: [2], close_day_offset: 0 },
      '08:00',
      '12:15',
      true,
      tueMorning
    )
    expect(sameDay).toEqual({
      openDateStr: '2026-12-08',
      closeDateStr: '2026-12-08',
      openTimestamp: '2026-12-08T08:00:00+07:00',
      closeTimestamp: '2026-12-08T12:15:00+07:00',
    })

    // Cross-midnight: Monday 22:00 -> Tuesday 15:00 checked on Tuesday 10:00
    const overnight = resolveActiveRoundWindow(
      { schedule_mode: 'weekly', schedule_days: [1], close_day_offset: 1 },
      '22:00',
      '15:00',
      false,
      tueMorning
    )
    expect(overnight).toEqual({
      openDateStr: '2026-12-07',
      closeDateStr: '2026-12-08',
      openTimestamp: '2026-12-07T22:00:00+07:00',
      closeTimestamp: '2026-12-08T15:00:00+07:00',
    })
  })

  it('wasJobCreatedInWindow detects whether last_created_at falls inside the active window', () => {
    const win = {
      openDateStr: '2026-12-02',
      closeDateStr: '2026-12-16',
      openTimestamp: '2026-12-02T16:00:00+07:00',
      closeTimestamp: '2026-12-16T15:00:00+07:00',
    }
    expect(wasJobCreatedInWindow('2026-12-02T16:01:00+07:00', win)).toBe(true)
    expect(wasJobCreatedInWindow('2026-11-16T16:01:00+07:00', win)).toBe(false)
    expect(wasJobCreatedInWindow(null, win)).toBe(false)
  })
})
