/**
 * Window-based schedule resolution for dealer automation jobs (auto_create).
 *
 * All calendar calculations use Asia/Bangkok (UTC+7) so monthly and weekly
 * round windows match Thai lottery schedules regardless of server timezone.
 */

export interface ResolvedRoundWindow {
  openDateStr: string;     // YYYY-MM-DD (Bangkok)
  closeDateStr: string;    // YYYY-MM-DD (Bangkok) — also used as lottery_rounds.round_date
  openTimestamp: string;   // YYYY-MM-DDTHH:MM:00+07:00
  closeTimestamp: string;  // YYYY-MM-DDTHH:MM:00+07:00
}

export interface WindowJobInput {
  schedule_mode: string;
  schedule_days: Array<number | string>;
  close_day?: string | number | null;
  close_day_offset?: number | null;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatYMD(year: number, month1To12: number, day: number): string {
  return `${year}-${pad2(month1To12)}-${pad2(day)}`;
}

function formatBkkTimestamp(dateStr: string, timeHHMM: string): string {
  const cleanTime = (timeHHMM || '00:00').slice(0, 5);
  return `${dateStr}T${cleanTime}:00+07:00`;
}

function daysInMonth(year: number, month1To12: number): number {
  return new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
}

function addDaysYMD(year: number, month1To12: number, day: number, offsetDays: number): { year: number; month: number; day: number; dateStr: string } {
  const d = new Date(Date.UTC(year, month1To12 - 1, day + offsetDays));
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const dd = d.getUTCDate();
  return { year: y, month: m, day: dd, dateStr: formatYMD(y, m, dd) };
}

function getBkkDateParts(now: Date): { year: number; month: number; day: number; dayOfWeek: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const year = parseInt(parts.find(p => p.type === 'year')?.value || '1970', 10);
  const month = parseInt(parts.find(p => p.type === 'month')?.value || '1', 10);
  const day = parseInt(parts.find(p => p.type === 'day')?.value || '1', 10);
  const dayOfWeek = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return { year, month, day, dayOfWeek };
}

/**
 * Given an open date (year, month, day) in Bangkok, compute the close date for a monthly job.
 */
function resolveMonthlyCloseYMD(
  openYear: number,
  openMonth: number,
  openDay: number,
  closeDayRaw: string | number | null | undefined,
  fallbackOffset: number,
  openTime: string,
  closeTime: string
): string {
  if (closeDayRaw === null || closeDayRaw === undefined || closeDayRaw === '') {
    const offset = fallbackOffset > 0 ? fallbackOffset : (closeTime < openTime ? 1 : 0);
    return addDaysYMD(openYear, openMonth, openDay, offset).dateStr;
  }

  const maxDayCurrent = daysInMonth(openYear, openMonth);

  if (String(closeDayRaw) === 'last') {
    if (openDay <= maxDayCurrent) {
      return formatYMD(openYear, openMonth, maxDayCurrent);
    }
  }

  const targetDay = parseInt(String(closeDayRaw), 10);
  if (!Number.isFinite(targetDay) || targetDay < 1 || targetDay > 31) {
    const offset = fallbackOffset > 0 ? fallbackOffset : (closeTime < openTime ? 1 : 0);
    return addDaysYMD(openYear, openMonth, openDay, offset).dateStr;
  }

  if (targetDay > openDay) {
    return formatYMD(openYear, openMonth, Math.min(targetDay, maxDayCurrent));
  }
  if (targetDay === openDay) {
    // Same calendar day (unless closeTime < openTime -> next day)
    if (closeTime < openTime) {
      return addDaysYMD(openYear, openMonth, openDay, 1).dateStr;
    }
    return formatYMD(openYear, openMonth, Math.min(targetDay, maxDayCurrent));
  }

  // targetDay < openDay -> cross-month wrap to next month (e.g. 17 -> 1, last -> 1)
  const nextMonth = openMonth === 12 ? 1 : openMonth + 1;
  const nextYear = openMonth === 12 ? openYear + 1 : openYear;
  const maxDayNext = daysInMonth(nextYear, nextMonth);
  return formatYMD(nextYear, nextMonth, Math.min(targetDay, maxDayNext));
}

/**
 * Resolve the currently active [openTimestamp, closeTimestamp) window containing `now`.
 * Returns null if `now` is outside every scheduled window for this job + slot.
 */
export function resolveActiveRoundWindow(
  job: WindowJobInput,
  slotOpenTime: string,
  slotCloseTime: string,
  isMultiSlot: boolean,
  now: Date = new Date()
): ResolvedRoundWindow | null {
  const scheduleDays = Array.isArray(job.schedule_days) ? job.schedule_days : [];
  if (scheduleDays.length === 0) return null;

  const openTime = (slotOpenTime || '06:00').slice(0, 5);
  const closeTime = (slotCloseTime || '20:15').slice(0, 5);
  const { year, month, day } = getBkkDateParts(now);
  const nowMs = now.getTime();

  if (job.schedule_mode === 'weekly') {
    const effectiveOffset = isMultiSlot
      ? 0
      : (Number(job.close_day_offset || 0) || (closeTime < openTime ? 1 : 0));

    // Check today and up to `effectiveOffset` days back (handles cross-midnight weekly rounds)
    for (let lookback = 0; lookback <= Math.max(0, effectiveOffset); lookback++) {
      const cand = addDaysYMD(year, month, day, -lookback);
      const candDow = new Date(Date.UTC(cand.year, cand.month - 1, cand.day)).getUTCDay();
      if (!scheduleDays.includes(candDow) && !scheduleDays.includes(String(candDow))) {
        continue;
      }
      const closeCand = addDaysYMD(cand.year, cand.month, cand.day, effectiveOffset);
      const openTimestamp = formatBkkTimestamp(cand.dateStr, openTime);
      const closeTimestamp = formatBkkTimestamp(closeCand.dateStr, closeTime);
      const openMs = new Date(openTimestamp).getTime();
      const closeMs = new Date(closeTimestamp).getTime();

      if (nowMs >= openMs && nowMs < closeMs) {
        return {
          openDateStr: cand.dateStr,
          closeDateStr: closeCand.dateStr,
          openTimestamp,
          closeTimestamp,
        };
      }
    }
    return null;
  }

  if (job.schedule_mode === 'monthly') {
    // Check both current month and previous month to catch active cross-month windows (e.g. 17 -> 1 on Jan 1 or last -> 1 on Mar 1)
    const prevMonth = month === 1 ? 12 : month - 1;
    const prevYear = month === 1 ? year - 1 : year;
    const monthCandidates = [
      { y: year, m: month },
      { y: prevYear, m: prevMonth },
    ];

    for (const { y, m } of monthCandidates) {
      const maxD = daysInMonth(y, m);
      for (const rawDay of scheduleDays) {
        const openDayNum = String(rawDay) === 'last'
          ? maxD
          : Math.min(parseInt(String(rawDay), 10), maxD);
        if (!Number.isFinite(openDayNum) || openDayNum < 1) continue;

        const openDateStr = formatYMD(y, m, openDayNum);
        const closeDateStr = isMultiSlot
          ? openDateStr
          : resolveMonthlyCloseYMD(
              y,
              m,
              openDayNum,
              job.close_day,
              Number(job.close_day_offset || 0),
              openTime,
              closeTime
            );

        const openTimestamp = formatBkkTimestamp(openDateStr, openTime);
        const closeTimestamp = formatBkkTimestamp(closeDateStr, closeTime);
        const openMs = new Date(openTimestamp).getTime();
        const closeMs = new Date(closeTimestamp).getTime();

        if (nowMs >= openMs && nowMs < closeMs) {
          return {
            openDateStr,
            closeDateStr,
            openTimestamp,
            closeTimestamp,
          };
        }
      }
    }
    return null;
  }

  return null;
}

/**
 * Check whether a single-slot job already ran during the resolved window
 * (guards against respawning a hard-deleted round in the same cycle).
 */
export function wasJobCreatedInWindow(
  lastCreatedAt: string | null | undefined,
  window: ResolvedRoundWindow
): boolean {
  if (!lastCreatedAt) return false;
  const lastMs = new Date(lastCreatedAt).getTime();
  if (Number.isNaN(lastMs)) return false;
  const openMs = new Date(window.openTimestamp).getTime();
  const closeMs = new Date(window.closeTimestamp).getTime();
  return lastMs >= openMs && lastMs < closeMs;
}
