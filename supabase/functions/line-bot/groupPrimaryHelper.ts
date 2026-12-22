export type GroupBindingMode = 'single_primary' | 'multi_member';

export interface GroupLinkPrimaryMeta {
  line_group_id?: string | null;
  dealer_id?: string | null;
  group_binding_mode?: GroupBindingMode | string | null;
  primary_profile_id?: string | null;
  disable_auto_register?: boolean;
  allow_staff_bet?: boolean;
  staff_member_id?: string | null;
}

export interface GroupAssistantMeta {
  id?: string;
  line_group_id?: string;
  dealer_id?: string;
  line_user_id?: string;
  assistant_name?: string | null;
  source_profile_id?: string | null;
  can_view_summary?: boolean;
  is_active?: boolean;
}

export interface SenderProfileMeta {
  id: string;
  full_name?: string | null;
  is_active?: boolean;
  role?: string | null;
  line_poy_display?: string | null;
  admin_poy_display?: string | null;
  member_code?: string | null;
}

export type ResolvedGroupSenderResult =
  | { mode: 'multi_member' }
  | { mode: 'needs_primary_setup' }
  | { mode: 'blocked_assistant' }
  | {
      mode: 'staff';
      targetProfileId: string | null;
      hideCommission: false;
      filterBySubmittedLineUid: null;
    }
  | {
      mode: 'primary_owner';
      targetProfileId: string;
      hideCommission: false;
      filterBySubmittedLineUid: null;
    }
  | {
      mode: 'group_assistant';
      targetProfileId: string;
      canViewSummary: boolean;
      hideCommission: true;
      filterBySubmittedLineUid: string;
      hasOwnPrimaryProfile: boolean;
      assistantDisplayName: string;
    };

export function isSinglePrimaryGroup(
  groupLink: Pick<GroupLinkPrimaryMeta, 'group_binding_mode'> | null | undefined
): boolean {
  return groupLink?.group_binding_mode === 'single_primary';
}

/**
 * Matches `/total`, `/ยอดรวม`, and standalone `/ยอด` (including `/ยอด 01-12-69` or `/ยอด/10039`),
 * while excluding `/ยอดเหลือ`, `/ยอดเกิน`, `/ยอดสมาชิก`, and `/ยอดเงิน`.
 */
export function parseTotalShortcutCommand(text: string): { matched: boolean; rawArg: string } {
  const trimmed = (text || '').trim();
  if (!trimmed) return { matched: false, rawArg: '' };

  if (trimmed === '/total' || /^\/total(?:\s|\/)/.test(trimmed)) {
    return {
      matched: true,
      rawArg: trimmed.slice('/total'.length).trim(),
    };
  }
  if (trimmed === '/ยอดรวม' || /^\/ยอดรวม(?:\s|\/)/.test(trimmed)) {
    return {
      matched: true,
      rawArg: trimmed.slice('/ยอดรวม'.length).trim(),
    };
  }
  if (trimmed === '/ยอด' || /^\/ยอด(?:\s|\/)/.test(trimmed)) {
    return {
      matched: true,
      rawArg: trimmed.slice('/ยอด'.length).trim(),
    };
  }

  return { matched: false, rawArg: '' };
}

/**
 * Resolves how a LINE sender acts inside a group.
 * - For `multi_member`: delegates to legacy member/assistant behavior.
 * - For `single_primary` without `primary_profile_id`: indicates primary setup is needed.
 * - For `single_primary` with `primary_profile_id`:
 *   - Primary owner itself -> `primary_owner` (full view incl. commission)
 *   - Staff/Dealer/Manager -> `staff`
 *   - Anyone else (including another group's primary account holder A) -> `group_assistant`
 *     routing bets into `groupLink.primary_profile_id`, hiding commission, and scoping queries
 *     strictly to `senderLineUserId`.
 */
export function resolveSinglePrimarySender(params: {
  groupLink: GroupLinkPrimaryMeta | null | undefined;
  senderProfile: SenderProfileMeta | null | undefined;
  senderLineUserId: string;
  isStaffOrManager: boolean;
  groupAssistant: GroupAssistantMeta | null | undefined;
  fallbackDisplayName?: string | null;
}): ResolvedGroupSenderResult {
  const {
    groupLink,
    senderProfile,
    senderLineUserId,
    isStaffOrManager,
    groupAssistant,
    fallbackDisplayName,
  } = params;

  if (!isSinglePrimaryGroup(groupLink)) {
    return { mode: 'multi_member' };
  }

  const primaryProfileId = groupLink?.primary_profile_id || null;

  if (isStaffOrManager) {
    return {
      mode: 'staff',
      targetProfileId: primaryProfileId,
      hideCommission: false,
      filterBySubmittedLineUid: null,
    };
  }

  if (!primaryProfileId) {
    return { mode: 'needs_primary_setup' };
  }

  if (senderProfile?.id && senderProfile.id === primaryProfileId) {
    return {
      mode: 'primary_owner',
      targetProfileId: primaryProfileId,
      hideCommission: false,
      filterBySubmittedLineUid: null,
    };
  }

  if (groupAssistant && groupAssistant.is_active === false) {
    return { mode: 'blocked_assistant' };
  }

  const hasOwnPrimaryProfile = Boolean(senderProfile?.id);
  const assistantDisplayName =
    (hasOwnPrimaryProfile ? senderProfile?.full_name : '')?.trim() ||
    (groupAssistant?.assistant_name || '').trim() ||
    (fallbackDisplayName || '').trim() ||
    'ผู้ช่วยคีย์';

  return {
    mode: 'group_assistant',
    targetProfileId: primaryProfileId,
    canViewSummary: groupAssistant?.can_view_summary === true,
    hideCommission: true,
    filterBySubmittedLineUid: senderLineUserId,
    hasOwnPrimaryProfile,
    assistantDisplayName,
  };
}

export function resolveStaffRepresentativeProfileId(
  groupLink: Pick<GroupLinkPrimaryMeta, 'group_binding_mode' | 'primary_profile_id' | 'staff_member_id'> | null | undefined
): string | null {
  if (!groupLink) return null;
  if (isSinglePrimaryGroup(groupLink)) {
    return groupLink.primary_profile_id || null;
  }
  return groupLink.staff_member_id || null;
}

/**
 * Formats bill_note for group-primary assistants:
 * - If sender already owns a primary account (e.g. A helping in B's group), logs note cleanly as `A`
 *   (or `A (buyerNote)` if a buyer note was typed).
 * - Otherwise logs `ผู้ช่วย: <name>` (or `<buyerNote> (ผู้ช่วย: <name>)`).
 */
export function formatGroupAssistantBillNote(params: {
  assistantName: string;
  hasOwnPrimaryProfile: boolean;
  buyerNote?: string | null;
}): string {
  const cleanName = (params.assistantName || '').trim() || 'ผู้ช่วยคีย์';
  const cleanBuyer = (params.buyerNote || '').trim();

  if (params.hasOwnPrimaryProfile) {
    return cleanBuyer ? `${cleanName} (${cleanBuyer})` : cleanName;
  }

  return cleanBuyer ? `${cleanBuyer} (ผู้ช่วย: ${cleanName})` : `ผู้ช่วย: ${cleanName}`;
}

export function buildSinglePrimaryNeedEmailMessage(params: {
  displayName: string;
  targetUid: string;
}): Record<string, any> {
  const cleanName = (params.displayName || '').trim() || 'คุณสมาชิกใหม่';
  const targetUid = (params.targetUid || '').trim();
  const cancelData = `onboard=cancel&uid=${encodeURIComponent(targetUid)}`;

  return {
    type: 'text',
    text:
      `ยินดีต้อนรับคุณ ${cleanName} เข้าสู่กลุ่มค่ะ 🎉\n` +
      `กลุ่มนี้เป็นแบบบัญชีเดียวและยังไม่ได้ตั้งบัญชีหลัก\n` +
      `📧 คุณ ${cleanName} หรือ เจ้ามือ/แอดมิน สามารถพิมพ์อีเมลในกลุ่มนี้ได้เลย เพื่อสร้างบัญชีสมาชิก ผูก LINE UID และตั้งเป็นบัญชีหลักของกลุ่มนี้โดยอัตโนมัติค่ะ (เช่น sommai@gmail.com)`,
    quickReply: {
      items: [
        {
          type: 'action',
          action: {
            type: 'postback',
            label: '❌ ยกเลิก',
            data: cancelData,
            displayText: 'ยกเลิก',
          },
        },
      ],
    },
  };
}

export function buildSinglePrimaryPrimaryCreatedMessage(params: {
  displayName: string;
  targetUid: string;
  memberCode?: string | null;
  email: string;
  password: string;
  loginUrl?: string;
}): string {
  const {
    displayName,
    targetUid,
    memberCode,
    email,
    password,
    loginUrl = 'https://biglotto.app/login',
  } = params;
  const codeLine = memberCode ? `\n(รหัสสมาชิก: ${memberCode})` : '';

  return (
    `✅ ตั้งคุณ ${displayName} เป็นบัญชีหลักของกลุ่มนี้เรียบร้อยแล้วค่ะ! 🎉${codeLine}\n` +
    `(LINE User ID: ${targetUid})\n\n` +
    `สมาชิกท่านอื่นที่เข้ากลุ่มนี้หลังจากนี้จะสามารถช่วยคีย์ส่งยอดเข้าบัญชีหลักของคุณได้ทันที 🤖\n\n` +
    `📧 ข้อมูลเข้าสู่ระบบเว็บแอป:\n` +
    `อีเมล: ${email}\n` +
    `รหัสผ่าน: ${password}\n` +
    `ลิงก์: ${loginUrl}\n\n` +
    `⚠️ กรุณาเปลี่ยนรหัสผ่านหลังเข้าสู่ระบบ`
  );
}

export function buildSinglePrimaryAutoAssistantWelcomeMessage(params: {
  assistantName: string;
  targetUid: string;
  primaryName: string;
  primaryCode?: string | null;
  hasOwnPrimaryProfile?: boolean;
}): string {
  const { assistantName, targetUid, primaryName, primaryCode, hasOwnPrimaryProfile } = params;
  const codeSuffix = primaryCode ? ` (${primaryCode})` : '';
  const roleLabel = hasOwnPrimaryProfile
    ? `ผู้ช่วยคีย์ (จากบัญชี ${assistantName}) → ส่งยอดเข้า คุณ ${primaryName}${codeSuffix}`
    : `ผู้ช่วยคีย์ข้อมูลของ คุณ ${primaryName}${codeSuffix}`;

  return (
    `ยินดีต้อนรับคุณ ${assistantName} เข้าสู่กลุ่มค่ะ! 🎉\n` +
    `📝 สถานะ: ${roleLabel}\n` +
    `🆔 LINE UID: ${targetUid}\n` +
    `สามารถพิมพ์ส่งโพยในกลุ่มนี้ได้ทันทีค่ะ`
  );
}

/**
 * Resolves the effective poy reply format ('full' | 'short' | 'none') for a LINE message.
 * Newly bound groups default `poy_format` to `'full'` (matching `/โพยเต็ม`), while still
 * honoring explicit `'short'` (via `/โพยย่อ`), `'close'` visibility, or per-member overrides.
 */
export function resolveGroupPoyDisplay(params: {
  groupLink: {
    poy_display?: string | null;
    poy_format?: string | null;
    dealer_poy_display?: string | null;
  } | null | undefined;
  memberRecord?: {
    poy_display?: string | null;
    admin_poy_display?: string | null;
  } | null | undefined;
}): 'full' | 'short' | 'none' {
  const { groupLink, memberRecord } = params;
  if (!groupLink) {
    return 'full';
  }

  const gDisplay = groupLink.poy_display || 'open';
  const gFormat: 'full' | 'short' = groupLink.poy_format === 'short' ? 'short' : 'full';
  const dGlobal = groupLink.dealer_poy_display || 'normal';
  const groupMemberAdminPoy = memberRecord?.admin_poy_display || 'normal';
  const groupMemberPoy =
    memberRecord?.poy_display === 'full' ||
    memberRecord?.poy_display === 'short' ||
    memberRecord?.poy_display === 'none'
      ? memberRecord.poy_display
      : null;

  if (groupMemberAdminPoy === 'force_close') {
    return 'none';
  }
  if (groupMemberAdminPoy === 'force_open') {
    return groupMemberPoy || gFormat;
  }

  let isGroupVisible = true;
  if (dGlobal === 'force_close') {
    isGroupVisible = gDisplay === 'open';
  } else if (dGlobal === 'force_open') {
    isGroupVisible = gDisplay !== 'close';
  } else {
    isGroupVisible = gDisplay === 'open';
  }

  return isGroupVisible ? gFormat : 'none';
}

/**
 * Checks whether an unregistered user messaging inside a `single_primary` group that
 * still has no `primary_profile_id` should be prompted immediately to register as primary.
 */
export function shouldAutoStartSinglePrimaryEmailOnboarding(params: {
  groupLink: GroupLinkPrimaryMeta | null | undefined;
  isPrivateChat: boolean;
  hasSenderProfile: boolean;
  isStaffOrManager: boolean;
}): boolean {
  const { groupLink, isPrivateChat, hasSenderProfile, isStaffOrManager } = params;
  if (!groupLink || isPrivateChat || hasSenderProfile || isStaffOrManager) {
    return false;
  }
  if (!isSinglePrimaryGroup(groupLink)) {
    return false;
  }
  if (groupLink.primary_profile_id) {
    return false;
  }
  return groupLink.disable_auto_register !== true;
}
