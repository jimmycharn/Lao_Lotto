import { supabase, fetchAllRows } from '../lib/supabase'

export const DEFAULT_TEST_ROUND_CONFIG = {
    enabled: true,
    maxRounds: 3,
    maxItems: 50,
    maxAmount: 5000
}

function parseSettingBool(raw, fallback = true) {
    if (raw === undefined || raw === null) return fallback
    if (typeof raw === 'boolean') return raw
    if (typeof raw === 'string') {
        const s = raw.replace(/^"|"$/g, '').trim().toLowerCase()
        if (s === 'false' || s === '0') return false
        if (s === 'true' || s === '1') return true
    }
    return Boolean(raw)
}

function parseSettingNum(raw, fallback = 0) {
    if (raw === undefined || raw === null || raw === '') return fallback
    const cleaned = typeof raw === 'string' ? raw.replace(/^"|"$/g, '').trim() : raw
    const num = Number(cleaned)
    return Number.isFinite(num) && num >= 0 ? num : fallback
}

/**
 * Fetch SuperAdmin-configured Test Round settings from system_settings.
 */
export async function fetchTestRoundConfig() {
    try {
        const { data, error } = await supabase
            .from('system_settings')
            .select('key, value')
            .in('key', [
                'test_round_enabled',
                'test_round_max_rounds',
                'test_round_max_items',
                'test_round_max_amount'
            ])

        if (error || !Array.isArray(data)) return { ...DEFAULT_TEST_ROUND_CONFIG }

        const map = {}
        data.forEach(row => { map[row.key] = row.value })

        return {
            enabled: parseSettingBool(map.test_round_enabled, DEFAULT_TEST_ROUND_CONFIG.enabled),
            maxRounds: parseSettingNum(map.test_round_max_rounds, DEFAULT_TEST_ROUND_CONFIG.maxRounds),
            maxItems: parseSettingNum(map.test_round_max_items, DEFAULT_TEST_ROUND_CONFIG.maxItems),
            maxAmount: parseSettingNum(map.test_round_max_amount, DEFAULT_TEST_ROUND_CONFIG.maxAmount)
        }
    } catch (err) {
        console.warn('[testRoundHelper] Failed to fetch config, using defaults:', err)
        return { ...DEFAULT_TEST_ROUND_CONFIG }
    }
}

/**
 * Check if adding newCount items totaling newAmount baht into a test round
 * stays within the SuperAdmin-configured limits.
 * (0 means unlimited.)
 */
export function validateTestRoundLimits({
    isTestRound,
    currentCount = 0,
    currentAmount = 0,
    addingCount = 0,
    addingAmount = 0,
    config = DEFAULT_TEST_ROUND_CONFIG
}) {
    if (!isTestRound) return { allowed: true }

    if (config.maxItems > 0 && (currentCount + addingCount) > config.maxItems) {
        const remaining = Math.max(0, config.maxItems - currentCount)
        return {
            allowed: false,
            reason: `งวดทดลองจำกัดสูงสุด ${config.maxItems.toLocaleString()} รายการต่อรอบ (ปัจจุบันมี ${currentCount.toLocaleString()} รายการ เหลือเพิ่มได้อีก ${remaining.toLocaleString()} รายการ)`
        }
    }

    if (config.maxAmount > 0 && (currentAmount + addingAmount) > config.maxAmount) {
        const remainingAmt = Math.max(0, config.maxAmount - currentAmount)
        return {
            allowed: false,
            reason: `งวดทดลองจำกัดยอดรวมสูงสุด ฿${config.maxAmount.toLocaleString()} ต่อรอบ (ปัจจุบัน ฿${Math.round(currentAmount).toLocaleString()} เหลือเพิ่มได้อีก ฿${Math.round(remainingAmt).toLocaleString()})`
        }
    }

    return { allowed: true }
}

/**
 * Fetch current non-deleted item count & total amount for a test round from DB
 * (using fetchAllRows pagination to avoid PostgREST's 1,000-row cap)
 * and validate against SuperAdmin-configured limits.
 */
export async function checkTestRoundSubmissionQuota(round, addingCount = 0, addingAmount = 0) {
    if (!round?.is_test_round || !round?.id) return { allowed: true }
    const config = await fetchTestRoundConfig()
    if (config.maxItems <= 0 && config.maxAmount <= 0) return { allowed: true }

    const { data: rows } = await fetchAllRows((from, to) =>
        supabase
            .from('submissions')
            .select('amount')
            .eq('round_id', round.id)
            .eq('is_deleted', false)
            .order('created_at', { ascending: false })
            .range(from, to)
    )

    const existing = rows || []
    const currentCount = existing.length
    const currentAmount = existing.reduce((sum, r) => sum + (Number(r.amount) || 0), 0)

    return validateTestRoundLimits({
        isTestRound: true,
        currentCount,
        currentAmount,
        addingCount,
        addingAmount,
        config
    })
}
