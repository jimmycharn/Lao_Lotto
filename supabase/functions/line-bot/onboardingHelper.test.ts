import { describe, it, expect } from 'vitest';
import {
  buildOnboardingPostbackData,
  parseOnboardingPostback,
  canActorActOnOnboarding,
  isValidEmailAddress,
  extractMemberRefCandidate,
  selectMatchingOnboardingState,
  buildOnboardingChoiceMessage,
  buildAwaitingEmailMessage,
  buildAwaitingPrimaryRefMessage,
  buildNewAccountWelcomeMessage,
  buildAssistantWelcomeMessage,
  buildExistingMemberWelcomeMessage,
  type OnboardingStateRecord,
} from './onboardingHelper.ts';

describe('onboardingHelper postback & validation', () => {
  it('encodes and parses onboarding postback payloads cleanly', () => {
    const uid = 'Uf003548cc7ef075fd7519b307d4f406c';
    const data = buildOnboardingPostbackData('new_account', uid);
    expect(parseOnboardingPostback(data)).toEqual({ action: 'new_account', targetUid: uid });
    expect(parseOnboardingPostback(buildOnboardingPostbackData('assistant', uid))).toEqual({
      action: 'assistant',
      targetUid: uid,
    });
    expect(parseOnboardingPostback(buildOnboardingPostbackData('cancel', uid))).toEqual({
      action: 'cancel',
      targetUid: uid,
    });
    expect(parseOnboardingPostback('other=123')).toBeNull();
  });

  it('authorizes either the joined user themselves or dealer/admin staff', () => {
    expect(canActorActOnOnboarding('Unew123', 'Unew123', false)).toBe(true);
    expect(canActorActOnOnboarding('Uadmin999', 'Unew123', true)).toBe(true);
    expect(canActorActOnOnboarding('Uother456', 'Unew123', false)).toBe(false);
  });

  it('validates real emails and rejects chat text or whitespace', () => {
    expect(isValidEmailAddress('sommai@gmail.com')).toBe(true);
    expect(isValidEmailAddress('  user.name+01@yahoo.co.th  ')).toBe(true);
    expect(isValidEmailAddress('10050')).toBe(false);
    expect(isValidEmailAddress('123=20*20')).toBe(false);
    expect(isValidEmailAddress('not an email@test.com')).toBe(false);
  });

  it('extracts member code or LINE UID candidates and ignores bets', () => {
    expect(extractMemberRefCandidate('10050')).toEqual({ kind: 'code', value: '10050' });
    expect(extractMemberRefCandidate('U4c8f56532d5253f6a2a7538bf5aee897')).toEqual({
      kind: 'uid',
      value: 'U4c8f56532d5253f6a2a7538bf5aee897',
    });
    expect(extractMemberRefCandidate('123=20*20')).toBeNull();
    expect(extractMemberRefCandidate('สวัสดีครับ')).toBeNull();
  });
});

describe('selectMatchingOnboardingState', () => {
  const baseState: OnboardingStateRecord = {
    line_group_id: 'Cgroup1',
    dealer_id: 'dealer-1',
    target_line_user_id: 'Unew12345678901234567890',
    display_name: 'สมหมาย',
    step: 'awaiting_email',
    status: 'pending',
    initiated_by_line_user_id: 'Uadmin999999999999999999',
    expires_at: '2099-01-01T00:00:00Z',
    updated_at: '2026-12-03T10:00:00Z',
  };

  it('always matches non-command text from the joined member themselves', () => {
    const matched = selectMatchingOnboardingState({
      states: [baseState],
      userId: 'Unew12345678901234567890',
      isStaff: false,
      text: 'sommai@gmail.com',
    });
    expect(matched).toEqual(baseState);
  });

  it('ignores commands and .. conversation messages', () => {
    expect(
      selectMatchingOnboardingState({
        states: [baseState],
        userId: 'Unew12345678901234567890',
        isStaff: false,
        text: '/ยอดรวม',
      })
    ).toBeNull();
    expect(
      selectMatchingOnboardingState({
        states: [baseState],
        userId: 'Unew12345678901234567890',
        isStaff: false,
        text: '..คุยเล่น',
      })
    ).toBeNull();
  });

  it('allows assisting dealer/admin to type email or primary ref without hijacking staff bets', () => {
    expect(
      selectMatchingOnboardingState({
        states: [baseState],
        userId: 'Uadmin999999999999999999',
        isStaff: true,
        text: 'sommai@gmail.com',
      })
    ).toEqual(baseState);

    expect(
      selectMatchingOnboardingState({
        states: [baseState],
        userId: 'Uadmin999999999999999999',
        isStaff: true,
        text: '123=20*20',
      })
    ).toBeNull();

    const refState: OnboardingStateRecord = { ...baseState, step: 'awaiting_primary_ref' };
    expect(
      selectMatchingOnboardingState({
        states: [refState],
        userId: 'Uadmin999999999999999999',
        isStaff: true,
        text: '10050',
      })
    ).toEqual(refState);
  });

  it('allows dealer/admin to type email for single_primary memberJoined state initiated by the joined member', () => {
    const memberJoinedState: OnboardingStateRecord = {
      ...baseState,
      step: 'awaiting_email',
      initiated_by_line_user_id: 'Unew12345678901234567890',
    };
    expect(
      selectMatchingOnboardingState({
        states: [memberJoinedState],
        userId: 'Uadmin999999999999999999',
        isStaff: true,
        text: 'ptor2@gmail.com',
      })
    ).toEqual(memberJoinedState);

    expect(
      selectMatchingOnboardingState({
        states: [memberJoinedState],
        userId: 'Uadmin999999999999999999',
        isStaff: true,
        text: '123=20*20',
      })
    ).toBeNull();
  });
});

describe('Flex & Quick Reply message builders', () => {
  it('builds Flex + Quick Reply with both options when auto-register is enabled', () => {
    const msg = buildOnboardingChoiceMessage({
      displayName: 'สมหมาย พุทธรักษ์',
      targetUid: 'Uf003548cc7ef075fd7519b307d4f406c',
      disableAutoRegister: false,
    });
    expect(msg.type).toBe('flex');
    expect(msg.contents.footer.contents).toHaveLength(2);
    expect(msg.quickReply.items).toHaveLength(2);
    expect(msg.quickReply.items[0].action.label).toContain('สร้างบัญชีใหม่');
    expect(msg.quickReply.items[1].action.label).toContain('ผู้ช่วยคีย์ข้อมูล');
  });

  it('shows only Assistant button when disableAutoRegister is true', () => {
    const msg = buildOnboardingChoiceMessage({
      displayName: 'สมหมาย พุทธรักษ์',
      targetUid: 'Uf003548cc7ef075fd7519b307d4f406c',
      disableAutoRegister: true,
    });
    expect(msg.contents.footer.contents).toHaveLength(1);
    expect(msg.quickReply.items).toHaveLength(1);
    expect(msg.quickReply.items[0].action.label).toContain('ผู้ช่วยคีย์ข้อมูล');
  });

  it('builds awaiting prompts with Quick Reply switch/cancel items', () => {
    const emailMsg = buildAwaitingEmailMessage({
      displayName: 'สมหมาย',
      targetUid: 'Unew123',
      disableAutoRegister: false,
    });
    expect(emailMsg.text).toContain('อีเมลจริง');
    expect(emailMsg.quickReply.items).toHaveLength(2);

    const refMsg = buildAwaitingPrimaryRefMessage({
      displayName: 'สมหมาย',
      targetUid: 'Unew123',
      disableAutoRegister: true,
    });
    expect(refMsg.text).toContain('รหัสสมาชิก 5 ตัว');
    expect(refMsg.quickReply.items).toHaveLength(1); // Only cancel when auto-register disabled
  });

  it('includes 5-digit member_code, real email, password, and login link in welcome message', () => {
    const text = buildNewAccountWelcomeMessage({
      displayName: 'สมหมาย พุทธรักษ์',
      targetUid: 'Uf003548cc7ef075fd7519b307d4f406c',
      memberCode: '10085',
      email: 'sommai@gmail.com',
      password: 'abc234xy',
    });
    expect(text).toContain('(รหัสสมาชิก: 10085)');
    expect(text).toContain('อีเมล: sommai@gmail.com');
    expect(text).toContain('รหัสผ่าน: abc234xy');
    expect(text).toContain('https://biglotto.app/login');
  });

  it('builds assistant and existing member welcome messages', () => {
    expect(
      buildAssistantWelcomeMessage({
        assistantName: 'สมหมาย',
        targetUid: 'Unew123',
        primaryName: 'พี่กบ',
        primaryCode: '10050',
      })
    ).toContain('ผู้ช่วยคีย์ข้อมูลของ คุณ พี่กบ (10050)');

    expect(
      buildExistingMemberWelcomeMessage({
        fullName: 'สมหมาย',
        memberCode: '10085',
        targetUid: 'Unew123',
      })
    ).toContain('กลับสู่กลุ่มค่ะ');
  });
});
