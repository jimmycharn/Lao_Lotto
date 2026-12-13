/**
 * Malaysia 4D (Magnum 4D / Sports Toto / Da Ma Cai 1+3D) core domain helpers.
 *
 * Covers:
 * - Lottery type identification & shared `malay` settings key resolution
 * - Unique 4-digit permutation generation (24 / 12 / 6 / 4 gates) + 4-of-a-kind guard
 * - 23-prize winning numbers normalization, quick-paste parser, and Thai 3D/2D derivation
 * - Cumulative multi-hit payout calculation (never short-circuits; sums every hit across all 23 prizes)
 */

export const MALAY_LOTTERY_TYPES = ['malay_magnum', 'malay_toto', 'malay_damacai']

export const MALAY_TIER_LABELS = {
    prize_1: 'รางวัลที่ 1 (A)',
    prize_2: 'รางวัลที่ 2 (B)',
    prize_3: 'รางวัลที่ 3 (C)',
    '4_a1': 'รางวัลที่ 1 (A)',
    '4_b1': 'รางวัลที่ 2 (B)',
    '4_c1': 'รางวัลที่ 3 (C)',
    special: 'พิเศษ',
    consolation: 'ปลอบใจ'
}

export const MALAY_PROVIDER_META = {
    malay_magnum: {
        key: 'malay_magnum',
        label: 'หวยมาเลย์ Magnum',
        shortLabel: 'Magnum 4D',
        badgeBg: 'linear-gradient(135deg, #facc15 0%, #eab308 100%)',
        badgeColor: '#111827',
        accentColor: '#eab308'
    },
    malay_toto: {
        key: 'malay_toto',
        label: 'หวยมาเลย์ Toto',
        shortLabel: 'Sports Toto',
        badgeBg: 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)',
        badgeColor: '#ffffff',
        accentColor: '#ef4444'
    },
    malay_damacai: {
        key: 'malay_damacai',
        label: 'หวยมาเลย์ Da Ma Cai',
        shortLabel: 'Da Ma Cai',
        badgeBg: 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)',
        badgeColor: '#ffffff',
        accentColor: '#3b82f6'
    }
}

export const DEFAULT_MALAY_PAYOUT_SETTINGS = {
    // Traditional 4D single-prize
    '4_a1': { payout: 4500, commission: 15 },
    '4_b1': { payout: 4500, commission: 15 },
    '4_c1': { payout: 4500, commission: 15 },
    // Traditional 4D Small (ล) — 3 tiers (A, B, C)
    '4_small': {
        payout: 3000, // primary display / A-tier fallback
        payout_a: 3000,
        payout_b: 2000,
        payout_c: 1000,
        commission: 15
    },
    // Traditional 4D Big (ญ) — 5 tiers (A, B, C, Special, Consolation)
    '4_big': {
        payout: 2000, // primary display / A-tier fallback
        payout_a: 2000,
        payout_b: 1000,
        payout_c: 500,
        payout_special: 250,
        payout_consolation: 75,
        commission: 15
    },
    // Lao/Thai-style 3D / 2D / 1D / Float derived from Prize 1 (A) and Prize 2 (B)
    'run_top': { payout: 3.2, commission: 10 },
    'run_bottom': { payout: 4.2, commission: 10 },
    'pak_top': { payout: 8, commission: 20 },
    'pak_bottom': { payout: 6, commission: 20 },
    '2_top': { payout: 70, commission: 20 },
    '2_front': { payout: 70, commission: 20 },
    '2_center': { payout: 70, commission: 20 },
    '2_run': { payout: 10, commission: 20 },
    '2_bottom': { payout: 70, commission: 20 },
    '3_top': { payout: 550, commission: 20 },
    '3_tod': { payout: 100, commission: 20 },
    '4_float': { payout: 20, commission: 20 },
    '5_float': { payout: 10, commission: 20 }
}

/**
 * Returns true if the lottery type is one of the 3 Malaysia 4D providers.
 */
export function isMalayLottery(lotteryType) {
    return MALAY_LOTTERY_TYPES.includes(lotteryType)
}

/**
 * Map a round's `lottery_type` to the key stored under `user_settings.lottery_settings`.
 * All 3 Malay providers share the single `'malay'` rate profile.
 */
export function getLotterySettingsKey(lotteryType) {
    if (isMalayLottery(lotteryType)) return 'malay'
    if (lotteryType === 'hanoi') return 'lao'
    return lotteryType || 'thai'
}

/**
 * Check if a 4-digit string consists of 4 identical digits (e.g. '9999').
 * Four-of-a-kind numbers have only 1 permutation and cannot be bet as permutation sets (ชล / ชญ / ชุด A1).
 */
export function isFourOfAKind(numStr) {
    const clean = String(numStr || '').trim()
    if (!/^\d{4}$/.test(clean)) return false
    return clean[0] === clean[1] && clean[1] === clean[2] && clean[2] === clean[3]
}

/**
 * Generate all unique permutations of a 4-digit string in sorted order.
 * - 4 distinct digits (1234) -> 24 gates
 * - 1 pair (1123) -> 12 gates
 * - 2 pairs (1122) -> 6 gates
 * - 3 of a kind (1112) -> 4 gates
 * - 4 of a kind (9999) -> 1 gate
 */
export function generateUnique4DPermutations(numStr) {
    const clean = String(numStr || '').trim()
    if (!/^\d{4}$/.test(clean)) return []

    const chars = clean.split('')
    const result = new Set()

    const permute = (arr, start) => {
        if (start === arr.length - 1) {
            result.add(arr.join(''))
            return
        }
        for (let i = start; i < arr.length; i++) {
            const temp = arr[start]
            arr[start] = arr[i]
            arr[i] = temp
            permute(arr, start + 1)
            arr[i] = arr[start]
            arr[start] = temp
        }
    }

    permute(chars, 0)
    return Array.from(result).sort()
}

/**
 * Normalize a 4-digit prize entry to a 4-char string (or '' if invalid).
 */
function clean4D(val) {
    const digits = String(val || '').replace(/\D/g, '')
    return digits.length === 4 ? digits : ''
}

/**
 * Build canonical 23-prize `winning_numbers` JSONB object for Malaysia 4D,
 * including automatically derived Thai-style `3_top`, `2_top`, `2_bottom`.
 */
export function buildMalayWinningNumbers({
    prize_1 = '',
    prize_2 = '',
    prize_3 = '',
    special = [],
    consolation = []
} = {}) {
    const p1 = clean4D(prize_1)
    const p2 = clean4D(prize_2)
    const p3 = clean4D(prize_3)
    const specialList = Array.from({ length: 10 }, (_, i) => clean4D(special[i] || '')).filter(Boolean)
    const consolationList = Array.from({ length: 10 }, (_, i) => clean4D(consolation[i] || '')).filter(Boolean)

    return {
        prize_1: p1,
        prize_2: p2,
        prize_3: p3,
        special: specialList,
        consolation: consolationList,
        '3_top': p1.length === 4 ? p1.slice(-3) : '',
        '2_top': p1.length === 4 ? p1.slice(-2) : '',
        '2_bottom': p2.length === 4 ? p2.slice(-2) : ''
    }
}

/**
 * Quick-paste parser: extracts up to 23 4-digit numbers from pasted text
 * (order: Prize 1, Prize 2, Prize 3, 10 Special, 10 Consolation).
 */
export function parseQuickPasteMalay23(rawText) {
    const matches = String(rawText || '').match(/\b\d{4}\b/g) || []
    return {
        prize_1: matches[0] || '',
        prize_2: matches[1] || '',
        prize_3: matches[2] || '',
        special: Array.from({ length: 10 }, (_, i) => matches[3 + i] || ''),
        consolation: Array.from({ length: 10 }, (_, i) => matches[13 + i] || ''),
        totalFound: matches.length
    }
}

/**
 * Calculate cumulative winning prize for a single Malaysia 4D submission.
 *
 * CRITICAL DOMAIN RULES:
 * - Never short-circuit after the first match: sum ALL matching positions across the 23 prizes.
 * - If the exact same 4-digit number appears twice in the 23-prize draw (e.g., Prize 3 AND Consolation),
 *   a `4_big` submission wins BOTH tiers cumulatively.
 * - If the submission has a custom `payout_rate` override (e.g. half-payout 50% number limit),
 *   for multi-tier bets (`4_small` / `4_big`) scale all tiers proportionally by `payout_rate / defaultBaseRate`
 *   when `payout_rate` is explicitly lower than the member's base A-tier rate.
 *
 * Returns `{ isWinner: boolean, prizeAmount: number, hits: Array<{ tier: string, rate: number, amount: number }> }`.
 */
export function calculateMalaySubmissionPrize(submission, winningNumbers, malaySettings = {}) {
    if (!submission || !winningNumbers) {
        return { isWinner: false, prizeAmount: 0, hits: [] }
    }

    const betType = submission.bet_type
    const num = String(submission.numbers || '').trim()
    const amount = Number(submission.amount) || 0
    if (!num || amount <= 0) {
        return { isWinner: false, prizeAmount: 0, hits: [] }
    }

    const p1 = clean4D(winningNumbers.prize_1)
    const p2 = clean4D(winningNumbers.prize_2)
    const p3 = clean4D(winningNumbers.prize_3)
    const specialList = Array.isArray(winningNumbers.special) ? winningNumbers.special.map(clean4D).filter(Boolean) : []
    const consolationList = Array.isArray(winningNumbers.consolation) ? winningNumbers.consolation.map(clean4D).filter(Boolean) : []

    const top3 = winningNumbers['3_top'] || (p1 ? p1.slice(-3) : '')
    const top2 = winningNumbers['2_top'] || (p1 ? p1.slice(-2) : '')
    const bottom2 = winningNumbers['2_bottom'] || (p2 ? p2.slice(-2) : '')

    const cfg = (key) => ({
        ...DEFAULT_MALAY_PAYOUT_SETTINGS[key],
        ...(malaySettings?.[key] || {})
    })

    const explicitRate = Number(submission.payout_rate)
    const hasExplicitRate = Number.isFinite(explicitRate) && explicitRate > 0

    const hits = []

    // 1. Single-prize 4D: A1 / B1 / C1
    if (betType === '4_a1' || betType === '4_b1' || betType === '4_c1') {
        const target = betType === '4_a1' ? p1 : betType === '4_b1' ? p2 : p3
        if (target && num === target) {
            const rate = hasExplicitRate ? explicitRate : Number(cfg(betType).payout || 4500)
            hits.push({ tier: betType, rate, amount: amount * rate })
        }
    }
    // 2. Small (ล): checks A, B, C cumulatively
    else if (betType === '4_small') {
        const c = cfg('4_small')
        const baseA = Number(c.payout_a ?? c.payout ?? 3000)
        const baseB = Number(c.payout_b ?? 2000)
        const baseC = Number(c.payout_c ?? 1000)
        const scale = hasExplicitRate && baseA > 0 ? (explicitRate / baseA) : 1

        if (p1 && num === p1) {
            const rate = baseA * scale
            hits.push({ tier: 'prize_1', rate, amount: amount * rate })
        }
        if (p2 && num === p2) {
            const rate = baseB * scale
            hits.push({ tier: 'prize_2', rate, amount: amount * rate })
        }
        if (p3 && num === p3) {
            const rate = baseC * scale
            hits.push({ tier: 'prize_3', rate, amount: amount * rate })
        }
    }
    // 3. Big (ญ): checks ALL 23 prizes cumulatively (A, B, C, 10 Special, 10 Consolation)
    else if (betType === '4_big') {
        const c = cfg('4_big')
        const baseA = Number(c.payout_a ?? c.payout ?? 2000)
        const baseB = Number(c.payout_b ?? 1000)
        const baseC = Number(c.payout_c ?? 500)
        const baseSpec = Number(c.payout_special ?? 250)
        const baseCons = Number(c.payout_consolation ?? 75)
        const scale = hasExplicitRate && baseA > 0 ? (explicitRate / baseA) : 1

        if (p1 && num === p1) {
            const rate = baseA * scale
            hits.push({ tier: 'prize_1', rate, amount: amount * rate })
        }
        if (p2 && num === p2) {
            const rate = baseB * scale
            hits.push({ tier: 'prize_2', rate, amount: amount * rate })
        }
        if (p3 && num === p3) {
            const rate = baseC * scale
            hits.push({ tier: 'prize_3', rate, amount: amount * rate })
        }
        for (const sp of specialList) {
            if (num === sp) {
                const rate = baseSpec * scale
                hits.push({ tier: 'special', rate, amount: amount * rate })
            }
        }
        for (const cs of consolationList) {
            if (num === cs) {
                const rate = baseCons * scale
                hits.push({ tier: 'consolation', rate, amount: amount * rate })
            }
        }
    }
    // 4. Lao/Thai-style 3D / 2D / 1D / Float
    else if (betType === '3_top' || betType === '3_straight') {
        if (top3 && num === top3) {
            const rate = hasExplicitRate ? explicitRate : Number(cfg('3_top').payout || 550)
            hits.push({ tier: '3_top', rate, amount: amount * rate })
        }
    } else if (betType === '3_tod' || betType === '3_tod_single') {
        if (top3 && num.length === 3 && num.split('').sort().join('') === top3.split('').sort().join('')) {
            const rate = hasExplicitRate ? explicitRate : Number(cfg('3_tod').payout || 100)
            hits.push({ tier: '3_tod', rate, amount: amount * rate })
        }
    } else if (betType === '2_top' || betType === '2_back') {
        if (top2 && num === top2) {
            const rate = hasExplicitRate ? explicitRate : Number(cfg('2_top').payout || 70)
            hits.push({ tier: '2_top', rate, amount: amount * rate })
        }
    } else if (betType === '2_front' || betType === '2_front_single') {
        if (top3 && top3.length === 3 && num === top3.slice(0, 2)) {
            const rate = hasExplicitRate ? explicitRate : Number(cfg('2_front').payout || 70)
            hits.push({ tier: '2_front', rate, amount: amount * rate })
        }
    } else if (betType === '2_center' || betType === '2_spread' || betType === '2_tang') {
        if (top3 && top3.length === 3 && num === (top3[0] + top3[2])) {
            const rate = hasExplicitRate ? explicitRate : Number(cfg('2_center').payout || 70)
            hits.push({ tier: '2_center', rate, amount: amount * rate })
        }
    } else if (betType === '2_run' || betType === '2_teng' || betType === '2_have') {
        if (top3 && top3.length === 3 && num.length === 2) {
            const isMatch = num[0] === num[1]
                ? (top3.split(num[0]).length - 1) >= 2
                : (top3.includes(num[0]) && top3.includes(num[1]))
            if (isMatch) {
                const rate = hasExplicitRate ? explicitRate : Number(cfg('2_run').payout || 10)
                hits.push({ tier: '2_run', rate, amount: amount * rate })
            }
        }
    } else if (betType === '2_bottom') {
        if (bottom2 && num === bottom2) {
            const rate = hasExplicitRate ? explicitRate : Number(cfg('2_bottom').payout || 70)
            hits.push({ tier: '2_bottom', rate, amount: amount * rate })
        }
    } else if (betType === 'run_top') {
        if (top3 && num.length === 1 && top3.includes(num)) {
            const rate = hasExplicitRate ? explicitRate : Number(cfg('run_top').payout || 3.2)
            hits.push({ tier: 'run_top', rate, amount: amount * rate })
        }
    } else if (betType === 'run_bottom') {
        if (bottom2 && num.length === 1 && bottom2.includes(num)) {
            const rate = hasExplicitRate ? explicitRate : Number(cfg('run_bottom').payout || 4.2)
            hits.push({ tier: 'run_bottom', rate, amount: amount * rate })
        }
    } else if (betType === 'front_top_1' || betType === 'middle_top_1' || betType === 'back_top_1' || betType === 'pak_top') {
        if (top3 && top3.length === 3 && num.length === 1) {
            const idx = betType === 'front_top_1' ? 0 : betType === 'middle_top_1' ? 1 : 2
            if (num === top3[idx]) {
                const rate = hasExplicitRate ? explicitRate : Number(cfg('pak_top').payout || 8)
                hits.push({ tier: betType, rate, amount: amount * rate })
            }
        }
    } else if (betType === 'front_bottom_1' || betType === 'back_bottom_1' || betType === 'pak_bottom') {
        if (bottom2 && bottom2.length === 2 && num.length === 1) {
            const idx = betType === 'front_bottom_1' ? 0 : 1
            if (num === bottom2[idx]) {
                const rate = hasExplicitRate ? explicitRate : Number(cfg('pak_bottom').payout || 6)
                hits.push({ tier: betType, rate, amount: amount * rate })
            }
        }
    } else if (betType === '4_float' || betType === '5_float') {
        const expectedLen = betType === '4_float' ? 4 : 5
        if (top3 && top3.length === 3 && num.length === expectedLen) {
            const pool = num.split('')
            let allFound = true
            for (const ch of top3) {
                const pos = pool.indexOf(ch)
                if (pos === -1) {
                    allFound = false
                    break
                }
                pool.splice(pos, 1)
            }
            if (allFound) {
                const rate = hasExplicitRate ? explicitRate : Number(cfg(betType).payout || (betType === '4_float' ? 20 : 10))
                hits.push({ tier: betType, rate, amount: amount * rate })
            }
        }
    }

    const prizeAmount = hits.reduce((sum, h) => sum + h.amount, 0)
    return {
        isWinner: hits.length > 0 && prizeAmount > 0,
        prizeAmount,
        hits
    }
}
