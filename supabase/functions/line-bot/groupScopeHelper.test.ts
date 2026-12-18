import { describe, it, expect } from 'vitest'
import {
  ADMIN_GROUP_ONLY_MESSAGE,
  canUseAdminCommandsInContext,
  isSummaryCommandAllowedInMemberGroup,
  isTotalCommandAllowedInMemberGroup,
  isWinningBillsCommandAllowedInMemberGroup,
  shouldBlockAdminCommandInMemberGroup,
} from './groupScopeHelper'

describe('groupScopeHelper - Admin vs Member group command scoping', () => {
  const adminInMemberGroup = { isPrivateChat: false, isAdminGroup: false, isAuthorizedSender: true }
  const adminInAdminGroup = { isPrivateChat: false, isAdminGroup: true, isAuthorizedSender: true }
  const adminInPrivateChat = { isPrivateChat: true, isAdminGroup: false, isAuthorizedSender: true }
  const memberInMemberGroup = { isPrivateChat: false, isAdminGroup: false, isAuthorizedSender: false }

  it('exposes the exact localized block message', () => {
    expect(ADMIN_GROUP_ONLY_MESSAGE).toBe('🔒 คำสั่งนี้ใช้ได้เฉพาะในกลุ่มแอดมินเท่านั้น')
  })

  it('permits admin commands in admin groups and private chats, blocks in member groups', () => {
    expect(canUseAdminCommandsInContext(adminInAdminGroup)).toBe(true)
    expect(canUseAdminCommandsInContext(adminInPrivateChat)).toBe(true)
    expect(canUseAdminCommandsInContext(adminInMemberGroup)).toBe(false)
    expect(canUseAdminCommandsInContext(memberInMemberGroup)).toBe(false)
  })

  describe('strictly blocked dealer-wide / profit / layoff / limit commands in member groups', () => {
    const blockedCommands = [
      '/กำไร',
      '/กำไรลาว',
      '/กำไรไทย',
      '/กำไร อื่นๆ',
      '/กำไร ไทย m',
      '/สร้าง ไทย',
      '/สมาชิก',
      '/stats',
      '/ยอดสมาชิก',
      '/คนส่ง',
      '/ใครส่ง',
      '/ส่งเลข',
      '/ยอดเหลือ',
      '/ยอดเกิน',
      '/เลขรวม',
      '/เลขเหลือ',
      '/เลขเกิน',
      '/excess',
      '/เลขตี',
      '/เลขตีออก',
      '/ตีออก 3_top 375=100',
      '/ตีออกเกิน',
      '/ตีออกเฉพาะ',
      '/ตีออกแปลง',
      '/เอาคืน 1',
      '/สรุปตีออก',
      '/โพยตีออกถูก',
      '/ดูอั้น',
      '/limits',
      '/ดูอั้นเฉพาะ',
      '/ตั้งอั้น 2_top 1000',
      '/ตั้งอั้นเฉพาะ 375 50%',
      '/ดูอัตรา 10028',
      '/ตั้งอัตรา 10028',
    ]

    for (const cmd of blockedCommands) {
      it(`blocks "${cmd}" when admin sends it in a member group`, () => {
        expect(
          shouldBlockAdminCommandInMemberGroup({ text: cmd, ctx: adminInMemberGroup })
        ).toBe(true)
      })

      it(`allows "${cmd}" when admin sends it in an admin group or private chat`, () => {
        expect(
          shouldBlockAdminCommandInMemberGroup({ text: cmd, ctx: adminInAdminGroup })
        ).toBe(false)
        expect(
          shouldBlockAdminCommandInMemberGroup({ text: cmd, ctx: adminInPrivateChat })
        ).toBe(false)
      })
    }
  })

  describe('/สรุป, /ยอดรวม, /โพยถูก scoping with vs without [id]', () => {
    it('blocks overall /สรุป, /สรุป [งวดวันที่], and /สรุป [เลขที่ออก] in member groups', () => {
      expect(shouldBlockAdminCommandInMemberGroup({ text: '/สรุป', ctx: adminInMemberGroup })).toBe(true)
      expect(shouldBlockAdminCommandInMemberGroup({ text: '/summary', ctx: adminInMemberGroup })).toBe(true)
      expect(shouldBlockAdminCommandInMemberGroup({ text: '/สรุป 01-12-69', ctx: adminInMemberGroup })).toBe(true)
      expect(
        shouldBlockAdminCommandInMemberGroup({
          text: '/สรุป 272375/83',
          ctx: adminInMemberGroup,
          isValidSummaryWinningNum: true,
        })
      ).toBe(true)
      expect(
        shouldBlockAdminCommandInMemberGroup({
          text: '/สรุป 1234',
          ctx: adminInMemberGroup,
          isValidSummaryWinningNum: true,
        })
      ).toBe(true)
      // Mode/bank flags without member ID must ALSO be blocked in member groups!
      expect(shouldBlockAdminCommandInMemberGroup({ text: '/สรุป ชำระสุทธิ', ctx: adminInMemberGroup })).toBe(true)
      expect(shouldBlockAdminCommandInMemberGroup({ text: '/สรุป รับเฉพาะรางวัล', ctx: adminInMemberGroup })).toBe(true)
      expect(shouldBlockAdminCommandInMemberGroup({ text: '/สรุป ชำระยอดสุทธิ', ctx: adminInMemberGroup })).toBe(true)
      expect(shouldBlockAdminCommandInMemberGroup({ text: '/สรุป จ่ายเงินรางวัล', ctx: adminInMemberGroup })).toBe(true)
      expect(shouldBlockAdminCommandInMemberGroup({ text: '/สรุป บช', ctx: adminInMemberGroup })).toBe(true)
      expect(shouldBlockAdminCommandInMemberGroup({ text: '/ยอดรวม ชำระยอดสุทธิ', ctx: adminInMemberGroup })).toBe(true)
      expect(shouldBlockAdminCommandInMemberGroup({ text: '/ยอดรวม จ่ายเงินรางวัล', ctx: adminInMemberGroup })).toBe(true)
      // Mode flags WITH a specific member ID are allowed in member groups
      expect(shouldBlockAdminCommandInMemberGroup({ text: '/สรุป 10057 ชำระยอดสุทธิ', ctx: adminInMemberGroup })).toBe(false)
      expect(shouldBlockAdminCommandInMemberGroup({ text: '/สรุป 10057 จ่ายเงินรางวัล', ctx: adminInMemberGroup })).toBe(false)
      expect(shouldBlockAdminCommandInMemberGroup({ text: '/ยอดรวม 10057 ชำระยอดสุทธิ', ctx: adminInMemberGroup })).toBe(false)
    })

    it('allows /สรุป [id] and /สรุป [id] [งวดวันที่] in member groups', () => {
      expect(isSummaryCommandAllowedInMemberGroup('10028', false)).toBe(true)
      expect(isSummaryCommandAllowedInMemberGroup('10028 01-12-69', false)).toBe(true)
      expect(isSummaryCommandAllowedInMemberGroup('10028/01-12-69', false)).toBe(true)
      expect(
        shouldBlockAdminCommandInMemberGroup({ text: '/สรุป 10028', ctx: adminInMemberGroup })
      ).toBe(false)
      expect(
        shouldBlockAdminCommandInMemberGroup({ text: '/สรุป 10028 01-12-69', ctx: adminInMemberGroup })
      ).toBe(false)
      expect(
        shouldBlockAdminCommandInMemberGroup({ text: '/สรุป พี่อิ๋ว 01-12-69', ctx: adminInMemberGroup })
      ).toBe(false)
    })

    it('blocks overall /ยอดรวม and /ยอดรวม [งวดวันที่], allows /ยอดรวม [id] and /ยอดรวม [id] [งวดวันที่] in member groups', () => {
      expect(isTotalCommandAllowedInMemberGroup('')).toBe(false)
      expect(isTotalCommandAllowedInMemberGroup('01-12-69')).toBe(false)
      expect(shouldBlockAdminCommandInMemberGroup({ text: '/ยอดรวม', ctx: adminInMemberGroup })).toBe(true)
      expect(shouldBlockAdminCommandInMemberGroup({ text: '/total 01-12-69', ctx: adminInMemberGroup })).toBe(true)

      expect(isTotalCommandAllowedInMemberGroup('10028')).toBe(true)
      expect(isTotalCommandAllowedInMemberGroup('10028 01-12-69')).toBe(true)
      expect(shouldBlockAdminCommandInMemberGroup({ text: '/ยอดรวม 10028', ctx: adminInMemberGroup })).toBe(false)
      expect(shouldBlockAdminCommandInMemberGroup({ text: '/ยอดรวม 10028 01-12-69', ctx: adminInMemberGroup })).toBe(false)
    })

    it('blocks overall /โพยถูก and /โพยถูก [งวดวันที่], allows /โพยถูก [id] and /โพยถูก [id] [งวดวันที่] in member groups', () => {
      expect(isWinningBillsCommandAllowedInMemberGroup('')).toBe(false)
      expect(isWinningBillsCommandAllowedInMemberGroup('01-12-69')).toBe(false)

      expect(isWinningBillsCommandAllowedInMemberGroup('10028')).toBe(true)
      expect(isWinningBillsCommandAllowedInMemberGroup('10028 01-12-69')).toBe(true)
      expect(isWinningBillsCommandAllowedInMemberGroup('10028/01-12-69')).toBe(true)
    })
  })

  describe('group management / broadcast commands remain allowed in member groups', () => {
    const allowedGroupControlCommands = [
      '/ปิด',
      '/เปิด',
      '/เปิด 10028',
      '/เริ่มขาย',
      '/แจ้งผล 01-12-69',
      '/ประกาศ ทดสอบ',
      '/ส่งแทน 10028',
      '/โพยปิดหมด',
      '/โพยเปิดหมด',
      '/ผูกผู้ช่วย',
    ]

    for (const cmd of allowedGroupControlCommands) {
      it(`allows "${cmd}" in member groups`, () => {
        expect(
          shouldBlockAdminCommandInMemberGroup({ text: cmd, ctx: adminInMemberGroup })
        ).toBe(false)
      })
    }
  })

  it('never blocks regular members via admin-scope guard (members see only their own data)', () => {
    expect(shouldBlockAdminCommandInMemberGroup({ text: '/สรุป', ctx: memberInMemberGroup })).toBe(false)
    expect(shouldBlockAdminCommandInMemberGroup({ text: '/ยอดรวม', ctx: memberInMemberGroup })).toBe(false)
  })
})
