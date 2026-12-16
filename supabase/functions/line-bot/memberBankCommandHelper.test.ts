import { describe, it, expect } from 'vitest'
import {
  parseMemberBankCommand,
  normalizeThaiBankName,
  normalizeBankAccountDigits,
  buildDeleteBankConfirmQuickReply,
  formatMemberBankListText,
} from './memberBankCommandHelper'

describe('memberBankCommandHelper', () => {
  it('normalizes Thai bank names with and without ธนาคาร prefix', () => {
    expect(normalizeThaiBankName('กรุงไทย')).toBe('ธนาคารกรุงไทย')
    expect(normalizeThaiBankName('ธนาคารกรุงไทย')).toBe('ธนาคารกรุงไทย')
    expect(normalizeThaiBankName('กสิกร')).toBe('ธนาคารกสิกรไทย')
    expect(normalizeThaiBankName('SCB')).toBe('ธนาคารไทยพาณิชย์')
    expect(normalizeThaiBankName('พร้อมเพย์')).toBe('พร้อมเพย์')
  })

  it('parses multiline /เพิ่ม บช command', () => {
    const cmd = parseMemberBankCommand('/เพิ่ม บช\nกรุงไทย\n6621607806\nน.ส. สุพรรณี เงินสยาม')
    expect(cmd).toEqual({
      type: 'add',
      valid: true,
      bankName: 'ธนาคารกรุงไทย',
      bankAccount: '6621607806',
      accountDigits: '6621607806',
      accountName: 'น.ส. สุพรรณี เงินสยาม',
    })
  })

  it('parses /เพิ่ม บช with dashed account number and full bank name', () => {
    const cmd = parseMemberBankCommand('/เพิ่มบช\nธนาคารกรุงไทย\n662-1-60780-6\nน.ส. สุพรรณี เงินสยาม')
    expect(cmd).toEqual({
      type: 'add',
      valid: true,
      bankName: 'ธนาคารกรุงไทย',
      bankAccount: '6621607806',
      accountDigits: '6621607806',
      accountName: 'น.ส. สุพรรณี เงินสยาม',
    })
  })

  it('returns invalid add command when missing fields or bad account digits', () => {
    expect(parseMemberBankCommand('/เพิ่ม บช')).toEqual({ type: 'add', valid: false, reason: 'missing_fields' })
    expect(parseMemberBankCommand('/เพิ่ม บช\nกรุงไทย\n12345')).toEqual({ type: 'add', valid: false, reason: 'invalid_account_number' })
  })

  it('parses /ลบ บช and builds confirm Quick Reply', () => {
    const cmd = parseMemberBankCommand('/ลบ บช 662-1-60780-6')
    expect(cmd).toEqual({
      type: 'delete_request',
      rawAccount: '662-1-60780-6',
      accountDigits: '6621607806',
    })

    const qr = buildDeleteBankConfirmQuickReply('6621607806')
    expect(qr.items).toHaveLength(2)
    expect(qr.items[0].action.text).toBe('/ยืนยันลบบช 6621607806')
    expect(qr.items[1].action.text).toBe('/ยกเลิกลบบช')
  })

  it('parses /ยืนยันลบบช and /ยกเลิกลบบช', () => {
    expect(parseMemberBankCommand('/ยืนยันลบบช 6621607806')).toEqual({
      type: 'delete_confirm',
      accountDigits: '6621607806',
    })
    expect(parseMemberBankCommand('/ยกเลิกลบบช')).toEqual({ type: 'delete_cancel' })
  })

  it('parses /บช หลัก [เลขบัญชี] and /บช list', () => {
    expect(parseMemberBankCommand('/บช หลัก 6621607806')).toEqual({
      type: 'set_default',
      rawAccount: '6621607806',
      accountDigits: '6621607806',
    })
    expect(parseMemberBankCommand('/บชหลัก 662-1-60780-6')).toEqual({
      type: 'set_default',
      rawAccount: '662-1-60780-6',
      accountDigits: '6621607806',
    })
    expect(parseMemberBankCommand('/บช')).toEqual({ type: 'list' })
  })

  it('formats bank account list cleanly', () => {
    const text = formatMemberBankListText([
      { bank_name: 'ธนาคารกรุงไทย', bank_account: '6621607806', account_name: 'น.ส. สุพรรณี เงินสยาม', is_default: true },
    ])
    expect(text).toContain('1. ธนาคารกรุงไทย 6621607806 ⭐(หลัก)')
    expect(text).toContain('ชื่อบัญชี: น.ส. สุพรรณี เงินสยาม')
    expect(normalizeBankAccountDigits('662-1-60780-6')).toBe('6621607806')
  })
})
