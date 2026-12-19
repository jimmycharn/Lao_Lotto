/**
 * Shared helpers for per-lottery-type bank account assignments
 * between dealers and members (user_dealer_memberships).
 */

export const BANK_LOTTERY_TABS = [
    { key: 'thai', label: 'หวยไทย' },
    { key: 'lao', label: 'หวยลาว' },
    { key: 'hanoi', label: 'หวยฮานอย' },
    { key: 'malay', label: 'หวยมาเลย์' },
    { key: 'stock', label: 'หวยหุ้น' }
]

/**
 * Normalizes any lottery_type string (including variants like 'malay_magnum', 'stock_thai', 'hanoi_vip')
 * into one of the canonical bank-assignment keys: 'thai' | 'lao' | 'hanoi' | 'malay' | 'stock'.
 */
export function normalizeBankLotteryKey(lotteryType) {
    const raw = String(lotteryType || '').trim().toLowerCase()
    if (!raw) return ''
    if (raw === 'thai' || raw.startsWith('thai')) return 'thai'
    if (raw === 'lao' || raw.startsWith('lao')) return 'lao'
    if (raw === 'hanoi' || raw.startsWith('hanoi')) return 'hanoi'
    if (raw === 'malay' || raw.startsWith('malay') || raw.includes('magnum') || raw.includes('toto') || raw.includes('damacai')) return 'malay'
    if (raw === 'stock' || raw.startsWith('stock')) return 'stock'
    return raw
}

/**
 * Resolves the explicit dealer bank account ID assigned to a member for a given lottery type.
 * Priority: per-lottery map -> legacy single assigned_bank_account_id -> null (caller falls back to default).
 */
export function resolveAssignedDealerBankId(membership, lotteryType) {
    if (!membership || typeof membership !== 'object') return null
    const key = normalizeBankLotteryKey(lotteryType)
    const byType = membership.assigned_bank_accounts_by_type
    if (key && byType && typeof byType === 'object' && byType[key]) {
        return byType[key]
    }
    return membership.assigned_bank_account_id || null
}

/**
 * Resolves the explicit member payout bank account ID for a given lottery type.
 * Priority: per-lottery map -> legacy single member_bank_account_id -> null (caller falls back to default).
 */
export function resolveAssignedMemberBankId(membership, lotteryType) {
    if (!membership || typeof membership !== 'object') return null
    const key = normalizeBankLotteryKey(lotteryType)
    const byType = membership.member_bank_accounts_by_type
    if (key && byType && typeof byType === 'object' && byType[key]) {
        return byType[key]
    }
    return membership.member_bank_account_id || null
}

/**
 * Returns a new per-lottery bank map with the entry for `lotteryType` set or removed.
 */
export function buildUpdatedBankMap(currentMap, lotteryType, bankAccountId) {
    const key = normalizeBankLotteryKey(lotteryType)
    const next = (currentMap && typeof currentMap === 'object' && !Array.isArray(currentMap))
        ? { ...currentMap }
        : {}
    if (!key) return next
    if (bankAccountId) {
        next[key] = bankAccountId
    } else {
        delete next[key]
    }
    return next
}

/**
 * Selects the matching bank account object from a list, falling back to is_default then first item.
 */
export function resolveBankFromList(bankList, preferredBankId) {
    const valid = (bankList || []).filter(b => b && String(b.bank_account || b.account_number || '').trim() !== '')
    if (valid.length === 0) return null
    if (preferredBankId) {
        const matched = valid.find(b => b.id === preferredBankId)
        if (matched) return matched
    }
    return valid.find(b => b.is_default === true) || valid[0] || null
}
