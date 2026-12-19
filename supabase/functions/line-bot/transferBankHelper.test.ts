import { describe, it, expect } from 'vitest'
import {
  selectTransferBankAccount,
  extractBankFlagFromParam,
  computePostAnnouncementPaymentSummary,
  formatPostAnnouncementPaymentText,
  buildPostAnnouncementPaymentFlexContents,
  buildPayoutModeQuickReplyItems,
  formatTransferBankText,
  buildTransferBankFlexContents,
  appendBankAccountCopyMessage,
  normalizeTransferBankLotteryKey,
  resolvePerTypeBankId,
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

  it('extracts trailing บช / บัญชี / จ่ายรางวัล / จ่ายยอดสุทธิ flags from /สรุป and /ยอดรวม params', () => {
    expect(extractBankFlagFromParam('10057 บช')).toEqual({ cleanedParam: '10057', showDealerBank: true, payoutMode: 'net', hasExplicitPayoutMode: false })
    expect(extractBankFlagFromParam('10057 บัญชี')).toEqual({ cleanedParam: '10057', showDealerBank: true, payoutMode: 'net', hasExplicitPayoutMode: false })
    expect(extractBankFlagFromParam('10057/16-12-69 บช')).toEqual({ cleanedParam: '10057/16-12-69', showDealerBank: true, payoutMode: 'net', hasExplicitPayoutMode: false })
    expect(extractBankFlagFromParam('10033 รับเฉพาะรางวัล')).toEqual({ cleanedParam: '10033', showDealerBank: false, payoutMode: 'prize', hasExplicitPayoutMode: true })
    expect(extractBankFlagFromParam('10033 ชำระสุทธิ')).toEqual({ cleanedParam: '10033', showDealerBank: false, payoutMode: 'net', hasExplicitPayoutMode: true })
    expect(extractBankFlagFromParam('10033 จ่ายเงินรางวัล')).toEqual({ cleanedParam: '10033', showDealerBank: false, payoutMode: 'prize', hasExplicitPayoutMode: true })
    expect(extractBankFlagFromParam('10033 ชำระยอดสุทธิ')).toEqual({ cleanedParam: '10033', showDealerBank: false, payoutMode: 'net', hasExplicitPayoutMode: true })
    expect(extractBankFlagFromParam('10033 จ่ายรางวัล')).toEqual({ cleanedParam: '10033', showDealerBank: false, payoutMode: 'prize', hasExplicitPayoutMode: true })
    expect(extractBankFlagFromParam('10033 จ่ายยอดสุทธิ')).toEqual({ cleanedParam: '10033', showDealerBank: false, payoutMode: 'net', hasExplicitPayoutMode: true })
    expect(extractBankFlagFromParam('จ่ายรางวัล')).toEqual({ cleanedParam: '', showDealerBank: false, payoutMode: 'prize', hasExplicitPayoutMode: true })
    expect(extractBankFlagFromParam('บช')).toEqual({ cleanedParam: '', showDealerBank: true, payoutMode: 'net', hasExplicitPayoutMode: false })
    expect(extractBankFlagFromParam('10057')).toEqual({ cleanedParam: '10057', showDealerBank: false, payoutMode: 'net', hasExplicitPayoutMode: false })
  })

  it('computes cross-round due now (pastDebt - currentWin) and due next round (currentRemaining) when past debt exists', () => {
    const summary = computePostAnnouncementPaymentSummary({
      currentRemaining: 2939,
      currentWin: 0,
      pastDebtTotal: 1551,
    })
    expect(summary).toMatchObject({
      hasPastDebt: true,
      dueNowAmount: 1551,
      dueNextRoundAmount: 2939,
      memberNetForBank: -1551,
      dueNowLabel: 'ต้องจ่าย ฿1,551',
    })
    const text = formatPostAnnouncementPaymentText(summary)
    expect(text).toContain('ยอดชำระงวดนี้: ต้องจ่าย ฿1,551')
    expect(text).toContain('ยอดชำระงวดหน้า: ฿2,939')
    expect(buildPostAnnouncementPaymentFlexContents(summary).length).toBeGreaterThanOrEqual(4)
  })

  it('computes dealer-to-member refund when currentWin exceeds pastDebtTotal', () => {
    const summary = computePostAnnouncementPaymentSummary({
      currentRemaining: 2939,
      currentWin: 2000,
      pastDebtTotal: 1551,
    })
    expect(summary).toMatchObject({
      hasPastDebt: true,
      dueNowAmount: -449,
      dueNextRoundAmount: 2939,
      memberNetForBank: 449,
      dueNowLabel: 'ต้องเก็บ ฿449',
    })
  })

  it('computes current round net (currentRemaining - currentWin) with no next-round line when pastDebtTotal is 0', () => {
    const summary = computePostAnnouncementPaymentSummary({
      currentRemaining: 2451,
      currentWin: 900,
      pastDebtTotal: 0,
    })
    expect(summary).toMatchObject({
      hasPastDebt: false,
      dueNowAmount: 1551,
      dueNextRoundAmount: null,
      memberNetForBank: -1551,
      dueNowLabel: 'ต้องจ่าย ฿1,551',
    })
    const text = formatPostAnnouncementPaymentText(summary)
    expect(text).toContain('ยอดชำระงวดนี้: ต้องจ่าย ฿1,551')
    expect(text).not.toContain('ยอดชำระงวดหน้า')
    expect(summary.canTogglePayoutMode).toBe(true)
  })

  it('supports จ่ายรางวัล mode when no past debt and currentWin > 0', () => {
    const summary = computePostAnnouncementPaymentSummary({
      currentRemaining: 9769,
      currentWin: 2000,
      pastDebtTotal: 0,
      payoutMode: 'prize',
    })
    expect(summary).toMatchObject({
      hasPastDebt: false,
      payoutMode: 'prize',
      canTogglePayoutMode: true,
      dueNowAmount: -2000,
      dueNextRoundAmount: 9769,
      memberNetForBank: 2000,
      dueNowLabel: 'จ่ายรางวัล ฿2,000',
    })
    const text = formatPostAnnouncementPaymentText(summary)
    expect(text).toContain('ยอดชำระงวดนี้: จ่ายรางวัล ฿2,000')
    expect(text).toContain('ยอดชำระงวดหน้า: ฿9,769')

    const qrItems = buildPayoutModeQuickReplyItems('/สรุป 10033')
    expect(qrItems).toHaveLength(3)
    expect(qrItems[0].action.text).toBe('/สรุป 10033 รับเฉพาะรางวัล')
    expect(qrItems[1].action.text).toBe('/สรุป 10033 ชำระสุทธิ')
    expect(qrItems[2].action.text).toBe('/ยกเลิกโหมด')
  })

  it('appends a separate text bubble with only the bank account number when present', () => {
    const flex = { type: 'flex', altText: 'summary', contents: { type: 'bubble' } }
    expect(appendBankAccountCopyMessage(flex, null)).toBe(flex)
    expect(appendBankAccountCopyMessage(flex, '   ')).toBe(flex)

    const withCopy = appendBankAccountCopyMessage(flex, ' 9972081291 ')
    expect(Array.isArray(withCopy)).toBe(true)
    expect(withCopy).toEqual([
      flex,
      { type: 'text', text: '9972081291' },
    ])

    const fromArray = appendBankAccountCopyMessage([flex], '6621607806')
    expect(fromArray).toEqual([
      flex,
      { type: 'text', text: '6621607806' },
    ])
  })

  it('includes a LINE clipboard copy button inside buildTransferBankFlexContents', () => {
    const contents = buildTransferBankFlexContents({
      direction: 'member_to_dealer',
      title: '🏦 บัญชีสำหรับโอนชำระ (เจ้ามือ)',
      bankName: 'ธนาคารไทยพาณิชย์',
      bankAccount: '9972081291',
      accountName: 'ยุทธศักดิ์ ทองมั่นคง',
    })
    expect(contents).toHaveLength(2)
    const boxContents = contents[1].contents
    const copyBtn = boxContents.find((item: any) => item.type === 'button')
    expect(copyBtn).toBeDefined()
    expect(copyBtn.action).toEqual({
      type: 'clipboard',
      label: '📋 คัดลอกเลขบัญชี',
      clipboardText: '9972081291',
    })
  })

  it('resolves per-lottery-type bank account ID with fallback to legacy ID and default', () => {
    expect(normalizeTransferBankLotteryKey('malay_magnum')).toBe('malay')
    expect(normalizeTransferBankLotteryKey('hanoi_vip')).toBe('hanoi')

    const byType = { thai: 'd2', lao: 'd1' }
    expect(resolvePerTypeBankId(byType, 'd1', 'thai')).toBe('d2')
    expect(resolvePerTypeBankId(byType, 'd1', 'lao')).toBe('d1')
    expect(resolvePerTypeBankId(byType, 'd1', 'hanoi')).toBe('d1')
    expect(resolvePerTypeBankId(byType, null, 'hanoi')).toBeNull()

    const bankForThai = selectTransferBankAccount({
      memberNet: -1000,
      assignedDealerBankId: resolvePerTypeBankId(byType, null, 'thai'),
      dealerBanks,
    })
    expect(bankForThai?.bankAccount).toBe('8112641407')

    const bankForHanoiFallback = selectTransferBankAccount({
      memberNet: -1000,
      assignedDealerBankId: resolvePerTypeBankId(byType, null, 'hanoi'),
      dealerBanks,
    })
    expect(bankForHanoiFallback?.bankAccount).toBe('020432578092')
  })
})
