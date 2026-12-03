export interface CancelWindowRoundMeta {
  status?: string | null;
  close_time?: string | null;
  delete_after_submit_minutes?: number | null;
  delete_before_minutes?: number | null;
}

export type CancelDeniedReason =
  | 'ok'
  | 'round_closed'
  | 'after_submit_expired'
  | 'before_close_expired';

export interface CancelEligibilityResult {
  allowed: boolean;
  reason: CancelDeniedReason;
  deleteAfterSubmitMinutes: number;
  deleteBeforeMinutes: number;
  elapsedMinutes: number | null;
  remainingBeforeCloseMinutes: number | null;
  closeTimeFormatted: string | null;
}

function formatThaiClockTime(date: Date): string {
  try {
    return date.toLocaleTimeString('th-TH', {
      timeZone: 'Asia/Bangkok',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return date.toISOString().slice(11, 16);
  }
}

/**
 * Evaluates whether a member/assistant can cancel or edit a bill based on BOTH round rules:
 * 1. Within `delete_after_submit_minutes` after bill creation (if > 0).
 * 2. Remaining time before `close_time` is strictly GREATER THAN `delete_before_minutes` (if > 0).
 *    If `delete_before_minutes == 0`, requires `now < close_time`.
 */
export function evaluateBillCancelEligibility(params: {
  round: CancelWindowRoundMeta | null | undefined;
  billCreatedAt?: string | Date | null;
  now?: Date;
}): CancelEligibilityResult {
  const { round, billCreatedAt } = params;
  const now = params.now || new Date();

  const deleteAfterSubmitMinutes = Math.max(0, Number(round?.delete_after_submit_minutes || 0));
  const deleteBeforeMinutes = Math.max(0, Number(round?.delete_before_minutes || 0));

  const closeDate = round?.close_time ? new Date(round.close_time) : null;
  const hasValidClose = Boolean(closeDate && !isNaN(closeDate.getTime()));
  const closeTimeFormatted = hasValidClose && closeDate ? formatThaiClockTime(closeDate) : null;

  const createdDate = billCreatedAt ? new Date(billCreatedAt) : null;
  const hasValidCreated = Boolean(createdDate && !isNaN(createdDate.getTime()));
  const elapsedMinutes =
    hasValidCreated && createdDate
      ? Math.max(0, Math.floor((now.getTime() - createdDate.getTime()) / 60_000))
      : null;

  const remainingBeforeCloseMs =
    hasValidClose && closeDate ? closeDate.getTime() - now.getTime() : null;
  const remainingBeforeCloseMinutes =
    remainingBeforeCloseMs !== null
      ? Math.max(0, Math.floor(remainingBeforeCloseMs / 60_000))
      : null;

  if (!round || round.status !== 'open') {
    return {
      allowed: false,
      reason: 'round_closed',
      deleteAfterSubmitMinutes,
      deleteBeforeMinutes,
      elapsedMinutes,
      remainingBeforeCloseMinutes,
      closeTimeFormatted,
    };
  }

  if (remainingBeforeCloseMs !== null && remainingBeforeCloseMs <= 0) {
    return {
      allowed: false,
      reason: 'round_closed',
      deleteAfterSubmitMinutes,
      deleteBeforeMinutes,
      elapsedMinutes,
      remainingBeforeCloseMinutes: 0,
      closeTimeFormatted,
    };
  }

  // Condition 1: Cancel within N minutes after submission
  if (deleteAfterSubmitMinutes > 0 && hasValidCreated && createdDate) {
    const afterDeadlineMs = createdDate.getTime() + deleteAfterSubmitMinutes * 60_000;
    if (now.getTime() > afterDeadlineMs) {
      return {
        allowed: false,
        reason: 'after_submit_expired',
        deleteAfterSubmitMinutes,
        deleteBeforeMinutes,
        elapsedMinutes,
        remainingBeforeCloseMinutes,
        closeTimeFormatted,
      };
    }
  }

  // Condition 2: Remaining time before close must be strictly greater than deleteBeforeMinutes
  if (deleteBeforeMinutes > 0 && remainingBeforeCloseMs !== null) {
    if (remainingBeforeCloseMs <= deleteBeforeMinutes * 60_000) {
      return {
        allowed: false,
        reason: 'before_close_expired',
        deleteAfterSubmitMinutes,
        deleteBeforeMinutes,
        elapsedMinutes,
        remainingBeforeCloseMinutes,
        closeTimeFormatted,
      };
    }
  }

  return {
    allowed: true,
    reason: 'ok',
    deleteAfterSubmitMinutes,
    deleteBeforeMinutes,
    elapsedMinutes,
    remainingBeforeCloseMinutes,
    closeTimeFormatted,
  };
}

export function formatCancelConditionsSummary(
  eligibility: Pick<
    CancelEligibilityResult,
    'deleteAfterSubmitMinutes' | 'deleteBeforeMinutes' | 'closeTimeFormatted'
  >
): string {
  const afterText =
    eligibility.deleteAfterSubmitMinutes > 0
      ? `${eligibility.deleteAfterSubmitMinutes} นาที`
      : 'ไม่จำกัด (จนกว่าจะถึงเวลาก่อนปิดรับ)';

  const beforeText =
    eligibility.deleteBeforeMinutes > 0
      ? `ต้องเหลือก่อนปิดรับมากกว่า ${eligibility.deleteBeforeMinutes} นาที`
      : 'ก่อนเวลาปิดรับ';

  const closeSuffix = eligibility.closeTimeFormatted
    ? ` (ปิดรับ ${eligibility.closeTimeFormatted} น.)`
    : '';

  return (
    `📌 เงื่อนไขการยกเลิกโพยของงวดนี้:\n` +
    `• ยกเลิกหลังป้อนภายใน: ${afterText}\n` +
    `• ยกเลิกก่อนปิดรับ: ${beforeText}${closeSuffix}`
  );
}

export function formatCancelDeniedMessage(params: {
  billCode?: string | null;
  actionLabel?: string;
  eligibility: CancelEligibilityResult;
}): string {
  const { billCode, eligibility } = params;
  const actionLabel = params.actionLabel || 'ยกเลิกใบโพย';
  const targetLabel = billCode ? `${actionLabel}หมายเลข "${billCode}"` : actionLabel;

  let header = `❌ ไม่สามารถ${targetLabel}ได้`;
  if (eligibility.reason === 'round_closed') {
    header = `❌ ไม่สามารถ${targetLabel}ได้ เนื่องจากงวดหวยปิดรับหรือประกาศผลแล้ว`;
  } else if (eligibility.reason === 'after_submit_expired') {
    const elapsedHint =
      eligibility.elapsedMinutes !== null ? ` (ป้อนผ่านมาแล้ว ${eligibility.elapsedMinutes} นาที)` : '';
    header = `❌ ไม่สามารถ${targetLabel}ได้ เนื่องจากเกินเวลาหลังป้อนที่กำหนดแล้ว${elapsedHint}`;
  } else if (eligibility.reason === 'before_close_expired') {
    const remainHint =
      eligibility.remainingBeforeCloseMinutes !== null
        ? ` (เหลือเวลาอีก ${eligibility.remainingBeforeCloseMinutes} นาที)`
        : '';
    header = `❌ ไม่สามารถ${targetLabel}ได้ เนื่องจากใกล้ถึงเวลาปิดรับแล้ว${remainHint}`;
  }

  return `${header}\n\n${formatCancelConditionsSummary(eligibility)}`;
}
