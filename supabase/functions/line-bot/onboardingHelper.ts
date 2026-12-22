import { isLineUserIdFormat } from "./assistantHelper.ts";

export type OnboardingStep = 'pending_choice' | 'awaiting_email' | 'awaiting_primary_ref';
export type OnboardingAction = 'new_account' | 'assistant' | 'cancel';

export interface OnboardingStateRecord {
  id?: string;
  line_group_id: string;
  dealer_id: string;
  target_line_user_id: string;
  display_name: string;
  step: OnboardingStep;
  status: 'pending' | 'completed' | 'cancelled';
  disable_auto_register?: boolean;
  initiated_by_line_user_id?: string | null;
  expires_at?: string;
  updated_at?: string;
}

export interface OnboardingPostback {
  action: OnboardingAction;
  targetUid: string;
}

export function buildOnboardingPostbackData(action: OnboardingAction, targetUid: string): string {
  return `onboard=${action}&uid=${encodeURIComponent(targetUid)}`;
}

export function parseOnboardingPostback(data: string | undefined | null): OnboardingPostback | null {
  const raw = (data || '').trim();
  if (!raw || !raw.startsWith('onboard=')) return null;

  const params = new URLSearchParams(raw);
  const action = params.get('onboard');
  const targetUid = (params.get('uid') || '').trim();

  if (!targetUid) return null;
  if (action !== 'new_account' && action !== 'assistant' && action !== 'cancel') {
    return null;
  }
  return { action, targetUid };
}

export function canActorActOnOnboarding(
  actorUid: string,
  targetUid: string,
  isStaff: boolean
): boolean {
  if (!actorUid || !targetUid) return false;
  return actorUid === targetUid || isStaff === true;
}

export function isValidEmailAddress(value: string): boolean {
  const clean = (value || '').trim();
  if (!clean || clean.length > 254 || /\s/.test(clean)) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean);
}

export function extractMemberRefCandidate(
  value: string
): { kind: 'uid' | 'code'; value: string } | null {
  const clean = (value || '').trim();
  if (!clean || /\s/.test(clean) || /[=*/,]/.test(clean)) return null;
  if (isLineUserIdFormat(clean)) {
    return { kind: 'uid', value: clean };
  }
  if (/^[a-zA-Z0-9]{4,10}$/.test(clean)) {
    return { kind: 'code', value: clean };
  }
  return null;
}

export function generateReadablePassword(length = 8): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

export function normalizeOnboardingChoiceText(text: string): OnboardingAction | null {
  const clean = (text || '').trim();
  if (clean === 'สร้างบัญชีใหม่' || clean === 'เปลี่ยนเป็นสร้างบัญชีใหม่') {
    return 'new_account';
  }
  if (clean === 'ผู้ช่วยคีย์ข้อมูล' || clean === 'เปลี่ยนเป็นผู้ช่วยคีย์ข้อมูล') {
    return 'assistant';
  }
  if (clean === 'ยกเลิก') {
    return 'cancel';
  }
  return null;
}

/**
 * Selects which pending onboarding state in a group should consume an incoming text message.
 * - Direct member (`userId === target_line_user_id`): always consumes their non-command text.
 * - Staff assisting (`isStaff && state.initiated_by_line_user_id === userId`): only consumes
 *   messages that match a valid email (awaiting_email) or member code/UID (awaiting_primary_ref)
 *   or a button-choice text, so staff bets/chat are never hijacked.
 */
export function selectMatchingOnboardingState(params: {
  states: OnboardingStateRecord[];
  userId: string;
  isStaff: boolean;
  text: string;
  now?: Date;
}): OnboardingStateRecord | null {
  const { states, userId, isStaff, text } = params;
  const now = params.now || new Date();
  const trimmed = (text || '').trim();

  if (!trimmed || trimmed.startsWith('/') || trimmed.startsWith('..')) {
    return null;
  }

  const activeStates = (states || []).filter((s) => {
    if (s.status !== 'pending') return false;
    if (s.expires_at && new Date(s.expires_at) <= now) return false;
    return true;
  });

  if (activeStates.length === 0) return null;

  const choiceFromText = normalizeOnboardingChoiceText(trimmed);

  // 1. Direct message from the joined member themselves
  const ownState = activeStates.find((s) => s.target_line_user_id === userId);
  if (ownState) {
    if (ownState.step === 'pending_choice' && !choiceFromText) {
      return null;
    }
    return ownState;
  }

  // 2. Dealer / Admin / Manager assisting a member in this group:
  //    - For `awaiting_email` with a valid email (or cancel), allow any staff/admin in the group
  //      to submit the email on behalf of the joined member (e.g. single_primary memberJoined where
  //      initiated_by_line_user_id is the joined member's UID).
  //    - For other steps, prefer states initiated by this staff member so normal staff chat/bets are never hijacked.
  if (!isStaff) return null;

  const isEmailInput = isValidEmailAddress(trimmed);
  const staffStates = activeStates
    .filter((s) =>
      s.initiated_by_line_user_id === userId ||
      (s.step === 'awaiting_email' && (isEmailInput || choiceFromText === 'cancel')) ||
      (s.step === 'pending_choice' && choiceFromText !== null)
    )
    .sort((a, b) => new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime());

  for (const state of staffStates) {
    if (choiceFromText !== null) {
      return state;
    }
    if (state.step === 'awaiting_email' && isEmailInput) {
      return state;
    }
    if (state.step === 'awaiting_primary_ref' && extractMemberRefCandidate(trimmed) !== null) {
      return state;
    }
  }

  return null;
}

export function buildOnboardingChoiceMessage(params: {
  displayName: string;
  targetUid: string;
  disableAutoRegister: boolean;
  attachQuickReply?: boolean;
}): Record<string, any> {
  const { displayName, targetUid, disableAutoRegister, attachQuickReply = true } = params;
  const cleanName = (displayName || '').trim() || 'คุณสมาชิกใหม่';

  const footerButtons: Array<Record<string, any>> = [];
  const quickReplyItems: Array<Record<string, any>> = [];

  if (!disableAutoRegister) {
    const newAccData = buildOnboardingPostbackData('new_account', targetUid);
    footerButtons.push({
      type: 'button',
      style: 'primary',
      color: '#10b981',
      height: 'sm',
      action: {
        type: 'postback',
        label: '🆕 สร้างบัญชีใหม่',
        data: newAccData,
        displayText: 'สร้างบัญชีใหม่',
      },
    });
    quickReplyItems.push({
      type: 'action',
      action: {
        type: 'postback',
        label: '🆕 สร้างบัญชีใหม่',
        data: newAccData,
        displayText: 'สร้างบัญชีใหม่',
      },
    });
  }

  const assistantData = buildOnboardingPostbackData('assistant', targetUid);
  footerButtons.push({
    type: 'button',
    style: disableAutoRegister ? 'primary' : 'secondary',
    color: disableAutoRegister ? '#3b82f6' : undefined,
    height: 'sm',
    action: {
      type: 'postback',
      label: '✍️ ผู้ช่วยคีย์ข้อมูล',
      data: assistantData,
      displayText: 'ผู้ช่วยคีย์ข้อมูล',
    },
  });
  quickReplyItems.push({
    type: 'action',
    action: {
      type: 'postback',
      label: '✍️ ผู้ช่วยคีย์ข้อมูล',
      data: assistantData,
      displayText: 'ผู้ช่วยคีย์ข้อมูล',
    },
  });

  const bodyContents: Array<Record<string, any>> = [
    {
      type: 'text',
      text: `สวัสดีคุณ ${cleanName}`,
      weight: 'bold',
      size: 'md',
      color: '#1e293b',
      wrap: true,
    },
    {
      type: 'text',
      text: disableAutoRegister
        ? 'กลุ่มนี้เปิดรับเฉพาะผู้ช่วยคีย์ข้อมูล กรุณากดปุ่มด้านล่างเพื่อผูกกับบัญชีหลักค่ะ'
        : 'กรุณาเลือกประเภทการใช้งานด้านล่าง (เจ้ามือ/แอดมินสามารถกดเลือกแทนได้ค่ะ)',
      size: 'sm',
      color: '#475569',
      wrap: true,
      margin: 'sm',
    },
    {
      type: 'text',
      text: `UID: ${targetUid}`,
      size: 'xxs',
      color: '#94a3b8',
      wrap: true,
      margin: 'md',
    },
  ];

  const payload: Record<string, any> = {
    type: 'flex',
    altText: `ยินดีต้อนรับคุณ ${cleanName} กรุณาเลือกประเภทบัญชี`,
    contents: {
      type: 'bubble',
      size: 'kilo',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#1e293b',
        paddingAll: '12px',
        contents: [
          {
            type: 'text',
            text: '🎉 ยินดีต้อนรับสมาชิกใหม่',
            weight: 'bold',
            size: 'sm',
            color: '#f8fafc',
          },
        ],
      },
      body: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '14px',
        contents: bodyContents,
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        paddingAll: '12px',
        contents: footerButtons,
      },
    },
  };

  if (attachQuickReply && quickReplyItems.length > 0) {
    payload.quickReply = { items: quickReplyItems };
  }

  return payload;
}

export function buildAwaitingEmailMessage(params: {
  displayName: string;
  targetUid: string;
  disableAutoRegister: boolean;
}): Record<string, any> {
  const { displayName, targetUid, disableAutoRegister } = params;
  const cleanName = (displayName || '').trim() || 'คุณสมาชิกใหม่';

  const quickReplyItems: Array<Record<string, any>> = [];
  if (!disableAutoRegister) {
    quickReplyItems.push({
      type: 'action',
      action: {
        type: 'postback',
        label: '✍️ ผู้ช่วยคีย์ข้อมูล',
        data: buildOnboardingPostbackData('assistant', targetUid),
        displayText: 'ผู้ช่วยคีย์ข้อมูล',
      },
    });
  }
  quickReplyItems.push({
    type: 'action',
    action: {
      type: 'postback',
      label: '❌ ยกเลิก',
      data: buildOnboardingPostbackData('cancel', targetUid),
      displayText: 'ยกเลิก',
    },
  });

  return {
    type: 'text',
    text:
      `📧 กรุณาพิมพ์อีเมลจริงของคุณ ${cleanName} ที่ต้องการใช้สมัครบัญชีใหม่ค่ะ (เช่น sommai@gmail.com)\n` +
      `เพื่อให้สามารถใช้ยืนยันตัวตนหรือเปลี่ยนรหัสผ่านทางอีเมลได้สะดวกค่ะ`,
    quickReply: { items: quickReplyItems },
  };
}

export function buildAwaitingPrimaryRefMessage(params: {
  displayName: string;
  targetUid: string;
  disableAutoRegister: boolean;
}): Record<string, any> {
  const { displayName, targetUid, disableAutoRegister } = params;
  const cleanName = (displayName || '').trim() || 'คุณสมาชิกใหม่';

  const quickReplyItems: Array<Record<string, any>> = [];
  if (!disableAutoRegister) {
    quickReplyItems.push({
      type: 'action',
      action: {
        type: 'postback',
        label: '🆕 สร้างบัญชีใหม่',
        data: buildOnboardingPostbackData('new_account', targetUid),
        displayText: 'สร้างบัญชีใหม่',
      },
    });
  }
  quickReplyItems.push({
    type: 'action',
    action: {
      type: 'postback',
      label: '❌ ยกเลิก',
      data: buildOnboardingPostbackData('cancel', targetUid),
      displayText: 'ยกเลิก',
    },
  });

  return {
    type: 'text',
    text:
      `✍️ กรุณาพิมพ์ รหัสสมาชิก 5 ตัว (เช่น 10050) หรือ LINE UID (ขึ้นต้นด้วย U...)\n` +
      `ของบัญชีหลักที่ต้องการให้คุณ ${cleanName} เป็นผู้ช่วยคีย์ข้อมูลค่ะ`,
    quickReply: { items: quickReplyItems },
  };
}

export function buildNewAccountWelcomeMessage(params: {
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
    `ยินดีต้อนรับคุณ ${displayName} สมาชิกใหม่เข้าสู่กลุ่มค่ะ! 🎉${codeLine}\n` +
    `(LINE User ID: ${targetUid})\n\n` +
    `บอทได้ทำการบันทึกข้อมูลเรียบร้อยแล้วค่ะ สมาชิกสามารถพิมพ์ส่งโพยได้ทันที 🤖\n\n` +
    `📧 ข้อมูลเข้าสู่ระบบเว็บแอป:\n` +
    `อีเมล: ${email}\n` +
    `รหัสผ่าน: ${password}\n` +
    `ลิงก์: ${loginUrl}\n\n` +
    `⚠️ กรุณาเปลี่ยนรหัสผ่านหลังเข้าสู่ระบบ`
  );
}

export function buildAssistantWelcomeMessage(params: {
  assistantName: string;
  targetUid: string;
  primaryName: string;
  primaryCode?: string | null;
}): string {
  const { assistantName, targetUid, primaryName, primaryCode } = params;
  const codeSuffix = primaryCode ? ` (${primaryCode})` : '';
  return (
    `ยินดีต้อนรับคุณ ${assistantName} เข้าสู่กลุ่มค่ะ! 🎉\n` +
    `📝 สถานะ: ผู้ช่วยคีย์ข้อมูลของ คุณ ${primaryName}${codeSuffix}\n` +
    `🆔 LINE UID: ${targetUid}\n` +
    `สามารถพิมพ์ส่งโพยได้ทันทีค่ะ`
  );
}

export function buildExistingMemberWelcomeMessage(params: {
  fullName: string;
  memberCode?: string | null;
  targetUid: string;
}): string {
  const { fullName, memberCode, targetUid } = params;
  const codeLine = memberCode ? `\n(รหัสสมาชิก: ${memberCode})` : '';
  return `ยินดีต้อนรับคุณ ${fullName} กลับสู่กลุ่มค่ะ! 🎉${codeLine}\n(LINE User ID: ${targetUid})`;
}
