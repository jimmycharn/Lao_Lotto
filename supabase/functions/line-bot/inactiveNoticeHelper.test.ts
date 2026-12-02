import { describe, it, expect } from 'vitest';
import {
  DEFAULT_INACTIVE_ROUND_MESSAGE,
  getMemberTempAccessStatus,
  resolveLineBotBetRound,
  resolveRoundInactiveMessage,
  type LotteryRoundCandidate,
} from './inactiveNoticeHelper.ts';

function makeRound(overrides: Partial<LotteryRoundCandidate> = {}): LotteryRoundCandidate {
  return {
    id: 'round-1',
    status: 'open',
    is_active: false,
    is_result_announced: false,
    open_time: '2026-12-02T06:00:00+07:00',
    close_time: '2026-12-02T20:15:00+07:00',
    inactive_message: DEFAULT_INACTIVE_ROUND_MESSAGE,
    temp_open_member_id: null,
    temp_open_expires_at: null,
    temp_open_members: null,
    ...overrides,
  };
}

describe('resolveRoundInactiveMessage', () => {
  it('returns custom trimmed message when present', () => {
    expect(resolveRoundInactiveMessage({ inactive_message: '  วันนี้เป็นวันชาติลาว ปิดรับ 1 วันครับ  ' }))
      .toBe('วันนี้เป็นวันชาติลาว ปิดรับ 1 วันครับ');
  });

  it('falls back to default message when empty or null', () => {
    expect(resolveRoundInactiveMessage({ inactive_message: '   ' })).toBe(DEFAULT_INACTIVE_ROUND_MESSAGE);
    expect(resolveRoundInactiveMessage({ inactive_message: null })).toBe(DEFAULT_INACTIVE_ROUND_MESSAGE);
    expect(resolveRoundInactiveMessage(null)).toBe(DEFAULT_INACTIVE_ROUND_MESSAGE);
  });
});

describe('resolveLineBotBetRound', () => {
  const profileId = 'member-123';

  it('prioritizes today paused open round inactive_message over older closed/announced active rounds', () => {
    const now = new Date('2026-12-02T15:40:00+07:00');
    const todayPausedRound = makeRound({
      id: 'lao-dec-02',
      status: 'open',
      is_active: false,
      open_time: '2026-12-02T06:00:00+07:00',
      close_time: '2026-12-02T20:15:00+07:00',
      inactive_message: 'วันนี้เป็นวันชาติลาว ปิดรับ 1 วันครับ',
    });
    const oldClosedRound = makeRound({
      id: 'lao-nov-30',
      status: 'closed',
      is_active: true,
      open_time: '2026-11-30T06:00:00+07:00',
      close_time: '2026-11-30T20:15:00+07:00',
    });
    const olderAnnouncedRound = makeRound({
      id: 'lao-nov-28',
      status: 'announced',
      is_active: true,
      is_result_announced: true,
      open_time: '2026-11-28T06:00:00+07:00',
      close_time: '2026-11-28T20:15:00+07:00',
    });

    const result = resolveLineBotBetRound(
      [todayPausedRound, oldClosedRound, olderAnnouncedRound],
      profileId,
      now
    );

    expect(result).toEqual({
      kind: 'inactive_notice',
      round: todayPausedRound,
      message: 'วันนี้เป็นวันชาติลาว ปิดรับ 1 วันครับ',
    });
  });

  it('returns default inactive_message for cron-created paused open round even with older closed rounds present', () => {
    const now = new Date('2026-12-02T15:40:00+07:00');
    const todayPausedRound = makeRound({
      id: 'lao-dec-02',
      status: 'open',
      is_active: false,
      inactive_message: null,
    });
    const oldClosedRound = makeRound({
      id: 'lao-nov-30',
      status: 'announced',
      is_active: true,
      open_time: '2026-11-30T06:00:00+07:00',
      close_time: '2026-11-30T20:15:00+07:00',
    });

    const result = resolveLineBotBetRound([todayPausedRound, oldClosedRound], profileId, now);
    expect(result.kind).toBe('inactive_notice');
    if (result.kind === 'inactive_notice') {
      expect(result.message).toBe(DEFAULT_INACTIVE_ROUND_MESSAGE);
    }
  });

  it('allows betting when an open active round is currently within open_time..close_time even if future round is paused', () => {
    const now = new Date('2026-12-02T15:40:00+07:00');
    const tomorrowPausedRound = makeRound({
      id: 'lao-dec-03',
      status: 'open',
      is_active: false,
      open_time: '2026-12-03T06:00:00+07:00',
      close_time: '2026-12-03T20:15:00+07:00',
    });
    const todayActiveRound = makeRound({
      id: 'lao-dec-02',
      status: 'open',
      is_active: true,
      open_time: '2026-12-02T06:00:00+07:00',
      close_time: '2026-12-02T20:15:00+07:00',
    });

    const result = resolveLineBotBetRound([tomorrowPausedRound, todayActiveRound], profileId, now);
    expect(result).toEqual({ kind: 'active', round: todayActiveRound });
  });

  it('prefers today paused round message over pre-created tomorrow paused round', () => {
    const now = new Date('2026-12-02T15:40:00+07:00');
    const tomorrowPausedRound = makeRound({
      id: 'lao-dec-03',
      status: 'open',
      is_active: false,
      open_time: '2026-12-03T06:00:00+07:00',
      close_time: '2026-12-03T20:15:00+07:00',
      inactive_message: DEFAULT_INACTIVE_ROUND_MESSAGE,
    });
    const todayPausedRound = makeRound({
      id: 'lao-dec-02',
      status: 'open',
      is_active: false,
      open_time: '2026-12-02T06:00:00+07:00',
      close_time: '2026-12-02T20:15:00+07:00',
      inactive_message: 'วันนี้ปิดรับเฉพาะงวดนี้ครับ',
    });

    const result = resolveLineBotBetRound([tomorrowPausedRound, todayPausedRound], profileId, now);
    expect(result).toEqual({
      kind: 'inactive_notice',
      round: todayPausedRound,
      message: 'วันนี้ปิดรับเฉพาะงวดนี้ครับ',
    });
  });

  it('shows paused notice even before open_time if dealer paused the round', () => {
    const now = new Date('2026-12-02T05:30:00+07:00');
    const todayPausedRound = makeRound({
      id: 'lao-dec-02',
      status: 'open',
      is_active: false,
      inactive_message: 'กำลังเตรียมระบบ เปิดรับ 06:30 น.',
    });

    const result = resolveLineBotBetRound([todayPausedRound], profileId, now);
    expect(result).toEqual({
      kind: 'inactive_notice',
      round: todayPausedRound,
      message: 'กำลังเตรียมระบบ เปิดรับ 06:30 น.',
    });
  });

  it('allows betting on a closed round when the member has active non-expired temp_open_members access', () => {
    const now = new Date('2026-12-02T20:20:00+07:00');
    const closedRoundWithTemp = makeRound({
      id: 'lao-dec-02',
      status: 'closed',
      is_active: true,
      open_time: '2026-12-02T06:00:00+07:00',
      close_time: '2026-12-02T20:15:00+07:00',
      temp_open_members: {
        [profileId]: { expires_at: '2026-12-02T20:30:00+07:00' },
      },
    });

    const result = resolveLineBotBetRound([closedRoundWithTemp], profileId, now);
    expect(result).toEqual({ kind: 'active', round: closedRoundWithTemp });
    expect(getMemberTempAccessStatus(closedRoundWithTemp, profileId, now).hasTempAccess).toBe(true);
  });

  it('falls back to closed round so downstream returns closed message when no open paused round exists', () => {
    const now = new Date('2026-12-02T20:30:00+07:00');
    const closedRound = makeRound({
      id: 'lao-dec-02',
      status: 'closed',
      is_active: true,
      open_time: '2026-12-02T06:00:00+07:00',
      close_time: '2026-12-02T20:15:00+07:00',
    });

    const result = resolveLineBotBetRound([closedRound], profileId, now);
    expect(result).toEqual({ kind: 'active', round: closedRound });
  });

  it('returns none before open_time when round is active (not paused) and no prior rounds exist', () => {
    const now = new Date('2026-12-02T05:30:00+07:00');
    const futureActiveRound = makeRound({
      id: 'lao-dec-02',
      status: 'open',
      is_active: true,
    });

    expect(resolveLineBotBetRound([futureActiveRound], profileId, now)).toEqual({ kind: 'none' });
  });
});
