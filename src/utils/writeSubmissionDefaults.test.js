import { describe, it, expect } from 'vitest'
import {
    getDefaultTypeKey,
    getSavedDefaultType,
    resolveDefaultButtonIndex,
    shouldPersistDefaultType,
    canInsertAsterisk
} from './writeSubmissionDefaults'

describe('writeSubmissionDefaults', () => {
    const twoDigitTopButtons = [
        { label: 'บน', value: 'บน' },
        { label: 'บนกลับ', value: 'บนกลับ' },
        { label: 'ลอย', value: 'ลอย' }
    ]

    const twoDigitBottomButtons = [
        { label: 'ล่าง', value: 'ล่าง' },
        { label: 'ล่างกลับ', value: 'ล่างกลับ' }
    ]

    const threeDigitTopButtons = [
        { label: 'ตรง', value: 'ตรง' },
        { label: 'เต็งโต๊ด', value: 'เต็งโต๊ด' },
        { label: 'โต๊ด', value: 'โต๊ด' },
        { label: 'กลับ', value: 'กลับ' },
        { label: 'คูณชุด', value: 'คูณชุด' }
    ]

    const threeDigitAsteriskButtons = [
        { label: 'เต็งโต๊ด', value: 'เต็งโต๊ด' },
        { label: 'กลับ', value: 'กลับ' }
    ]

    it('remembers separate defaults for top vs bottom and restores previous side on toggle', () => {
        let defaultTypes = {}
        defaultTypes[getDefaultTypeKey('top', 2)] = 'บนกลับ'
        defaultTypes[getDefaultTypeKey('bottom', 2)] = 'ล่าง'

        // On top -> resolves to บนกลับ (index 1)
        expect(resolveDefaultButtonIndex({
            typeButtons: twoDigitTopButtons,
            digitCount: 2,
            topBottomToggle: 'top',
            defaultTypes
        })).toBe(1)

        // Toggle to bottom -> resolves to ล่าง (index 0) without clobbering top_2
        expect(resolveDefaultButtonIndex({
            typeButtons: twoDigitBottomButtons,
            digitCount: 2,
            topBottomToggle: 'bottom',
            defaultTypes
        })).toBe(0)

        // Switch bottom default to ล่างกลับ
        defaultTypes = { ...defaultTypes, [getDefaultTypeKey('bottom', 2)]: 'ล่างกลับ' }
        expect(resolveDefaultButtonIndex({
            typeButtons: twoDigitBottomButtons,
            digitCount: 2,
            topBottomToggle: 'bottom',
            defaultTypes
        })).toBe(1)

        // Toggle back to top -> still recalls บนกลับ!
        expect(resolveDefaultButtonIndex({
            typeButtons: twoDigitTopButtons,
            digitCount: 2,
            topBottomToggle: 'top',
            defaultTypes
        })).toBe(1)
    })

    it('falls back to first priority button (เต็งโต๊ด) when 3-digit default is ตรง and user types asterisk', () => {
        const defaultTypes = { [getDefaultTypeKey('top', 3)]: 'ตรง' }

        // Normal 123=30 -> ตรง (index 0)
        expect(resolveDefaultButtonIndex({
            typeButtons: threeDigitTopButtons,
            digitCount: 3,
            topBottomToggle: 'top',
            defaultTypes
        })).toBe(0)

        // With * (123=30*20) -> ตรง isn't available -> falls back to 0 (เต็งโต๊ด)
        expect(resolveDefaultButtonIndex({
            typeButtons: threeDigitAsteriskButtons,
            digitCount: 3,
            topBottomToggle: 'top',
            defaultTypes
        })).toBe(0)
    })

    it('shares updated default across asterisk and non-asterisk for same side and digitCount', () => {
        // User clicked Ctrl+2 (กลับ) on 123=30*20
        const defaultTypes = { [getDefaultTypeKey('top', 3)]: 'กลับ' }

        // Next line 456=30 (no *) -> uses กลับ (index 3)
        expect(resolveDefaultButtonIndex({
            typeButtons: threeDigitTopButtons,
            digitCount: 3,
            topBottomToggle: 'top',
            defaultTypes
        })).toBe(3)
    })

    it('overrides saved default to คูณชุด when multiplier matches exact permutation count (3, 4, or 5 digits)', () => {
        // Previous 3-digit default was เต็งโต๊ด, user types 151=22*3 (permCount=3)
        const threeDigitExactPermButtons = [
            { label: 'เต็งโต๊ด', value: 'เต็งโต๊ด' },
            { label: 'กลับ', value: 'กลับ' },
            { label: 'คูณชุด', value: 'คูณชุด', isExactPermMatch: true }
        ]
        expect(resolveDefaultButtonIndex({
            typeButtons: threeDigitExactPermButtons,
            digitCount: 3,
            topBottomToggle: 'top',
            defaultTypes: { [getDefaultTypeKey('top', 3)]: 'เต็งโต๊ด' }
        })).toBe(2)

        // Previous 4-digit default was ลอยแพ, user types 1234=10*24 (perm3Count=24)
        const fourDigitExactPermButtons = [
            { label: 'คูณชุด', value: 'คูณชุด', isExactPermMatch: true },
            { label: 'ลอยแพ', value: 'ลอยแพ' }
        ]
        expect(resolveDefaultButtonIndex({
            typeButtons: fourDigitExactPermButtons,
            digitCount: 4,
            topBottomToggle: 'top',
            defaultTypes: { [getDefaultTypeKey('top', 4)]: 'ลอยแพ' }
        })).toBe(0)

        // Previous 5-digit default was ลอยแพ, user types 12345=10*60 (perm3Count=60)
        expect(resolveDefaultButtonIndex({
            typeButtons: fourDigitExactPermButtons,
            digitCount: 5,
            topBottomToggle: 'top',
            defaultTypes: { [getDefaultTypeKey('top', 5)]: 'ลอยแพ' }
        })).toBe(0)
    })

    it('falls back cleanly to legacy numeric key if scoped key not set yet', () => {
        expect(getSavedDefaultType({ 2: 'ลอย' }, 'top', 2)).toBe('ลอย')
        expect(getSavedDefaultType({ top_2: 'บนกลับ', 2: 'ลอย' }, 'top', 2)).toBe('บนกลับ')
    })

    it('persists เต็งโต๊ด default when submitting 3-digit asterisk bet while skipping 4ตัวชุด and forced single-button triples', () => {
        // 254=20*20 -> เต็งโต๊ด (3 buttons available: เต็งโต๊ด, กลับ, คูณชุด) => should persist!
        expect(shouldPersistDefaultType({
            numbers: '254',
            type: 'เต็งโต๊ด',
            availableButtonsCount: 3
        })).toBe(true)

        // 222=30 -> all same digits with only 1 forced button (ตรง) => should NOT clobber เต็งโต๊ด
        expect(shouldPersistDefaultType({
            numbers: '222',
            type: 'ตรง',
            availableButtonsCount: 1
        })).toBe(false)

        // 22=30 (top) -> all same digits with multiple choices (บน, หน้าบน, ถ่างบน) => should persist
        expect(shouldPersistDefaultType({
            numbers: '22',
            type: 'หน้าบน',
            availableButtonsCount: 3
        })).toBe(true)

        // 1234 Ctrl+Enter 4ตัวชุด shortcut => should NOT persist into 4-digit =amount group
        expect(shouldPersistDefaultType({
            numbers: '1234',
            type: '4ตัวชุด',
            availableButtonsCount: 1
        })).toBe(false)
    })

    it('allows inserting * only after 2 sets of numbers separated by = and before any existing *', () => {
        // Allowed cases (2-5 digits = amount)
        expect(canInsertAsterisk('12=20')).toBe(true)
        expect(canInsertAsterisk('123=30')).toBe(true)
        expect(canInsertAsterisk('1234=50')).toBe(true)
        expect(canInsertAsterisk('12345=100')).toBe(true)

        // Disallowed cases
        expect(canInsertAsterisk('')).toBe(false)
        expect(canInsertAsterisk('12')).toBe(false)
        expect(canInsertAsterisk('12=')).toBe(false)
        expect(canInsertAsterisk('5=20')).toBe(false) // 1 digit does not support *
        expect(canInsertAsterisk('22=20')).toBe(false) // all-same digits
        expect(canInsertAsterisk('222=30')).toBe(false) // all-same digits
        expect(canInsertAsterisk('12=20*')).toBe(false) // already has *
        expect(canInsertAsterisk('12=20*20')).toBe(false) // already has *
        expect(canInsertAsterisk('12=20 บน')).toBe(false) // already has type suffix
    })
})
