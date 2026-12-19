import { describe, it, expect } from 'vitest'
import {
    normalizeBankLotteryKey,
    resolveAssignedDealerBankId,
    resolveAssignedMemberBankId,
    buildUpdatedBankMap,
    resolveBankFromList,
    getMalaySubtitle
} from './bankAssignmentHelper'

describe('bankAssignmentHelper', () => {
    it('normalizes lottery type variants to canonical bank keys', () => {
        expect(normalizeBankLotteryKey('thai')).toBe('thai')
        expect(normalizeBankLotteryKey('lao')).toBe('lao')
        expect(normalizeBankLotteryKey('hanoi_vip')).toBe('hanoi')
        expect(normalizeBankLotteryKey('malay_magnum')).toBe('malay')
        expect(normalizeBankLotteryKey('malay_toto')).toBe('malay')
        expect(normalizeBankLotteryKey('stock_thai')).toBe('stock')
        expect(normalizeBankLotteryKey('')).toBe('')
    })

    it('resolves per-lottery dealer bank id first, then legacy fallback, then null', () => {
        const membership = {
            assigned_bank_account_id: 'legacy-d',
            assigned_bank_accounts_by_type: { thai: 'thai-d', lao: 'lao-d' }
        }
        expect(resolveAssignedDealerBankId(membership, 'thai')).toBe('thai-d')
        expect(resolveAssignedDealerBankId(membership, 'lao')).toBe('lao-d')
        expect(resolveAssignedDealerBankId(membership, 'hanoi')).toBe('legacy-d')
        expect(resolveAssignedDealerBankId({ assigned_bank_accounts_by_type: { thai: 'thai-d' } }, 'hanoi')).toBeNull()
    })

    it('resolves per-lottery member bank id first, then legacy fallback, then null', () => {
        const membership = {
            member_bank_account_id: 'legacy-m',
            member_bank_accounts_by_type: { malay: 'malay-m' }
        }
        expect(resolveAssignedMemberBankId(membership, 'malay_magnum')).toBe('malay-m')
        expect(resolveAssignedMemberBankId(membership, 'thai')).toBe('legacy-m')
        expect(resolveAssignedMemberBankId({}, 'thai')).toBeNull()
    })

    it('sets and clears entries cleanly in buildUpdatedBankMap', () => {
        const m1 = buildUpdatedBankMap({}, 'thai', 'bank-1')
        expect(m1).toEqual({ thai: 'bank-1' })

        const m2 = buildUpdatedBankMap(m1, 'lao', 'bank-2')
        expect(m2).toEqual({ thai: 'bank-1', lao: 'bank-2' })

        const m3 = buildUpdatedBankMap(m2, 'thai', null)
        expect(m3).toEqual({ lao: 'bank-2' })
    })

    it('resolves bank object with preferred -> default -> first priority', () => {
        const banks = [
            { id: 'b1', bank_name: 'KBank', bank_account: '111', is_default: false },
            { id: 'b2', bank_name: 'SCB', bank_account: '222', is_default: true }
        ]
        expect(resolveBankFromList(banks, 'b1')?.id).toBe('b1')
        expect(resolveBankFromList(banks, 'missing')?.id).toBe('b2')
        expect(resolveBankFromList(banks, null)?.id).toBe('b2')
    })

    it('formats Malay provider subtitle based on allowed lottery types', () => {
        expect(getMalaySubtitle(['thai', 'lao', 'malay_magnum'])).toBe('(Magnum)')
        expect(getMalaySubtitle(['malay_toto', 'malay_damacai'])).toBe('(Toto / Da Ma Cai)')
        expect(getMalaySubtitle(['malay_magnum', 'malay_toto', 'malay_damacai'])).toBe('(Magnum / Toto / Da Ma Cai)')
        expect(getMalaySubtitle(null)).toBe('(Magnum / Toto / Da Ma Cai)')
    })
})
