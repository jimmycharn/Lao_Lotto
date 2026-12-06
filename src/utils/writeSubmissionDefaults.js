/**
 * Helpers for remembering and resolving per-(top/bottom, digitCount) default bet types
 * in WriteSubmissionModal.
 */

export function getDefaultTypeKey(topBottomToggle, digitCount) {
    const side = topBottomToggle === 'bottom' ? 'bottom' : 'top'
    return `${side}_${digitCount}`
}

export function getSavedDefaultType(defaultTypes, topBottomToggle, digitCount) {
    if (!defaultTypes || !digitCount) return null
    const scopedKey = getDefaultTypeKey(topBottomToggle, digitCount)
    if (defaultTypes[scopedKey]) {
        return defaultTypes[scopedKey]
    }
    return defaultTypes[digitCount] || null
}

export function resolveDefaultButtonIndex({ typeButtons, digitCount, topBottomToggle, defaultTypes }) {
    if (!Array.isArray(typeButtons) || typeButtons.length === 0 || !digitCount) {
        return 0
    }
    // If the user explicitly entered a multiplier matching the exact permutation count
    // of the front digits (3, 4, or 5 digits), prioritize the 'คูณชุด' button as default.
    const exactPermIdx = typeButtons.findIndex(btn => btn?.isExactPermMatch)
    if (exactPermIdx >= 0) {
        return exactPermIdx
    }
    const defaultType = getSavedDefaultType(defaultTypes, topBottomToggle, digitCount)
    if (!defaultType) return 0
    const idx = typeButtons.findIndex(btn => btn.value === defaultType)
    return idx >= 0 ? idx : 0
}

function hasAllSameDigits(numbers) {
    return numbers.length >= 2 && numbers.split('').every(ch => ch === numbers[0])
}

export function shouldPersistDefaultType({ numbers, type, availableButtonsCount }) {
    if (!numbers || !type || numbers.length < 1 || numbers.length > 5) {
        return false
    }
    if (type === '4ตัวชุด') {
        return false
    }
    if (hasAllSameDigits(numbers) && availableButtonsCount <= 1) {
        return false
    }
    return true
}

export function canInsertAsterisk(input) {
    if (!input || typeof input !== 'string') return false
    const trimmed = input.trim()
    if (!trimmed || trimmed.includes('*')) return false

    const eqIndex = trimmed.indexOf('=')
    if (eqIndex === -1) return false

    const numbers = trimmed.substring(0, eqIndex).trim()
    if (!/^\d{2,5}$/.test(numbers)) return false
    if (hasAllSameDigits(numbers)) return false

    const afterEq = trimmed.substring(eqIndex + 1).trim()
    return afterEq.length > 0 && /^\d+$/.test(afterEq)
}
