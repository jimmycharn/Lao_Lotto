import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { FiX, FiTrash2, FiEdit2, FiPlus, FiCheck, FiRefreshCw, FiVolume2, FiVolumeX } from 'react-icons/fi'
import { getPermutations } from '../constants/lotteryTypes'
import { parseMultiLinePaste, get3DigitPermCount, normalizeUnicode, extractInlineContext, isAllSameDigits, extractBuyerNote } from '../utils/pasteParser'
import { useDragReorder } from '../utils/useDragReorder'
import { fetchNumberLimits, findMatchingLimit, getEffectivePayoutPercent } from '../utils/numberLimits'
import { useModalBackButton } from '../utils/useModalBackButton'
import { useAuth } from '../contexts/AuthContext'
import { getForcedBillNote } from '../utils/forcedBillNote'
import { getDefaultTypeKey, getSavedDefaultType, resolveDefaultButtonIndex, shouldPersistDefaultType, canInsertAsterisk } from '../utils/writeSubmissionDefaults'
import { isMalayLottery, isFourOfAKind, generateUnique4DPermutations } from '../utils/malay4dHelper'
import './WriteSubmissionModal.css'

// Shared AudioContext for low-latency sound playback
let sharedAudioContext = null
let soundEnabledGlobal = true

const getAudioContext = () => {
    if (!sharedAudioContext && typeof window !== 'undefined') {
        try {
            sharedAudioContext = new (window.AudioContext || window.webkitAudioContext)()
        } catch (e) {
            console.log('AudioContext not supported')
        }
    }
    // Resume if suspended (browser autoplay policy)
    if (sharedAudioContext && sharedAudioContext.state === 'suspended') {
        sharedAudioContext.resume()
    }
    return sharedAudioContext
}

// Play a beep sound with specified frequency and duration - optimized for low latency
const playSound = (type) => {
    if (!soundEnabledGlobal) return

    try {
        const audioCtx = getAudioContext()
        if (!audioCtx) return

        const oscillator = audioCtx.createOscillator()
        const gainNode = audioCtx.createGain()

        oscillator.connect(gainNode)
        gainNode.connect(audioCtx.destination)

        const now = audioCtx.currentTime

        // Different sounds for different events
        if (type === 'click') {
            // Short click sound - high pitch, very short
            oscillator.frequency.setValueAtTime(800, now)
            oscillator.type = 'sine'
            gainNode.gain.setValueAtTime(0.1, now)
            gainNode.gain.exponentialRampToValueAtTime(0.001, now + 0.05)
            oscillator.start(now)
            oscillator.stop(now + 0.05)
        } else if (type === 'success') {
            // Success sound - pleasant two-tone
            oscillator.frequency.setValueAtTime(600, now)
            oscillator.frequency.setValueAtTime(800, now + 0.1)
            oscillator.type = 'sine'
            gainNode.gain.setValueAtTime(0.15, now)
            gainNode.gain.exponentialRampToValueAtTime(0.001, now + 0.2)
            oscillator.start(now)
            oscillator.stop(now + 0.2)
        } else if (type === 'error') {
            // Error sound - low buzz
            oscillator.frequency.setValueAtTime(200, now)
            oscillator.type = 'square'
            gainNode.gain.setValueAtTime(0.1, now)
            gainNode.gain.exponentialRampToValueAtTime(0.001, now + 0.15)
            oscillator.start(now)
            oscillator.stop(now + 0.15)
        }
    } catch (e) {
        // Silently fail if audio not supported
    }
}

// Calculate unique permutations count
const getPermutationCount = (numStr) => {
    if (!numStr || numStr.length < 2) return 0
    const perms = getPermutations(numStr)
    return perms.length
}

// Parse a single line of input
// Supports formats: "123=50 บน", "123=50*30 บนกลับ", "123 50 ล่าง", "16=บน30x30", "16=ล่าง30*30"
const parseLine = (line) => {
    // Clean and normalize the line using the shared parser logic
    let s = normalizeUnicode(line.trim())
    const inline = extractInlineContext(s)
    s = inline.cleaned.trim()
    if (!s) return null

    // Determine the effective context mode
    const mode = inline.mode || 'top'
    const isTop = mode === 'top' || mode === 'float_top' || mode === 'both'

    let numbers, amount, amount2 = null, typeStr

    // Check if using new format with =
    if (s.includes('=')) {
        const eqIndex = s.indexOf('=')
        numbers = s.substring(0, eqIndex).trim()
        const afterEq = s.substring(eqIndex + 1).trim()

        // Check for * in amount (two amounts)
        if (afterEq.includes('*')) {
            const starIndex = afterEq.indexOf('*')
            amount = parseInt(afterEq.substring(0, starIndex).trim())
            const afterStar = afterEq.substring(starIndex + 1).trim()
            const parts = afterStar.split(/\s+/)
            amount2 = parseInt(parts[0])
            typeStr = parts.slice(1).join(' ').toLowerCase()
        } else {
            const parts = afterEq.split(/\s+/)
            amount = parseInt(parts[0])
            typeStr = parts.slice(1).join(' ').toLowerCase()
        }
    } else {
        // Old format with spaces
        const parts = s.split(/\s+/)
        if (parts.length < 2) return { error: 'รูปแบบไม่ถูกต้อง: ต้องมีเลขและจำนวนเงิน' }
        numbers = parts[0]
        amount = parseInt(parts[1])
        typeStr = parts.slice(2).join(' ').toLowerCase()
    }

    // Validate numbers
    if (!/^\d+$/.test(numbers)) {
        return { error: 'เลขไม่ถูกต้อง: ต้องเป็นตัวเลขเท่านั้น' }
    }
    if (numbers.length < 1 || numbers.length > 5) {
        return { error: 'เลขต้องมี 1-5 หลัก' }
    }

    // Validate amount
    if (isNaN(amount) || amount <= 0) {
        return { error: 'จำนวนเงินไม่ถูกต้อง' }
    }

    // Validate amount2 if present
    if (amount2 !== null && (isNaN(amount2) || amount2 <= 0)) {
        return { error: 'จำนวนเงินชุดที่ 2 ไม่ถูกต้อง' }
    }

    // Parse type and options
    let betType = null
    let reverseAmount = amount2  // Use amount2 as reverseAmount if present
    let specialType = null

    const numLen = numbers.length

    if (numLen === 1) {
        // 1 digit: ลอยบน/ล่าง, หน้าบน/ล่าง, กลางบน, หลังบน/ล่าง
        if (typeStr.includes('ลอยล่าง') || typeStr.includes('วิ่งล่าง') || mode === 'float_bottom' || mode === 'bottom') {
            betType = 'run_bottom'
        } else if (typeStr.includes('ลอยบน') || typeStr.includes('วิ่งบน') || mode === 'float_top') {
            betType = 'run_top'
        } else if (typeStr.includes('หน้าบน')) {
            betType = 'front_top_1'
        } else if (typeStr.includes('หน้าล่าง')) {
            betType = 'front_bottom_1'
        } else if (typeStr.includes('กลางบน')) {
            betType = 'middle_top_1'
        } else if (typeStr.includes('หลังบน')) {
            betType = 'back_top_1'
        } else if (typeStr.includes('หลังล่าง')) {
            betType = 'back_bottom_1'
        } else {
            betType = isTop ? 'run_top' : 'run_bottom'
        }
    } else if (numLen === 2) {
        // 2 digits: บน/ล่าง, ลอย, หน้า, ถ่าง, กลับ
        if (isAllSameDigits(numbers)) {
            const isBottom = typeStr.includes('ล่าง') || mode === 'bottom' || mode === 'float_bottom'
            if (typeStr.includes('หน้า')) {
                betType = '2_front'
            } else if (typeStr.includes('ถ่าง')) {
                betType = '2_tang'
            } else {
                betType = isBottom ? '2_bottom' : '2_top'
            }
            if (amount2 !== null) {
                amount = amount + amount2
                amount2 = null
                reverseAmount = null
            }
            specialType = null
        } else {
            // If amount2 is present, it is always a reverse bet (กลับ)
            const isReversed = amount2 !== null || typeStr.includes('กลับ')
            if (typeStr.includes('ล่าง') || mode === 'bottom' || mode === 'float_bottom') {
                betType = '2_bottom'
                if (isReversed) specialType = 'reverse'
            } else if (typeStr.includes('หน้า')) {
                betType = '2_front'
                if (isReversed) specialType = 'reverse'
            } else if (typeStr.includes('ถ่าง')) {
                betType = '2_tang'
                if (isReversed) specialType = 'reverse'
            } else if (typeStr.includes('ลอย') || typeStr.includes('วิ่ง') || mode === 'float_top') {
                betType = '2_run'
            } else {
                betType = '2_top'
                if (isReversed) specialType = 'reverse'
            }
        }
    } else if (numLen === 3) {
        // 3 digits: บน/ตรง, โต๊ด, ล่าง, เต็งโต๊ด, กลับ, คูณชุด
        if (isAllSameDigits(numbers)) {
            if (typeStr.includes('ล่าง') || typeStr.includes('3ตัวล่าง') || mode === 'bottom') {
                betType = '3_bottom'
            } else {
                betType = '3_top'
            }
            if (amount2 !== null) {
                amount = amount + amount2
                amount2 = null
                reverseAmount = null
            }
            specialType = null
        } else {
            const permCount = getPermutationCount(numbers)
            if (typeStr.includes('คูณชุด')) {
                betType = '3_top'
                specialType = permCount === 3 ? 'set3' : (permCount === 6 ? 'set6' : 'set' + permCount)
            } else if (typeStr.includes('เต็งโต๊ด') || (amount2 !== null && typeStr === '' && mode !== 'reverse')) {
                betType = '3_top'
                specialType = 'tengTod'
            } else if (typeStr.includes('โต๊ด') || typeStr.includes('3ตัวโต๊ด') || mode === 'float_top' || mode === 'float_bottom') {
                betType = '3_tod'
            } else if (typeStr.includes('กลับ') || mode === 'reverse') {
                betType = '3_top'
                specialType = 'reverse'
            } else if (typeStr.includes('ล่าง') || typeStr.includes('3ตัวล่าง') || mode === 'bottom') {
                betType = '3_bottom'
            } else {
                betType = '3_top'
            }
        }
    } else if (numLen === 4) {
        // 4 digits: Malay 4D (A1/B1/C1/ล/ญ/ชล/ชญ/ชุดA1) OR Lao/Thai (4ตัวชุด, ลอยแพ, คูณชุด)
        const lowerType = typeStr.toLowerCase().trim()
        if (lowerType === 'ชญ' || lowerType.includes('ชุดใหญ่')) {
            if (isFourOfAKind(numbers)) {
                return { error: 'เลขโฟร์ (ซ้ำ 4 ตัว) ไม่สามารถแทงแบบชุดได้ กรุณาแทงแบบ ใหญ่ (ญ) ตรงๆ ค่ะ' }
            }
            betType = '4_big'
            specialType = 'malayPerm'
        } else if (lowerType === 'ชล' || lowerType.includes('ชุดเล็ก')) {
            if (isFourOfAKind(numbers)) {
                return { error: 'เลขโฟร์ (ซ้ำ 4 ตัว) ไม่สามารถแทงแบบชุดได้ กรุณาแทงแบบ เล็ก (ล) ตรงๆ ค่ะ' }
            }
            betType = '4_small'
            specialType = 'malayPerm'
        } else if (lowerType === 'ชุดa1' || lowerType === 'ชุด a1') {
            if (isFourOfAKind(numbers)) {
                return { error: 'เลขโฟร์ (ซ้ำ 4 ตัว) ไม่สามารถแทงแบบชุดได้ กรุณาแทงแบบ A1 ตรงๆ ค่ะ' }
            }
            betType = '4_a1'
            specialType = 'malayPerm'
        } else if (lowerType === 'ชุดb1' || lowerType === 'ชุด b1') {
            if (isFourOfAKind(numbers)) {
                return { error: 'เลขโฟร์ (ซ้ำ 4 ตัว) ไม่สามารถแทงแบบชุดได้ กรุณาแทงแบบ B1 ตรงๆ ค่ะ' }
            }
            betType = '4_b1'
            specialType = 'malayPerm'
        } else if (lowerType === 'ชุดc1' || lowerType === 'ชุด c1') {
            if (isFourOfAKind(numbers)) {
                return { error: 'เลขโฟร์ (ซ้ำ 4 ตัว) ไม่สามารถแทงแบบชุดได้ กรุณาแทงแบบ C1 ตรงๆ ค่ะ' }
            }
            betType = '4_c1'
            specialType = 'malayPerm'
        } else if (lowerType === 'a1') {
            betType = '4_a1'
        } else if (lowerType === 'b1') {
            betType = '4_b1'
        } else if (lowerType === 'c1') {
            betType = '4_c1'
        } else if (lowerType === 'ญ' || lowerType === 'ใหญ่' || lowerType === 'big') {
            betType = '4_big'
        } else if (lowerType === 'ล' || lowerType === 'เล็ก' || lowerType === 'small') {
            betType = '4_small'
        } else if (typeStr.includes('คูณชุด')) {
            betType = '3_top'
            specialType = '3xPerm'
        } else if (typeStr.includes('4ตัวชุด') || typeStr.includes('ชุด')) {
            betType = '4_set'
        } else {
            betType = '4_float'
        }
    } else if (numLen === 5) {
        // 5 digits: ลอยแพ, คูณชุด
        if (typeStr.includes('คูณชุด')) {
            betType = '3_top'
            specialType = '3xPerm'
        } else {
            betType = '5_float'
        }
    }

    if (!betType) {
        return { error: `ไม่สามารถระบุประเภทเลข ${numLen} หลักได้` }
    }

    return { numbers, amount, betType, specialType, reverseAmount }
}

// Helper: Get all 3-digit combinations from 4 or 5 digit number
const get3DigitCombinations = (numbers) => {
    const digits = numbers.split('')
    const combinations = new Set()

    for (let i = 0; i < digits.length; i++) {
        for (let j = 0; j < digits.length; j++) {
            if (j === i) continue
            for (let k = 0; k < digits.length; k++) {
                if (k === i || k === j) continue
                combinations.add(digits[i] + digits[j] + digits[k])
            }
        }
    }

    return Array.from(combinations)
}

// Classify bet type as 'top' or 'bottom' for color-coding
const getBetPosition = (betType) => {
    if (!betType) return ''
    const BOTTOM_TYPES = ['2_bottom', '2_bottom_rev', 'run_bottom', 'front_bottom_1', 'back_bottom_1', '3_bottom']
    if (BOTTOM_TYPES.includes(betType)) return 'bottom'
    const TOP_TYPES = ['2_top', '2_top_rev', '2_run', '2_run_rev', '2_have', '2_teng', '3_top', '3_tod', 'run_top', 'front_top_1', 'middle_top_1', 'back_top_1', '2_front', '2_front_rev', '2_tang', '2_spread', '2_spread_rev', '4_set', '4_top', '4_float', '5_float', '3_straight', '3_tod_single']
    if (TOP_TYPES.includes(betType)) return 'top'
    return ''
}

// Generate entries from parsed line with display info for grouped view
// options: { setPrice, lotteryType } for 4ตัวชุด handling
const generateEntries = (parsed, entryId, rawLine, options = {}) => {
    if (!parsed || parsed.error) return []

    const { numbers, amount, betType, specialType, reverseAmount } = parsed

    // Validate betType - ต้องไม่เป็น null หรือ undefined
    if (!betType) {
        console.error('generateEntries: betType is null or undefined', { parsed, rawLine })
        return []
    }

    const { setPrice = 120, lotteryType = 'thai' } = options
    const entries = []

    // Calculate total amount and count for display
    let totalAmount = amount
    let entryCount = 1

    // Build display text from raw line (the original input)
    const displayText = rawLine || `${numbers}=${amount}`

    // Special handling for 4ตัวชุด (Lao/Hanoi only)
    const isLaoOrHanoi = ['lao', 'hanoi'].includes(lotteryType)
    if (betType === '4_set' && isLaoOrHanoi) {
        // amount = จำนวนชุด, setPrice = ราคาต่อชุด
        const setCount = amount || 1
        const calculatedAmount = setCount * setPrice
        entries.push({
            numbers,
            amount: calculatedAmount,
            betType,
            entryId,
            displayText: `${numbers}=${setCount} 4ตัวชุด(${setCount})`,
            displayAmount: calculatedAmount,
            setCount  // เก็บจำนวนชุดไว้ด้วย
        })
        return entries
    }

    if (specialType === 'malayPerm') {
        // Malaysia 4D permutation set (ชญ / ชล / ชุด A1/B1/C1) -> expand to all unique 4D gates
        const perms = generateUnique4DPermutations(numbers)
        entryCount = perms.length
        totalAmount = amount * perms.length

        perms.forEach(p => {
            entries.push({ numbers: p, amount, betType, entryId, displayText, displayAmount: totalAmount })
        })
    } else if (specialType === '3xPerm') {
        // 4 or 5 digit number -> generate all 3-digit combinations
        const combos = get3DigitCombinations(numbers)
        entryCount = combos.length
        totalAmount = amount * combos.length

        combos.forEach(combo => {
            entries.push({ numbers: combo, amount, betType: '3_top', entryId, displayText, displayAmount: totalAmount })
        })
    } else if (specialType === 'reverse') {
        // 2 or 3 digits reverse
        const perms = getPermutations(numbers)
        entryCount = perms.length
        totalAmount = amount + (reverseAmount || amount) * (perms.length - 1)

        entries.push({ numbers, amount, betType, entryId, displayText, displayAmount: totalAmount })
        perms.filter(p => p !== numbers).forEach(p => {
            entries.push({ numbers: p, amount: reverseAmount || amount, betType, entryId, displayText, displayAmount: totalAmount })
        })
    } else if (specialType === 'set3' || specialType === 'set6') {
        const perms = getPermutations(numbers)
        entryCount = perms.length
        totalAmount = amount * perms.length

        perms.forEach((p, i) => {
            entries.push({ numbers: p, amount, betType, entryId, displayText, displayAmount: totalAmount })
        })
    } else if (specialType === 'tengTod') {
        // เต็งโต๊ด: ถ้าไม่มี reverseAmount ใช้จำนวนเงินเดียวกันสำหรับทั้ง 3ตัวบน/ตรง และ โต๊ด
        // ถ้ามี reverseAmount ใช้ amount สำหรับ 3ตัวบน/ตรง และ reverseAmount สำหรับ โต๊ด
        const straightAmt = amount
        const todAmt = reverseAmount || amount  // ถ้าไม่ระบุ reverseAmount ใช้ amount เดียวกัน
        entryCount = 2  // เสมอ 2 รายการ
        totalAmount = straightAmt + todAmt

        // 3ตัวบน/ตรง - เลขตามที่ป้อน
        entries.push({ numbers, amount: straightAmt, betType: '3_top', entryId, displayText, displayAmount: totalAmount })
        // โต๊ด - เลขเรียงลำดับ
        const sortedNumbers = numbers.split('').sort().join('')
        entries.push({ numbers: sortedNumbers, amount: todAmt, betType: '3_tod', entryId, displayText, displayAmount: totalAmount })
    } else if (betType === '4_float' || betType === '5_float') {
        // ลอยแพ 4-5 ตัว: เก็บเป็น 1 รายการ (เลขเรียงจากน้อยไปมากสำหรับ storage แต่แสดงผลตามที่ซื้อ)
        const sortedNumbers = numbers.split('').sort().join('')
        entries.push({
            numbers: sortedNumbers,  // เก็บเลขเรียงลำดับ
            amount,
            betType,
            entryId,
            displayText,
            displayAmount: amount,
            display_numbers: numbers  // แสดงผลตามที่ซื้อ
        })
    } else {
        entries.push({ numbers, amount, betType, entryId, displayText, displayAmount: amount })
    }

    return entries
}

// Get bet type label
const getBetTypeLabel = (betType) => {
    const labels = {
        'run_top': 'วิ่งบน',
        'run_bottom': 'วิ่งล่าง',
        'front_top_1': 'หน้าบน',
        'front_bottom_1': 'หน้าล่าง',
        'middle_top_1': 'กลางบน',
        'back_top_1': 'หลังบน',
        'back_bottom_1': 'หลังล่าง',
        '2_top': '2 ตัวบน',
        '2_bottom': '2 ตัวล่าง',
        '2_teng': '2 ตัวมี',
        '2_front': '2 ตัวหน้า',
        '2_tang': '2 ตัวถ่าง',
        '3_top': '3 ตัวบน',
        '3_tod': '3 ตัวโต๊ด',
        '3_bottom': '3 ตัวล่าง',
        '4_set': '4 ตัวชุด',
        '4_float': '4 ตัวลอย',
        '5_float': '5 ตัวลอย'
    }
    return labels[betType] || betType
}

export default function WriteSubmissionModal({
    isOpen,
    onClose,
    onSubmit,
    roundInfo,
    currencySymbol = '฿',
    editingData = null,
    onEditSubmit = null,
    lotteryType = 'thai',
    setPrice = 120,  // ราคาต่อชุดสำหรับ 4ตัวชุด
    priceLocked = false,  // ล็อคราคา
    // Dealer mode props
    allMembers = [],
    selectedMember = null,
    onMemberChange = null,
    isDealerMode = false,
    // Advance transfer mode props (reuses WriteSubmissionModal UI for pre-layoff)
    isAdvanceTransferMode = false,
    modalTitle = null,
    selectorLabel = 'สมาชิก:',
    selectorPlaceholder = 'เลือกสมาชิก',
    selectorSearchPlaceholder = 'พิมพ์ค้นหาชื่อ / เบอร์โทร...',
    selectorEmptyText = 'ไม่พบรายชื่อสมาชิก',
    selectorStatusNote = null,
    // Bonus settings: { bonusEnabled, betTypeBonus: { '3_top': 10, '2_top': 5, ... } }
    bonusSettings = null
}) {
    const { profile } = useAuth()
    const [lines, setLines] = useState([])
    const [currentInput, setCurrentInput] = useState('')
    const [editingIndex, setEditingIndex] = useState(null)
    const [billNote, setBillNote] = useState('')
    const [isPaid, setIsPaid] = useState(false)
    const [bonusActive, setBonusActive] = useState(bonusSettings?.bonusEnabled || false)
    const [error, setError] = useState('')
    const [isClosedRoundError, setIsClosedRoundError] = useState(false)
    const [success, setSuccess] = useState(false)
    const [submitting, setSubmitting] = useState(false)
    const [limitInfo, setLimitInfo] = useState('') // Info message for limited payout
    const [topBottomToggle, setTopBottomToggle] = useState('top') // 'top' = บน, 'bottom' = ล่าง
    const [isLocked, setIsLocked] = useState(false) // ล็อคราคา/รูปแบบ
    const [lockedAmount, setLockedAmount] = useState('') // จำนวนเงินที่ล็อคไว้
    const [showCloseConfirm, setShowCloseConfirm] = useState(false)
    const [showPasteModal, setShowPasteModal] = useState(false)
    const [pasteText, setPasteText] = useState('')
    const [isManualPasteInput, setIsManualPasteInput] = useState(false)
    const pasteTextareaRef = useRef(null)

    // Calculate number of lines entered in paste modal (counting non-empty lines)
    const pasteLineCount = useMemo(() => {
        if (!pasteText || !pasteText.trim()) return 0
        return pasteText
            .split(/\r\n|\r|\n/)
            .filter(line => line.trim().length > 0)
            .length
    }, [pasteText])

    // Auto-focus textarea when paste modal opens
    useEffect(() => {
        if (showPasteModal) {
            const timer = setTimeout(() => {
                pasteTextareaRef.current?.focus()
            }, 60)
            return () => clearTimeout(timer)
        }
    }, [showPasteModal])
    // Member combobox state for Dealer mode
    const [isMemberDropdownOpen, setIsMemberDropdownOpen] = useState(false)
    const [memberSearchQuery, setMemberSearchQuery] = useState('')
    const [highlightedMemberIndex, setHighlightedMemberIndex] = useState(0)
    const memberComboboxRef = useRef(null)
    const memberSearchInputRef = useRef(null)
    const memberDropdownListRef = useRef(null)

    // Filter members by query
    const filteredMembers = useMemo(() => {
        if (!allMembers || allMembers.length === 0) return []
        if (!memberSearchQuery.trim()) return allMembers
        const q = memberSearchQuery.toLowerCase().trim()
        return allMembers.filter(m => {
            const name = (m.full_name || '').toLowerCase()
            const email = (m.email || '').toLowerCase()
            const phone = (m.phone || '').toLowerCase()
            const id = (m.id || '').toLowerCase()
            return name.includes(q) || email.includes(q) || phone.includes(q) || id.includes(q)
        })
    }, [allMembers, memberSearchQuery])

    // Close member dropdown on click outside
    useEffect(() => {
        if (!isMemberDropdownOpen) return
        const handleClickOutside = (e) => {
            if (memberComboboxRef.current && !memberComboboxRef.current.contains(e.target)) {
                setIsMemberDropdownOpen(false)
                setMemberSearchQuery('')
            }
        }
        document.addEventListener('mousedown', handleClickOutside)
        return () => document.removeEventListener('mousedown', handleClickOutside)
    }, [isMemberDropdownOpen])

    // Auto-scroll highlighted member into view
    useEffect(() => {
        if (isMemberDropdownOpen && memberDropdownListRef.current) {
            const list = memberDropdownListRef.current
            const activeItem = list.children[highlightedMemberIndex]
            if (activeItem) {
                activeItem.scrollIntoView({ block: 'nearest' })
            }
        }
    }, [highlightedMemberIndex, isMemberDropdownOpen])

    const handleSelectMember = useCallback((member) => {
        if (!member) return
        if (onMemberChange) {
            onMemberChange(member)
        }
        playSound('click')
        setIsMemberDropdownOpen(false)
        setMemberSearchQuery('')
        memberSearchInputRef.current?.blur()
    }, [onMemberChange])

    const handleMemberInputKeyDown = useCallback((e) => {
        // Isolate all key events from reaching global keypad handlers
        e.stopPropagation()

        if (e.key === 'ArrowDown') {
            e.preventDefault()
            if (filteredMembers.length > 0) {
                setHighlightedMemberIndex(prev => (prev + 1) % filteredMembers.length)
            }
        } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            if (filteredMembers.length > 0) {
                setHighlightedMemberIndex(prev => (prev - 1 + filteredMembers.length) % filteredMembers.length)
            }
        } else if (e.key === 'Enter') {
            e.preventDefault()
            if (filteredMembers.length > 0 && filteredMembers[highlightedMemberIndex]) {
                handleSelectMember(filteredMembers[highlightedMemberIndex])
            }
        } else if (e.key === 'Tab') {
            if (filteredMembers.length > 0 && filteredMembers[highlightedMemberIndex]) {
                handleSelectMember(filteredMembers[highlightedMemberIndex])
            } else {
                setIsMemberDropdownOpen(false)
            }
        } else if (e.key === 'Escape' || e.key === 'F4') {
            e.preventDefault()
            setIsMemberDropdownOpen(false)
            setMemberSearchQuery('')
            memberSearchInputRef.current?.blur()
        }
    }, [filteredMembers, highlightedMemberIndex, handleSelectMember])

    const [focusedTypeIndex, setFocusedTypeIndex] = useState(-1) // -1 = not focused on type buttons
    const [soundEnabled, setSoundEnabled] = useState(() => {
        // Load sound preference from localStorage
        try {
            const saved = localStorage.getItem('lao_lotto_sound_enabled')
            const enabled = saved !== 'false' // default to true
            soundEnabledGlobal = enabled
            return enabled
        } catch {
            return true
        }
    })
    const [fontSize, setFontSize] = useState(() => {
        try {
            const saved = localStorage.getItem('lao_lotto_modal_font_size')
            if (saved && ['sm', 'md', 'lg'].includes(saved)) {
                return saved
            }
            return 'sm'
        } catch {
            return 'sm'
        }
    })

    const handleFontSizeChange = (size) => {
        setFontSize(size)
        try {
            localStorage.setItem('lao_lotto_modal_font_size', size)
        } catch {
            // Ignore localStorage errors
        }
    }
    const [defaultTypes, setDefaultTypes] = useState(() => {
        // Load default types from localStorage
        try {
            const saved = localStorage.getItem('lao_lotto_default_types')
            return saved ? JSON.parse(saved) : {}
        } catch {
            return {}
        }
    })
    const linesContainerRef = useRef(null)
    const noteInputRef = useRef(null)
    const modalRef = useRef(null)
    const typeButtonsRef = useRef([])
    const longPressTimerRef = useRef(null)
    const clearLongPressRef = useRef(null)
    const [showClearAllConfirm, setShowClearAllConfirm] = useState(false)
    const { dragState, handleDragStart, handleDragOver, handleDrop, handleDragEnd, handleTouchStart, handleTouchMove, handleTouchEnd, setRowRef, shouldAllowClick } = useDragReorder(lines, setLines)
    const isEditMode = !!editingData

    // Use custom hook for mobile back button to close modal or sub-modals
    const isSubModalOpen = showCloseConfirm || showPasteModal || showClearAllConfirm
    useModalBackButton(isOpen && !isSubModalOpen, () => handleClose())
    useModalBackButton(showCloseConfirm, () => setShowCloseConfirm(false))
    useModalBackButton(showPasteModal, () => {
        setShowPasteModal(false)
        setPasteText('')
        setIsManualPasteInput(false)
    })
    useModalBackButton(showClearAllConfirm, () => setShowClearAllConfirm(false))

    // Sync bonusActive when bonusSettings changes (e.g., member switch in dealer mode)
    useEffect(() => {
        setBonusActive(bonusSettings?.bonusEnabled || false)
    }, [bonusSettings?.bonusEnabled])

    // Save default types to localStorage when changed
    useEffect(() => {
        try {
            localStorage.setItem('lao_lotto_default_types', JSON.stringify(defaultTypes))
        } catch {
            // Ignore localStorage errors
        }
    }, [defaultTypes])

    // Sync soundEnabled with global variable and save to localStorage
    useEffect(() => {
        soundEnabledGlobal = soundEnabled
        try {
            localStorage.setItem('lao_lotto_sound_enabled', soundEnabled ? 'true' : 'false')
        } catch {
            // Ignore localStorage errors
        }
    }, [soundEnabled])

    // Number limits in-memory cache
    const cachedLimitsRef = useRef(null)

    // Load number limits once when modal opens or roundInfo changes
    useEffect(() => {
        if (!isOpen || !roundInfo?.id || isAdvanceTransferMode) {
            cachedLimitsRef.current = null
            return
        }

        let isMounted = true
        const loadLimits = async () => {
            try {
                const limits = await fetchNumberLimits(roundInfo.id)
                if (isMounted) {
                    cachedLimitsRef.current = limits || []
                }
            } catch (err) {
                console.error('[WriteModal] Error loading number limits:', err)
            }
        }

        loadLimits()

        // Background refresh every 45 seconds while modal is open
        const interval = setInterval(loadLimits, 45000)
        return () => {
            isMounted = false
            clearInterval(interval)
        }
    }, [isOpen, roundInfo?.id])

    // Check a parsed line against number limits
    // Uses in-memory cached limits to avoid redundant DB queries on every keystroke
    // Returns: { allowed: boolean, blocked: string[], limitedInfo: string[] }
    const checkLineAgainstLimits = useCallback(async (lineStr, explicitLimits = null) => {
        if (!roundInfo?.id || isAdvanceTransferMode) return { allowed: true, blocked: [], limitedInfo: [] }

        const parsed = parseLine(lineStr)
        if (!parsed || parsed.error) return { allowed: true, blocked: [], limitedInfo: [] }

        const entries = generateEntries(parsed, null, lineStr, { setPrice, lotteryType })
        if (entries.length === 0) return { allowed: true, blocked: [], limitedInfo: [] }

        try {
            // Use explicitLimits if passed, or in-memory cachedLimitsRef if loaded, or fetch once as fallback
            let limits = explicitLimits ?? cachedLimitsRef.current
            if (limits === null) {
                limits = await fetchNumberLimits(roundInfo.id)
                cachedLimitsRef.current = limits || []
            }

            if (!limits || limits.length === 0) return { allowed: true, blocked: [], limitedInfo: [] }

            const blocked = []
            const limitedInfo = []

            for (const entry of entries) {
                const limit = findMatchingLimit(limits, entry.betType, entry.numbers)
                if (!limit) continue

                const limitType = limit.limit_type || 'blocked'
                const payoutPercent = getEffectivePayoutPercent(limit)

                if (limitType === 'blocked') {
                    const betLabel = getBetTypeLabel(entry.betType) || entry.betType
                    blocked.push(`${entry.numbers} (${betLabel})`)
                } else if (payoutPercent < 100) {
                    const betLabel = getBetTypeLabel(entry.betType) || entry.betType
                    limitedInfo.push(`${entry.numbers} ${betLabel} จ่าย ${payoutPercent}%`)
                }
            }

            return { allowed: blocked.length === 0, blocked, limitedInfo }
        } catch (err) {
            console.error('[WriteModal] Error checking number limits:', err)
            return { allowed: true, blocked: [], limitedInfo: [] }
        }
    }, [roundInfo?.id, setPrice, lotteryType])

    // Add line with limit check (async - fetches fresh limits) - returns true if line was added
    const addLineWithLimitCheck = useCallback(async (lineStr, isEditing = false, editIndex = null) => {
        const { allowed, blocked, limitedInfo } = await checkLineAgainstLimits(lineStr)

        if (!allowed) {
            playSound('error')
            setError(`🔴 เลขปิดรับ: ${blocked.join(', ')}`)
            setLimitInfo('')
            return false
        }

        // Line is allowed - add it
        if (isEditing && editIndex !== null) {
            setLines(prev => {
                const newLines = [...prev]
                newLines[editIndex] = lineStr
                return newLines
            })
        } else {
            setLines(prev => [...prev, lineStr])
        }

        // Show payout info if there are limited entries
        if (limitedInfo.length > 0) {
            setLimitInfo(`⚠️ เลขอั้น: ${limitedInfo.join(', ')}`)
        } else {
            setLimitInfo('')
        }

        return true
    }, [checkLineAgainstLimits])

    // Draft auto-save key based on round
    const draftKey = roundInfo?.id ? `lao_lotto_draft_${roundInfo.id}` : null

    // Load draft from localStorage when modal opens
    useEffect(() => {
        if (isOpen && draftKey && !isEditMode && lines.length === 0) {
            try {
                const savedDraft = localStorage.getItem(draftKey)
                if (savedDraft) {
                    const draft = JSON.parse(savedDraft)
                    if (draft.lines && draft.lines.length > 0) {
                        setLines(draft.lines)
                        setBillNote(draft.billNote || '')
                        setCurrentInput(draft.currentInput || '')
                    }
                }
            } catch {
                // Ignore localStorage errors
            }
        }
    }, [isOpen, draftKey, isEditMode])

    // Save draft to localStorage when lines change
    useEffect(() => {
        if (draftKey && !isEditMode && isOpen) {
            try {
                if (lines.length > 0 || currentInput.trim() || billNote.trim()) {
                    localStorage.setItem(draftKey, JSON.stringify({
                        lines,
                        billNote,
                        currentInput,
                        savedAt: Date.now()
                    }))
                } else {
                    // Clear draft if empty
                    localStorage.removeItem(draftKey)
                }
            } catch {
                // Ignore localStorage errors
            }
        }
    }, [lines, billNote, currentInput, draftKey, isEditMode, isOpen])

    // Clear draft after successful submit
    const clearDraft = useCallback(() => {
        if (draftKey) {
            try {
                localStorage.removeItem(draftKey)
            } catch {
                // Ignore
            }
        }
    }, [draftKey])

    // Warn before page refresh/close if there's unsaved draft
    useEffect(() => {
        const handleBeforeUnload = (e) => {
            if (isOpen && (lines.length > 0 || currentInput.trim())) {
                e.preventDefault()
                e.returnValue = 'คุณมีข้อมูลที่ยังไม่ได้บันทึก ต้องการออกจากหน้านี้หรือไม่?'
                return e.returnValue
            }
        }

        window.addEventListener('beforeunload', handleBeforeUnload)
        return () => window.removeEventListener('beforeunload', handleBeforeUnload)
    }, [isOpen, lines, currentInput])

    // Toggle sound on/off
    const toggleSound = useCallback(() => {
        setSoundEnabled(prev => !prev)
    }, [])

    // Get current digit count from input
    const getCurrentDigitCount = useCallback(() => {
        const input = currentInput.trim()
        const eqIndex = input.indexOf('=')

        // If has =, get digit count from before =
        if (eqIndex !== -1) {
            const numbers = input.substring(0, eqIndex)
            if (/^\d+$/.test(numbers)) {
                return numbers.length
            }
            return 0
        }

        // If locked and input is only numbers, use input length as digit count
        if (isLocked && lockedAmount && /^\d+$/.test(input) && input.length >= 1 && input.length <= 5) {
            return input.length
        }

        return 0
    }, [currentInput, isLocked, lockedAmount])

    // Get default button index for current digit count (scoped separately per top/bottom toggle)
    const getDefaultButtonIndex = useCallback((typeButtons) => {
        const digitCount = getCurrentDigitCount()
        return resolveDefaultButtonIndex({
            typeButtons,
            digitCount,
            topBottomToggle,
            defaultTypes
        })
    }, [defaultTypes, topBottomToggle, getCurrentDigitCount])

    // Get default button index for a specific digit count (used when we can't rely on currentInput state)
    const getDefaultButtonIndexForButtons = useCallback((typeButtons, digitCount) => {
        return resolveDefaultButtonIndex({
            typeButtons,
            digitCount,
            topBottomToggle,
            defaultTypes
        })
    }, [defaultTypes, topBottomToggle])

    const persistDefaultType = useCallback((numbers, typeValue, buttonsCount) => {
        if (!shouldPersistDefaultType({ numbers, type: typeValue, availableButtonsCount: buttonsCount })) {
            return
        }
        const defaultKey = getDefaultTypeKey(topBottomToggle, numbers.length)
        setDefaultTypes(prev => (
            prev[defaultKey] === typeValue
                ? prev
                : { ...prev, [defaultKey]: typeValue }
        ))
    }, [topBottomToggle])

    // Get available type buttons for a specific input string (used when we can't rely on currentInput state)
    const getAvailableTypeButtonsForInput = (inputStr) => {
        let input = inputStr.trim()
        let eqIndex = input.indexOf('=')
        const isLaoOrHanoi = ['lao', 'hanoi'].includes(lotteryType)

        if (eqIndex === -1) {
            if (isLaoOrHanoi && /^\d{4}$/.test(input)) {
                return [{ label: '4ตัวชุด', value: '4ตัวชุด', autoSubmit: true }]
            }
            return []
        }

        const numbers = input.substring(0, eqIndex)
        const afterEq = input.substring(eqIndex + 1).trim()

        const hasAsterisk = afterEq.includes('*')
        const endsWithAsterisk = afterEq.endsWith('*')
        let amount1 = ''
        let amount2 = ''

        if (hasAsterisk) {
            const amountParts = afterEq.split('*')
            amount1 = amountParts[0].trim()
            amount2 = amountParts[1] ? amountParts[1].split(/\s+/)[0].trim() : ''
        } else {
            const parts = afterEq.split(/\s+/)
            amount1 = parts[0] || ''
        }

        if (!amount1 || !/^\d+$/.test(amount1)) return []
        // Allow empty amount2 when input ends with * (waiting for user to choose type)
        const hasValidSecondAmount = hasAsterisk && amount2 && /^\d+$/.test(amount2)

        const numLen = numbers.length
        if (!/^\d+$/.test(numbers)) return []

        const buttons = []
        const isTop = topBottomToggle === 'top'
        const permCount = numLen >= 2 ? getPermutationCount(numbers) : 1

        if (numLen === 1) {
            if (hasAsterisk) return []
            if (isTop) {
                buttons.push({ label: 'ลอยบน', value: 'ลอยบน', autoSubmit: true })
                buttons.push({ label: 'หน้าบน', value: 'หน้าบน', autoSubmit: true })
                buttons.push({ label: 'กลางบน', value: 'กลางบน', autoSubmit: true })
                buttons.push({ label: 'หลังบน', value: 'หลังบน', autoSubmit: true })
            } else {
                buttons.push({ label: 'ลอยล่าง', value: 'ลอยล่าง', autoSubmit: true })
                buttons.push({ label: 'หน้าล่าง', value: 'หน้าล่าง', autoSubmit: true })
                buttons.push({ label: 'หลังล่าง', value: 'หลังล่าง', autoSubmit: true })
            }
        } else if (numLen === 2) {
            if (isAllSameDigits(numbers)) {
                if (isTop) {
                    buttons.push({ label: 'บน', value: 'บน', autoSubmit: true })
                    buttons.push({ label: 'หน้าบน', value: 'หน้าบน', autoSubmit: true })
                    buttons.push({ label: 'ถ่างบน', value: 'ถ่างบน', autoSubmit: true })
                } else {
                    buttons.push({ label: 'ล่าง', value: 'ล่าง', autoSubmit: true })
                }
            } else if (endsWithAsterisk) {
                // Input ends with * (e.g., "12=20*") - show all possible types that need second amount
                if (isTop) {
                    buttons.push({ label: 'บนกลับ', value: 'บนกลับ', autoSubmit: true, appendAmount: amount1 })
                    buttons.push({ label: 'หน้ากลับ', value: 'หน้ากลับ', autoSubmit: true, appendAmount: amount1 })
                    buttons.push({ label: 'ถ่างกลับ', value: 'ถ่างกลับ', autoSubmit: true, appendAmount: amount1 })
                } else {
                    buttons.push({ label: 'ล่างกลับ', value: 'ล่างกลับ', autoSubmit: true, appendAmount: amount1 })
                }
            } else if (hasValidSecondAmount) {
                if (isTop) {
                    buttons.push({ label: 'บนกลับ', value: 'บนกลับ', autoSubmit: true })
                    buttons.push({ label: 'หน้ากลับ', value: 'หน้ากลับ', autoSubmit: true })
                    buttons.push({ label: 'ถ่างกลับ', value: 'ถ่างกลับ', autoSubmit: true })
                } else {
                    buttons.push({ label: 'ล่างกลับ', value: 'ล่างกลับ', autoSubmit: true })
                }
            } else {
                if (isTop) {
                    buttons.push({ label: 'บน', value: 'บน', autoSubmit: true, row: 1 })
                    buttons.push({ label: 'บนกลับ', value: 'บนกลับ', autoSubmit: true, row: 1 })
                    buttons.push({ label: 'ลอย', value: 'ลอย', autoSubmit: true, row: 1 })
                    buttons.push({ label: 'หน้าบน', value: 'หน้าบน', autoSubmit: true, row: 2 })
                    buttons.push({ label: 'หน้ากลับ', value: 'หน้ากลับ', autoSubmit: true, row: 2 })
                    buttons.push({ label: 'ถ่างบน', value: 'ถ่างบน', autoSubmit: true, row: 2 })
                    buttons.push({ label: 'ถ่างกลับ', value: 'ถ่างกลับ', autoSubmit: true, row: 2 })
                } else {
                    buttons.push({ label: 'ล่าง', value: 'ล่าง', autoSubmit: true })
                    buttons.push({ label: 'ล่างกลับ', value: 'ล่างกลับ', autoSubmit: true })
                }
            }
        } else if (numLen === 3) {
            if (isAllSameDigits(numbers)) {
                if (isTop) {
                    if (isLaoOrHanoi) {
                        buttons.push({ label: 'ตรง', value: 'ตรง', autoSubmit: true })
                    } else {
                        buttons.push({ label: 'บน', value: 'บน', autoSubmit: true })
                    }
                } else {
                    if (!isLaoOrHanoi && !isMalayLottery(lotteryType)) {
                        buttons.push({ label: 'ล่าง', value: 'ล่าง', autoSubmit: true })
                    }
                }
            } else if (endsWithAsterisk) {
                // Input ends with * (e.g., "834=20*") - show เต็งโต๊ด, กลับ และ คูณชุด
                if (isTop) {
                    buttons.push({ label: 'เต็งโต๊ด', value: 'เต็งโต๊ด', autoSubmit: true, appendAmount: amount1 })
                    if (permCount > 1) {
                        buttons.push({ label: 'กลับ', value: 'กลับ', autoSubmit: true, appendAmount: amount1 })
                        buttons.push({ label: 'คูณชุด', value: 'คูณชุด', autoSubmit: true, appendAmount: permCount.toString() })
                    }
                }
            } else if (hasValidSecondAmount) {
                // Has complete second amount - check if it could be permutation count
                const amt2Num = parseInt(amount2, 10)
                if (isTop) {
                    buttons.push({ label: 'เต็งโต๊ด', value: 'เต็งโต๊ด', autoSubmit: true })
                    if (permCount > 1) {
                        buttons.push({ label: 'กลับ', value: 'กลับ', autoSubmit: true })
                        // Show คูณชุด only if amount2 equals permutation count
                        if (amt2Num === permCount) {
                            buttons.push({ label: 'คูณชุด', value: 'คูณชุด', autoSubmit: true, isExactPermMatch: true })
                        }
                    }
                }
            } else {
                if (isTop) {
                    if (isLaoOrHanoi) {
                        buttons.push({ label: 'ตรง', value: 'ตรง', autoSubmit: true })
                    } else {
                        buttons.push({ label: 'บน', value: 'บน', autoSubmit: true })
                    }
                    buttons.push({ label: 'เต็งโต๊ด', value: 'เต็งโต๊ด', autoSubmit: true })
                    buttons.push({ label: 'โต๊ด', value: 'โต๊ด', autoSubmit: true })
                    if (permCount > 1) {
                        buttons.push({ label: 'กลับ', value: 'กลับ', autoSubmit: true })
                        buttons.push({ label: 'คูณชุด', value: 'คูณชุด', autoSubmit: true })
                    }
                } else {
                    if (!isLaoOrHanoi && !isMalayLottery(lotteryType)) {
                        buttons.push({ label: 'ล่าง', value: 'ล่าง', autoSubmit: true })
                    }
                }
            }
        } else if (numLen === 4) {
            if (isMalayLottery(lotteryType)) {
                const isFourSame = isFourOfAKind(numbers)
                const gateCount = isFourSame ? 1 : generateUnique4DPermutations(numbers).length
                buttons.push({ label: 'ใหญ่ (ญ)', value: 'ใหญ่', autoSubmit: true })
                buttons.push({ label: 'เล็ก (ล)', value: 'เล็ก', autoSubmit: true })
                if (!isFourSame) {
                    buttons.push({ label: `ชญ (${gateCount})`, value: 'ชญ', autoSubmit: true })
                    buttons.push({ label: `ชล (${gateCount})`, value: 'ชล', autoSubmit: true })
                    buttons.push({ label: `ชุดA1 (${gateCount})`, value: 'ชุดA1', autoSubmit: true })
                    buttons.push({ label: `ชุดB1 (${gateCount})`, value: 'ชุดB1', autoSubmit: true })
                    buttons.push({ label: `ชุดC1 (${gateCount})`, value: 'ชุดC1', autoSubmit: true })
                }
                buttons.push({ label: 'A1', value: 'A1', autoSubmit: true })
                buttons.push({ label: 'B1', value: 'B1', autoSubmit: true })
                buttons.push({ label: 'C1', value: 'C1', autoSubmit: true })
            }
            // For 4-digit คูณชุด, use 3-digit perm count (not full permutation count)
            const perm3Count = get3DigitPermCount(numbers)
            if (endsWithAsterisk) {
                // Input ends with * (e.g., "1234=20*") - show คูณชุด
                if (perm3Count > 1) {
                    buttons.push({ label: 'คูณชุด', value: 'คูณชุด', autoSubmit: true, appendAmount: perm3Count.toString() })
                }
                buttons.push({ label: 'ลอยแพ', value: 'ลอยแพ', autoSubmit: true, appendAmount: amount1 })
            } else if (hasValidSecondAmount) {
                // Has complete second amount - check if it could be permutation count
                const amt2Num = parseInt(amount2, 10)
                if (perm3Count > 1 && (amt2Num === perm3Count || perm3Count > 1)) {
                    buttons.push({ label: 'คูณชุด', value: 'คูณชุด', autoSubmit: true, isExactPermMatch: amt2Num === perm3Count })
                }
                buttons.push({ label: 'ลอยแพ', value: 'ลอยแพ', autoSubmit: true })
            } else {
                buttons.push({ label: 'ลอยแพ', value: 'ลอยแพ', autoSubmit: true })
                if (perm3Count > 1) {
                    buttons.push({ label: 'คูณชุด', value: 'คูณชุด', autoSubmit: true })
                }
            }
        } else if (numLen === 5) {
            // For 5-digit คูณชุด, use 3-digit perm count (not full permutation count)
            const perm3Count = get3DigitPermCount(numbers)
            if (endsWithAsterisk) {
                // Input ends with * (e.g., "12345=20*") - show คูณชุด
                if (perm3Count > 1) {
                    buttons.push({ label: 'คูณชุด', value: 'คูณชุด', autoSubmit: true, appendAmount: perm3Count.toString() })
                }
                buttons.push({ label: 'ลอยแพ', value: 'ลอยแพ', autoSubmit: true, appendAmount: amount1 })
            } else if (hasValidSecondAmount) {
                // Has complete second amount - check if it could be permutation count
                const amt2Num = parseInt(amount2, 10)
                if (perm3Count > 1 && (amt2Num === perm3Count || perm3Count > 1)) {
                    buttons.push({ label: 'คูณชุด', value: 'คูณชุด', autoSubmit: true, isExactPermMatch: amt2Num === perm3Count })
                }
                buttons.push({ label: 'ลอยแพ', value: 'ลอยแพ', autoSubmit: true })
            } else {
                buttons.push({ label: 'ลอยแพ', value: 'ลอยแพ', autoSubmit: true })
                if (perm3Count > 1) {
                    buttons.push({ label: 'คูณชุด', value: 'คูณชุด', autoSubmit: true })
                }
            }
        }

        return buttons
    }

    // Handle long press to set default type
    const handleTypeButtonMouseDown = useCallback((btn, digitCount) => {
        longPressTimerRef.current = setTimeout(() => {
            // Set this button as default for current (top/bottom, digitCount)
            const defaultKey = getDefaultTypeKey(topBottomToggle, digitCount)
            setDefaultTypes(prev => ({
                ...prev,
                [defaultKey]: btn.value
            }))
            playSound('success')
            // Show feedback
            setError(`ตั้ง "${btn.label}" เป็นค่าเริ่มต้นสำหรับเลข ${digitCount} หลัก (${topBottomToggle === 'top' ? 'บน' : 'ล่าง'})`)
            setTimeout(() => setError(''), 2000)
        }, 800) // 800ms long press
    }, [topBottomToggle])

    const handleTypeButtonMouseUp = useCallback(() => {
        if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current)
            longPressTimerRef.current = null
        }
    }, [])

    const handleTypeButtonMouseLeave = useCallback(() => {
        if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current)
            longPressTimerRef.current = null
        }
    }, [])

    // Handle keyboard input for desktop
    useEffect(() => {
        if (!isOpen) return

        const handleKeyDown = (e) => {
            // If paste modal is open, let user use Escape to close it, and Ctrl+Enter to submit
            if (showPasteModal) {
                if (e.key === 'Escape') {
                    e.preventDefault()
                    setShowPasteModal(false)
                    setPasteText('')
                    setIsManualPasteInput(false)
                    return
                }
                const isEnter = e.key === 'Enter' || e.code === 'Enter' || e.code === 'NumpadEnter' || e.keyCode === 13
                if ((e.ctrlKey || e.metaKey) && isEnter) {
                    e.preventDefault()
                    e.stopPropagation()
                    if (pasteText.trim()) {
                        handlePasteNumbers()
                    }
                    return
                }
                return
            }

            // If close confirmation dialog is open, ignore
            if (showCloseConfirm) return

            // F4 - Open Searchable Member Combobox (Dealer mode only)
            if (e.key === 'F4') {
                if (isDealerMode && allMembers.length > 0 && onMemberChange) {
                    e.preventDefault()
                    e.stopPropagation()
                    setIsMemberDropdownOpen(true)
                    setMemberSearchQuery('')
                    const currentIndex = allMembers.findIndex(m => m.id === selectedMember?.id)
                    setHighlightedMemberIndex(currentIndex >= 0 ? currentIndex : 0)
                    setTimeout(() => {
                        if (memberSearchInputRef.current) {
                            memberSearchInputRef.current.focus()
                            memberSearchInputRef.current.select()
                        }
                    }, 50)
                    return
                }
            }

            // Ignore if active element is any input or textarea
            const activeEl = document.activeElement
            if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.isContentEditable)) {
                return
            }

            // F10 - Save/Submit (same as clicking บันทึก button)
            if (e.key === 'F10') {
                e.preventDefault()
                e.stopPropagation()
                if (lines.length > 0 && !submitting) {
                    handleSubmit()
                }
                return
            }

            // Ctrl+S - Save draft (must be first to prevent browser save dialog)
            if ((e.ctrlKey || e.metaKey) && e.key === 's') {
                e.preventDefault()
                e.stopPropagation()
                if (lines.length > 0 && !submitting) {
                    handleSubmit()
                }
                return
            }

            // Get current type buttons
            const currentTypeButtons = typeButtons
            const hasTypeButtons = currentTypeButtons.length > 0

            // Arrow keys for type button navigation (desktop only)
            // Type buttons are displayed in rows of 5 on desktop
            const BUTTONS_PER_ROW = 5

            // Arrow Left - go to previous button (wrap to last if at first)
            if (e.key === 'ArrowLeft' && hasTypeButtons) {
                e.preventDefault()
                let newIndex
                if (focusedTypeIndex === -1) {
                    // Not focused yet - go to last button
                    newIndex = currentTypeButtons.length - 1
                } else if (focusedTypeIndex === 0) {
                    // At first button - wrap to last
                    newIndex = currentTypeButtons.length - 1
                } else {
                    newIndex = focusedTypeIndex - 1
                }
                setFocusedTypeIndex(newIndex)
                typeButtonsRef.current[newIndex]?.focus()
                return
            }

            // Arrow Right - go to next button (wrap to first if at last)
            if (e.key === 'ArrowRight' && hasTypeButtons) {
                e.preventDefault()
                let newIndex
                if (focusedTypeIndex === -1) {
                    // Not focused yet - go to second button (assume first is default)
                    newIndex = currentTypeButtons.length > 1 ? 1 : 0
                } else if (focusedTypeIndex >= currentTypeButtons.length - 1) {
                    // At last button - wrap to first
                    newIndex = 0
                } else {
                    newIndex = focusedTypeIndex + 1
                }
                setFocusedTypeIndex(newIndex)
                typeButtonsRef.current[newIndex]?.focus()
                return
            }

            // Arrow Down - go to second row or next row
            if ((e.key === 'ArrowDown' || e.key === 'Tab') && hasTypeButtons) {
                e.preventDefault()
                let newIndex
                const row2Start = currentTypeButtons.findIndex(b => b.row === 2)
                if (focusedTypeIndex === -1) {
                    // Not focused yet
                    if (row2Start > 0) {
                        newIndex = row2Start
                    } else if (currentTypeButtons.length > BUTTONS_PER_ROW) {
                        newIndex = BUTTONS_PER_ROW
                    } else {
                        newIndex = 0
                    }
                } else if (row2Start > 0) {
                    // Row-aware navigation for explicit row-1 and row-2
                    if (focusedTypeIndex < row2Start) {
                        newIndex = Math.min(row2Start + focusedTypeIndex, currentTypeButtons.length - 1)
                    } else {
                        newIndex = Math.min(focusedTypeIndex - row2Start, row2Start - 1)
                    }
                } else {
                    // Already focused - move down a row in grid
                    const currentRow = Math.floor(focusedTypeIndex / BUTTONS_PER_ROW)
                    const currentCol = focusedTypeIndex % BUTTONS_PER_ROW
                    const totalRows = Math.ceil(currentTypeButtons.length / BUTTONS_PER_ROW)

                    if (currentRow < totalRows - 1) {
                        const targetIndex = (currentRow + 1) * BUTTONS_PER_ROW + currentCol
                        newIndex = Math.min(targetIndex, currentTypeButtons.length - 1)
                    } else {
                        newIndex = Math.min(currentCol, currentTypeButtons.length - 1)
                    }
                }
                setFocusedTypeIndex(newIndex)
                typeButtonsRef.current[newIndex]?.focus()
                return
            }

            // Arrow Up - move up a row or exit focus
            if (e.key === 'ArrowUp' && hasTypeButtons) {
                e.preventDefault()
                if (focusedTypeIndex === -1) {
                    return // Not focused, do nothing
                }
                const row2Start = currentTypeButtons.findIndex(b => b.row === 2)
                if (row2Start > 0) {
                    if (focusedTypeIndex >= row2Start) {
                        const newIndex = Math.min(focusedTypeIndex - row2Start, row2Start - 1)
                        setFocusedTypeIndex(newIndex)
                        typeButtonsRef.current[newIndex]?.focus()
                    } else {
                        setFocusedTypeIndex(-1)
                    }
                } else {
                    const currentRow = Math.floor(focusedTypeIndex / BUTTONS_PER_ROW)
                    const currentCol = focusedTypeIndex % BUTTONS_PER_ROW

                    if (currentRow > 0) {
                        const newIndex = (currentRow - 1) * BUTTONS_PER_ROW + currentCol
                        setFocusedTypeIndex(newIndex)
                        typeButtonsRef.current[newIndex]?.focus()
                    } else {
                        setFocusedTypeIndex(-1)
                    }
                }
                return
            }

            // Enter when focused on type button - click that button
            if (e.key === 'Enter' && focusedTypeIndex >= 0 && currentTypeButtons[focusedTypeIndex]) {
                e.preventDefault()
                const btn = currentTypeButtons[focusedTypeIndex]
                const eqIdx = currentInput.trim().indexOf('=')
                const nums = eqIdx !== -1 ? currentInput.trim().substring(0, eqIdx) : currentInput.trim()
                persistDefaultType(nums, btn.value, currentTypeButtons.length)
                handleTypeClick(btn.value, btn.autoSubmit)
                setFocusedTypeIndex(-1)
                return
            }

            // If focused on type buttons, ignore other keys except Escape
            if (focusedTypeIndex >= 0 && e.key !== 'Escape') {
                return
            }

            // Ctrl+1-9 - select type button by number AND set as default (desktop only) - MUST be before number keys check
            // Use e.code to handle both Digit1-9 and Numpad1-9
            const digitMatch = e.code.match(/^(Digit|Numpad)([1-9])$/)
            if ((e.ctrlKey || e.metaKey) && digitMatch) {
                e.preventDefault()
                const buttonIndex = parseInt(digitMatch[2]) - 1
                const currentTypeButtons = typeButtons
                if (buttonIndex < currentTypeButtons.length) {
                    const btn = currentTypeButtons[buttonIndex]
                    const eqIdx = currentInput.trim().indexOf('=')
                    const nums = eqIdx !== -1 ? currentInput.trim().substring(0, eqIdx) : currentInput.trim()
                    persistDefaultType(nums, btn.value, currentTypeButtons.length)

                    // Click the button
                    handleTypeClick(btn.value, btn.autoSubmit)
                }
                return
            }

            // Number keys 0-9 (without Ctrl)
            if (/^[0-9]$/.test(e.key)) {
                e.preventDefault()
                handleNumberClick(e.key)
            }
            // Backspace
            else if (e.key === 'Backspace') {
                e.preventDefault()
                handleBackspace()
            }
            // Enter / Ctrl+Enter key handling
            else if (e.key === 'Enter' || e.code === 'NumpadEnter') {
                e.preventDefault()
                const input = currentInput.trim()
                // Pattern: exactly 4 digits (for 4ตัวชุด in Lao/Hanoi)
                const fourDigitPattern = /^\d{4}$/
                const isLaoOrHanoi = ['lao', 'hanoi'].includes(lotteryType)

                if (e.ctrlKey || e.metaKey) {
                    if (isLaoOrHanoi && fourDigitPattern.test(input)) {
                        // Ctrl+Enter with exactly 4 digits in Lao/Hanoi - save as 4ตัวชุด
                        handleTypeClick('4ตัวชุด', true)
                    } else {
                        // Ctrl+Enter inserts * after the first amount (e.g. 123=20 -> 123=20*)
                        handleAsteriskClick()
                    }
                } else {
                    // Normal Enter behavior
                    handleEnter()
                }
            }
            // = key - มีได้ 1 อันเท่านั้น และต้องอยู่หลังเลขชุดแรก
            else if (e.key === '=') {
                e.preventDefault()
                const input = currentInput.trim()
                // ไม่อนุญาตถ้ามี = อยู่แล้ว
                if (input.includes('=')) {
                    playSound('error')
                    return
                }
                // ต้องมีตัวเลขก่อน =
                if (!/^\d+$/.test(input)) {
                    playSound('error')
                    return
                }
                playSound('click')
                if (isLocked && lockedAmount) {
                    setCurrentInput(prev => prev + '=' + lockedAmount)
                } else {
                    setCurrentInput(prev => prev + '=')
                }
            }
            // * key - มีได้ 1 อันเท่านั้น และต้องอยู่หลังเลขชุดที่ 2 (จำนวนเงินแรก)
            else if (e.key === '*') {
                e.preventDefault()
                handleAsteriskClick()
            }
            // Escape - clear current input, exit type button focus, or close modal if no lines
            else if (e.key === 'Escape') {
                e.preventDefault()
                setFocusedTypeIndex(-1)
                // ถ้าไม่มี lines และไม่มี currentInput ให้ปิด modal
                if (lines.length === 0 && !currentInput) {
                    onClose()
                } else {
                    handleClear()
                }
            }
            // Delete key - clear current input (same as C button)
            else if (e.key === 'Delete') {
                e.preventDefault()
                handleClear()
            }
            // Spacebar - toggle lock/unlock amount (desktop only)
            else if (e.key === ' ' || e.code === 'Space') {
                e.preventDefault()
                playSound('click')
                handleLockToggle()
            }
            // Minus key (-) - toggle บน/ล่าง (only on desktop with real keyboard)
            else if (e.key === '-' || e.key === 'Subtract') {
                e.preventDefault()
                playSound('click')
                setTopBottomToggle(prev => prev === 'top' ? 'bottom' : 'top')
            }
            // Plus key (+) - Open paste numbers modal (from main keyboard or numpad)
            else if (e.key === '+' || e.code === 'NumpadAdd') {
                e.preventDefault()
                setShowPasteModal(true)
                setPasteText('')
                setIsManualPasteInput(false)
            }
        }

        window.addEventListener('keydown', handleKeyDown)
        return () => window.removeEventListener('keydown', handleKeyDown)
    }, [isOpen, showPasteModal, showCloseConfirm, currentInput, isLocked, lockedAmount, focusedTypeIndex, topBottomToggle, defaultTypes, persistDefaultType, isDealerMode, allMembers, onMemberChange, selectedMember, isMemberDropdownOpen, pasteText])

    // Prevent body scroll when modal is open
    useEffect(() => {
        if (isOpen) {
            // Save current scroll position and prevent scrolling
            const scrollY = window.scrollY
            document.body.style.position = 'fixed'
            document.body.style.top = `-${scrollY}px`
            document.body.style.left = '0'
            document.body.style.right = '0'
            document.body.style.overflow = 'hidden'

            return () => {
                // Restore scroll position when modal closes
                document.body.style.position = ''
                document.body.style.top = ''
                document.body.style.left = ''
                document.body.style.right = ''
                document.body.style.overflow = ''
                window.scrollTo(0, scrollY)
            }
        }
    }, [isOpen])

    // Reset state when modal opens or load editing data
    useEffect(() => {
        if (isOpen) {
            if (editingData) {
                // Load existing data for editing
                setLines(editingData.originalLines || [])
                setBillNote(editingData.billNote || '')
                setIsPaid(editingData.isPaid || false)
            } else {
                // New submission
                setLines([])
                setBillNote('')
                setIsPaid(false)
            }
            setCurrentInput('')
            setEditingIndex(null)
            setError('')
            setSuccess(false)
            setFocusedTypeIndex(-1)

            // Don't auto-focus note input - let user start typing numbers immediately
        }
    }, [isOpen, editingData])

    // Scroll to bottom when new line added or when typing new input
    useEffect(() => {
        if (linesContainerRef.current) {
            linesContainerRef.current.scrollTop = linesContainerRef.current.scrollHeight
        }
    }, [lines, currentInput])

    // Apply bonus to a single entry amount
    const applyBonus = useCallback((amount, betType) => {
        if (!bonusActive || !bonusSettings?.betTypeBonus || betType === '4_set') return amount
        const bonusPct = bonusSettings.betTypeBonus[betType] || 0
        if (bonusPct > 0) return Math.round(amount * (1 + bonusPct / 100))
        return amount
    }, [bonusActive, bonusSettings?.betTypeBonus])

    // Calculate total - memoized to avoid re-parsing all lines on every render
    const calculatedTotal = useMemo(() => {
        let total = 0
        lines.forEach(line => {
            const parsed = parseLine(line)
            if (parsed && !parsed.error) {
                const entries = generateEntries(parsed, null, line, { setPrice, lotteryType })
                entries.forEach(e => total += applyBonus(e.amount, e.betType))
            }
        })
        return total
    }, [lines, setPrice, lotteryType, applyBonus])

    // Ref to track latest currentInput for use in memoized callbacks
    const currentInputRef = useRef(currentInput)
    currentInputRef.current = currentInput

    // Handle number pad click
    const handleNumberClick = useCallback((num) => {
        const input = currentInputRef.current.trim()

        // ป้องกันไม่ให้ป้อนอะไรหลังข้อความประเภท
        const typeSuffixes = ['เต็งโต๊ด', 'บนกลับ', 'ล่างกลับ', 'หน้ากลับ', 'ถ่างกลับ', 'คูณชุด', 'ตรง', 'โต๊ด', 'บน', 'ล่าง', 'กลับ']
        for (const suffix of typeSuffixes) {
            if (input.endsWith(' ' + suffix)) {
                playSound('error')
                setError('ไม่สามารถป้อนข้อมูลหลังประเภทได้')
                return
            }
        }

        // ป้องกันไม่ให้ป้อน 0 เป็นตัวแรกหลัง = (ในส่วนจำนวนเงิน)
        if (num === '0') {
            const eqIndex = input.indexOf('=')
            if (eqIndex !== -1) {
                // มี = แล้ว ตรวจสอบว่าหลัง = มีอะไรบ้าง
                const afterEq = input.substring(eqIndex + 1)
                // ถ้าหลัง = ว่างเปล่า หรือมีแค่ space ห้ามป้อน 0
                if (afterEq.trim() === '') {
                    playSound('error')
                    setError('จำนวนเงินต้องไม่ขึ้นต้นด้วย 0')
                    return
                }
            }
        }

        playSound('click')
        setCurrentInput(prev => prev + num)
        setError('')
        setLimitInfo('')
    }, [])

    // Handle asterisk (*) button/key - allowed only after 2 sets of numbers separated by = (e.g., 12=20)
    const handleAsteriskClick = useCallback(() => {
        if (!canInsertAsterisk(currentInputRef.current)) {
            playSound('error')
            return
        }
        playSound('click')
        setCurrentInput(prev => prev.trim() + '*')
        setError('')
        setLimitInfo('')
    }, [])

    // Handle backspace
    const handleBackspace = useCallback(() => {
        playSound('click')
        setCurrentInput(prev => {
            // Check if input ends with a type suffix (after space)
            // Type suffixes: ตรง, โต๊ด, เต็งโต๊ด, บน, ล่าง, กลับ, บนกลับ, ล่างกลับ, หน้ากลับ, ถ่างกลับ, คูณชุด
            const typeSuffixes = ['เต็งโต๊ด', 'บนกลับ', 'ล่างกลับ', 'หน้ากลับ', 'ถ่างกลับ', 'คูณชุด', 'ตรง', 'โต๊ด', 'บน', 'ล่าง', 'กลับ']

            for (const suffix of typeSuffixes) {
                // Check if ends with " suffix" (space + suffix)
                if (prev.endsWith(' ' + suffix)) {
                    // Remove the entire suffix including the space
                    return prev.slice(0, -(suffix.length + 1))
                }
            }

            // Normal backspace - remove last character
            return prev.slice(0, -1)
        })
        setError('')
        setLimitInfo('')
    }, [])

    // Handle clear - clears input AND exits editing mode
    const handleClear = useCallback(() => {
        playSound('click')
        setCurrentInput('')
        setError('')
        setLimitInfo('')
        setEditingIndex(null) // Exit editing mode
    }, [])

    // Handle lock toggle - toggle lock/unlock amount
    const handleLockToggle = () => {
        if (!isLocked) {
            // เปิดล็อค - เก็บจำนวนเงินจากรายการล่าสุดที่ป้อนเสร็จ
            if (lines.length > 0) {
                const lastLine = lines[lines.length - 1]
                const eqIndex = lastLine.indexOf('=')
                if (eqIndex !== -1) {
                    const afterEq = lastLine.substring(eqIndex + 1).trim()
                    const typeStr = afterEq.toLowerCase()

                    // ตรวจสอบว่าเป็น คูณชุด หรือไม่ - ถ้าใช่ให้เอาเฉพาะ amount1
                    const isKoonChud = typeStr.includes('คูณชุด')

                    let amountToLock = ''
                    if (afterEq.includes('*') && !isKoonChud) {
                        // มี * และไม่ใช่คูณชุด - เก็บ amount1*amount2
                        const match = afterEq.match(/^(\d+\*\d+)/)
                        if (match) {
                            amountToLock = match[1]
                        }
                    } else {
                        // ไม่มี * หรือเป็นคูณชุด - เก็บเฉพาะจำนวนเงินแรก
                        const match = afterEq.match(/^(\d+)/)
                        if (match) {
                            amountToLock = match[1]
                        }
                    }
                    if (amountToLock) {
                        setLockedAmount(amountToLock)
                        setIsLocked(true)
                        playSound('click')
                    }
                }
            } else {
                // ไม่มีรายการ - แจ้งเตือน
                playSound('error')
                setError('กรุณาป้อนอย่างน้อย 1 รายการก่อนล็อค')
            }
        } else {
            // ปิดล็อค
            setIsLocked(false)
            setLockedAmount('')
            playSound('click')
        }
    }

    // Handle clear input only - clears input but stays in editing mode
    const handleClearInputOnly = useCallback(() => {
        playSound('click')
        setCurrentInput('')
        setError('')
        setLimitInfo('')
        // Keep editingIndex unchanged - stay in editing mode
    }, [])

    // Handle amount shortcut
    const handleAmountClick = useCallback((amount) => {
        const parts = currentInputRef.current.trim().split(/\s+/)
        if (parts.length === 1 && /^\d+$/.test(parts[0])) {
            setCurrentInput(prev => prev.trim() + ' ' + amount)
        } else if (parts.length >= 2) {
            parts[1] = amount.toString()
            setCurrentInput(parts.join(' '))
        } else {
            setCurrentInput(prev => prev + amount)
        }
        setError('')
    }, [])

    // Handle type button click - format: 123=50 ล่าง or 123=50*30 บนกลับ
    // inputOverride: optional parameter to override currentInput (used when state hasn't updated yet)
    const handleTypeClick = async (type, autoSubmit = false, inputOverride = null) => {
        let input = inputOverride !== null ? inputOverride.trim() : currentInput.trim()
        let eqIndex = input.indexOf('=')
        const isLaoOrHanoi = ['lao', 'hanoi'].includes(lotteryType)

        // Special case: 4ตัวชุด without = (Lao/Hanoi only)
        if (eqIndex === -1 && type === '4ตัวชุด' && isLaoOrHanoi && /^\d{4}$/.test(input)) {
            // Format: 1234=1 4ตัวชุด (1 set by default)
            const displayLine = `${input}=1 4ตัวชุด`

            if (autoSubmit) {
                const parsed = parseLine(displayLine.trim())
                if (parsed && parsed.error) {
                    playSound('error')
                    setError(parsed.error)
                    return
                }

                // Check number limits before adding
                if (!(await addLineWithLimitCheck(displayLine.trim(), editingIndex !== null, editingIndex))) {
                    return
                }
                persistDefaultType(numbers, type, getAvailableTypeButtonsForInput(input).length)
                playSound('success')
                if (editingIndex !== null) setEditingIndex(null)
                setCurrentInput('')
                setError('')
            } else {
                setCurrentInput(displayLine)
            }
            return
        }

        // Special case: Locked amount and input is only numbers (no =)
        // Combine with locked amount and submit directly
        if (eqIndex === -1 && isLocked && lockedAmount && /^\d+$/.test(input) && input.length >= 1 && input.length <= 5) {
            // Combine input with locked amount: 123 + lockedAmount(100*20) = 123=100*20
            input = `${input}=${lockedAmount}`
            eqIndex = input.indexOf('=')
            // Continue to process with the combined input below
        }

        if (eqIndex !== -1) {
            const numbers = input.substring(0, eqIndex)
            let afterEq = input.substring(eqIndex + 1).trim()
            const numLen = numbers.length

            // If no amount after = and locked amount is available, use locked amount
            if ((!afterEq || !/^\d/.test(afterEq)) && isLocked && lockedAmount) {
                afterEq = lockedAmount
            }

            const hasAsterisk = afterEq.includes('*')
            const endsWithAsterisk = afterEq.endsWith('*')

            let amount1 = ''
            let amount2 = ''
            let displayLine = ''
            if (isAllSameDigits(numbers)) {
                let finalAmount = ''
                if (hasAsterisk) {
                    const amountParts = afterEq.split('*')
                    amount1 = amountParts[0].trim()
                    amount2 = amountParts[1] ? amountParts[1].split(/\s+/)[0].trim() : ''
                    if (amount2 && /^\d+$/.test(amount2)) {
                        finalAmount = (parseInt(amount1, 10) + parseInt(amount2, 10)).toString()
                    } else {
                        finalAmount = amount1
                    }
                } else {
                    const parts = afterEq.split(/\s+/)
                    finalAmount = parts[0] || ''
                }
                displayLine = `${numbers}=${finalAmount} ${type}`
            } else if (hasAsterisk) {
                const amountParts = afterEq.split('*')
                amount1 = amountParts[0].trim()
                amount2 = amountParts[1] ? amountParts[1].split(/\s+/)[0].trim() : ''

                // If input ends with * (no amount2), determine what to append based on type
                if (endsWithAsterisk || !amount2) {
                    if (type === 'คูณชุด') {
                        // คูณชุด - for 4-5 digits use 3-digit perm count, for 3 digits use full perm count
                        const permCount = numLen >= 4 ? get3DigitPermCount(numbers) : getPermutationCount(numbers)
                        amount2 = permCount.toString()
                    } else {
                        // Other types (เต็งโต๊ด, กลับ, etc.) - append same amount as amount1
                        amount2 = amount1
                    }
                }
                displayLine = `${numbers}=${amount1}*${amount2} ${type}`
            } else {
                const parts = afterEq.split(/\s+/)
                amount1 = parts[0] || ''

                // Special handling for different types
                if (type === 'บนกลับ' || type === 'ล่างกลับ' || type === 'หน้ากลับ' || type === 'ถ่างกลับ' || type === 'กลับ') {
                    // กลับ without * means same amount for both
                    displayLine = `${numbers}=${amount1}*${amount1} ${type}`
                } else if (type === 'เต็งโต๊ด' && numLen === 3) {
                    // เต็งโต๊ด without * means same amount for both
                    displayLine = `${numbers}=${amount1}*${amount1} ${type}`
                } else if (type === 'คูณชุด') {
                    // คูณชุด - for 4-5 digits use 3-digit perm count, for 3 digits use full perm count
                    const permCount = numLen >= 4 ? get3DigitPermCount(numbers) : getPermutationCount(numbers)
                    displayLine = `${numbers}=${amount1}*${permCount} ${type}`
                } else {
                    displayLine = `${numbers}=${amount1} ${type}`
                }
            }

            if (autoSubmit) {
                // Auto submit - add line directly without pressing enter
                const parsed = parseLine(displayLine.trim())
                if (parsed && parsed.error) {
                    playSound('error')
                    setError(parsed.error)
                    return
                }

                // Check number limits before adding
                if (!(await addLineWithLimitCheck(displayLine.trim(), editingIndex !== null, editingIndex))) {
                    return
                }
                persistDefaultType(numbers, type, getAvailableTypeButtonsForInput(input).length)
                playSound('success')
                if (editingIndex !== null) setEditingIndex(null)
                setCurrentInput('')
                setError('')
            } else {
                // Not auto submit - just click sound
                playSound('click')
                setCurrentInput(displayLine + ' ')
            }
        } else {
            playSound('click')
            setCurrentInput(prev => prev.trim() + ' ' + type + ' ')
        }
        setError('')
    }

    // Get default bet type based on digit count, toggle state, and amount format
    // Uses user-selected default from defaultTypes if available
    const getDefaultBetType = (numbers, hasSecondAmount) => {
        const numLen = numbers.length
        const isTop = topBottomToggle === 'top'
        const isLaoOrHanoi = ['lao', 'hanoi'].includes(lotteryType)

        // Define which types are "top" types and which are "bottom" types
        const topTypes = ['ลอยบน', 'หน้าบน', 'กลางบน', 'หลังบน', 'บน', 'บนกลับ', 'หน้ากลับ', 'ถ่างบน', 'ถ่างกลับ', 'ตรง', 'โต๊ด', 'เต็งโต๊ด', 'กลับ', 'ลอย', 'ลอยแพ', 'คูณชุด', '4ตัวชุด', 'ชุด', 'run_top', 'front_top_1', 'middle_top_1', 'back_top_1', '2_top', '2_top_rev', '2_front', '2_front_rev', '2_spread', '2_spread_rev', '2_have', '3_top', '3_tod', '3_straight_tod', '3_perm_from_3', '4_set', '4_float', '5_float']
        const bottomTypes = ['ลอยล่าง', 'หน้าล่าง', 'หลังล่าง', 'ล่าง', 'ล่างกลับ', 'run_bottom', 'front_bottom_1', 'back_bottom_1', '2_bottom', '2_bottom_rev', '3_bottom']

        // Check if user has set a custom default for this (top/bottom, digitCount)
        const userDefault = getSavedDefaultType(defaultTypes, topBottomToggle, numLen)
        const forbiddenSameDigits = isAllSameDigits(numbers) && (
            ['บนกลับ', 'ล่างกลับ', 'หน้ากลับ', 'ถ่างกลับ', 'ลอย', 'เต็งโต๊ด', 'โต๊ด', 'กลับ', 'คูณชุด'].includes(userDefault) ||
            ['2_top_rev', '2_bottom_rev', '2_front_rev', '2_spread_rev', '2_run', '3_tod', '3_straight_tod', '3_perm_from_3'].includes(userDefault)
        )
        if (userDefault && !forbiddenSameDigits) {
            // Check if userDefault matches current toggle state
            const isUserDefaultTop = topTypes.includes(userDefault)
            const isUserDefaultBottom = bottomTypes.includes(userDefault)

            // Only use userDefault if it matches the current toggle state
            // Or if it's a neutral type (not in either list)
            const matchesToggle = (isTop && isUserDefaultTop) || (!isTop && isUserDefaultBottom) || (!isUserDefaultTop && !isUserDefaultBottom)

            if (matchesToggle) {
                // Map bet type value to label for the line
                // Support both English keys (legacy) and Thai labels (from Ctrl+number selection)
                const typeLabels = {
                    // 1 digit - English keys
                    'run_top': 'ลอยบน', 'run_bottom': 'ลอยล่าง',
                    'front_top_1': 'หน้าบน', 'middle_top_1': 'กลางบน', 'back_top_1': 'หลังบน',
                    'front_bottom_1': 'หน้าล่าง', 'back_bottom_1': 'หลังล่าง',
                    // 2 digit - English keys
                    '2_top': 'บน', '2_bottom': 'ล่าง', '2_have': 'มี', '2_front': 'หน้า', '2_spread': 'ถ่าง',
                    '2_top_rev': 'บนกลับ', '2_bottom_rev': 'ล่างกลับ', '2_front_rev': 'หน้ากลับ', '2_spread_rev': 'ถ่างกลับ',
                    // 3 digit - English keys
                    '3_top': isLaoOrHanoi ? 'ตรง' : 'บน', '3_tod': 'โต๊ด', '3_bottom': 'ล่าง',
                    '3_straight_tod': 'เต็งโต๊ด', '3_perm_from_3': 'กลับ',
                    // 4 digit - English keys
                    '4_set': 'ชุด', '4_float': 'ลอยแพ',
                    // 5 digit - English keys
                    '5_float': 'ลอยแพ',
                    // Thai labels (from type buttons) - map to themselves
                    'ลอยบน': 'ลอยบน', 'ลอยล่าง': 'ลอยล่าง',
                    'หน้าบน': 'หน้าบน', 'กลางบน': 'กลางบน', 'หลังบน': 'หลังบน',
                    'หน้าล่าง': 'หน้าล่าง', 'หลังล่าง': 'หลังล่าง',
                    'บน': 'บน', 'ล่าง': 'ล่าง', 'มี': 'มี', 'หน้า': 'หน้า', 'ถ่าง': 'ถ่าง',
                    'บนกลับ': 'บนกลับ', 'ล่างกลับ': 'ล่างกลับ', 'หน้ากลับ': 'หน้ากลับ', 'ถ่างกลับ': 'ถ่างกลับ',
                    'ตรง': 'ตรง', 'โต๊ด': 'โต๊ด', 'เต็งโต๊ด': 'เต็งโต๊ด', 'กลับ': 'กลับ',
                    'ลอย': 'ลอย', 'ลอยแพ': 'ลอยแพ', 'คูณชุด': 'คูณชุด',
                    '4ตัวชุด': '4ตัวชุด', 'ชุด': 'ชุด'
                }
                const label = typeLabels[userDefault]
                if (label) {
                    return { type: label }
                }
            }
            // If userDefault doesn't match toggle state, fall through to default logic
        }

        // Fallback to original logic if no user default
        if (numLen === 1) {
            // 1 digit - ไม่รองรับ *
            if (hasSecondAmount) return { error: 'เลข 1 ตัวไม่รองรับจำนวนเงิน 2 ชุด' }
            return { type: isTop ? 'ลอยบน' : 'ลอยล่าง' }
        } else if (numLen === 2) {
            if (isAllSameDigits(numbers)) {
                return { type: isTop ? 'บน' : 'ล่าง' }
            }
            if (hasSecondAmount) {
                // มี * - default เป็นกลับ
                return { type: isTop ? 'บนกลับ' : 'ล่างกลับ' }
            } else {
                return { type: isTop ? 'บน' : 'ล่าง' }
            }
        } else if (numLen === 3) {
            if (isAllSameDigits(numbers)) {
                return { type: isTop ? (isLaoOrHanoi ? 'ตรง' : 'บน') : (isLaoOrHanoi ? 'ตรง' : 'ล่าง') }
            }
            if (hasSecondAmount) {
                // มี * - default เป็นเต็งโต๊ด
                if (isTop) {
                    return { type: 'เต็งโต๊ด' }
                } else {
                    // หวยไทย 3ตัวล่าง ไม่รองรับ *, ลาว/ฮานอย ไม่มี 3ตัวล่าง
                    if (isLaoOrHanoi) {
                        return { type: 'เต็งโต๊ด' } // fallback to บน
                    } else {
                        return { error: 'เลข 3 ตัวล่างไม่รองรับจำนวนเงิน 2 ชุด' }
                    }
                }
            } else {
                if (isTop) {
                    return { type: isLaoOrHanoi ? 'ตรง' : 'บน' }
                } else {
                    if (isLaoOrHanoi) {
                        return { type: 'ตรง' } // fallback to ตรง
                    } else {
                        return { type: 'ล่าง' }
                    }
                }
            }
        } else if (numLen === 4) {
            // 4 digit - ไม่รองรับ *
            if (hasSecondAmount) return { error: 'เลข 4 ตัวไม่รองรับจำนวนเงิน 2 ชุด' }
            return { type: 'ลอยแพ' }
        } else if (numLen === 5) {
            // 5 digit - ไม่รองรับ *
            if (hasSecondAmount) return { error: 'เลข 5 ตัวไม่รองรับจำนวนเงิน 2 ชุด' }
            return { type: 'ลอยแพ' }
        }

        return { error: 'จำนวนหลักไม่ถูกต้อง' }
    }

    // Handle enter - add line
    const handleEnter = async () => {
        let trimmed = currentInput.trim()

        // Special case: กด Enter เมื่อ input ว่าง และมี draft อยู่แล้ว
        // ให้ดึงรายการล่าสุดมาเป็นรายการใหม่ (เลข=จำนวนเงิน) เพื่อรอเลือก type
        if (!trimmed && lines.length > 0) {
            const lastLine = lines[lines.length - 1]
            const eqIndex = lastLine.indexOf('=')
            if (eqIndex !== -1) {
                const numbers = lastLine.substring(0, eqIndex)
                const afterEq = lastLine.substring(eqIndex + 1).trim()

                // แยกเอาเฉพาะจำนวนเงิน (และ * ถ้ามี) ไม่รวม type
                let amountPart = ''
                if (afterEq.includes('*')) {
                    // มี * - เก็บ amount1*amount2
                    const match = afterEq.match(/^(\d+\*\d+)/)
                    if (match) {
                        amountPart = match[1]
                    }
                } else {
                    // ไม่มี * - เก็บเฉพาะจำนวนเงินแรก
                    const match = afterEq.match(/^(\d+)/)
                    if (match) {
                        amountPart = match[1]
                    }
                }

                if (amountPart) {
                    playSound('click')
                    setCurrentInput(`${numbers}=${amountPart}`)
                    setError('')
                    return
                }
            }
            return
        }

        if (!trimmed) return

        const isLaoOrHanoi = ['lao', 'hanoi'].includes(lotteryType)

        // Case 1: ถ้าไม่ล็อค และป้อนแค่ตัวเลข (ไม่มี =) ให้เติม = ต่อท้าย
        if (!isLocked && !trimmed.includes('=')) {
            if (/^\d+$/.test(trimmed)) {
                playSound('click')
                setCurrentInput(trimmed + '=')
                return  // ไม่บันทึก รอให้ป้อนจำนวนเงินต่อ
            }
        }

        // Case 2: ถ้ามี "เลข=จำนวนเงิน" (ไม่มี *) กด Enter
        // สำหรับเลข 1, 4, 5 ตัว - บันทึก draft ด้วย default type ทันที (ไม่รองรับ 2 จำนวนเงิน)
        // สำหรับเลข 2, 3 ตัว - เติม * ต่อท้ายเพื่อรอจำนวนเงินชุดที่ 2
        if (trimmed.includes('=') && !trimmed.includes('*')) {
            const eqIndex = trimmed.indexOf('=')
            const numbers = trimmed.substring(0, eqIndex)
            let afterEq = trimmed.substring(eqIndex + 1).trim()
            const numLen = numbers.length

            // ถ้าไม่มีจำนวนเงินหลัง = และมี lockedAmount ให้ใช้ lockedAmount
            if ((!afterEq || !/^\d/.test(afterEq)) && isLocked && lockedAmount) {
                afterEq = lockedAmount
                trimmed = `${numbers}=${afterEq}`
                // Update currentInput และเรียก handleTypeClick โดยส่ง input โดยตรง
                setCurrentInput(trimmed)
                const currentTypeButtons = getAvailableTypeButtonsForInput(trimmed)
                if (currentTypeButtons.length > 0) {
                    const defaultIndex = getDefaultButtonIndexForButtons(currentTypeButtons, numbers.length)
                    handleTypeClick(currentTypeButtons[defaultIndex].value, currentTypeButtons[defaultIndex].autoSubmit, trimmed)
                }
                return
            }

            // ตรวจสอบว่า afterEq เป็นตัวเลขล้วนๆ หรือมี * (ยังไม่มี type)
            const isValidAmount = /^\d+$/.test(afterEq) || /^\d+\*\d+$/.test(afterEq)
            if (/^\d+$/.test(numbers) && isValidAmount && afterEq.length > 0) {
                // ถ้า afterEq มี * ให้ไปที่ handleTypeClick โดยตรง
                if (afterEq.includes('*')) {
                    const currentTypeButtons = typeButtons
                    if (currentTypeButtons.length > 0) {
                        const defaultIndex = getDefaultButtonIndex(currentTypeButtons)
                        handleTypeClick(currentTypeButtons[defaultIndex].value, currentTypeButtons[defaultIndex].autoSubmit)
                    }
                    return
                }
                // บันทึก draft ด้วย default type (ปุ่มสีเหลือง) ทันทีสำหรับทุกความยาวหลัก (1-5 ตัว) ไม่ใส่ * เอง
                const currentTypeButtons = typeButtons
                if (currentTypeButtons.length > 0) {
                    const defaultIndex = getDefaultButtonIndex(currentTypeButtons)
                    handleTypeClick(currentTypeButtons[defaultIndex].value, currentTypeButtons[defaultIndex].autoSubmit)
                }
                return
            }
        }

        // Case 2.5: ถ้ามี "เลข=จำนวนเงิน*" (ลงท้ายด้วย * เอง) กด Enter ให้เติมยอดซ้ำ/จำนวนชุดแล้วบันทึก draft ด้วย default type ทันที
        if (trimmed.includes('=') && trimmed.endsWith('*')) {
            const eqIndex = trimmed.indexOf('=')
            const numbers = trimmed.substring(0, eqIndex)
            const numLen = numbers.length

            if (numLen >= 2 && numLen <= 5 && /^\d+$/.test(numbers)) {
                const afterEq = trimmed.substring(eqIndex + 1, trimmed.length - 1).trim()
                if (/^\d+$/.test(afterEq) && afterEq.length > 0) {
                    const currentTypeButtons = typeButtons
                    if (currentTypeButtons.length > 0) {
                        const defaultIndex = getDefaultButtonIndex(currentTypeButtons)
                        handleTypeClick(currentTypeButtons[defaultIndex].value, currentTypeButtons[defaultIndex].autoSubmit, trimmed)
                        return
                    }
                }
            }
        }

        // ถ้าล็อคราคาอยู่ และป้อนแค่ตัวเลข (ไม่มี =) ให้เติมราคาที่ล็อคไว้อัตโนมัติ
        if (isLocked && lockedAmount && !trimmed.includes('=')) {
            // ตรวจสอบว่าเป็นตัวเลขล้วนๆ
            if (/^\d+$/.test(trimmed)) {
                const numLen = trimmed.length

                // ตรวจสอบว่า lockedAmount มี * หรือไม่
                const lockedHasSecondAmount = lockedAmount.includes('*')

                // ตรวจสอบ error cases
                if (lockedHasSecondAmount) {
                    if (numLen === 1) {
                        playSound('error')
                        setError('เลข 1 ตัวไม่รองรับจำนวนเงิน 2 ชุด')
                        return
                    }
                    if (numLen === 4) {
                        playSound('error')
                        setError('เลข 4 ตัวไม่รองรับจำนวนเงิน 2 ชุด')
                        return
                    }
                    if (numLen === 5) {
                        playSound('error')
                        setError('เลข 5 ตัวไม่รองรับจำนวนเงิน 2 ชุด')
                        return
                    }
                }

                // ถ้าเลขซ้ำกันทุกตัว (เช่น 22, 222) และ lockedAmount มี * ให้รวมจำนวนเงินเป็นก้อนเดียว
                let effectiveLockedAmount = lockedAmount
                if (isAllSameDigits(trimmed) && lockedHasSecondAmount) {
                    const lParts = lockedAmount.split('*')
                    const l1 = parseInt(lParts[0].trim(), 10) || 0
                    const l2 = parseInt(lParts[1].trim(), 10) || 0
                    effectiveLockedAmount = (l1 + l2).toString()
                }

                // Get available type buttons by simulating the input with locked amount
                // We need to compute buttons based on the combined input
                const simulatedInput = `${trimmed}=${effectiveLockedAmount}`
                const currentTypeButtons = getAvailableTypeButtonsForInput(simulatedInput)
                let defaultType = ''

                if (currentTypeButtons.length > 0) {
                    const defaultIndex = getDefaultButtonIndexForButtons(currentTypeButtons, numLen)
                    defaultType = currentTypeButtons[defaultIndex].value
                } else {
                    // Fallback to getDefaultBetType if no buttons available
                    const defaultResult = getDefaultBetType(trimmed, lockedHasSecondAmount)
                    if (defaultResult.error) {
                        playSound('error')
                        setError(defaultResult.error)
                        return
                    }
                    defaultType = defaultResult.type
                }

                // Build the line with locked amount and default type
                // Special handling for types that require 2 amounts (amount1*amount2)
                const lockedNumbers = trimmed
                const isGlabType = defaultType === 'บนกลับ' || defaultType === 'ล่างกลับ' || defaultType === 'หน้ากลับ' || defaultType === 'ถ่างกลับ'
                const isTengTod = defaultType === 'เต็งโต๊ด' && numLen === 3

                if (defaultType === 'คูณชุด') {
                    const permCount = trimmed.length >= 4 ? get3DigitPermCount(trimmed) : getPermutationCount(trimmed)
                    if (lockedHasSecondAmount) {
                        trimmed = `${trimmed}=${lockedAmount} ${defaultType}`
                    } else {
                        trimmed = `${trimmed}=${lockedAmount}*${permCount} ${defaultType}`
                    }
                } else if ((isGlabType || isTengTod) && !lockedHasSecondAmount) {
                    // กลับ/เต็งโต๊ด types need amount1*amount2 - duplicate the locked amount
                    trimmed = `${trimmed}=${lockedAmount}*${lockedAmount} ${defaultType}`
                } else {
                    trimmed = `${trimmed}=${lockedAmount} ${defaultType}`
                }

                // Submit the line directly instead of just setting input
                const parsed = parseLine(trimmed)
                if (parsed && parsed.error) {
                    playSound('error')
                    setError(parsed.error)
                    return
                }

                // Check number limits before adding
                if (!(await addLineWithLimitCheck(trimmed, editingIndex !== null, editingIndex))) {
                    return
                }
                persistDefaultType(lockedNumbers, defaultType, currentTypeButtons.length)
                playSound('success')
                if (editingIndex !== null) setEditingIndex(null)
                setCurrentInput('')
                setError('')
                return
            }
        }

        // ถ้ามี = แต่ไม่มีประเภท ให้เติม default type
        let autoResolvedDefault = null
        if (trimmed.includes('=')) {
            const eqIndex = trimmed.indexOf('=')
            const numbers = trimmed.substring(0, eqIndex)
            const afterEq = trimmed.substring(eqIndex + 1).trim()

            // Check if there's already a type specified (non-numeric text after amount)
            const hasSecondAmount = afterEq.includes('*')
            let hasType = false

            if (hasSecondAmount) {
                const parts = afterEq.split('*')
                const afterSecondAmount = parts[1] ? parts[1].trim() : ''
                const typePart = afterSecondAmount.split(/\s+/).slice(1).join(' ')
                hasType = typePart.length > 0 && !/^\d+$/.test(typePart)
            } else {
                const parts = afterEq.split(/\s+/)
                hasType = parts.length > 1 && !/^\d+$/.test(parts.slice(1).join(' '))
            }

            if (!hasType && /^\d+$/.test(numbers)) {
                // No type specified, use the default button from available type buttons
                // This ensures we use the same default as shown in the UI
                const currentTypeButtons = typeButtons
                if (currentTypeButtons.length > 0) {
                    const defaultIndex = getDefaultButtonIndex(currentTypeButtons)
                    const defaultType = currentTypeButtons[defaultIndex].value
                    trimmed = `${trimmed} ${defaultType}`
                    autoResolvedDefault = { numbers, type: defaultType, buttonsCount: currentTypeButtons.length }
                } else {
                    // Fallback to getDefaultBetType if no buttons available
                    const defaultResult = getDefaultBetType(numbers, hasSecondAmount)
                    if (defaultResult.error) {
                        playSound('error')
                        setError(defaultResult.error)
                        return
                    }
                    trimmed = `${trimmed} ${defaultResult.type}`
                }
            }
        }

        const parsed = parseLine(trimmed)
        if (parsed && parsed.error) {
            playSound('error')
            setError(parsed.error)
            return
        }

        // Check number limits before adding
        if (!(await addLineWithLimitCheck(trimmed, editingIndex !== null, editingIndex))) {
            return
        }
        if (autoResolvedDefault) {
            persistDefaultType(autoResolvedDefault.numbers, autoResolvedDefault.type, autoResolvedDefault.buttonsCount)
        }
        playSound('success')
        if (editingIndex !== null) setEditingIndex(null)

        setCurrentInput('')
        setError('')
    }

    // Handle delete line
    const handleDeleteLine = (index) => {
        const newLines = lines.filter((_, i) => i !== index)
        setLines(newLines)
        if (editingIndex === index) {
            setEditingIndex(null)
            setCurrentInput('')
        }
        // ถ้าไม่มีรายการเหลือ ให้ปลดล็อคทันที
        if (newLines.length === 0) {
            setIsLocked(false)
            setLockedAmount('')
        }
    }

    // Handle edit line
    const handleEditLine = (index) => {
        setEditingIndex(index)
        setCurrentInput(lines[index])
    }

    // Handle insert line
    const handleInsertLine = async (index) => {
        if (!currentInput.trim()) return
        const parsed = parseLine(currentInput.trim())
        if (parsed && parsed.error) {
            setError(parsed.error)
            return
        }
        // Check number limits before inserting
        const { allowed, blocked, limitedInfo } = await checkLineAgainstLimits(currentInput.trim())
        if (!allowed) {
            playSound('error')
            setError(`🔴 เลขปิดรับ: ${blocked.join(', ')}`)
            return
        }
        const newLines = [...lines]
        newLines.splice(index + 1, 0, currentInput.trim())
        setLines(newLines)
        setCurrentInput('')
        setError('')
        if (limitedInfo.length > 0) {
            setLimitInfo(`⚠️ เลขอั้น: ${limitedInfo.join(', ')}`)
        } else {
            setLimitInfo('')
        }
    }

    // Handle paste/manual numbers - parse multi-line text with auto bet type detection
    const handlePasteNumbers = async (overrideText = null) => {
        const textToProcess = (typeof overrideText === 'string' ? overrideText : pasteText).trim()
        if (!textToProcess) {
            setError('กรุณาวางหรือป้อนข้อมูลก่อน')
            return
        }

        const parsed = parseMultiLinePaste(textToProcess, lotteryType, {
            x_separator_behavior: profile?.x_separator_behavior,
            hyphen_separator_behavior: profile?.hyphen_separator_behavior,
            three_digit_perm_mode: profile?.three_digit_perm_mode,
            asterisk_separator_behavior: profile?.asterisk_separator_behavior,
            set_price: roundInfo?.set_prices?.['4_top'] || roundInfo?.set_prices?.['4_set'] || 120
        })
        if (parsed.length === 0) {
            setError('ไม่พบรายการเลขในข้อความ')
            return
        }

        // Auto-extract buyer note from header or footer if present
        const buyerNote = extractBuyerNote(textToProcess, lotteryType)
        if (buyerNote) {
            setBillNote(buyerNote)
        }

        // Convert parsed entries to formatted line strings (compatible with parseLine)
        const newLines = parsed.map(p => p.formattedLine)

        // Use in-memory cached limits if available, otherwise fetch once
        let cachedLimits = cachedLimitsRef.current
        if (!cachedLimits && roundInfo?.id) {
            try {
                cachedLimits = await fetchNumberLimits(roundInfo.id)
                cachedLimitsRef.current = cachedLimits
            } catch (err) {
                console.error('[WriteModal] Error pre-fetching limits for paste:', err)
            }
        }

        // Check number limits for all parsed lines using cached data
        const allowedLines = []
        const blockedNums = []
        const limitedInfoAll = []
        for (const nl of newLines) {
            const { allowed, blocked, limitedInfo } = await checkLineAgainstLimits(nl, cachedLimits)
            if (allowed) {
                allowedLines.push(nl)
                limitedInfoAll.push(...limitedInfo)
            } else {
                blockedNums.push(...blocked)
            }
        }
        if (allowedLines.length > 0) {
            setLines(prev => [...prev, ...allowedLines])
            playSound('success')
        }
        if (blockedNums.length > 0) {
            setError(`🔴 เลขปิดรับ: ${[...new Set(blockedNums)].join(', ')}`)
        }
        if (limitedInfoAll.length > 0) {
            setLimitInfo(`⚠️ เลขอั้น: ${[...new Set(limitedInfoAll)].join(', ')}`)
        }
        setShowPasteModal(false)
        setPasteText('')
        setIsManualPasteInput(false)
    }

    // Clear paste text handler
    const handleClearPasteText = () => {
        setPasteText('')
        setIsManualPasteInput(false)
        pasteTextareaRef.current?.focus()
    }

    // Execute submit
    const executeSubmit = async (force = false, forcedBillNote = null) => {
        if (lines.length === 0) {
            setError('กรุณาป้อนข้อมูลอย่างน้อย 1 รายการ')
            setIsClosedRoundError(false)
            return
        }

        // Check if round is still open (time validation)
        const now = new Date()
        if (roundInfo?.open_time && now < new Date(roundInfo.open_time)) {
            setError('ยังไม่ถึงเวลาเปิดรับ ไม่สามารถส่งเลขได้')
            setIsClosedRoundError(false)
            playSound('error')
            return
        }

        const isPastClose = Boolean(
            (roundInfo?.close_time && now >= new Date(roundInfo.close_time)) ||
            roundInfo?.status === 'closed' ||
            roundInfo?.status === 'announced'
        )

        if (isPastClose && !force && !isAdvanceTransferMode) {
            setError('หมดเวลาส่งเลขแล้ว งวดนี้ปิดรับแล้ว')
            setIsClosedRoundError(true)
            playSound('error')
            return
        }

        setSubmitting(true)
        setError('')
        setIsClosedRoundError(false)

        try {
            const allEntries = []
            for (let i = 0; i < lines.length; i++) {
                const line = lines[i]
                const parsed = parseLine(line)
                if (parsed && !parsed.error) {
                    // Generate unique entryId for each line (group of entries)
                    const entryId = 'E-' + Math.random().toString(36).substring(2, 10).toUpperCase()
                    const entries = generateEntries(parsed, entryId, line, { setPrice, lotteryType })
                    allEntries.push(...entries)
                }
            }

            // Tag displayAmount with invisible characters so copyFormat.js knows definitively if bonus was applied
            for (const entry of allEntries) {
                const bt = entry.betType || entry.bet_type
                if (bt === '4_set') continue // 4 ตัวชุด ไม่แถม

                let appliedBonus = false
                if (bonusActive && bonusSettings?.betTypeBonus) {
                    const bonusPct = bonusSettings.betTypeBonus[bt] || 0
                    if (bonusPct > 0) {
                        entry.amount = Math.round(entry.amount * (1 + bonusPct / 100))
                        // Update displayAmount to reflect bonus and tag it with invisible \u200B character (Bonus ON)
                        entry.displayAmount = entry.amount.toString() + '\u200B'
                        appliedBonus = true
                    }
                }

                if (!appliedBonus) {
                    // Tag with invisible \u200C character (Bonus OFF)
                    entry.displayAmount = (entry.displayAmount || entry.amount).toString() + '\u200C'
                }
            }

            const effectiveBillNote = forcedBillNote !== null ? forcedBillNote : billNote

            if (isEditMode && onEditSubmit) {
                // Edit mode - call onEditSubmit with original bill data
                await onEditSubmit({
                    entries: allEntries,
                    billNote: effectiveBillNote,
                    isPaid,
                    rawLines: lines,
                    originalBillId: editingData.billId,
                    originalItems: editingData.originalItems,
                    forceSubmit: force
                })
                // Edit mode - close modal after saving
                onClose()
            } else {
                // New submission
                await onSubmit({
                    entries: allEntries,
                    billNote: effectiveBillNote,
                    isPaid,
                    rawLines: lines,
                    forceSubmit: force
                })
                // New mode - clear and stay open for next bill
                setLines([])
                setCurrentInput('')
                setEditingIndex(null)
                setBillNote('')
                setIsPaid(false)
                setError('')
                setIsClosedRoundError(false)
                setIsLocked(false)
                setLockedAmount('')
                // Clear draft after successful submit
                clearDraft()
                // Don't focus note input - let user start typing numbers immediately
            }
        } catch (err) {
            setError(err.message || 'เกิดข้อผิดพลาด')
            setIsClosedRoundError(false)
            playSound('error')
        } finally {
            setSubmitting(false)
        }
    }

    // Handle submit
    const handleSubmit = async () => {
        await executeSubmit(false, null)
    }

    // Handle force submit for closed / announced round (Dealer mode only)
    const handleConfirmForceSubmit = async () => {
        const isAnnounced = Boolean(
            roundInfo?.is_result_announced === true ||
            roundInfo?.status === 'announced' ||
            (roundInfo?.winning_numbers && Object.keys(roundInfo.winning_numbers).length > 0)
        )
        const updatedBillNote = getForcedBillNote(billNote, isAnnounced)
        setBillNote(updatedBillNote)
        await executeSubmit(true, updatedBillNote)
    }

    // Handle new bill
    const handleNewBill = () => {
        setLines([])
        setCurrentInput('')
        setEditingIndex(null)
        setBillNote('')
        setError('')
        setIsClosedRoundError(false)
    }

    // Handle close modal with confirmation
    const handleClose = () => {
        // ถ้ามีข้อมูลอยู่ ให้ถามก่อน
        if (lines.length > 0 || currentInput.trim() || billNote.trim()) {
            setShowCloseConfirm(true)
        } else {
            // ไม่มีข้อมูล ปิดได้เลย
            onClose()
        }
    }

    // Confirm close modal
    const confirmClose = () => {
        setShowCloseConfirm(false)
        onClose()
    }

    // Cancel close modal
    const cancelClose = () => {
        setShowCloseConfirm(false)
    }

    // Helper function to get buttons based on amounts (used when locked amount has *)
    const getButtonsForAmounts = (numbers, amount1, amount2, hasSecondAmount, isLaoOrHanoi, toggle) => {
        const numLen = numbers.length
        if (!/^\d+$/.test(numbers)) return []

        const buttons = []
        const isTop = toggle === 'top'

        if (numLen === 1) {
            // 1 digit - ไม่รองรับ * ในจำนวนเงิน
            if (hasSecondAmount) return []
            if (isTop) {
                buttons.push({ label: 'ลอยบน', value: 'ลอยบน', autoSubmit: true })
                buttons.push({ label: 'หน้าบน', value: 'หน้าบน', autoSubmit: true })
                buttons.push({ label: 'กลางบน', value: 'กลางบน', autoSubmit: true })
                buttons.push({ label: 'หลังบน', value: 'หลังบน', autoSubmit: true })
            } else {
                buttons.push({ label: 'ลอยล่าง', value: 'ลอยล่าง', autoSubmit: true })
                buttons.push({ label: 'หน้าล่าง', value: 'หน้าล่าง', autoSubmit: true })
                buttons.push({ label: 'หลังล่าง', value: 'หลังล่าง', autoSubmit: true })
            }
        } else if (numLen === 2) {
            if (isAllSameDigits(numbers)) {
                if (isTop) {
                    buttons.push({ label: 'บน', value: 'บน', autoSubmit: true })
                    buttons.push({ label: 'หน้าบน', value: 'หน้าบน', autoSubmit: true })
                    buttons.push({ label: 'ถ่างบน', value: 'ถ่างบน', autoSubmit: true })
                } else {
                    buttons.push({ label: 'ล่าง', value: 'ล่าง', autoSubmit: true })
                }
            } else if (hasSecondAmount) {
                if (isTop) {
                    buttons.push({ label: 'บนกลับ', value: 'บนกลับ', autoSubmit: true })
                    buttons.push({ label: 'หน้ากลับ', value: 'หน้ากลับ', autoSubmit: true })
                    buttons.push({ label: 'ถ่างกลับ', value: 'ถ่างกลับ', autoSubmit: true })
                } else {
                    buttons.push({ label: 'ล่างกลับ', value: 'ล่างกลับ', autoSubmit: true })
                }
            } else {
                if (isTop) {
                    buttons.push({ label: 'บน', value: 'บน', autoSubmit: true, row: 1 })
                    buttons.push({ label: 'บนกลับ', value: 'บนกลับ', autoSubmit: true, row: 1 })
                    buttons.push({ label: 'ลอย', value: 'ลอย', autoSubmit: true, row: 1 })
                    buttons.push({ label: 'หน้าบน', value: 'หน้าบน', autoSubmit: true, row: 2 })
                    buttons.push({ label: 'หน้ากลับ', value: 'หน้ากลับ', autoSubmit: true, row: 2 })
                    buttons.push({ label: 'ถ่างบน', value: 'ถ่างบน', autoSubmit: true, row: 2 })
                    buttons.push({ label: 'ถ่างกลับ', value: 'ถ่างกลับ', autoSubmit: true, row: 2 })
                } else {
                    buttons.push({ label: 'ล่าง', value: 'ล่าง', autoSubmit: true })
                    buttons.push({ label: 'ล่างกลับ', value: 'ล่างกลับ', autoSubmit: true })
                }
            }
        } else if (numLen === 3) {
            if (isAllSameDigits(numbers)) {
                if (isTop) {
                    if (isLaoOrHanoi) {
                        buttons.push({ label: 'ตรง', value: 'ตรง', autoSubmit: true })
                    } else {
                        buttons.push({ label: 'บน', value: 'บน', autoSubmit: true })
                    }
                } else {
                    if (!isLaoOrHanoi && !isMalayLottery(lotteryType)) {
                        buttons.push({ label: 'ล่าง', value: 'ล่าง', autoSubmit: true })
                    }
                }
            } else if (hasSecondAmount) {
                const permCount = getPermutationCount(numbers)
                if (isTop) {
                    buttons.push({ label: 'เต็งโต๊ด', value: 'เต็งโต๊ด', autoSubmit: true })
                    if (permCount > 1) {
                        buttons.push({ label: 'กลับ', value: 'กลับ', autoSubmit: true })
                    }
                }
            } else {
                const permCount = getPermutationCount(numbers)
                if (isTop) {
                    if (isLaoOrHanoi) {
                        buttons.push({ label: 'ตรง', value: 'ตรง', autoSubmit: true })
                    } else {
                        buttons.push({ label: 'บน', value: 'บน', autoSubmit: true })
                    }
                    buttons.push({ label: 'เต็งโต๊ด', value: 'เต็งโต๊ด', autoSubmit: true })
                    buttons.push({ label: 'โต๊ด', value: 'โต๊ด', autoSubmit: true })
                    if (permCount > 1) {
                        buttons.push({ label: 'คูณชุด', value: 'คูณชุด', autoSubmit: true })
                    }
                } else {
                    if (!isLaoOrHanoi && !isMalayLottery(lotteryType)) {
                        buttons.push({ label: 'ล่าง', value: 'ล่าง', autoSubmit: true })
                    }
                }
            }
        } else if (numLen === 4) {
            if (hasSecondAmount) return []
            const perm3Count = get3DigitPermCount(numbers)
            if (isLaoOrHanoi) {
                const amountNum = parseInt(amount1)
                if (amountNum <= 99) {
                    buttons.push({ label: '4ตัวชุด', value: '4ตัวชุด', autoSubmit: true })
                }
                buttons.push({ label: 'ลอยแพ', value: 'ลอยแพ', autoSubmit: true })
                if (perm3Count > 1) {
                    buttons.push({ label: 'คูณชุด', value: 'คูณชุด', autoSubmit: true })
                }
            } else {
                buttons.push({ label: 'ลอยแพ', value: 'ลอยแพ', autoSubmit: true })
                if (perm3Count > 1) {
                    buttons.push({ label: 'คูณชุด', value: 'คูณชุด', autoSubmit: true })
                }
            }
        } else if (numLen === 5) {
            if (hasSecondAmount) return []
            const perm3Count = get3DigitPermCount(numbers)
            buttons.push({ label: 'ลอยแพ', value: 'ลอยแพ', autoSubmit: true })
            if (perm3Count > 1) {
                buttons.push({ label: 'คูณชุด', value: 'คูณชุด', autoSubmit: true })
            }
        }

        return buttons
    }

    // Get available type buttons based on current input and toggle state
    // Memoized to avoid rebuilding on every render (used ~10 times per render cycle)
    const typeButtons = useMemo(() => {
        // Parse input: format is "123=50" or "123=50*30" or "123=50 ล่าง"
        let input = currentInput.trim()
        let eqIndex = input.indexOf('=')
        const isLaoOrHanoi = ['lao', 'hanoi'].includes(lotteryType)

        // Special case: 4 digits in Lao/Hanoi without = shows 4ตัวชุด button
        // BUT if locked, show full button set instead
        if (eqIndex === -1) {
            // If locked and input is only numbers, simulate with locked amount (priority over 4ตัวชุด shortcut)
            if (isLocked && lockedAmount && /^\d+$/.test(input) && input.length >= 1 && input.length <= 5) {
                // Simulate input with locked amount to show appropriate buttons
                input = `${input}=${lockedAmount}`
                eqIndex = input.indexOf('=')
            } else if (isLaoOrHanoi && /^\d{4}$/.test(input)) {
                // Check if input is exactly 4 digits for Lao/Hanoi (only when not locked)
                return [{ label: '4ตัวชุด', value: '4ตัวชุด', autoSubmit: true }]
            } else {
                return []
            }
        }

        const numbers = input.substring(0, eqIndex)
        const afterEq = input.substring(eqIndex + 1).trim()

        // Check if amount has * (two amounts)
        const hasSecondAmount = afterEq.includes('*')
        let amount1 = ''
        let amount2 = ''

        if (hasSecondAmount) {
            const amountParts = afterEq.split('*')
            amount1 = amountParts[0].trim()
            amount2 = amountParts[1] ? amountParts[1].split(/\s+/)[0].trim() : ''
        } else {
            const parts = afterEq.split(/\s+/)
            amount1 = parts[0] || ''
        }

        // Must have first amount entered after = (or use locked amount if available)
        if (!amount1 || !/^\d+$/.test(amount1)) {
            // If locked and no valid amount after =, use locked amount
            if (isLocked && lockedAmount) {
                // Check if locked amount has * (two amounts like "20*20")
                if (lockedAmount.includes('*')) {
                    const lockedParts = lockedAmount.split('*')
                    amount1 = lockedParts[0].trim()
                    amount2 = lockedParts[1] ? lockedParts[1].trim() : ''
                    // Override hasSecondAmount based on locked amount
                    if (amount2 && /^\d+$/.test(amount2)) {
                        // We need to recalculate hasSecondAmount - set a flag
                        return getButtonsForAmounts(numbers, amount1, amount2, true, isLaoOrHanoi, topBottomToggle)
                    }
                } else {
                    amount1 = lockedAmount
                }
            } else {
                return []
            }
        }

        // Check if input ends with * (waiting for second amount or type selection)
        const endsWithAsterisk = afterEq.endsWith('*')
        // If has * and complete second amount, validate it
        const hasValidSecondAmount = hasSecondAmount && amount2 && /^\d+$/.test(amount2)

        const numLen = numbers.length
        if (!/^\d+$/.test(numbers)) return []

        const buttons = []
        const isTop = topBottomToggle === 'top'
        const permCount = numLen >= 2 ? getPermutationCount(numbers) : 1

        if (numLen === 1) {
            // 1 digit: ลอย, หน้า, กลาง(บนเท่านั้น), หลัง
            // ไม่รองรับ * ในจำนวนเงิน
            if (hasSecondAmount) return []

            if (isTop) {
                buttons.push({ label: 'ลอยบน', value: 'ลอยบน', autoSubmit: true })
                buttons.push({ label: 'หน้าบน', value: 'หน้าบน', autoSubmit: true })
                buttons.push({ label: 'กลางบน', value: 'กลางบน', autoSubmit: true })
                buttons.push({ label: 'หลังบน', value: 'หลังบน', autoSubmit: true })
            } else {
                buttons.push({ label: 'ลอยล่าง', value: 'ลอยล่าง', autoSubmit: true })
                buttons.push({ label: 'หน้าล่าง', value: 'หน้าล่าง', autoSubmit: true })
                buttons.push({ label: 'หลังล่าง', value: 'หลังล่าง', autoSubmit: true })
            }
        } else if (numLen === 2) {
            // 2 digits
            if (isAllSameDigits(numbers)) {
                if (isTop) {
                    buttons.push({ label: 'บน', value: 'บน', autoSubmit: true })
                    buttons.push({ label: 'หน้าบน', value: 'หน้าบน', autoSubmit: true })
                    buttons.push({ label: 'ถ่างบน', value: 'ถ่างบน', autoSubmit: true })
                } else {
                    buttons.push({ label: 'ล่าง', value: 'ล่าง', autoSubmit: true })
                }
            } else if (endsWithAsterisk) {
                // Input ends with * (e.g., "12=20*") - show กลับ buttons
                if (isTop) {
                    buttons.push({ label: 'บนกลับ', value: 'บนกลับ', autoSubmit: true })
                    buttons.push({ label: 'หน้ากลับ', value: 'หน้ากลับ', autoSubmit: true })
                    buttons.push({ label: 'ถ่างกลับ', value: 'ถ่างกลับ', autoSubmit: true })
                } else {
                    buttons.push({ label: 'ล่างกลับ', value: 'ล่างกลับ', autoSubmit: true })
                }
            } else if (hasValidSecondAmount) {
                // มี * และครบ 2 ส่วน - แสดงปุ่มกลับ
                if (isTop) {
                    buttons.push({ label: 'บนกลับ', value: 'บนกลับ', autoSubmit: true })
                    buttons.push({ label: 'หน้ากลับ', value: 'หน้ากลับ', autoSubmit: true })
                    buttons.push({ label: 'ถ่างกลับ', value: 'ถ่างกลับ', autoSubmit: true })
                } else {
                    buttons.push({ label: 'ล่างกลับ', value: 'ล่างกลับ', autoSubmit: true })
                }
            } else {
                // ไม่มี * ในจำนวนเงิน
                if (isTop) {
                    buttons.push({ label: 'บน', value: 'บน', autoSubmit: true, row: 1 })
                    buttons.push({ label: 'บนกลับ', value: 'บนกลับ', autoSubmit: true, row: 1 })
                    buttons.push({ label: 'ลอย', value: 'ลอย', autoSubmit: true, row: 1 })
                    buttons.push({ label: 'หน้าบน', value: 'หน้าบน', autoSubmit: true, row: 2 })
                    buttons.push({ label: 'หน้ากลับ', value: 'หน้ากลับ', autoSubmit: true, row: 2 })
                    buttons.push({ label: 'ถ่างบน', value: 'ถ่างบน', autoSubmit: true, row: 2 })
                    buttons.push({ label: 'ถ่างกลับ', value: 'ถ่างกลับ', autoSubmit: true, row: 2 })
                } else {
                    buttons.push({ label: 'ล่าง', value: 'ล่าง', autoSubmit: true })
                    buttons.push({ label: 'ล่างกลับ', value: 'ล่างกลับ', autoSubmit: true })
                }
            }
        } else if (numLen === 3) {
            // 3 digits
            if (isAllSameDigits(numbers)) {
                if (isTop) {
                    if (isLaoOrHanoi) {
                        buttons.push({ label: 'ตรง', value: 'ตรง', autoSubmit: true })
                    } else {
                        buttons.push({ label: 'บน', value: 'บน', autoSubmit: true })
                    }
                } else {
                    if (!isLaoOrHanoi && !isMalayLottery(lotteryType)) {
                        buttons.push({ label: 'ล่าง', value: 'ล่าง', autoSubmit: true })
                    }
                }
            } else if (endsWithAsterisk) {
                // Input ends with * (e.g., "123=20*") - show เต็งโต๊ด, กลับ และ คูณชุด
                if (isTop) {
                    buttons.push({ label: 'เต็งโต๊ด', value: 'เต็งโต๊ด', autoSubmit: true })
                    if (permCount > 1) {
                        buttons.push({ label: 'กลับ', value: 'กลับ', autoSubmit: true })
                        buttons.push({ label: 'คูณชุด', value: 'คูณชุด', autoSubmit: true })
                    }
                }
            } else if (hasValidSecondAmount) {
                // มี * และครบ 2 ส่วน - แสดง เต็งโต๊ด, กลับ และ คูณชุด (ถ้า amount2 = permCount)
                const amt2Num = parseInt(amount2, 10)
                if (isTop) {
                    buttons.push({ label: 'เต็งโต๊ด', value: 'เต็งโต๊ด', autoSubmit: true })
                    if (permCount > 1) {
                        buttons.push({ label: 'กลับ', value: 'กลับ', autoSubmit: true })
                        // แสดง คูณชุด เฉพาะเมื่อ amount2 เท่ากับ permutation count
                        if (amt2Num === permCount) {
                            buttons.push({ label: 'คูณชุด', value: 'คูณชุด', autoSubmit: true, isExactPermMatch: true })
                        }
                    }
                }
            } else {
                // ไม่มี * ในจำนวนเงิน - แสดงปุ่ม กลับ ได้ (handleTypeClick จะเติม *amount อัตโนมัติ)
                if (isTop) {
                    if (isLaoOrHanoi) {
                        buttons.push({ label: 'ตรง', value: 'ตรง', autoSubmit: true })
                    } else {
                        buttons.push({ label: 'บน', value: 'บน', autoSubmit: true })
                    }
                    buttons.push({ label: 'เต็งโต๊ด', value: 'เต็งโต๊ด', autoSubmit: true })
                    buttons.push({ label: 'โต๊ด', value: 'โต๊ด', autoSubmit: true })
                    if (permCount > 1) {
                        buttons.push({ label: 'กลับ', value: 'กลับ', autoSubmit: true })
                        buttons.push({ label: 'คูณชุด', value: 'คูณชุด', autoSubmit: true })
                    }
                } else {
                    if (!isLaoOrHanoi && !isMalayLottery(lotteryType)) {
                        // หวยไทยมี 3ตัวล่าง
                        buttons.push({ label: 'ล่าง', value: 'ล่าง', autoSubmit: true })
                    }
                    // ลาว/ฮานอย/มาเลย์ ไม่มี 3ตัวล่าง - ไม่แสดงปุ่ม
                }
            }
        } else if (numLen === 4) {
            if (isMalayLottery(lotteryType)) {
                const isFourSame = isFourOfAKind(numbers)
                const gateCount = isFourSame ? 1 : generateUnique4DPermutations(numbers).length
                buttons.push({ label: 'ใหญ่ (ญ)', value: 'ใหญ่', autoSubmit: true })
                buttons.push({ label: 'เล็ก (ล)', value: 'เล็ก', autoSubmit: true })
                if (!isFourSame) {
                    buttons.push({ label: `ชญ (${gateCount})`, value: 'ชญ', autoSubmit: true })
                    buttons.push({ label: `ชล (${gateCount})`, value: 'ชล', autoSubmit: true })
                    buttons.push({ label: `ชุดA1 (${gateCount})`, value: 'ชุดA1', autoSubmit: true })
                    buttons.push({ label: `ชุดB1 (${gateCount})`, value: 'ชุดB1', autoSubmit: true })
                    buttons.push({ label: `ชุดC1 (${gateCount})`, value: 'ชุดC1', autoSubmit: true })
                }
                buttons.push({ label: 'A1', value: 'A1', autoSubmit: true })
                buttons.push({ label: 'B1', value: 'B1', autoSubmit: true })
                buttons.push({ label: 'C1', value: 'C1', autoSubmit: true })
            }
            // 4 digits - use 3-digit perm count for คูณชุด
            const perm3Count = get3DigitPermCount(numbers)
            if (endsWithAsterisk) {
                // Input ends with * (e.g., "1234=20*") - show คูณชุด and ลอยแพ
                if (perm3Count > 1) {
                    buttons.push({ label: 'คูณชุด', value: 'คูณชุด', autoSubmit: true })
                }
                buttons.push({ label: 'ลอยแพ', value: 'ลอยแพ', autoSubmit: true })
            } else if (hasValidSecondAmount) {
                // มี * และครบ 2 ส่วน - แสดง คูณชุด (ถ้า amount2 = perm3Count) และ ลอยแพ
                const amt2Num = parseInt(amount2, 10)
                if (perm3Count > 1 && amt2Num === perm3Count) {
                    buttons.push({ label: 'คูณชุด', value: 'คูณชุด', autoSubmit: true, isExactPermMatch: true })
                }
                buttons.push({ label: 'ลอยแพ', value: 'ลอยแพ', autoSubmit: true })
            } else {
                // ไม่มี * ในจำนวนเงิน
                if (isLaoOrHanoi) {
                    // ลาว/ฮานอย: 4ตัวชุด, ลอยแพ, คูณชุด
                    const amountNum = parseInt(amount1)
                    if (amountNum <= 99) {
                        buttons.push({ label: '4ตัวชุด', value: '4ตัวชุด', autoSubmit: true })
                    }
                    buttons.push({ label: 'ลอยแพ', value: 'ลอยแพ', autoSubmit: true })
                    if (perm3Count > 1) {
                        buttons.push({ label: 'คูณชุด', value: 'คูณชุด', autoSubmit: true })
                    }
                } else {
                    // หวยไทย: ลอยแพ, คูณชุด
                    buttons.push({ label: 'ลอยแพ', value: 'ลอยแพ', autoSubmit: true })
                    if (perm3Count > 1) {
                        buttons.push({ label: 'คูณชุด', value: 'คูณชุด', autoSubmit: true })
                    }
                }
            }
        } else if (numLen === 5) {
            // 5 digits - use 3-digit perm count for คูณชุด
            const perm3Count = get3DigitPermCount(numbers)
            if (endsWithAsterisk) {
                // Input ends with * (e.g., "12345=20*") - show คูณชุด and ลอยแพ
                if (perm3Count > 1) {
                    buttons.push({ label: 'คูณชุด', value: 'คูณชุด', autoSubmit: true })
                }
                buttons.push({ label: 'ลอยแพ', value: 'ลอยแพ', autoSubmit: true })
            } else if (hasValidSecondAmount) {
                // มี * และครบ 2 ส่วน - แสดง คูณชุด (ถ้า amount2 = perm3Count) และ ลอยแพ
                const amt2Num = parseInt(amount2, 10)
                if (perm3Count > 1 && amt2Num === perm3Count) {
                    buttons.push({ label: 'คูณชุด', value: 'คูณชุด', autoSubmit: true, isExactPermMatch: true })
                }
                buttons.push({ label: 'ลอยแพ', value: 'ลอยแพ', autoSubmit: true })
            } else {
                // ไม่มี * ในจำนวนเงิน
                buttons.push({ label: 'ลอยแพ', value: 'ลอยแพ', autoSubmit: true })
                if (perm3Count > 1) {
                    buttons.push({ label: 'คูณชุด', value: 'คูณชุด', autoSubmit: true })
                }
            }
        }

        return buttons
    }, [currentInput, topBottomToggle, isLocked, lockedAmount, lotteryType])

    if (!isOpen) return null

    const total = calculatedTotal

    return (
        <div className="write-modal-overlay" data-modal-managed="hook" onClick={handleClose}>
            <div className={`write-modal font-size-${fontSize}`} onClick={e => e.stopPropagation()}>
                {/* Header */}
                <div className="write-modal-header">
                    <div className="header-left">
                        <h3>{modalTitle || (isEditMode ? '✏️ แก้ไขโพย' : '🖊️ เขียนโพย')}</h3>
                        {roundInfo && (
                            <span className="header-round-subtitle">{roundInfo.name}</span>
                        )}
                    </div>

                    <div className="header-center">
                        <div className="font-size-segmented-control" role="group" aria-label="ปรับขนาดตัวอักษร">
                            <button
                                type="button"
                                className={`font-size-btn size-sm ${fontSize === 'sm' ? 'active' : ''}`}
                                onClick={() => handleFontSizeChange('sm')}
                                title="ขนาดตัวอักษร: เล็ก (ปกติ)"
                            >
                                A
                            </button>
                            <button
                                type="button"
                                className={`font-size-btn size-md ${fontSize === 'md' ? 'active' : ''}`}
                                onClick={() => handleFontSizeChange('md')}
                                title="ขนาดตัวอักษร: กลาง"
                            >
                                A
                            </button>
                            <button
                                type="button"
                                className={`font-size-btn size-lg ${fontSize === 'lg' ? 'active' : ''}`}
                                onClick={() => handleFontSizeChange('lg')}
                                title="ขนาดตัวอักษร: ใหญ่"
                            >
                                A
                            </button>
                        </div>
                    </div>

                    <div className="header-right">
                        {isEditMode && editingData?.billId && (
                            <span className="bill-badge">{editingData.billId}</span>
                        )}
                        <button
                            className={`sound-toggle-btn ${soundEnabled ? 'on' : 'off'}`}
                            onClick={toggleSound}
                            title={soundEnabled ? 'ปิดเสียง' : 'เปิดเสียง'}
                        >
                            {soundEnabled ? <FiVolume2 /> : <FiVolumeX />}
                        </button>
                        <button className="close-btn" onClick={handleClose}>
                            <FiX />
                        </button>
                    </div>
                </div>

                {/* Bill Note Row */}
                <div className="write-modal-note-row">
                    <button
                        className="paste-btn-inline"
                        onClick={() => {
                            setShowPasteModal(true)
                            setPasteText('')
                            setIsManualPasteInput(false)
                        }}
                        title="วางเลขจากคลิปบอร์ด (กด + บนคีย์บอร์ด)"
                        aria-label="วางเลขจากคลิปบอร์ด (กด + บนคีย์บอร์ด)"
                    >
                        <FiPlus />
                    </button>
                    <div className="note-input-wrapper">
                        <input
                            ref={noteInputRef}
                            type="text"
                            placeholder="บันทึกช่วยจำ"
                            value={billNote}
                            onChange={e => setBillNote(e.target.value)}
                            onKeyDown={e => {
                                if (e.key === 'Enter') {
                                    e.preventDefault()
                                    e.stopPropagation()
                                    e.target.blur()
                                }
                            }}
                            className="note-input"
                        />
                        {billNote && (
                            <button
                                type="button"
                                className="note-clear-btn"
                                onMouseDown={e => e.preventDefault()}
                                onClick={(e) => {
                                    e.preventDefault()
                                    e.stopPropagation()
                                    setBillNote('')
                                    noteInputRef.current?.focus()
                                }}
                                title="เคลียร์บันทึกช่วยจำ"
                                aria-label="เคลียร์บันทึกช่วยจำ"
                            >
                                <FiX />
                            </button>
                        )}
                    </div>
                    {!isAdvanceTransferMode && (
                    <label
                        title="ชำระเงินแล้ว"
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                            width: '36px',
                            height: '36px',
                            borderRadius: 'var(--radius-md)',
                            border: `2px solid ${isPaid ? 'var(--color-success)' : 'var(--color-border)'}`,
                            background: isPaid ? 'rgba(0, 210, 106, 0.15)' : 'transparent',
                            transition: 'all 0.2s ease',
                            flexShrink: 0
                        }}
                    >
                        <input
                            type="checkbox"
                            checked={isPaid}
                            onChange={e => setIsPaid(e.target.checked)}
                            style={{ display: 'none' }}
                        />
                        <span style={{ fontSize: '1.1rem', color: isPaid ? 'var(--color-success)' : 'var(--color-text-muted)', fontWeight: '600' }}>
                            ฿
                        </span>
                    </label>
                    )}
                    {/* Bonus toggle button */}
                    {bonusSettings && (
                        <label
                            title={bonusActive ? 'แถมเงินแทง (เปิดอยู่)' : 'แถมเงินแทง (ปิด)'}
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                cursor: 'pointer',
                                width: '36px',
                                height: '36px',
                                borderRadius: 'var(--radius-md)',
                                border: `2px solid ${bonusActive ? '#22c55e' : 'var(--color-border)'}`,
                                background: bonusActive ? 'rgba(34, 197, 94, 0.15)' : 'transparent',
                                transition: 'all 0.2s ease',
                                flexShrink: 0
                            }}
                        >
                            <input
                                type="checkbox"
                                checked={bonusActive}
                                onChange={e => setBonusActive(e.target.checked)}
                                style={{ display: 'none' }}
                            />
                            <span style={{ fontSize: '1.1rem', color: bonusActive ? '#22c55e' : 'var(--color-text-muted)' }}>
                                🎁
                            </span>
                        </label>
                    )}
                    {/* Save button for non-dealer mode (user dashboard) */}
                    {!isDealerMode && !success && (
                        <button
                            className="save-btn-inline"
                            onClick={handleSubmit}
                            disabled={lines.length === 0 || submitting}
                        >
                            {submitting ? '...' : 'บันทึก'}
                        </button>
                    )}
                </div>

                {/* Member / Upstream Dealer Selector + Save Button for Dealer Mode */}
                {isDealerMode && allMembers.length > 0 && onMemberChange && (
                    <div className="write-modal-member-row">
                        <label>{selectorLabel}</label>
                        <div className="member-combobox-wrapper" ref={memberComboboxRef}>
                            {!isMemberDropdownOpen ? (
                                <button
                                    type="button"
                                    className="member-combobox-trigger"
                                    onClick={() => {
                                        setIsMemberDropdownOpen(true)
                                        setMemberSearchQuery('')
                                        const currentIndex = allMembers.findIndex(m => m.id === selectedMember?.id)
                                        setHighlightedMemberIndex(currentIndex >= 0 ? currentIndex : 0)
                                        setTimeout(() => {
                                            if (memberSearchInputRef.current) {
                                                memberSearchInputRef.current.focus()
                                                memberSearchInputRef.current.select()
                                            }
                                        }, 50)
                                    }}
                                    title={`กด F4 หรือคลิกเพื่อค้นหา${selectorLabel.replace(':', '')}`}
                                >
                                    <span className="member-selected-name">
                                        {selectedMember?.full_name || selectedMember?.email || selectedMember?.id || selectorPlaceholder}
                                    </span>
                                    <span className="member-shortcut-badge">F4</span>
                                    <span className="member-dropdown-arrow">▼</span>
                                </button>
                            ) : (
                                <div className="member-combobox-active">
                                    <input
                                        ref={memberSearchInputRef}
                                        type="text"
                                        className="member-search-input"
                                        placeholder={selectorSearchPlaceholder}
                                        value={memberSearchQuery}
                                        onChange={(e) => {
                                            setMemberSearchQuery(e.target.value)
                                            setHighlightedMemberIndex(0)
                                        }}
                                        onKeyDown={handleMemberInputKeyDown}
                                    />
                                    <div className="member-dropdown-list" ref={memberDropdownListRef}>
                                        {filteredMembers.length > 0 ? (
                                            filteredMembers.map((member, idx) => (
                                                <div
                                                    key={member.id}
                                                    className={`member-dropdown-item ${idx === highlightedMemberIndex ? 'highlighted' : ''} ${member.id === selectedMember?.id ? 'selected' : ''}`}
                                                    onMouseEnter={() => setHighlightedMemberIndex(idx)}
                                                    onClick={() => handleSelectMember(member)}
                                                >
                                                    <span className="member-item-name">{member.full_name || member.email || member.id}</span>
                                                    {member.phone && <span className="member-item-phone">{member.phone}</span>}
                                                </div>
                                            ))
                                        ) : (
                                            <div className="member-dropdown-empty">{selectorEmptyText}</div>
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>
                        {!success && (
                            <button
                                className="save-btn-inline"
                                onClick={handleSubmit}
                                disabled={lines.length === 0 || submitting}
                            >
                                {submitting ? '...' : 'บันทึก'}
                            </button>
                        )}
                    </div>
                )}
                {selectorStatusNote && (
                    <div style={{ padding: '0 0.75rem 0.45rem', fontSize: '0.78rem' }}>
                        {selectorStatusNote}
                    </div>
                )}
                {/* Save button for dealer mode without members */}
                {isDealerMode && !(allMembers.length > 0 && onMemberChange) && !success && (
                    <div className="write-modal-member-row" style={{ justifyContent: 'flex-end' }}>
                        <button
                            className="save-btn-inline"
                            onClick={handleSubmit}
                            disabled={lines.length === 0 || submitting}
                        >
                            {submitting ? '...' : 'บันทึก'}
                        </button>
                    </div>
                )}

                {/* Lines Display */}
                <div className="write-modal-lines" ref={linesContainerRef}>
                    {lines.length === 0 && !currentInput && (
                        <div className="empty-lines">
                            <p>ยังไม่มีรายการ</p>
                            <p className="hint">กดปุ่มตัวเลขด้านล่างเพื่อเริ่มป้อนข้อมูล</p>
                        </div>
                    )}

                    {lines.map((line, index) => {
                        const parsed = parseLine(line)
                        const hasError = parsed && parsed.error
                        const entries = !hasError ? generateEntries(parsed, null, line, { setPrice, lotteryType }) : []
                        const lineTotal = entries.reduce((sum, e) => sum + applyBonus(e.amount, e.betType), 0)
                        const betPos = entries.length > 0 ? getBetPosition(entries[0].betType) : ''

                        return (
                            <div
                                key={index}
                                ref={(el) => setRowRef(index, el)}
                                className={`line-item ${betPos ? `bet-${betPos}` : ''} ${editingIndex === index ? 'editing' : ''} ${hasError ? 'has-error' : ''} ${dragState.dragging && dragState.fromIndex === index ? 'dragging' : ''} ${dragState.dragging && dragState.overIndex === index && dragState.fromIndex !== index ? 'drag-over' : ''}`}
                                onClick={() => { if (shouldAllowClick()) handleEditLine(index) }}
                                draggable
                                onDragStart={(e) => handleDragStart(e, index)}
                                onDragOver={(e) => handleDragOver(e, index)}
                                onDrop={(e) => handleDrop(e, index)}
                                onDragEnd={handleDragEnd}
                                onTouchStart={(e) => handleTouchStart(e, index)}
                                onTouchMove={handleTouchMove}
                                onTouchEnd={handleTouchEnd}
                                style={{ cursor: 'grab' }}
                            >
                                <div className="line-content">
                                    <span className="line-number">{index + 1}.</span>
                                    <span className="line-text">
                                        {(() => {
                                            // Split line into number part and type part
                                            const typeSuffixes = ['เต็งโต๊ด', 'บนกลับ', 'ล่างกลับ', 'หน้ากลับ', 'ถ่างกลับ', 'คูณชุด', '4ตัวชุด', 'ตรง', 'โต๊ด', 'บน', 'ล่าง', 'กลับ', 'ลอย', 'ลอยบน', 'ลอยล่าง', 'ลอยแพ', 'หน้าบน', 'หน้าล่าง', 'ถ่างบน', 'ถ่างล่าง', 'กลางบน', 'หลังบน', 'หลังล่าง']
                                            for (const suffix of typeSuffixes) {
                                                if (line.endsWith(' ' + suffix)) {
                                                    const numPart = line.slice(0, -(suffix.length + 1))
                                                    return <>{numPart} <span className="type-suffix">{suffix}</span></>
                                                }
                                            }
                                            return line
                                        })()}
                                    </span>
                                    {!hasError && entries.length > 1 && (
                                        <span className="line-expand">({entries.length})</span>
                                    )}
                                    {!hasError && (
                                        <span className="line-total">{currencySymbol}{lineTotal.toLocaleString()}</span>
                                    )}
                                    {hasError && (
                                        <span className="line-error">{parsed.error}</span>
                                    )}
                                </div>
                                <div className="line-actions">
                                    <button
                                        className="action-btn delete"
                                        onClick={(e) => {
                                            e.stopPropagation()
                                            handleDeleteLine(index)
                                        }}
                                        title="ลบ"
                                    >
                                        <FiTrash2 />
                                    </button>
                                </div>
                            </div>
                        )
                    })}

                    {/* Current Input Preview */}
                    {(currentInput || editingIndex !== null) && (
                        <div className="line-item current">
                            <div className="line-content">
                                <span className="line-number">▶</span>
                                <span className="line-text">{currentInput}<span className="cursor">|</span></span>
                            </div>
                            <div className="line-actions">
                                <button
                                    className="action-btn clear"
                                    onClick={(e) => {
                                        e.stopPropagation()
                                        handleClearInputOnly() // Clear input but stay in editing mode
                                    }}
                                    title="เคลียร์ข้อความ"
                                >
                                    <FiX />
                                </button>
                            </div>
                        </div>
                    )}
                </div>

                {/* Total */}
                <div className="write-modal-total">
                    <span className="line-count">{lines.length} รายการ</span>
                    <span className="total-amount">ยอดรวม: {currencySymbol}{total.toLocaleString()}</span>
                </div>

                {/* Error Message */}
                {error && (
                    <div className={`write-modal-error ${isDealerMode && isClosedRoundError ? 'has-action-btn' : ''}`}>
                        <span className="error-text">{error}</span>
                        {isDealerMode && isClosedRoundError && (
                            <button
                                type="button"
                                className="btn-confirm-closed-submit"
                                onClick={handleConfirmForceSubmit}
                                disabled={submitting}
                            >
                                {submitting ? 'กำลังบันทึก...' : 'ยืนยันบันทึก'}
                            </button>
                        )}
                    </div>
                )}

                {/* Number Limit Info */}
                {limitInfo && !error && (
                    <div className="write-modal-error" style={{ background: 'rgba(255, 152, 0, 0.15)', borderColor: 'rgba(255, 152, 0, 0.3)', color: '#ff9800' }}>
                        {limitInfo}
                    </div>
                )}

                {/* Success Message */}
                {success && (
                    <div className="write-modal-success">
                        <FiCheck /> บันทึกสำเร็จ!
                        <button className="new-bill-btn" onClick={handleNewBill}>
                            <FiRefreshCw /> เปิดบิลใหม่
                        </button>
                    </div>
                )}

                {/* Type Buttons Row - moved above number pad */}
                {!success && (
                    <div className="type-buttons-row" data-count={typeButtons.length}>
                        {typeButtons.length > 0 ? (
                            (() => {
                                const defaultIndex = getDefaultButtonIndex(typeButtons)
                                const digitCount = getCurrentDigitCount()
                                return typeButtons.map((btn, index) => (
                                    <button
                                        key={btn.value}
                                        ref={el => typeButtonsRef.current[index] = el}
                                        onClick={() => {
                                            // Set this button as default for current (top/bottom, digitCount)
                                            const eqIdx = currentInput.trim().indexOf('=')
                                            const nums = eqIdx !== -1 ? currentInput.trim().substring(0, eqIdx) : currentInput.trim()
                                            persistDefaultType(nums, btn.value, typeButtons.length)
                                            handleTypeClick(btn.value, btn.autoSubmit)
                                            setFocusedTypeIndex(-1)
                                        }}
                                        onMouseDown={() => handleTypeButtonMouseDown(btn, digitCount)}
                                        onMouseUp={handleTypeButtonMouseUp}
                                        onMouseLeave={handleTypeButtonMouseLeave}
                                        onTouchStart={() => handleTypeButtonMouseDown(btn, digitCount)}
                                        onTouchEnd={handleTypeButtonMouseUp}
                                        onFocus={() => setFocusedTypeIndex(index)}
                                        onBlur={() => setFocusedTypeIndex(-1)}
                                        className={`type-btn ${btn.autoSubmit ? 'auto' : 'manual'} ${focusedTypeIndex === index ? 'focused' : ''} ${index === defaultIndex ? 'default-btn' : ''} ${btn.row === 1 ? 'row-1' : ''} ${btn.row === 2 ? 'row-2' : ''}`}
                                        data-type={btn.label}
                                        data-row={btn.row || ''}
                                        title={`Ctrl+${index + 1}`}
                                    >
                                        <span className="btn-number">{index + 1}</span>{btn.label}
                                    </button>
                                ))
                            })()
                        ) : (
                            <span className="type-placeholder">ป้อนเลขเพื่อเลือกประเภท</span>
                        )}
                    </div>
                )}

                {/* Input Pad */}
                {!success && (
                    <div className="write-modal-pad">
                        {/* Number Pad - 4 columns */}
                        <div className="number-pad-4col">
                            {/* Row 1: 7, 8, 9, ⌫ */}
                            <button type="button" onClick={() => handleNumberClick('7')}>7</button>
                            <button type="button" onClick={() => handleNumberClick('8')}>8</button>
                            <button type="button" onClick={() => handleNumberClick('9')}>9</button>
                            <button type="button" onClick={handleBackspace} className="backspace">⌫</button>

                            {/* Row 2: 4, 5, 6, C */}
                            <button type="button" onClick={() => handleNumberClick('4')}>4</button>
                            <button type="button" onClick={() => handleNumberClick('5')}>5</button>
                            <button type="button" onClick={() => handleNumberClick('6')}>6</button>
                            <button
                                type="button"
                                onClick={handleClear}
                                onTouchStart={() => {
                                    if (lines.length > 0) {
                                        clearLongPressRef.current = setTimeout(() => {
                                            clearLongPressRef.current = 'fired'
                                            playSound('click')
                                            setShowClearAllConfirm(true)
                                        }, 800)
                                    }
                                }}
                                onTouchEnd={() => {
                                    if (clearLongPressRef.current && clearLongPressRef.current !== 'fired') {
                                        clearTimeout(clearLongPressRef.current)
                                    }
                                    clearLongPressRef.current = null
                                }}
                                onMouseDown={() => {
                                    if (lines.length > 0) {
                                        clearLongPressRef.current = setTimeout(() => {
                                            clearLongPressRef.current = 'fired'
                                            playSound('click')
                                            setShowClearAllConfirm(true)
                                        }, 800)
                                    }
                                }}
                                onMouseUp={() => {
                                    if (clearLongPressRef.current && clearLongPressRef.current !== 'fired') {
                                        clearTimeout(clearLongPressRef.current)
                                    }
                                    clearLongPressRef.current = null
                                }}
                                onMouseLeave={() => {
                                    if (clearLongPressRef.current && clearLongPressRef.current !== 'fired') {
                                        clearTimeout(clearLongPressRef.current)
                                    }
                                    clearLongPressRef.current = null
                                }}
                                className="clear"
                            >C</button>

                            {/* Row 3: 1, 2, 3, Toggle บน/ล่าง */}
                            <button type="button" onClick={() => handleNumberClick('1')}>1</button>
                            <button type="button" onClick={() => handleNumberClick('2')}>2</button>
                            <button type="button" onClick={() => handleNumberClick('3')}>3</button>
                            <button
                                onClick={() => {
                                    playSound('click')
                                    setTopBottomToggle(prev => prev === 'top' ? 'bottom' : 'top')
                                }}
                                className={`toggle-btn ${topBottomToggle}`}
                            >
                                {topBottomToggle === 'top' ? 'บน' : 'ล่าง'}
                            </button>

                            {/* Row 4: 0, *, ล็อค, Enter */}
                            <button type="button" onClick={() => handleNumberClick('0')}>0</button>
                            <button
                                type="button"
                                onClick={handleAsteriskClick}
                                disabled={!canInsertAsterisk(currentInput)}
                                className="asterisk-btn"
                                title="ใส่เครื่องหมาย * หลังจำนวนเงิน (เช่น 12=20*) หรือกด Ctrl+Enter"
                            >
                                *
                            </button>
                            <button
                                onClick={handleLockToggle}
                                className={`lock-btn ${isLocked ? 'locked' : 'unlocked'}`}
                                title={isLocked ? `ล็อค: ${lockedAmount} (กด Space เพื่อปลดล็อค)` : 'คลิกเพื่อล็อคจำนวนเงิน (กด Space บนคีย์บอร์ด)'}
                            >
                                {isLocked ? `🔒${lockedAmount}` : '🔓'}
                            </button>
                            <button
                                className="enter-inline"
                                onClick={handleEnter}
                                disabled={!currentInput.trim() && lines.length === 0}
                            >
                                ↵
                            </button>
                        </div>
                    </div>
                )}

                {/* Success Footer - only show close button after success */}
                {success && (
                    <div className="write-modal-footer">
                        <button className="close-btn-footer" onClick={onClose}>
                            ปิด
                        </button>
                    </div>
                )}

                {/* Clear All Confirmation Dialog */}
                {showClearAllConfirm && (
                    <div className="confirm-dialog-overlay">
                        <div className="confirm-dialog">
                            <h3>ยืนยันการล้างทั้งหมด</h3>
                            <p>ต้องการล้างรายการทั้งหมด ({lines.length} รายการ) หรือไม่?</p>
                            <div className="confirm-dialog-buttons">
                                <button className="confirm-btn cancel" onClick={() => setShowClearAllConfirm(false)}>
                                    ยกเลิก
                                </button>
                                <button className="confirm-btn ok" onClick={() => {
                                    setLines([])
                                    setCurrentInput('')
                                    setEditingIndex(null)
                                    setError('')
                                    setLimitInfo('')
                                    setShowClearAllConfirm(false)
                                    playSound('success')
                                }}>
                                    ล้างทั้งหมด
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {/* Close Confirmation Dialog */}
                {showCloseConfirm && (
                    <div className="confirm-dialog-overlay">
                        <div className="confirm-dialog">
                            <h3>ยืนยันการปิด</h3>
                            <p>คุณมีข้อมูลที่ยังไม่ได้บันทึก</p>
                            <p>ต้องการปิดหน้าต่างนี้หรือไม่?</p>
                            <div className="confirm-dialog-buttons">
                                <button className="confirm-btn cancel" onClick={cancelClose}>
                                    ยกเลิก
                                </button>
                                <button className="confirm-btn ok" onClick={confirmClose}>
                                    ปิดเลย
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {/* Paste Numbers Modal */}
                {showPasteModal && (
                    <div className="confirm-dialog-overlay">
                        <div className="paste-modal" onClick={e => e.stopPropagation()}>
                            <div className="paste-modal-header">
                                <h3>วางเลข</h3>
                                <button className="close-btn" onClick={() => {
                                    setShowPasteModal(false)
                                    setPasteText('')
                                    setIsManualPasteInput(false)
                                }}>
                                    <FiX />
                                </button>
                            </div>
                            <div className="paste-modal-body">
                                <div className="paste-modal-hint-row">
                                    <p className="paste-hint">วางข้อความที่มีเลข ระบบจะวิเคราะห์ประเภทอัตโนมัติ</p>
                                    <button
                                        type="button"
                                        className="paste-clear-action-btn"
                                        onClick={handleClearPasteText}
                                        disabled={!pasteText}
                                        title="เคลียร์ข้อความในช่องป้อนข้อมูล"
                                    >
                                        <FiTrash2 /> เคลียร์
                                    </button>
                                </div>
                                <textarea
                                    ref={pasteTextareaRef}
                                    className="paste-textarea"
                                    rows={6}
                                    placeholder={'วางข้อความที่นี่ (Ctrl+V) หรือป้อนตัวเลข...'}
                                    autoFocus
                                    value={pasteText}
                                    onPaste={async (e) => {
                                        const text = e.clipboardData?.getData('text')
                                        if (!text || !text.trim()) return

                                        const cleanText = text.trim()

                                        // Condition 1: ถ้ายังไม่มีการป้อนข้อมูลด้วยมือ ให้ประมวลผลเลยทันที และบันทึก draft ในฟอร์มป้อนข้อมูล
                                        if (!pasteText.trim() && !isManualPasteInput) {
                                            e.preventDefault()
                                            setPasteText(cleanText)
                                            await handlePasteNumbers(cleanText)
                                            return
                                        }

                                        // Condition 2: ถ้ามีการป้อนข้อมูลอยู่แล้ว ให้วางต่อลงใน textarea ต่อจากข้อมูลเดิมในบรรทัดถัดไป และรอการกดปุ่มตกลง
                                        e.preventDefault()
                                        const trimmedPrev = pasteText.replace(/\s+$/, '')
                                        const newText = trimmedPrev ? `${trimmedPrev}\n${cleanText}` : cleanText
                                        setPasteText(newText)
                                        setIsManualPasteInput(true)
                                        setTimeout(() => {
                                            if (pasteTextareaRef.current) {
                                                pasteTextareaRef.current.selectionStart = newText.length
                                                pasteTextareaRef.current.selectionEnd = newText.length
                                                pasteTextareaRef.current.focus()
                                            }
                                        }, 0)
                                    }}
                                    onChange={e => {
                                        setPasteText(e.target.value)
                                        setIsManualPasteInput(true)
                                    }}
                                    onKeyDown={e => {
                                        const isEnter = e.key === 'Enter' || e.code === 'Enter' || e.code === 'NumpadEnter' || e.keyCode === 13
                                        if ((e.ctrlKey || e.metaKey) && isEnter) {
                                            e.preventDefault()
                                            e.stopPropagation()
                                            if (pasteText.trim()) {
                                                handlePasteNumbers()
                                            }
                                        }
                                    }}
                                />
                                <div className="paste-modal-status-row">
                                    <span className={`paste-line-count ${pasteLineCount > 0 ? 'has-lines' : 'is-empty'}`}>
                                        {pasteLineCount} บรรทัด
                                    </span>
                                </div>
                            </div>
                            <div className="paste-modal-footer">
                                <button
                                    type="button"
                                    className="paste-btn-cancel"
                                    onClick={() => {
                                        setShowPasteModal(false)
                                        setPasteText('')
                                        setIsManualPasteInput(false)
                                    }}
                                >
                                    ยกเลิก
                                </button>
                                <button
                                    type="button"
                                    className="paste-btn-submit"
                                    onClick={() => handlePasteNumbers()}
                                    disabled={!pasteText.trim()}
                                    title="ตกลง หรือกด Ctrl+Enter เพื่อบันทึก"
                                >
                                    <FiCheck /> ตกลง <span className="paste-submit-kbd">Ctrl+↵</span>
                                </button>
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </div>
    )
}
