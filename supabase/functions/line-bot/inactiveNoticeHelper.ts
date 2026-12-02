export const DEFAULT_INACTIVE_ROUND_MESSAGE = 'ขณะนี้ระบบยังไม่เปิดรับแทง กรุณารอสักครู่';

export interface TempOpenMemberEntry {
  expires_at?: string | null;
}

export interface LotteryRoundCandidate {
  id: string;
  status: string;
  is_active: boolean;
  is_result_announced?: boolean | null;
  open_time: string;
  close_time: string;
  inactive_message?: string | null;
  temp_open_member_id?: string | null;
  temp_open_expires_at?: string | null;
  temp_open_members?: Record<string, TempOpenMemberEntry> | null;
  [key: string]: unknown;
}

export interface MemberTempAccessStatus {
  hasSingleTempAccess: boolean;
  hasMultiTempAccess: boolean;
  hasTempAccess: boolean;
  isSingleTempExpired: boolean;
  isMultiTempExpired: boolean;
  memberEffectiveCloseTime: Date | null;
  expiredAt: string | null;
}

export type BetRoundResolution =
  | { kind: 'active'; round: LotteryRoundCandidate }
  | { kind: 'inactive_notice'; round: LotteryRoundCandidate; message: string }
  | { kind: 'none' };

/**
 * Resolve member-facing inactive notice message with safe fallback to the default text.
 */
export function resolveRoundInactiveMessage(round?: Pick<LotteryRoundCandidate, 'inactive_message'> | null): string {
  const custom = typeof round?.inactive_message === 'string' ? round.inactive_message.trim() : '';
  return custom || DEFAULT_INACTIVE_ROUND_MESSAGE;
}

/**
 * Evaluate single and per-member temporary open extension status for a given round and member.
 */
export function getMemberTempAccessStatus(
  round: LotteryRoundCandidate,
  profileId: string,
  now: Date = new Date()
): MemberTempAccessStatus {
  const memberExt = round.temp_open_members?.[profileId];
  const isMultiTempExpired = !!(memberExt?.expires_at && now >= new Date(memberExt.expires_at));

  const tempMemberId = round.temp_open_member_id;
  const tempExpiry = round.temp_open_expires_at;
  const isSingleTempExpired = !!(tempExpiry && now >= new Date(tempExpiry));

  const hasSingleTempAccess = !!(tempMemberId && tempMemberId === profileId && !isSingleTempExpired);
  const hasMultiTempAccess = !!(memberExt && !isMultiTempExpired);
  const hasTempAccess = hasSingleTempAccess || hasMultiTempAccess;

  const memberEffectiveCloseTime: Date | null = memberExt?.expires_at
    ? new Date(memberExt.expires_at)
    : (tempMemberId === profileId && tempExpiry ? new Date(tempExpiry) : null);

  const hasExpiredEntry =
    (Boolean(memberExt?.expires_at) && isMultiTempExpired) ||
    (tempMemberId === profileId && Boolean(tempExpiry) && isSingleTempExpired);

  const expiredAt = hasExpiredEntry
    ? (memberExt?.expires_at || tempExpiry || null)
    : null;

  return {
    hasSingleTempAccess,
    hasMultiTempAccess,
    hasTempAccess,
    isSingleTempExpired,
    isMultiTempExpired,
    memberEffectiveCloseTime,
    expiredAt,
  };
}

/**
 * Select the round or member-facing inactive notice for a LINE Bot bet submission.
 *
 * Priority order:
 * 1. An actively open round (`status === 'open' && is_active === true && now >= open_time`)
 *    that is still before `close_time` or where the member has valid non-expired temp access.
 * 2. Any `is_active === true` round (`now >= open_time`) where the member currently has valid
 *    non-expired temp access (e.g. an extended closed round).
 * 3. Any open round currently paused via toggle (`status === 'open' && !is_active && !is_result_announced`)
 *    whose close time has not passed (or is the newest round overall) — checked BEFORE falling back
 *    to older closed/announced rounds so `inactive_message` always takes precedence over stale
 *    "ปิดรับแทงแล้วค่ะ" messages from previous draws.
 * 4. Latest active round (`is_active && now >= open_time`) so existing closed/expired handlers run.
 */
export function resolveLineBotBetRound(
  openRounds: LotteryRoundCandidate[] | null | undefined,
  profileId: string,
  now: Date = new Date()
): BetRoundResolution {
  const rounds = openRounds || [];
  if (rounds.length === 0) {
    return { kind: 'none' };
  }

  // 1. Currently open & active round accepting bets
  const activeOpenRound = rounds.find((round) => {
    if (round.status !== 'open' || !round.is_active) return false;
    const openTime = new Date(round.open_time);
    if (now < openTime) return false;
    const closeTime = new Date(round.close_time);
    if (now < closeTime) return true;
    return getMemberTempAccessStatus(round, profileId, now).hasTempAccess;
  });
  if (activeOpenRound) {
    return { kind: 'active', round: activeOpenRound };
  }

  // 2. Active non-expired temporary extension on a closed/announced round
  const tempExtendedRound = rounds.find((round) => {
    if (!round.is_active) return false;
    if (now < new Date(round.open_time)) return false;
    return getMemberTempAccessStatus(round, profileId, now).hasTempAccess;
  });
  if (tempExtendedRound) {
    return { kind: 'active', round: tempExtendedRound };
  }

  // 3. Paused open round notice (`is_active === false`) takes priority over old closed rounds
  const inactiveOpenCandidates = rounds.filter((round, idx) => {
    if (round.status !== 'open' || round.is_active || round.is_result_announced) return false;
    const closeTime = new Date(round.close_time);
    return now < closeTime || idx === 0;
  });

  if (inactiveOpenCandidates.length > 0) {
    const currentWindowInactive = inactiveOpenCandidates.find((round) => {
      const openTime = new Date(round.open_time);
      const closeTime = new Date(round.close_time);
      return now >= openTime && now < closeTime;
    });
    const chosen = currentWindowInactive || inactiveOpenCandidates[0];
    return {
      kind: 'inactive_notice',
      round: chosen,
      message: resolveRoundInactiveMessage(chosen),
    };
  }

  // 4. Fallback to latest `is_active` round (typically closed/announced or past close_time)
  const fallbackClosedOrPastRound = rounds.find((round) => {
    if (!round.is_active) return false;
    return now >= new Date(round.open_time);
  });
  if (fallbackClosedOrPastRound) {
    return { kind: 'active', round: fallbackClosedOrPastRound };
  }

  return { kind: 'none' };
}
