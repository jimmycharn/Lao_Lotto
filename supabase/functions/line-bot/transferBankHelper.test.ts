import { describe, it, expect } from 'vitest'
import {
  selectTransferBankAccount,
  extractBankFlagFromParam,
  formatTransferBankText,
  buildTransferBankFlexContents,
} from './transferBankHelper'

describe('transferBankHelper', () => {
  const dealerBanks = [
    { id: 'd1', bank_name: 'ธนาคารออมสิน', bank_account: '020432578092', account_name: 'นายธีรเดช บรรจงแก้ว', is_default: true },
    { id: 'd2', bank_name: 'ธนาคารไทยพาณิชย์', bank_account: '8112641407', account_name: 'นายธีรเดช บรรจงแก้ว', is_default: false },
  ]

  const memberBanks = [
    { id: 'm1', bank_name: 'ธนาคารกสิกรไทย', bank_account: '111-2-33333-4', account_name: 'น้องเบียร์ คลองโสด', is_default: true },
    { id: 'm2', bank_name: 'ธนาคารกรุงเทพ', bank_account: '555-6-77777-8', account_name: 'น้องเบียร์ คลองโสด', is_default: false },
  ]

  it('returns null when net is 0 (tie)', () => {
    expect(selectTransferBankAccount({ memberNet: 0, dealerBanks, memberBanks })).toBeNull()
  })

  it('uses assigned dealer bank when member owes dealer (memberNet < 0)', () => {
    const res = selectTransferBankAccount({
      memberNet: -518,
      assignedDealerBankId: 'd2',
      dealerBanks,
    })
    expect(res).toMatchObject({
      direction: 'member_to_dealer',
      bankName: 'ธนาคารไทยพาณิชย์',
      bankAccount: '8112641407',
      accountName: 'นายธีรเดช บรรจงแก้ว',
    })
  })

  it('falls back to dealer default bank when member has no assigned dealer bank', () => {
    const res = selectTransferBankAccount({
      memberNet: -518,
      assignedDealerBankId: null,
      dealerBanks,
    })
    expect(res).toMatchObject({
      direction: 'member_to_dealer',
      bankName: 'ธนาคารออมสิน',
      bankAccount: '020432578092',
    })
  })

  it('uses assigned member bank when member wins (memberNet > 0)', () => {
    const res = selectTransferBankAccount({
      memberNet: 1200,
      assignedMemberBankId: 'm2',
      memberBanks,
    })
    expect(res).toMatchObject({
      direction: 'dealer_to_member',
      bankName: 'ธนาคารกรุงเทพ',
      bankAccount: '555-6-77777-8',
    })
  })

  it('falls back to member default bank when no member_bank_account_id is assigned', () => {
    const res = selectTransferBankAccount({
      memberNet: 1200,
      assignedMemberBankId: null,
      memberBanks,
    })
    expect(res).toMatchObject({
      direction: 'dealer_to_member',
      bankName: 'ธนาคารกสิกรไทย',
      bankAccount: '111-2-33333-4',
    })
  })

  it('returns null when member wins and has no bank accounts configured', () => {
    const res = selectTransferBankAccount({
      memberNet: 1200,
      assignedMemberBankId: null,
      memberBanks: [],
      memberProfileBank: { bank_name: null, bank_account: null, account_name: 'น้องเบียร์' },
    })
    expect(res).toBeNull()
    expect(formatTransferBankText(res)).toBe('')
    expect(buildTransferBankFlexContents(res)).toEqual([])
  })

  it('formats Flex contents and text summary cleanly', () => {
    const bank = selectTransferBankAccount({
      memberNet: -518,
      assignedDealerBankId: null,
      dealerBanks,
    })
    const text = formatTransferBankText(bank)
    expect(text).toContain('ธนาคารออมสิน 020432578092')
    expect(text).toContain('นายธีรเดช บรรจงแก้ว')

    const flex = buildTransferBankFlexContents(bank)
    expect(flex).toHaveLength(2)
    expect(flex[0].type).toBe('separator')
    expect(flex[1].type).toBe('box')
  })

  it('extracts trailing บช / บัญชี flag from /สรุป and /ยอดรวม params', () => {
    expect(extractBankFlagFromParam('10057 บช')).toEqual({ cleanedParam: '10057', showDealerBank: true })
    expect(extractBankFlagFromParam('10057 บัญชี')).toEqual({ cleanedParam: '10057', showDealerBank: true })
    expect(extractBankFlagFromParam('10057/16-12-69 บช')).toEqual({ cleanedParam: '10057/16-12-69', showDealerBank: true })
    expect(extractBankFlagFromParam('บช')).toEqual({ cleanedParam: '', showDealerBank: true })
    expect(extractBankFlagFromParam('10057')).toEqual({ cleanedParam: '10057', showDealerBank: false })
  })
})
