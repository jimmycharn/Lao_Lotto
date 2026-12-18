import { parseMemberAndRoundDateParam } from './memberCode.ts'
import { extractBankFlagFromParam } from './transferBankHelper.ts'

export const ADMIN_GROUP_ONLY_MESSAGE = '🔒 คำสั่งนี้ใช้ได้เฉพาะในกลุ่มแอดมินเท่านั้น'

export interface ChatScopeContext {
  isPrivateChat: boolean
  isAdminGroup: boolean
  isAuthorizedSender: boolean
}

export function canUseAdminCommandsInContext(ctx: ChatScopeContext): boolean {
  if (!ctx.isAuthorizedSender) return false
  if (ctx.isPrivateChat) return true
  return ctx.isAdminGroup
}

/**
 * Check whether an admin/dealer/manager is allowed to run a given manager-routed command
 * inside the current chat context.
 *
 * - Private 1-on-1 chat & designated admin groups (`is_admin_group = true`): ALL allowed.
 * - Member groups (`!isPrivateChat && !isAdminGroup`):
 *   - Dealer-wide / sensitive commands (`/กำไร*`, `/สร้าง`, `/สมาชิก`, `/คนส่ง`, `/ยอดเหลือ`,
 *     `/ยอดเกิน`, `/เลข*`, `/ตีออก*`, `/เอาคืน`, `/สรุปตีออก`, `/โพยตีออกถูก`,
 *     `/ตั้งอั้น*`, `/ดูอั้น*`, `/ตั้งอัตรา*`, `/ดูอัตรา*`, etc.) -> BLOCKED.
 *   - `/สรุป` (`/summary`):
 *     - ALLOWED ONLY when targeting a specific member (`memberParam` present and NOT winning-number announcement).
 *     - Overall `/สรุป`, `/สรุป [งวดวันที่]`, and `/สรุป [เลขที่ออก]` -> BLOCKED.
 *   - `/ยอดรวม` (`/total`):
 *     - ALLOWED ONLY when targeting a specific member (`memberParam` present).
 *     - Overall `/ยอดรวม` and `/ยอดรวม [งวดวันที่]` -> BLOCKED.
 *   - Group control / broadcast commands (`/ปิด`, `/เปิด`, `/เริ่มขาย`, `/แจ้งผล`, `/ประกาศ`,
 *     `/ส่งแทน`, `/โพยเปิด*`, `/โพยปิด*`, `/ผูกผู้ช่วย`, etc.) -> ALLOWED.
 */
export function isSummaryCommandAllowedInMemberGroup(
  rawParam: string,
  isValidWinningAnnouncement: boolean
): boolean {
  if (isValidWinningAnnouncement) return false
  const { cleanedParam } = extractBankFlagFromParam(rawParam)
  const parsed = parseMemberAndRoundDateParam(cleanedParam)
  return Boolean(parsed?.memberParam && parsed.memberParam.trim() !== '')
}

export function isTotalCommandAllowedInMemberGroup(rawParam: string): boolean {
  const { cleanedParam } = extractBankFlagFromParam(rawParam)
  const parsed = parseMemberAndRoundDateParam(cleanedParam)
  return Boolean(parsed?.memberParam && parsed.memberParam.trim() !== '')
}

export function isWinningBillsCommandAllowedInMemberGroup(rawWinArg: string): boolean {
  const parsed = parseMemberAndRoundDateParam(rawWinArg)
  return Boolean(parsed?.memberParam && parsed.memberParam.trim() !== '')
}

export function shouldBlockAdminCommandInMemberGroup({
  text,
  normText = text,
  ctx,
  isValidSummaryWinningNum = false,
}: {
  text: string
  normText?: string
  ctx: ChatScopeContext
  isValidSummaryWinningNum?: boolean
}): boolean {
  if (!ctx.isAuthorizedSender || ctx.isPrivateChat || ctx.isAdminGroup) {
    return false
  }

  // Strictly admin-group-only commands (dealer-wide reports, profit, layoff, round creation, limits/rates)
  // Note: check /สรุปตีออก and /โพยตีออกถูก BEFORE /สรุป so "ตีออก" isn't treated as a member param.
  if (
    text.startsWith('/สรุปตีออก') ||
    normText.startsWith('/สรุปตีออก') ||
    text.startsWith('/โพยตีออกถูก') ||
    normText.startsWith('/โพยตีออกถูก') ||
    text.startsWith('/กำไร') ||
    text.startsWith('/stats') ||
    text.startsWith('/สมาชิก') ||
    text.startsWith('/ยอดสมาชิก') ||
    text.startsWith('/คนส่ง') ||
    text.startsWith('/ใครส่ง') ||
    text.startsWith('/ส่งเลข') ||
    text.startsWith('/สร้าง') ||
    text.startsWith('/ยอดเหลือ') ||
    text.startsWith('/ยอดเกิน') ||
    text.startsWith('/เลขรวม') ||
    text.startsWith('/เลขเหลือ') ||
    text.startsWith('/excess') ||
    text.startsWith('/เลขเกิน') ||
    text.startsWith('/เลขตี') ||
    text.startsWith('/transfer') ||
    text.startsWith('/ตีออก') ||
    normText.startsWith('/ตีออก') ||
    text.startsWith('/เอาคืน') ||
    text.startsWith('/return') ||
    text === '/ดูอั้นเฉพาะ' ||
    text === '/ดูอั้นเฉพาะเลข' ||
    text.startsWith('/ตั้งอั้นเฉพาะ') ||
    text === '/ดูอั้น' ||
    text === '/limits' ||
    text.startsWith('/ตั้งอั้น') ||
    text.startsWith('/ดูอัตรา') ||
    text.startsWith('/ตั้งอัตรา')
  ) {
    return true
  }

  // /สรุป or /summary: allowed in member groups only when a specific member [id] is provided
  // (not overall, not date-only, and not winning-number announcement).
  if (text.startsWith('/สรุป') || text.startsWith('/summary')) {
    const prefixLen = text.startsWith('/สรุป') ? '/สรุป'.length : '/summary'.length
    const rawParam = text.substring(prefixLen).trim()
    return !isSummaryCommandAllowedInMemberGroup(rawParam, isValidSummaryWinningNum)
  }

  // /ยอดรวม or /total: allowed in member groups only when a specific member [id] is provided
  if (text.startsWith('/ยอดรวม') || text.startsWith('/total')) {
    const prefixLen = text.startsWith('/ยอดรวม') ? '/ยอดรวม'.length : '/total'.length
    const rawParam = text.substring(prefixLen).trim()
    return !isTotalCommandAllowedInMemberGroup(rawParam)
  }

  // Check normText too for layoff commands that may normalize whitespace
  if (
    normText.startsWith('/สรุปตีออก') ||
    normText.startsWith('/โพยตีออกถูก') ||
    normText.startsWith('/ตีออก')
  ) {
    return true
  }

  return false
}
