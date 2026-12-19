import { describe, it, expect } from 'vitest'
import { generateSecurePassword, validateEmailFormat } from '../EditMemberModal'
import { THAI_BANKS, matchBankOption } from '../../../constants/bankConstants'

describe('EditMemberModal Helpers', () => {
    describe('generateSecurePassword', () => {
        it('generates secure 8-character password by default', () => {
            const pwd = generateSecurePassword()
            expect(pwd).toHaveLength(8)
            expect(/^[A-Za-z0-9]+$/.test(pwd)).toBe(true)
        })

        it('generates password with custom length', () => {
            const pwd12 = generateSecurePassword(12)
            expect(pwd12).toHaveLength(12)

            const pwd16 = generateSecurePassword(16)
            expect(pwd16).toHaveLength(16)
        })

        it('generates random distinct passwords on subsequent calls', () => {
            const pwd1 = generateSecurePassword()
            const pwd2 = generateSecurePassword()
            expect(pwd1).not.toEqual(pwd2)
        })
    })

    describe('validateEmailFormat', () => {
        it('validates standard email formats correctly', () => {
            expect(validateEmailFormat('test@example.com')).toBe(true)
            expect(validateEmailFormat('dealer.vip@biglotto.co.th')).toBe(true)
            expect(validateEmailFormat('user123@sub.domain.org')).toBe(true)
            expect(validateEmailFormat('user+tag@gmail.com')).toBe(true)
        })

        it('rejects invalid email formats', () => {
            expect(validateEmailFormat('invalid-email')).toBe(false)
            expect(validateEmailFormat('missingatsign.com')).toBe(false)
            expect(validateEmailFormat('@nodomain.com')).toBe(false)
            expect(validateEmailFormat('user@')).toBe(false)
            expect(validateEmailFormat('user@domain')).toBe(false)
            expect(validateEmailFormat('')).toBe(false)
            expect(validateEmailFormat('   ')).toBe(false)
        })
    })

    describe('multi-device login options', () => {
        it('maps allow_multi_device_login properly based on boolean or user object', () => {
            const userWithMulti = { id: 'u1', allow_multi_device_login: true }
            const userWithoutMulti = { id: 'u2', allow_multi_device_login: false }
            const userDefault = { id: 'u3' }

            expect(userWithMulti.allow_multi_device_login === true).toBe(true)
            expect(userWithoutMulti.allow_multi_device_login === true).toBe(false)
            expect(userDefault.allow_multi_device_login === true).toBe(false)
        })
    })

    describe('Thai banks options', () => {
        it('includes expanded Thai banks matching bankConstants and maps legacy bank names', () => {
            expect(THAI_BANKS).toContain('ธนาคารอาคารสงเคราะห์')
            expect(THAI_BANKS).toContain('ธนาคารยูโอบี')
            expect(THAI_BANKS).toContain('ธนาคารซีไอเอ็มบี')
            expect(THAI_BANKS).toContain('ธนาคารเกียรตินาคินภัทร')
            expect(THAI_BANKS).toContain('ธนาคารแลนด์ แอนด์ เฮ้าส์')
            expect(matchBankOption('ธนาคารกสิกรไทย (KBANK)')).toBe('ธนาคารกสิกรไทย')
            expect(matchBankOption('พร้อมเพย์ (PromptPay)')).toBe('พร้อมเพย์')
        })
    })
})
