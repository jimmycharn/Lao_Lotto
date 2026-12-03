import { describe, it, expect } from 'vitest';
import {
  evaluateBillCancelEligibility,
  formatCancelDeniedMessage,
} from './cancelWindowHelper.ts';

describe('cancelWindowHelper', () => {
  const round = {
    status: 'open',
    close_time: '2026-12-03T13:15:00.000Z', // 20:15 BKK
    delete_after_submit_minutes: 120,
    delete_before_minutes: 30,
  };

  it('allows cancel when BOTH within delete_after_submit_minutes AND remaining > delete_before_minutes', () => {
    const createdAt = new Date('2026-12-03T11:30:00.000Z'); // 105 mins before close
    const now = new Date('2026-12-03T12:30:00.000Z'); // 60 mins after submit (<= 120), 45 mins before close (> 30)
    const res = evaluateBillCancelEligibility({ round, billCreatedAt: createdAt, now });

    expect(res.allowed).toBe(true);
    expect(res.reason).toBe('ok');
  });

  it('blocks cancel when elapsed time exceeds delete_after_submit_minutes even if far from close', () => {
    const createdAt = new Date('2026-12-03T07:00:00.000Z');
    const now = new Date('2026-12-03T09:01:00.000Z'); // 121 mins after submit (> 120), 254 mins before close
    const res = evaluateBillCancelEligibility({ round, billCreatedAt: createdAt, now });

    expect(res.allowed).toBe(false);
    expect(res.reason).toBe('after_submit_expired');

    const msg = formatCancelDeniedMessage({ billCode: 'ABC123', eligibility: res });
    expect(msg).toContain('เกินเวลาหลังป้อนที่กำหนดแล้ว');
    expect(msg).toContain('ยกเลิกหลังป้อนภายใน: 120 นาที');
    expect(msg).toContain('ยกเลิกก่อนปิดรับ: ต้องเหลือก่อนปิดรับมากกว่า 30 นาที');
  });

  it('blocks cancel when remaining time before close is <= delete_before_minutes (strict > required)', () => {
    const createdAt = new Date('2026-12-03T12:40:00.000Z'); // only 5 mins ago (well within 120)
    const exactBoundary = new Date('2026-12-03T12:45:00.000Z'); // exactly 30 mins before close (NOT > 30)
    const resExact = evaluateBillCancelEligibility({ round, billCreatedAt: createdAt, now: exactBoundary });
    expect(resExact.allowed).toBe(false);
    expect(resExact.reason).toBe('before_close_expired');

    const insideWindow = new Date('2026-12-03T12:44:59.000Z'); // 30m 01s before close (> 30m)
    const resAllowed = evaluateBillCancelEligibility({ round, billCreatedAt: createdAt, now: insideWindow });
    expect(resAllowed.allowed).toBe(true);

    const msg = formatCancelDeniedMessage({ billCode: 'XYZ999', eligibility: resExact });
    expect(msg).toContain('ใกล้ถึงเวลาปิดรับแล้ว');
    expect(msg).toContain('เหลือเวลาอีก 30 นาที');
    expect(msg).toContain('ต้องเหลือก่อนปิดรับมากกว่า 30 นาที');
  });

  it('treats delete_after_submit_minutes = 0 as unlimited until delete_before_minutes window', () => {
    const unlimitedAfterRound = { ...round, delete_after_submit_minutes: 0, delete_before_minutes: 30 };
    const createdAt = new Date('2026-12-03T05:00:00.000Z'); // 7+ hours ago
    const now = new Date('2026-12-03T12:35:00.000Z'); // 40 mins before close (> 30)
    const res = evaluateBillCancelEligibility({ round: unlimitedAfterRound, billCreatedAt: createdAt, now });

    expect(res.allowed).toBe(true);

    const blockedRes = evaluateBillCancelEligibility({
      round: unlimitedAfterRound,
      billCreatedAt: createdAt,
      now: new Date('2026-12-03T12:50:00.000Z'), // 25 mins before close
    });
    expect(blockedRes.allowed).toBe(false);
    expect(blockedRes.reason).toBe('before_close_expired');
    const msg = formatCancelDeniedMessage({ eligibility: blockedRes });
    expect(msg).toContain('ไม่จำกัด');
  });

  it('blocks cancel when round status is not open or close_time has passed', () => {
    const closedRound = { ...round, status: 'closed' };
    const res = evaluateBillCancelEligibility({
      round: closedRound,
      billCreatedAt: '2026-12-03T12:00:00.000Z',
      now: new Date('2026-12-03T12:05:00.000Z'),
    });
    expect(res.allowed).toBe(false);
    expect(res.reason).toBe('round_closed');
    const msg = formatCancelDeniedMessage({ eligibility: res });
    expect(msg).toContain('ปิดรับหรือประกาศผลแล้ว');
    expect(msg).toContain('เงื่อนไขการยกเลิกโพยของงวดนี้');
  });
});
