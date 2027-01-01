import { describe, it, expect } from 'vitest'
import {
    isSlipOkQuotaExhausted,
    determineSlipTransferDirection,
    isAiSlipFallbackEnabledForLottery,
    buildFallbackAiTransRef,
    extractJsonFromAiText,
    resolveMatchedBankAccount,
    enrichSlipWithMatchedAccounts
} from './aiSlipReader'
import {
    allocateDealerPayoutSlipSettlement,
    formatSlipSettlementLineMessage
} from './slipSettlementHelper'

describe('aiSlipReader & dealer payout settlement', () => {
    it('detects SlipOK quota exhaustion accurately without false positives on non-slip or duplicate errors', () => {
        expect(isSlipOkQuotaExhausted({ success: false, code: 1003, message: 'Package ของคุณหมดอายุแล้ว' })).toBe(true)
        expect(isSlipOkQuotaExhausted({ success: false, code: 1004, message: 'Package ของคุณใช้เกินโควต้ามาแล้ว' })).toBe(true)
        expect(isSlipOkQuotaExhausted({ success: false, httpStatus: 429, message: 'Too many requests' })).toBe(true)
        expect(isSlipOkQuotaExhausted({ success: false, message: 'โควต้าหมดแล้ว' })).toBe(true)

        // Should NOT trigger AI fallback for regular non-slip / invalid QR / duplicate / receiver mismatch errors
        expect(isSlipOkQuotaExhausted({ success: true })).toBe(false)
        expect(isSlipOkQuotaExhausted({ success: false, code: 1006, message: 'Invalid image' })).toBe(false)
        expect(isSlipOkQuotaExhausted({ success: false, code: 1007, message: 'No QR found' })).toBe(false)
        expect(isSlipOkQuotaExhausted({ success: false, code: 1008, message: 'QR ไม่ใช่ QR ชำระเงิน' })).toBe(false)
        expect(isSlipOkQuotaExhausted({ success: false, code: 1009, message: 'ธนาคารขัดข้องชั่วคราว' })).toBe(false)
        expect(isSlipOkQuotaExhausted({ success: false, code: 1012, message: 'สลิปซ้ำ' })).toBe(false)
        expect(isSlipOkQuotaExhausted({ success: false, code: 1014, message: 'บัญชีผู้รับไม่ตรง' })).toBe(false)
    })

    it('checks per-lottery AI fallback opt-in accurately (including Malay subtypes)', () => {
        const map = { thai: true, lao: false, malay: true }
        expect(isAiSlipFallbackEnabledForLottery(map, 'thai')).toBe(true)
        expect(isAiSlipFallbackEnabledForLottery(map, 'lao')).toBe(false)
        expect(isAiSlipFallbackEnabledForLottery(map, 'malay_magnum')).toBe(true)
        expect(isAiSlipFallbackEnabledForLottery(map, 'stock')).toBe(false)
        expect(isAiSlipFallbackEnabledForLottery(null, 'thai')).toBe(false)
    })

    it('determines 2-way transfer direction (member_to_dealer vs dealer_to_member vs unknown)', () => {
        const dealerAccounts = [
            { bank_account: '020432578092', account_name: 'นาย ธีรเดช บรรจงแก้ว' }
        ]
        const memberAccounts = [
            { bank_account: '6621607806', account_name: 'น.ส. สุพรรณี เงินสยาม' }
        ]

        // 1. Member -> Dealer
        const m2d = determineSlipTransferDirection(
            {
                sender: { displayName: 'น.ส. สุพรรณี เงินสยาม', account: { value: 'xxx-x-x0780-6' } },
                receiver: { displayName: 'นาย ธีรเดช บ', account: { value: 'xxx-x-x2578-x92' } }
            },
            dealerAccounts,
            memberAccounts,
            ['สุพรรณี']
        )
        expect(m2d).toBe('member_to_dealer')

        // 2. Dealer -> Member
        const d2m = determineSlipTransferDirection(
            {
                sender: { displayName: 'นาย ธีรเดช บรรจงแก้ว', account: { value: 'xxx-x-x2578-x92' } },
                receiver: { displayName: 'น.ส. สุพรรณี เงินสยาม', account: { value: 'xxx-x-x6078-x' } }
            },
            dealerAccounts,
            memberAccounts,
            ['สุพรรณี']
        )
        expect(d2m).toBe('dealer_to_member')

        // 3. Unrelated third-party transfer -> unknown
        const unknown = determineSlipTransferDirection(
            {
                sender: { displayName: 'นาย สมชาย ใจดี', account: { value: 'xxx-x-x9999-x' } },
                receiver: { displayName: 'นาย กิตติ รวยดี', account: { value: 'xxx-x-x8888-x' } }
            },
            dealerAccounts,
            memberAccounts,
            ['สุพรรณี']
        )
        expect(unknown).toBe('unknown')
    })

    it('extracts JSON safely from fenced AI responses and builds fallback transRef', () => {
        const parsed = extractJsonFromAiText('```json\n{"is_slip":true,"amount":2400}\n```')
        expect(parsed).toEqual({ is_slip: true, amount: 2400 })

        const ref = buildFallbackAiTransRef({
            amount: 2400,
            date: '2026-12-30',
            time: '14:35',
            sender: { displayName: 'ธีรเดช' },
            receiver: { displayName: 'สุพรรณี' }
        })
        expect(ref).toContain('AI_2026-12-30_1435_2400.00')
    })

    it('allocates dealer-to-member payout slips for both exact prize payout and net credit settlement', () => {
        const histories = [
            {
                round_id: 'r-lao-1',
                user_id: 'u1',
                round_date: '2026-12-25',
                lottery_type: 'lao',
                total_amount: 300,
                total_commission: 60,
                total_winnings: 2400
            }
        ]

        // Case A: Dealer transfers exact prize ฿2,400 -> prize_payout
        const prizeRes = allocateDealerPayoutSlipSettlement({
            userId: 'u1',
            slipAmount: 2400,
            toleranceAmount: 0,
            userHistories: histories,
            payments: [],
            targetLotteryType: 'lao'
        })
        expect(prizeRes.matched).toBe(true)
        expect(prizeRes.paymentType).toBe('prize_payout')
        expect(prizeRes.allocations).toHaveLength(1)
        expect(prizeRes.allocations[0].amount).toBe(2400)

        // Case B: Dealer transfers net credit ฿2,160 (2400 - 240) -> net_settlement
        const netRes = allocateDealerPayoutSlipSettlement({
            userId: 'u1',
            slipAmount: 2160,
            toleranceAmount: 0,
            userHistories: histories,
            payments: [],
            targetLotteryType: 'lao'
        })
        expect(netRes.matched).toBe(true)
        expect(netRes.paymentType).toBe('net_settlement')
        expect(netRes.allocations[0].amount).toBe(2160)

        // Formats dealer payout AI message cleanly
        const msg = formatSlipSettlementLineMessage({
            status: 'success',
            memberName: 'สุพรรณี',
            lotteryTypeName: 'หวยลาว',
            roundDateText: '2026-12-25',
            expectedAmount: 2160,
            slipAmount: 2160,
            bankAccountText: 'กรุงไทย 6621607806 (สุพรรณี)',
            transRef: 'REF12345',
            verificationSource: 'ai',
            direction: 'dealer_to_member'
        })
        expect(msg).toContain('AI อ่านสลิป')
        expect(msg).toContain('เจ้ามือโอนให้สมาชิก')
        expect(msg).toContain('REF12345')
    })

    it('corrects misread AI bank logo (e.g. SCB slip showing x-7806 misread as ออมสิน) using per-lottery assigned DB bank account (กรุงไทย)', () => {
        const dealerAccounts = [
            { id: 'd-scb', bank_name: 'ไทยพาณิชย์', bank_account: '9972081407', account_name: 'นาย ธีระเดช บรรจงแก้ว', is_default: true }
        ]
        const memberAccounts = [
            { id: 'm-gsb', bank_name: 'ธนาคารออมสิน', bank_account: '020111999999', account_name: 'น.ส. สุพรรณี เงินสยาม', is_default: true },
            { id: 'm-ktb', bank_name: 'ธนาคารกรุงไทย', bank_account: '6621607806', account_name: 'น.ส. สุพรรณี เงินสยาม', is_default: false }
        ]

        const rawAiSlip = {
            isSlip: true,
            transRef: '202701013kVqluE6CPxXdLCeC',
            date: '2027-01-01T09:40:00+07:00',
            time: '09:40',
            amount: 487,
            sender: {
                displayName: 'นาย ธีระเดช บ.',
                name: 'นาย ธีระเดช บ.',
                account: { bank: 'ไทยพาณิชย์', name: 'นาย ธีระเดช บ.', value: 'xxx-xxx140-7' }
            },
            receiver: {
                displayName: 'น.ส.สุพรรณี เงินสยาม',
                name: 'น.ส.สุพรรณี เงินสยาม',
                account: { bank: 'ออมสิน', name: 'น.ส.สุพรรณี เงินสยาม', value: 'x-7806' }
            }
        }

        const matched = resolveMatchedBankAccount(rawAiSlip.receiver, memberAccounts, 'm-ktb')
        expect(matched?.id).toBe('m-ktb')

        const enriched = enrichSlipWithMatchedAccounts(
            rawAiSlip,
            'dealer_to_member',
            dealerAccounts,
            memberAccounts,
            'd-scb',
            'm-ktb'
        )
        expect(enriched.receiver.account.bank).toBe('ธนาคารกรุงไทย')
        expect(enriched.receiver.account.value).toBe('6621607806')
        expect(enriched.sender.account.bank).toBe('ไทยพาณิชย์')
        expect(enriched.sender.account.value).toBe('9972081407')
    })
})
