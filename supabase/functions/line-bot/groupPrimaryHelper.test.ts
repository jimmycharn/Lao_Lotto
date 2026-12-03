import { describe, it, expect } from 'vitest';
import {
  isSinglePrimaryGroup,
  parseTotalShortcutCommand,
  resolveSinglePrimarySender,
  resolveStaffRepresentativeProfileId,
  formatGroupAssistantBillNote,
  buildSinglePrimaryNeedEmailMessage,
  buildSinglePrimaryPrimaryCreatedMessage,
  buildSinglePrimaryAutoAssistantWelcomeMessage,
  resolveGroupPoyDisplay,
  shouldAutoStartSinglePrimaryEmailOnboarding,
} from './groupPrimaryHelper.ts';

describe('groupPrimaryHelper', () => {
  describe('isSinglePrimaryGroup', () => {
    it('returns true only when group_binding_mode is single_primary', () => {
      expect(isSinglePrimaryGroup({ group_binding_mode: 'single_primary' })).toBe(true);
      expect(isSinglePrimaryGroup({ group_binding_mode: 'multi_member' })).toBe(false);
      expect(isSinglePrimaryGroup({ group_binding_mode: null })).toBe(false);
      expect(isSinglePrimaryGroup(null)).toBe(false);
    });
  });

  describe('parseTotalShortcutCommand', () => {
    it('matches /ยอด, /ยอดรวม, and /total with optional args', () => {
      expect(parseTotalShortcutCommand('/ยอด')).toEqual({ matched: true, rawArg: '' });
      expect(parseTotalShortcutCommand('/ยอด 01-12-69')).toEqual({ matched: true, rawArg: '01-12-69' });
      expect(parseTotalShortcutCommand('/ยอด/10039')).toEqual({ matched: true, rawArg: '/10039' });
      expect(parseTotalShortcutCommand('/ยอดรวม 10039')).toEqual({ matched: true, rawArg: '10039' });
      expect(parseTotalShortcutCommand('/total')).toEqual({ matched: true, rawArg: '' });
    });

    it('does not collide with /ยอดเหลือ, /ยอดเกิน, /ยอดสมาชิก, or /ยอดเงิน', () => {
      expect(parseTotalShortcutCommand('/ยอดเหลือ')).toEqual({ matched: false, rawArg: '' });
      expect(parseTotalShortcutCommand('/ยอดเกิน')).toEqual({ matched: false, rawArg: '' });
      expect(parseTotalShortcutCommand('/ยอดสมาชิก')).toEqual({ matched: false, rawArg: '' });
      expect(parseTotalShortcutCommand('/ยอดเงิน')).toEqual({ matched: false, rawArg: '' });
    });
  });

  describe('resolveSinglePrimarySender', () => {
    const groupB = {
      line_group_id: 'C_GROUP_B',
      dealer_id: 'D1',
      group_binding_mode: 'single_primary' as const,
      primary_profile_id: 'PROF_B',
      allow_staff_bet: false,
      staff_member_id: null,
    };

    it('returns multi_member when group_binding_mode is multi_member', () => {
      expect(
        resolveSinglePrimarySender({
          groupLink: { ...groupB, group_binding_mode: 'multi_member' },
          senderProfile: { id: 'PROF_A', full_name: 'คุณ A' },
          senderLineUserId: 'U_A',
          isStaffOrManager: false,
          groupAssistant: null,
        })
      ).toEqual({ mode: 'multi_member' });
    });

    it('returns needs_primary_setup when single_primary group has no primary_profile_id yet', () => {
      expect(
        resolveSinglePrimarySender({
          groupLink: { ...groupB, primary_profile_id: null },
          senderProfile: null,
          senderLineUserId: 'U_NEW',
          isStaffOrManager: false,
          groupAssistant: null,
        })
      ).toEqual({ mode: 'needs_primary_setup' });
    });

    it('identifies primary owner of group B without hiding commission', () => {
      expect(
        resolveSinglePrimarySender({
          groupLink: groupB,
          senderProfile: { id: 'PROF_B', full_name: 'คุณ B' },
          senderLineUserId: 'U_B',
          isStaffOrManager: false,
          groupAssistant: null,
        })
      ).toEqual({
        mode: 'primary_owner',
        targetProfileId: 'PROF_B',
        hideCommission: false,
        filterBySubmittedLineUid: null,
      });
    });

    it('routes primary account owner A entering group B into group B primary as assistant with note name A', () => {
      const res = resolveSinglePrimarySender({
        groupLink: groupB,
        senderProfile: { id: 'PROF_A', full_name: 'คุณ A' },
        senderLineUserId: 'U_A',
        isStaffOrManager: false,
        groupAssistant: null,
        fallbackDisplayName: 'Line A',
      });

      expect(res).toEqual({
        mode: 'group_assistant',
        targetProfileId: 'PROF_B',
        canViewSummary: false,
        hideCommission: true,
        filterBySubmittedLineUid: 'U_A',
        hasOwnPrimaryProfile: true,
        assistantDisplayName: 'คุณ A',
      });
    });

    it('respects per-group can_view_summary permission and is_active block', () => {
      const allowed = resolveSinglePrimarySender({
        groupLink: groupB,
        senderProfile: null,
        senderLineUserId: 'U_KEY_1',
        isStaffOrManager: false,
        groupAssistant: {
          line_group_id: 'C_GROUP_B',
          line_user_id: 'U_KEY_1',
          assistant_name: 'น้องมด',
          can_view_summary: true,
          is_active: true,
        },
      });
      expect(allowed).toMatchObject({
        mode: 'group_assistant',
        canViewSummary: true,
        hideCommission: true,
        filterBySubmittedLineUid: 'U_KEY_1',
      });

      const blocked = resolveSinglePrimarySender({
        groupLink: groupB,
        senderProfile: { id: 'PROF_A', full_name: 'คุณ A' },
        senderLineUserId: 'U_A',
        isStaffOrManager: false,
        groupAssistant: {
          line_group_id: 'C_GROUP_B',
          line_user_id: 'U_A',
          is_active: false,
        },
      });
      expect(blocked).toEqual({ mode: 'blocked_assistant' });
    });

    it('always enforces primary_profile_id over stale staff_member_id in single_primary groups', () => {
      expect(
        resolveSinglePrimarySender({
          groupLink: { ...groupB, staff_member_id: 'OTHER_MEMBER' },
          senderProfile: { id: 'D1', full_name: 'Dealer', role: 'dealer' },
          senderLineUserId: 'U_DEALER',
          isStaffOrManager: true,
          groupAssistant: null,
        })
      ).toEqual({
        mode: 'staff',
        targetProfileId: 'PROF_B',
        hideCommission: false,
        filterBySubmittedLineUid: null,
      });

      expect(
        resolveStaffRepresentativeProfileId({
          group_binding_mode: 'single_primary',
          primary_profile_id: 'PROF_B',
          staff_member_id: 'OTHER_MEMBER',
        })
      ).toBe('PROF_B');

      expect(
        resolveStaffRepresentativeProfileId({
          group_binding_mode: 'multi_member',
          primary_profile_id: 'PROF_B',
          staff_member_id: 'OTHER_MEMBER',
        })
      ).toBe('OTHER_MEMBER');
    });
  });

  describe('formatGroupAssistantBillNote', () => {
    it('records sender name A directly when A has an existing primary profile', () => {
      expect(
        formatGroupAssistantBillNote({
          assistantName: 'คุณ A',
          hasOwnPrimaryProfile: true,
          buyerNote: null,
        })
      ).toBe('คุณ A');

      expect(
        formatGroupAssistantBillNote({
          assistantName: 'คุณ A',
          hasOwnPrimaryProfile: true,
          buyerNote: 'ลูกค้าป้อม',
        })
      ).toBe('คุณ A (ลูกค้าป้อม)');
    });

    it('formats pure assistant without primary profile clearly', () => {
      expect(
        formatGroupAssistantBillNote({
          assistantName: 'น้องมด',
          hasOwnPrimaryProfile: false,
          buyerNote: '',
        })
      ).toBe('ผู้ช่วย: น้องมด');
    });
  });

  describe('welcome messages', () => {
    it('asks only for real email without assistant button when single_primary has no primary yet', () => {
      const msg = buildSinglePrimaryNeedEmailMessage({
        displayName: 'สมชาย',
        targetUid: 'U12345678901234567890',
      });
      expect(msg.type).toBe('text');
      expect(msg.text).toContain('อีเมล');
      expect(msg.text).not.toContain('ผู้ช่วยคีย์');
      expect(msg.quickReply.items).toHaveLength(1);
    });

    it('builds automatic assistant welcome message without choice prompt', () => {
      const msg = buildSinglePrimaryAutoAssistantWelcomeMessage({
        assistantName: 'คุณ A',
        targetUid: 'U_A',
        primaryName: 'คุณ B',
        primaryCode: '10050',
        hasOwnPrimaryProfile: true,
      });
      expect(msg).toContain('คุณ A');
      expect(msg).toContain('คุณ B (10050)');
    });

    it('builds primary account creation confirmation message', () => {
      const msg = buildSinglePrimaryPrimaryCreatedMessage({
        displayName: 'คุณ B',
        targetUid: 'U_B',
        memberCode: '10088',
        email: 'b@example.com',
        password: 'pass1234',
      });
      expect(msg).toContain('10088');
      expect(msg).toContain('b@example.com');
      expect(msg).toContain('บัญชีหลักของกลุ่มนี้');
    });
  });

  describe('resolveGroupPoyDisplay', () => {
    it('defaults to full slip when groupLink.poy_format is null/unset or full', () => {
      expect(resolveGroupPoyDisplay({ groupLink: { poy_display: 'open', poy_format: null } })).toBe('full');
      expect(resolveGroupPoyDisplay({ groupLink: { poy_display: 'open', poy_format: 'full' } })).toBe('full');
      expect(resolveGroupPoyDisplay({ groupLink: null })).toBe('full');
    });

    it('honors explicit short format, closed display, and member overrides', () => {
      expect(resolveGroupPoyDisplay({ groupLink: { poy_display: 'open', poy_format: 'short' } })).toBe('short');
      expect(resolveGroupPoyDisplay({ groupLink: { poy_display: 'close', poy_format: 'full' } })).toBe('none');
      expect(
        resolveGroupPoyDisplay({
          groupLink: { poy_display: 'open', poy_format: 'full' },
          memberRecord: { admin_poy_display: 'force_close' },
        })
      ).toBe('none');
      expect(
        resolveGroupPoyDisplay({
          groupLink: { poy_display: 'close', poy_format: 'full' },
          memberRecord: { admin_poy_display: 'force_open', poy_display: 'short' },
        })
      ).toBe('short');
    });
  });

  describe('shouldAutoStartSinglePrimaryEmailOnboarding', () => {
    it('returns true for unregistered non-staff user in single_primary group without primary_profile_id', () => {
      expect(
        shouldAutoStartSinglePrimaryEmailOnboarding({
          groupLink: { group_binding_mode: 'single_primary', primary_profile_id: null, disable_auto_register: false },
          isPrivateChat: false,
          hasSenderProfile: false,
          isStaffOrManager: false,
        })
      ).toBe(true);
    });

    it('returns false when primary already set, auto-register disabled, staff, private chat, or already linked', () => {
      expect(
        shouldAutoStartSinglePrimaryEmailOnboarding({
          groupLink: { group_binding_mode: 'single_primary', primary_profile_id: 'prof-1', disable_auto_register: false },
          isPrivateChat: false,
          hasSenderProfile: false,
          isStaffOrManager: false,
        })
      ).toBe(false);
      expect(
        shouldAutoStartSinglePrimaryEmailOnboarding({
          groupLink: { group_binding_mode: 'single_primary', primary_profile_id: null, disable_auto_register: true },
          isPrivateChat: false,
          hasSenderProfile: false,
          isStaffOrManager: false,
        })
      ).toBe(false);
      expect(
        shouldAutoStartSinglePrimaryEmailOnboarding({
          groupLink: { group_binding_mode: 'single_primary', primary_profile_id: null, disable_auto_register: false },
          isPrivateChat: false,
          hasSenderProfile: true,
          isStaffOrManager: false,
        })
      ).toBe(false);
      expect(
        shouldAutoStartSinglePrimaryEmailOnboarding({
          groupLink: { group_binding_mode: 'multi_member', primary_profile_id: null, disable_auto_register: false },
          isPrivateChat: false,
          hasSenderProfile: false,
          isStaffOrManager: false,
        })
      ).toBe(false);
    });
  });
});
