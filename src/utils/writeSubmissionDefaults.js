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
    const defaultType = getSavedDefaultType(defaultTypes, topBottomToggle, digitCount)
    if (!defaultType) return 0
    const idx = typeButtons.findIndex(btn => btn.value === defaultType)
    return idx >= 0 ? idx : 0
}

export function shouldPersistDefaultType({ numbers, type, availableButtonsCount }) {
    if (!numbers || !type || numbers.length < 1 || numbers.length > 5) {
        return false
    }
    if (type === '4ตัวชุด') {
        return false
    }
    const allSame = numbers.length >= 2 && numbers.split('').every(ch => ch === numbers[0])
    if (allSame && availableButtonsCount <= 1) {
        return false
    }
    return true
}
