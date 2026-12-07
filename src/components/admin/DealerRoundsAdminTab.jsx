import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { supabase, fetchAllRows } from '../../lib/supabase'
import { useToast } from '../../contexts/ToastContext'
import DeleteRoundConfirmModal from './DeleteRoundConfirmModal'
import BulkCleanupConfirmModal from './BulkCleanupConfirmModal'
import {
    FiCalendar,
    FiUser,
    FiClock,
    FiDatabase,
    FiTrash2,
    FiRefreshCw,
    FiSearch,
    FiX,
    FiAlertTriangle,
    FiCheckCircle,
    FiArchive,
    FiLayers,
    FiEdit2,
    FiShield,
    FiCheck,
    FiLock,
    FiEye,
    FiEyeOff,
    FiFilter
} from 'react-icons/fi'
import './DealerRoundsAdminTab.css'

export function formatRoundDate(round) {
    if (!round) return '-'
    const dateVal = round.close_time || round.round_date
    if (!dateVal) return '-'
    return new Date(dateVal).toLocaleDateString('th-TH', {
        day: 'numeric',
        month: 'short',
        year: 'numeric'
    })
}

export function getRoundDateISO(round) {
    if (!round) return ''
    const dateVal = round.close_time || round.round_date
    if (!dateVal) return ''
    const d = new Date(dateVal)
    if (isNaN(d.getTime())) return ''

    const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Bangkok',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    })
    return formatter.format(d)
}

export function getTodayDateString() {
    const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Bangkok',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    })
    return formatter.format(new Date())
}

export function formatDateValueThai(dateStr) {
    if (!dateStr) return ''
    const parts = dateStr.split('-').map(Number)
    if (parts.length !== 3 || parts.some(isNaN)) return dateStr
    const [y, m, d] = parts
    const dateObj = new Date(y, m - 1, d)
    return dateObj.toLocaleDateString('th-TH', {
        day: 'numeric',
        month: 'short',
        year: 'numeric'
    })
}

export function isEffectiveRoundAnnounced(round) {
    if (!round) return false
    return round.status === 'announced' || round.is_result_announced === true
}

export function isEffectiveRoundClosed(round) {
    if (!round) return false
    if (isEffectiveRoundAnnounced(round)) return false
    if (round.status === 'closed') return true
    if (round.close_time) {
        return new Date() > new Date(round.close_time)
    }
    return false
}

export function isEffectiveRoundOpen(round) {
    if (!round) return false
    if (isEffectiveRoundAnnounced(round)) return false
    return !isEffectiveRoundClosed(round)
}

export function getRoundFinancialMetrics(round) {
    if (!round) {
        return {
            totalAmt: 0,
            totalComm: 0,
            totalPayout: 0,
            transferredAmt: 0,
            upstreamComm: 0,
            upstreamWin: 0,
            netProfit: 0,
            netPending: 0,
            isProfit: false,
            isLoss: false,
            isNeutral: true
        }
    }
    const totalAmt = Number(round.total_amount) || 0
    const totalComm = Number(round.total_commission) || 0
    const totalPayout = Number(round.total_payout) || 0
    const transferredAmt = Number(round.transferred_amount) || 0
    const upstreamComm = Number(round.upstream_commission) || 0
    const upstreamWin = Number(round.upstream_winnings) || 0
    const netProfit = round.net_profit !== undefined && round.net_profit !== null
        ? Number(round.net_profit)
        : ((totalAmt - totalComm - totalPayout) + (-transferredAmt + upstreamComm + upstreamWin))
    const netPending = (totalAmt - totalComm) + (-transferredAmt + upstreamComm)

    return {
        totalAmt,
        totalComm,
        totalPayout,
        transferredAmt,
        upstreamComm,
        upstreamWin,
        netProfit,
        netPending,
        isProfit: netProfit > 0,
        isLoss: netProfit < 0,
        isNeutral: netProfit === 0
    }
}

const NUMBER_FIELD_LABELS = {
    '6_top': 'รางวัลที่ 1',
    '4_set': '4 ตัวชุด',
    '3_top': '3 ตัวบน/ตรง',
    '2_top': '2 ตัวบน',
    '2_bottom': '2 ตัวล่าง'
}

function formatThaiDateTime(dateVal) {
    if (!dateVal) return '-'
    const d = new Date(dateVal)
    if (isNaN(d.getTime())) return '-'
    return d.toLocaleString('th-TH', {
        day: 'numeric',
        month: 'short',
        year: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Bangkok'
    })
}

function extractCentralWinningNumbers(centralResult, lotteryType) {
    if (!centralResult) return null
    const all = centralResult.win_number_all || {}
    if (lotteryType === 'thai') {
        const six = all['6_top'] || centralResult.primary_number || ''
        const top3 = all['3_top'] || centralResult.win_number_3_top || (six.length >= 3 ? six.slice(-3) : '')
        const top2 = all['2_top'] || (six.length >= 2 ? six.slice(-2) : (top3.length >= 2 ? top3.slice(-2) : ''))
        const bot2 = all['2_bottom'] || centralResult.win_number_2_bottom || centralResult.secondary_number || ''
        const bot3 = Array.isArray(all['3_bottom'])
            ? all['3_bottom']
            : (Array.isArray(centralResult.three_digit_sets) ? centralResult.three_digit_sets : [])
        return { '6_top': six, '3_top': top3, '2_top': top2, '2_bottom': bot2, '3_bottom': bot3 }
    }
    if (lotteryType === 'lao') {
        const set4 = all['4_set'] || centralResult.primary_number || ''
        return {
            '4_set': set4,
            '3_top': all['3_top'] || centralResult.win_number_3_top || (set4.length >= 3 ? set4.slice(-3) : ''),
            '2_top': all['2_top'] || (set4.length >= 2 ? set4.slice(-2) : ''),
            '2_bottom': all['2_bottom'] || centralResult.win_number_2_bottom || (set4.length >= 2 ? set4.slice(0, 2) : '')
        }
    }
    if (lotteryType === 'hanoi') {
        const set4 = all['4_set'] || centralResult.primary_number || ''
        return {
            '4_set': set4,
            '3_top': all['3_top'] || centralResult.win_number_3_top || (set4.length >= 3 ? set4.slice(-3) : ''),
            '2_top': all['2_top'] || (set4.length >= 2 ? set4.slice(-2) : ''),
            '2_bottom': all['2_bottom'] || centralResult.win_number_2_bottom || centralResult.secondary_number || ''
        }
    }
    if (lotteryType === 'stock') {
        return {
            '2_top': all['2_top'] || centralResult.primary_number || '',
            '2_bottom': all['2_bottom'] || centralResult.win_number_2_bottom || centralResult.secondary_number || ''
        }
    }
    return null
}

function compareRoundWithCentral(round, centralResult) {
    if (!isEffectiveRoundAnnounced(round) || !round.winning_numbers || !centralResult) {
        return { mismatch: false, diffs: [] }
    }
    const centralNumbers = extractCentralWinningNumbers(centralResult, round.lottery_type)
    if (!centralNumbers) return { mismatch: false, diffs: [] }

    const fieldsByType = {
        thai: ['6_top', '3_top', '2_bottom'],
        lao: ['4_set', '3_top', '2_top', '2_bottom'],
        hanoi: ['4_set', '3_top', '2_top', '2_bottom'],
        stock: ['2_top', '2_bottom']
    }
    const fields = fieldsByType[round.lottery_type] || ['3_top', '2_top', '2_bottom']
    const diffs = []

    fields.forEach(field => {
        const roundVal = String(round.winning_numbers[field] || '').trim()
        const centralVal = String(centralNumbers[field] || '').trim()
        if (roundVal && centralVal && roundVal !== centralVal) {
            diffs.push({
                field,
                label: NUMBER_FIELD_LABELS[field] || field,
                roundVal,
                centralVal
            })
        }
    })

    return { mismatch: diffs.length > 0, diffs }
}

function getWinningDisplayColumns(wn) {
    if (!wn || typeof wn !== 'object') return []
    const cols = []
    if (wn['6_top']) cols.push({ key: '6_top', label: 'รางวัลที่ 1', value: wn['6_top'] })
    if (wn['4_set']) cols.push({ key: '4_set', label: '4 ตัว', value: wn['4_set'] })
    if (wn['3_top']) cols.push({ key: '3_top', label: '3 ตัวบน', value: wn['3_top'] })
    if (wn['2_top']) cols.push({ key: '2_top', label: '2 ตัวบน', value: wn['2_top'] })
    if (wn['2_bottom']) cols.push({ key: '2_bottom', label: '2 ตัวล่าง', value: wn['2_bottom'] })
    return cols
}

function formatDealerPackageInfo(sub) {
    if (!sub) {
        return { name: 'ไม่มีแพ็คเกจ', detail: 'ไม่คิดค่าธรรมเนียม', isFree: true }
    }
    const pkg = sub.subscription_packages || sub.package_snapshot || {}
    const model = pkg.billing_model || sub.billing_model
    const name = pkg.name || 'แพ็คเกจ'

    if (model === 'profit_percentage') {
        const rate = Number(pkg.profit_percentage_rate || 0)
        return rate <= 0
            ? { name, detail: 'ฟรี (0% จากกำไร)', isFree: true }
            : { name, detail: `${rate}% จากกำไร`, isFree: false }
    }
    if (model === 'percentage') {
        const rate = Number(pkg.percentage_rate || 0)
        return rate <= 0
            ? { name, detail: 'ฟรี (0% จากยอดขาย)', isFree: true }
            : { name, detail: `${rate}% จากยอดขาย`, isFree: false }
    }
    if (model === 'free') {
        return { name, detail: 'แพ็คเกจฟรี', isFree: true }
    }
    if (model === 'fixed' || model === 'monthly' || model === 'yearly' || model === 'package' || model === 'per_device') {
        const price = Number(pkg.monthly_price ?? pkg.yearly_price ?? pkg.price ?? 0)
        return price === 0
            ? { name, detail: 'แพ็คเกจฟรี', isFree: true }
            : { name, detail: 'เหมาจ่าย', isFree: false }
    }
    return { name, detail: model || '-', isFree: false }
}

function summarizeWinningNumbers(wn) {
    if (!wn || typeof wn !== 'object') return '-'
    const parts = []
    if (wn['6_top']) parts.push(`ที่1: ${wn['6_top']}`)
    else if (wn['4_set']) parts.push(`4ตัว: ${wn['4_set']}`)
    if (wn['3_top']) parts.push(`3บน: ${wn['3_top']}`)
    if (wn['2_top']) parts.push(`2บน: ${wn['2_top']}`)
    if (wn['2_bottom']) parts.push(`2ล่าง: ${wn['2_bottom']}`)
    return parts.length > 0 ? parts.join(' | ') : '-'
}

export function computeOverviewStats(rounds = [], centralMap = null) {
    let totalRounds = rounds.length
    let openRounds = 0
    let closedRounds = 0
    let announcedRounds = 0
    let dealerDeletedRounds = 0
    let auditLockedRounds = 0
    let suspiciousRounds = 0
    let totalSubmissions = 0
    let totalBills = 0
    let totalAmount = 0

    rounds.forEach(r => {
        const isAnnounced = isEffectiveRoundAnnounced(r)
        if (isAnnounced) {
            announcedRounds++
        } else if (isEffectiveRoundClosed(r)) {
            closedRounds++
        } else {
            openRounds++
        }

        if (r.dealer_deleted_at) {
            dealerDeletedRounds++
        }
        if (r.audit_locked_at) {
            auditLockedRounds++
        }

        const centralKey = `${r.lottery_type}_${getRoundDateISO(r)}`
        const centralCmp = centralMap ? compareRoundWithCentral(r, centralMap.get(centralKey)) : { mismatch: false }
        if ((Number(r.result_edit_count) || 0) > 0 || centralCmp.mismatch) {
            suspiciousRounds++
        }

        totalSubmissions += Number(r.submission_count) || 0
        totalBills += Number(r.bill_count) || 0
        totalAmount += Number(r.total_amount) || 0
    })

    return {
        totalRounds,
        openRounds,
        closedRounds,
        announcedRounds,
        dealerDeletedRounds,
        auditLockedRounds,
        suspiciousRounds,
        totalSubmissions,
        totalBills,
        totalAmount
    }
}

const ROUND_LOTTERY_TYPE_ORDER = ['thai', 'lao', 'hanoi', 'stock', 'yeekee', 'other']
const ROUND_LOTTERY_TYPE_LABELS = {
    thai: 'หวยไทย',
    lao: 'หวยลาว',
    hanoi: 'หวยฮานอย',
    stock: 'หวยหุ้น',
    yeekee: 'จับยี่กี่',
    other: 'หวยอื่นๆ'
}

export function getAvailableRoundLotteryTypes(rounds = [], dealerId = 'all') {
    const counts = new Map()
    for (const r of rounds || []) {
        if (dealerId !== 'all' && r.dealer_id !== dealerId) continue
        const lt = r.lottery_type
        if (!lt) continue
        counts.set(lt, (counts.get(lt) || 0) + 1)
    }

    return [...counts.entries()]
        .sort(([a], [b]) => {
            const idxA = ROUND_LOTTERY_TYPE_ORDER.indexOf(a)
            const idxB = ROUND_LOTTERY_TYPE_ORDER.indexOf(b)
            if (idxA !== -1 && idxB !== -1) return idxA - idxB
            if (idxA !== -1) return -1
            if (idxB !== -1) return 1
            return a.localeCompare(b)
        })
        .map(([type, count]) => ({
            type,
            label: ROUND_LOTTERY_TYPE_LABELS[type] || type,
            count
        }))
}

export function filterRounds(
    rounds = [],
    {
        dealerId = 'all',
        lotteryTypeFilter = 'all',
        roundModeFilter = 'all',
        statusFilter = 'all',
        searchTerm = '',
        dateFilterType = 'all',
        dateFilterValue = '',
        centralMap = null
    } = {}
) {
    return rounds.filter(r => {
        // 1. Filter by Dealer
        if (dealerId !== 'all' && r.dealer_id !== dealerId) {
            return false
        }

        // 1b. Filter by Lottery Type
        if (lotteryTypeFilter !== 'all' && r.lottery_type !== lotteryTypeFilter) {
            return false
        }

        // 1c. Filter by Real vs Test Round
        if (roundModeFilter === 'real' && r.is_test_round === true) {
            return false
        }
        if (roundModeFilter === 'test' && r.is_test_round !== true) {
            return false
        }

        // 2. Filter by Status
        const isAnnounced = isEffectiveRoundAnnounced(r)
        const isClosed = isEffectiveRoundClosed(r)
        if (statusFilter === 'open') {
            if (isAnnounced || isClosed) return false
        } else if (statusFilter === 'closed') {
            if (isAnnounced || !isClosed) return false
        } else if (statusFilter === 'announced') {
            if (!isAnnounced) return false
        } else if (statusFilter === 'dealer_deleted') {
            if (!r.dealer_deleted_at) return false
        } else if (statusFilter === 'audit_locked') {
            if (!r.audit_locked_at) return false
        } else if (statusFilter === 'suspicious') {
            const centralKey = `${r.lottery_type}_${getRoundDateISO(r)}`
            const centralCmp = centralMap ? compareRoundWithCentral(r, centralMap.get(centralKey)) : { mismatch: false }
            if ((Number(r.result_edit_count) || 0) <= 0 && !centralCmp.mismatch) return false
        }

        // 3. Filter by Round Date (based on close_time, fallback to round_date)
        if (dateFilterType !== 'all' && dateFilterValue) {
            const roundDateISO = getRoundDateISO(r)
            if (roundDateISO) {
                if (dateFilterType === 'before') {
                    if (roundDateISO >= dateFilterValue) return false
                } else if (dateFilterType === 'exact') {
                    if (roundDateISO !== dateFilterValue) return false
                }
            } else {
                return false
            }
        }

        // 4. Filter by Search Term
        if (searchTerm.trim() !== '') {
            const term = searchTerm.toLowerCase().trim()
            const matchName = (r.lottery_name || '').toLowerCase().includes(term)
            const matchType = (r.lottery_type || '').toLowerCase().includes(term)
            const matchDealer = (r.dealer_name || '').toLowerCase().includes(term)
            const matchEmail = (r.dealer_email || '').toLowerCase().includes(term)
            if (!matchName && !matchType && !matchDealer && !matchEmail) {
                return false
            }
        }

        return true
    }).sort((a, b) => {
        const timeA = new Date(a.close_time || a.round_date).getTime() || 0
        const timeB = new Date(b.close_time || b.round_date).getTime() || 0
        return timeB - timeA
    })
}

export default function DealerRoundsAdminTab({ currentUser }) {
    const { toast } = useToast()
    const [rounds, setRounds] = useState([])
    const [dealers, setDealers] = useState([])
    const [selectedDealerId, setSelectedDealerId] = useState('all')
    const [lotteryTypeFilter, setLotteryTypeFilter] = useState('all')
    const [roundModeFilter, setRoundModeFilter] = useState('all') // 'all' | 'real' | 'test'
    const [statusFilter, setStatusFilter] = useState('all')
    const [searchTerm, setSearchTerm] = useState('')
    const [dateFilterType, setDateFilterType] = useState('all') // 'all' | 'before' | 'exact'
    const [dateFilterValue, setDateFilterValue] = useState('')
    const [loading, setLoading] = useState(true)
    const [refreshing, setRefreshing] = useState(false)

    // Handle date filter type change
    const handleDateFilterTypeChange = (newType) => {
        setDateFilterType(newType)
        if (newType !== 'all' && !dateFilterValue) {
            setDateFilterValue(getTodayDateString())
        }
    }

    const selectedDealerObj = useMemo(() => {
        return dealers.find(d => d.id === selectedDealerId)
    }, [dealers, selectedDealerId])

    const selectedDealerName = selectedDealerObj ? selectedDealerObj.full_name : 'ทุก Dealer'

    // Modal states
    const [deletingRound, setDeletingRound] = useState(null)
    const [isDeleting, setIsDeleting] = useState(false)
    const [showBulkModal, setShowBulkModal] = useState(false)
    const [isCleaning, setIsCleaning] = useState(false)
    const [showPurgeTestModal, setShowPurgeTestModal] = useState(false)
    const [isPurgingTest, setIsPurgingTest] = useState(false)

    // Audit & Recalculate Modal + Central results comparison
    const [centralResults, setCentralResults] = useState([])
    const [dealerSubs, setDealerSubs] = useState([])
    const [auditingRound, setAuditingRound] = useState(null)
    const [auditForm, setAuditForm] = useState({
        '6_top': '',
        '4_set': '',
        '2_top': '',
        '2_bottom': '',
        '3_bottom_1': '',
        '3_bottom_2': '',
        '3_bottom_3': '',
        '3_bottom_4': ''
    })
    const [auditRecalculateFee, setAuditRecalculateFee] = useState(true)
    const [auditBlockIfInsufficient, setAuditBlockIfInsufficient] = useState(true)
    const [isAuditing, setIsAuditing] = useState(false)
    const [restoringRoundId, setRestoringRoundId] = useState(null)

    const isFetchingRoundsRef = useRef(false)

    // Fetch data
    const fetchAllData = useCallback(async (isSilent = false) => {
        if (isFetchingRoundsRef.current) return
        isFetchingRoundsRef.current = true
        if (!isSilent) setLoading(true)
        else setRefreshing(true)

        try {
            // 1. Fetch dealers list
            const { data: dealerData, error: dealerError } = await supabase
                .from('profiles')
                .select('id, full_name, email, role')
                .eq('role', 'dealer')
                .order('full_name', { ascending: true })

            if (!dealerError && dealerData) {
                setDealers(dealerData)
            }

            // 2. Fetch dealer rounds, central lottery results & dealer packages
            let [roundsRes, centralRes, subsRes] = await Promise.all([
                supabase.rpc('superadmin_get_dealer_rounds', { p_dealer_id: null }),
                fetchAllRows((from, to) =>
                    supabase
                        .from('central_lottery_results')
                        .select('*')
                        .order('round_date', { ascending: false })
                        .range(from, to)
                ),
                supabase
                    .from('dealer_subscriptions')
                    .select('*, subscription_packages (*)')
                    .order('created_at', { ascending: false })
            ])

            // Retry once on transient network/auth-refresh hiccup
            if (roundsRes.error) {
                await new Promise(resolve => setTimeout(resolve, 800))
                roundsRes = await supabase.rpc('superadmin_get_dealer_rounds', { p_dealer_id: null })
            }

            if (roundsRes.error) {
                console.error('Error fetching dealer rounds:', roundsRes.error)
                toast.error('ไม่สามารถโหลดข้อมูลรอบหวยได้: ' + (roundsRes.error.message || ''))
            } else {
                setRounds(roundsRes.data || [])
            }

            if (!centralRes.error && centralRes.data) {
                setCentralResults(centralRes.data)
            }
            if (!subsRes.error && subsRes.data) {
                setDealerSubs(subsRes.data)
            }
        } catch (err) {
            console.error('Unexpected error fetching rounds:', err)
            toast.error('เกิดข้อผิดพลาดในการเชื่อมต่อข้อมูล')
        } finally {
            isFetchingRoundsRef.current = false
            setLoading(false)
            setRefreshing(false)
        }
    }, [toast])

    useEffect(() => {
        fetchAllData()
    }, [fetchAllData])

    const centralMap = useMemo(() => {
        const map = new Map()
        ;(centralResults || []).forEach(cr => {
            if (!cr.lottery_type || !cr.round_date) return
            const key = `${cr.lottery_type}_${cr.round_date}`
            if (!map.has(key) || cr.is_verified) {
                map.set(key, cr)
            }
        })
        return map
    }, [centralResults])

    const packageByDealerId = useMemo(() => {
        const map = new Map()
        ;(dealerSubs || []).forEach(sub => {
            if (!sub.dealer_id) return
            const existing = map.get(sub.dealer_id)
            const isCurrActive = ['active', 'trial'].includes(sub.status)
            const isPrevActive = existing && ['active', 'trial'].includes(existing.status)
            if (!existing || (!isPrevActive && isCurrActive)) {
                map.set(sub.dealer_id, sub)
            }
        })
        return map
    }, [dealerSubs])

    // Calculate overview statistics
    const stats = useMemo(() => computeOverviewStats(rounds, centralMap), [rounds, centralMap])

    const availableLotteryTypes = useMemo(
        () => getAvailableRoundLotteryTypes(rounds, selectedDealerId),
        [rounds, selectedDealerId]
    )
    const effectiveLotteryTypeFilter = availableLotteryTypes.some(t => t.type === lotteryTypeFilter)
        ? lotteryTypeFilter
        : 'all'

    // Filtered rounds based on controls
    const filteredRounds = useMemo(() => {
        return filterRounds(rounds, {
            dealerId: selectedDealerId,
            lotteryTypeFilter: effectiveLotteryTypeFilter,
            roundModeFilter,
            statusFilter,
            searchTerm,
            dateFilterType,
            dateFilterValue,
            centralMap
        })
    }, [rounds, selectedDealerId, effectiveLotteryTypeFilter, roundModeFilter, statusFilter, searchTerm, dateFilterType, dateFilterValue, centralMap])

    // Test rounds in current scope (for bulk cleanup of leftover test rounds)
    const testRoundsInScope = useMemo(() => {
        return rounds.filter(r => {
            if (!r.is_test_round) return false
            if (selectedDealerId !== 'all' && r.dealer_id !== selectedDealerId) return false
            if (effectiveLotteryTypeFilter !== 'all' && r.lottery_type !== effectiveLotteryTypeFilter) return false
            if (dateFilterType !== 'all' && dateFilterValue) {
                const rDate = getRoundDateISO(r)
                if (rDate) {
                    if (dateFilterType === 'before' && rDate >= dateFilterValue) return false
                    if (dateFilterType === 'exact' && rDate !== dateFilterValue) return false
                } else {
                    return false
                }
            }
            return true
        })
    }, [rounds, selectedDealerId, effectiveLotteryTypeFilter, dateFilterType, dateFilterValue])

    const totalTestSubsInScope = useMemo(() => {
        return testRoundsInScope.reduce((sum, r) => sum + (Number(r.submission_count) || 0), 0)
    }, [testRoundsInScope])

    // Announced rounds count in current scope (for bulk clean)
    const announcedInScope = useMemo(() => {
        return rounds.filter(r => {
            if (selectedDealerId !== 'all' && r.dealer_id !== selectedDealerId) return false
            if (r.audit_locked_at) return false
            if (dateFilterType !== 'all' && dateFilterValue) {
                const rDate = getRoundDateISO(r)
                if (rDate) {
                    if (dateFilterType === 'before' && rDate >= dateFilterValue) return false
                    if (dateFilterType === 'exact' && rDate !== dateFilterValue) return false
                } else {
                    return false
                }
            }
            return r.status === 'announced' || r.is_result_announced === true
        })
    }, [rounds, selectedDealerId, dateFilterType, dateFilterValue])

    const totalAnnouncedSubsInScope = useMemo(() => {
        return announcedInScope.reduce((sum, r) => sum + (Number(r.submission_count) || 0), 0)
    }, [announcedInScope])

    const dateScopeText = useMemo(() => {
        if (dateFilterType === 'before' && dateFilterValue) {
            return `ก่อนวันที่ ${formatDateValueThai(dateFilterValue)}`
        }
        if (dateFilterType === 'exact' && dateFilterValue) {
            return `เฉพาะวันที่ ${formatDateValueThai(dateFilterValue)}`
        }
        return ''
    }, [dateFilterType, dateFilterValue])

    // Handle single round deletion
    const handleConfirmDelete = async () => {
        if (!deletingRound) return
        setIsDeleting(true)

        try {
            const { data, error } = await supabase.rpc('superadmin_delete_round', {
                p_round_id: deletingRound.id
            })

            if (error) {
                throw error
            }

            const deletedSubs = data?.deleted_submissions ?? (deletingRound.submission_count || 0)
            const wasArchived = data?.archived ? 'และจัดเก็บสรุปยอดลงประวัติแล้ว' : ''

            toast.success(`ลบงวด ${deletingRound.lottery_name || deletingRound.lottery_type} สำเร็จ! ล้างข้อมูลโพยออกไป ${deletedSubs.toLocaleString()} รายการ ${wasArchived}`)
            setDeletingRound(null)
            fetchAllData(true)
        } catch (err) {
            console.error('Error deleting round:', err)
            toast.error('เกิดข้อผิดพลาดในการลบงวด: ' + (err.message || ''))
        } finally {
            setIsDeleting(false)
        }
    }

    // Handle bulk cleanup
    const handleConfirmBulkCleanup = async () => {
        setIsCleaning(true)
        try {
            const dealerParam = selectedDealerId === 'all' ? null : selectedDealerId
            const roundIds = announcedInScope.map(r => r.id)

            const { data, error } = await supabase.rpc('superadmin_bulk_cleanup_announced_rounds', {
                p_dealer_id: dealerParam,
                p_round_ids: roundIds
            })

            if (error) {
                throw error
            }

            const roundsDeleted = data?.rounds_deleted || announcedInScope.length
            const subsDeleted = data?.total_submissions_deleted || totalAnnouncedSubsInScope

            toast.success(`ล้างงวดที่ประกาศผลแล้วสำเร็จ ${roundsDeleted} งวด! ลบข้อมูลโพยทั้งหมด ${subsDeleted.toLocaleString()} รายการออกจากฐานข้อมูล`)
            setShowBulkModal(false)
            fetchAllData(true)
        } catch (err) {
            console.error('Error in bulk cleanup:', err)
            toast.error('เกิดข้อผิดพลาดในการล้างงวด: ' + (err.message || ''))
        } finally {
            setIsCleaning(false)
        }
    }

    // Handle bulk purge of test rounds (hard deletes immediately without archiving)
    const handleConfirmPurgeTestRounds = async () => {
        if (testRoundsInScope.length === 0) return
        setIsPurgingTest(true)
        try {
            let deletedCount = 0
            let deletedSubs = 0
            for (const r of testRoundsInScope) {
                const { data, error } = await supabase.rpc('dealer_delete_round', {
                    p_round_id: r.id
                })
                if (error) throw error
                deletedCount += 1
                deletedSubs += Number(data?.deleted_submissions ?? r.submission_count ?? 0)
            }
            toast.success(`ล้างงวดทดลองสำเร็จ ${deletedCount} งวด! ลบข้อมูลโพยทดลองออกไป ${deletedSubs.toLocaleString()} รายการ`)
            setShowPurgeTestModal(false)
            fetchAllData(true)
        } catch (err) {
            console.error('Error purging test rounds:', err)
            toast.error('เกิดข้อผิดพลาดในการล้างงวดทดลอง: ' + (err.message || ''))
        } finally {
            setIsPurgingTest(false)
        }
    }

    const handleRestoreRound = async (round) => {
        if (!round) return
        setRestoringRoundId(round.id)
        try {
            const { error } = await supabase.rpc('superadmin_restore_dealer_round', {
                p_round_id: round.id,
                p_read_only: true
            })
            if (error) throw error
            toast.success(`ส่งคืนงวด "${round.lottery_name || round.lottery_type}" ให้เจ้ามือตรวจสอบแบบอ่านอย่างเดียวแล้ว`)
            fetchAllData(true)
        } catch (err) {
            console.error('Error restoring round:', err)
            toast.error('ส่งคืนงวดไม่สำเร็จ: ' + (err.message || ''))
        } finally {
            setRestoringRoundId(null)
        }
    }

    const handleHideRoundFromDealer = async (round) => {
        if (!round) return
        setRestoringRoundId(round.id)
        try {
            const { error } = await supabase.rpc('superadmin_hide_dealer_round', {
                p_round_id: round.id
            })
            if (error) throw error
            toast.success(`ซ่อนงวด "${round.lottery_name || round.lottery_type}" กลับจากหน้าเจ้ามือแล้ว`)
            fetchAllData(true)
        } catch (err) {
            console.error('Error hiding round:', err)
            toast.error('ซ่อนงวดไม่สำเร็จ: ' + (err.message || ''))
        } finally {
            setRestoringRoundId(null)
        }
    }

    const openAuditModal = (round) => {
        const wn = round?.winning_numbers || {}
        setAuditingRound(round)
        setAuditForm({
            '6_top': wn['6_top'] || '',
            '4_set': wn['4_set'] || '',
            '2_top': wn['2_top'] || '',
            '2_bottom': wn['2_bottom'] || '',
            '3_bottom_1': wn['3_bottom']?.[0] || '',
            '3_bottom_2': wn['3_bottom']?.[1] || '',
            '3_bottom_3': wn['3_bottom']?.[2] || '',
            '3_bottom_4': wn['3_bottom']?.[3] || ''
        })
        setAuditRecalculateFee(true)
        setAuditBlockIfInsufficient(true)
    }

    const fillAuditFromCentral = () => {
        if (!auditingRound) return
        const centralKey = `${auditingRound.lottery_type}_${getRoundDateISO(auditingRound)}`
        const central = centralMap.get(centralKey)
        const extracted = extractCentralWinningNumbers(central, auditingRound.lottery_type)
        if (!extracted) {
            toast.error('ไม่พบข้อมูลผลกลางที่ตรงกับงวดนี้')
            return
        }
        setAuditForm({
            '6_top': extracted['6_top'] || '',
            '4_set': extracted['4_set'] || '',
            '2_top': extracted['2_top'] || '',
            '2_bottom': extracted['2_bottom'] || '',
            '3_bottom_1': extracted['3_bottom']?.[0] || '',
            '3_bottom_2': extracted['3_bottom']?.[1] || '',
            '3_bottom_3': extracted['3_bottom']?.[2] || '',
            '3_bottom_4': extracted['3_bottom']?.[3] || ''
        })
        toast.info('ดึงเลขจากผลกลางมาใส่ในฟอร์มแล้ว')
    }

    const buildAuditWinningNumbers = () => {
        if (!auditingRound) return {}
        const lt = auditingRound.lottery_type
        if (lt === 'thai') {
            const six = auditForm['6_top'].trim()
            return {
                '6_top': six,
                '2_top': six.length >= 2 ? six.slice(-2) : auditForm['2_top'].trim(),
                '3_top': six.length >= 3 ? six.slice(-3) : '',
                '2_bottom': auditForm['2_bottom'].trim(),
                '3_bottom': [
                    auditForm['3_bottom_1'].trim(),
                    auditForm['3_bottom_2'].trim(),
                    auditForm['3_bottom_3'].trim(),
                    auditForm['3_bottom_4'].trim()
                ].filter(n => n.length === 3)
            }
        }
        if (lt === 'lao') {
            const set4 = auditForm['4_set'].trim()
            return {
                '4_set': set4,
                '2_top': set4.length >= 2 ? set4.slice(-2) : '',
                '2_bottom': set4.length >= 2 ? set4.slice(0, 2) : '',
                '3_top': set4.length >= 3 ? set4.slice(-3) : ''
            }
        }
        if (lt === 'hanoi') {
            const set4 = auditForm['4_set'].trim()
            return {
                '4_set': set4,
                '2_top': set4.length >= 2 ? set4.slice(-2) : '',
                '2_bottom': auditForm['2_bottom'].trim(),
                '3_top': set4.length >= 3 ? set4.slice(-3) : ''
            }
        }
        if (lt === 'stock') {
            return {
                '2_top': auditForm['2_top'].trim(),
                '2_bottom': auditForm['2_bottom'].trim()
            }
        }
        return {}
    }

    const handleConfirmAuditRecalculate = async () => {
        if (!auditingRound) return
        const lt = auditingRound.lottery_type
        if (lt === 'thai' && auditForm['6_top'].trim().length !== 6) {
            toast.error('กรุณากรอกเลขรางวัลที่ 1 (6 หลัก)')
            return
        }
        if ((lt === 'lao' || lt === 'hanoi') && auditForm['4_set'].trim().length !== 4) {
            toast.error('กรุณากรอกเลขชุด 4 หลัก')
            return
        }
        if (lt === 'hanoi' && auditForm['2_bottom'].trim().length !== 2) {
            toast.error('กรุณากรอกเลข 2 ตัวล่างให้ครบ 2 หลัก')
            return
        }
        if (lt === 'stock' && (auditForm['2_top'].trim().length !== 2 || auditForm['2_bottom'].trim().length !== 2)) {
            toast.error('กรุณากรอกเลข 2 ตัวบน และ 2 ตัวล่าง ให้ครบ 2 หลัก')
            return
        }

        setIsAuditing(true)
        try {
            const winningNumbers = buildAuditWinningNumbers()
            const { data, error } = await supabase.rpc('superadmin_recalculate_round_result_and_fee', {
                p_round_id: auditingRound.id,
                p_winning_numbers: winningNumbers,
                p_recalculate_fee: auditRecalculateFee,
                p_block_if_insufficient: auditBlockIfInsufficient
            })
            if (error) throw error

            const feeDiff = Number(data?.fee_diff || 0)
            const winCount = Number(data?.win_count || 0)
            const expectedFee = Number(data?.expected_fee || 0)
            const shortfall = Number(data?.shortfall || 0)
            const newDebt = Number(data?.new_debt || 0)
            const blocked = Boolean(data?.is_blocked)
            let feeMsg = ''
            if (auditRecalculateFee) {
                if (feeDiff > 0 && shortfall > 0) {
                    feeMsg = ` | ต้องการเก็บเพิ่ม ฿${feeDiff.toLocaleString('th-TH', { minimumFractionDigits: 2 })} (เครดิตไม่พอ ค้างชำระรวม ฿${newDebt.toLocaleString('th-TH', { minimumFractionDigits: 2 })}${blocked ? ' • บล็อกการรับแทงชั่วคราวแล้ว' : ''})`
                } else if (feeDiff > 0) {
                    feeMsg = ` | หักค่าธรรมเนียมเพิ่ม ฿${feeDiff.toLocaleString('th-TH', { minimumFractionDigits: 2 })}`
                } else if (feeDiff < 0) {
                    feeMsg = ` | คืนส่วนต่างค่าธรรมเนียม ฿${Math.abs(feeDiff).toLocaleString('th-TH', { minimumFractionDigits: 2 })}`
                } else {
                    feeMsg = ` | ค่าธรรมเนียมเดิมตรงกัน (฿${expectedFee.toLocaleString('th-TH', { minimumFractionDigits: 2 })})`
                }
            }

            toast.success(`ประมวลผลงวดใหม่สำเร็จ! ถูกรางวัล ${winCount} รายการ${feeMsg}`)
            setAuditingRound(null)
            fetchAllData(true)
        } catch (err) {
            console.error('Error recalculating round:', err)
            toast.error('ประมวลผลไม่สำเร็จ: ' + (err.message || ''))
        } finally {
            setIsAuditing(false)
        }
    }

    return (
        <div className="dealer-rounds-admin-container">
            {/* 1. Stat Overview Cards */}
            <div className="rounds-stats-grid">
                <div className="stat-card total">
                    <div className="stat-icon-wrap">
                        <FiCalendar />
                    </div>
                    <div className="stat-info">
                        <span className="stat-label">งวดทั้งหมด</span>
                        <span className="stat-value">{stats.totalRounds}</span>
                    </div>
                </div>

                <div className="stat-card open">
                    <div className="stat-icon-wrap">
                        <span className="dot-pulse green" />
                    </div>
                    <div className="stat-info">
                        <span className="stat-label">เปิดรับแทง</span>
                        <span className="stat-value">{stats.openRounds}</span>
                    </div>
                </div>

                <div className="stat-card closed">
                    <div className="stat-icon-wrap">
                        <span className="dot-pulse orange" />
                    </div>
                    <div className="stat-info">
                        <span className="stat-label">ปิดรอผล</span>
                        <span className="stat-value">{stats.closedRounds}</span>
                    </div>
                </div>

                <div className="stat-card announced">
                    <div className="stat-icon-wrap">
                        <FiCheckCircle />
                    </div>
                    <div className="stat-info">
                        <span className="stat-label">ประกาศผลแล้ว</span>
                        <span className="stat-value">{stats.announcedRounds}</span>
                    </div>
                </div>

                <div className={`stat-card submissions ${stats.totalSubmissions > 5000 ? 'heavy-load' : ''}`}>
                    <div className="stat-icon-wrap">
                        <FiDatabase />
                    </div>
                    <div className="stat-info">
                        <span className="stat-label">ใบโพย / รายการแทง</span>
                        <span className="stat-value">
                            {stats.totalBills.toLocaleString('th-TH')} <small style={{ fontSize: '0.58em', fontWeight: 500, opacity: 0.85 }}>ใบโพย</small>
                        </span>
                        <span className="stat-sub">
                            {stats.totalSubmissions.toLocaleString('th-TH')} รายการ • ฿{stats.totalAmount.toLocaleString('th-TH', { maximumFractionDigits: 0 })}
                        </span>
                    </div>
                </div>
            </div>

            {/* 2. Control Bar (Dealer selector, Status tabs, Search & Quick Actions) */}
            <div className="rounds-control-bar">
                <div className="control-left-section">
                    {/* Dealer Dropdown */}
                    <div className="dealer-select-wrap">
                        <FiUser className="select-icon" />
                        <select
                            className="dealer-dropdown"
                            value={selectedDealerId}
                            onChange={e => setSelectedDealerId(e.target.value)}
                        >
                            <option value="all">เจ้ามือทั้งหมด ({dealers.length} เจ้ามือ)</option>
                            {dealers.map(dealer => {
                                const dealerRoundsList = rounds.filter(r => r.dealer_id === dealer.id)
                                const dealerRoundsCount = dealerRoundsList.length
                                const dealerBillsCount = dealerRoundsList
                                    .reduce((sum, r) => sum + (Number(r.bill_count) || 0), 0)
                                const dealerSubsCount = dealerRoundsList
                                    .reduce((sum, r) => sum + (Number(r.submission_count) || 0), 0)
                                return (
                                    <option key={dealer.id} value={dealer.id}>
                                        {dealer.full_name} ({dealerRoundsCount} งวด • {dealerBillsCount.toLocaleString()} ใบโพย / {dealerSubsCount.toLocaleString()} รายการ)
                                    </option>
                                )
                            })}
                        </select>
                    </div>

                    {/* Lottery Type Dropdown (only types that actually exist in rounds) */}
                    {availableLotteryTypes.length > 0 && (
                        <div className="date-filter-wrap">
                            <FiFilter className="select-icon" />
                            <select
                                className="date-filter-dropdown"
                                value={effectiveLotteryTypeFilter}
                                onChange={e => setLotteryTypeFilter(e.target.value)}
                                aria-label="กรองตามประเภทหวย"
                            >
                                <option value="all">ทุกประเภทหวย</option>
                                {availableLotteryTypes.map(item => (
                                    <option key={item.type} value={item.type}>
                                        {item.label} ({item.count} งวด)
                                    </option>
                                ))}
                            </select>
                        </div>
                    )}

                    {/* Date Filter Dropdown & Input */}
                    <div className="date-filter-group">
                        <div className="date-filter-wrap">
                            <FiCalendar className="select-icon" />
                            <select
                                className="date-filter-dropdown"
                                value={dateFilterType}
                                onChange={e => handleDateFilterTypeChange(e.target.value)}
                            >
                                <option value="all">📅 แสดงทุกงวด</option>
                                <option value="before">⏳ ก่อนงวดวันที่</option>
                                <option value="exact">🎯 เฉพาะงวดวันที่</option>
                            </select>
                        </div>

                        {dateFilterType !== 'all' && (
                            <div className="date-input-wrap">
                                <input
                                    type="date"
                                    className="date-picker-input"
                                    value={dateFilterValue}
                                    onChange={e => setDateFilterValue(e.target.value)}
                                    title={dateFilterType === 'before' ? 'แสดงงวดที่ปิดก่อนวันที่นี้' : 'แสดงงวดที่ปิดในวันที่นี้'}
                                />
                                <button
                                    type="button"
                                    className="clear-date-btn"
                                    onClick={() => {
                                        setDateFilterType('all')
                                        setDateFilterValue('')
                                    }}
                                    title="ล้างตัวกรองวันที่ (แสดงทุกงวด)"
                                >
                                    <FiX />
                                </button>
                            </div>
                        )}

                        {/* Real vs Test Round Filter Dropdown */}
                        <div className="date-filter-wrap">
                            <select
                                className="date-filter-dropdown"
                                value={roundModeFilter}
                                onChange={e => setRoundModeFilter(e.target.value)}
                                aria-label="กรองงวดจริงหรืองวดทดลอง"
                                style={{ paddingLeft: '0.75rem' }}
                            >
                                <option value="all">📋 งวดจริง + งวดทดลอง ({rounds.length})</option>
                                <option value="real">🎯 เฉพาะงวดจริง ({rounds.filter(r => !r.is_test_round).length})</option>
                                <option value="test">🧪 เฉพาะงวดทดลอง ({rounds.filter(r => r.is_test_round).length})</option>
                            </select>
                        </div>
                    </div>

                    {/* Status Tabs */}
                    <div className="status-pills-bar">
                        <button
                            type="button"
                            className={`status-pill ${statusFilter === 'all' ? 'active' : ''}`}
                            onClick={() => setStatusFilter('all')}
                        >
                            ทั้งหมด ({rounds.length})
                        </button>
                        <button
                            type="button"
                            className={`status-pill pill-open ${statusFilter === 'open' ? 'active' : ''}`}
                            onClick={() => setStatusFilter('open')}
                        >
                            🟢 เปิดรับ ({stats.openRounds})
                        </button>
                        <button
                            type="button"
                            className={`status-pill pill-closed ${statusFilter === 'closed' ? 'active' : ''}`}
                            onClick={() => setStatusFilter('closed')}
                        >
                            🟡 ปิดรอผล ({stats.closedRounds})
                        </button>
                        <button
                            type="button"
                            className={`status-pill pill-announced ${statusFilter === 'announced' ? 'active' : ''}`}
                            onClick={() => setStatusFilter('announced')}
                        >
                            🟣 ประกาศแล้ว ({stats.announcedRounds})
                        </button>
                        <button
                            type="button"
                            className={`status-pill pill-deleted ${statusFilter === 'dealer_deleted' ? 'active' : ''}`}
                            onClick={() => setStatusFilter('dealer_deleted')}
                        >
                            🗑️ เจ้ามือลบแล้ว ({stats.dealerDeletedRounds})
                        </button>
                        <button
                            type="button"
                            className={`status-pill pill-audit-locked ${statusFilter === 'audit_locked' ? 'active' : ''}`}
                            onClick={() => setStatusFilter('audit_locked')}
                        >
                            🔒 ส่งคืนตรวจ ({stats.auditLockedRounds})
                        </button>
                        <button
                            type="button"
                            className={`status-pill pill-suspicious ${statusFilter === 'suspicious' ? 'active' : ''}`}
                            onClick={() => setStatusFilter('suspicious')}
                        >
                            ⚠️ น่าสงสัย ({stats.suspiciousRounds})
                        </button>
                    </div>
                </div>

                <div className="control-right-section">
                    {/* Search Input */}
                    <div className="search-wrap">
                        <FiSearch className="search-icon" />
                        <input
                            type="text"
                            placeholder="ค้นหางวด หรือ เจ้ามือ..."
                            value={searchTerm}
                            onChange={e => setSearchTerm(e.target.value)}
                        />
                        {searchTerm && (
                            <button
                                type="button"
                                className="clear-btn"
                                onClick={() => setSearchTerm('')}
                                title="ล้างการค้นหา"
                            >
                                <FiX />
                            </button>
                        )}
                    </div>

                    {/* Refresh Button */}
                    <button
                        type="button"
                        className={`action-icon-btn ${refreshing ? 'spinning' : ''}`}
                        onClick={() => fetchAllData(true)}
                        title="รีเฟรชข้อมูล"
                        disabled={refreshing || loading}
                    >
                        <FiRefreshCw />
                    </button>

                    {/* Bulk Cleanup Button */}
                    {announcedInScope.length > 0 && (
                        <button
                            type="button"
                            className="btn-bulk-clean"
                            onClick={() => setShowBulkModal(true)}
                            title="ล้างงวดที่ประกาศผลแล้วทั้งหมดเพื่อลดภาระ DB"
                        >
                            <FiTrash2 /> ล้างที่ประกาศผลแล้ว ({announcedInScope.length})
                        </button>
                    )}

                    {/* Bulk Purge Test Rounds Button */}
                    {testRoundsInScope.length > 0 && (
                        <button
                            type="button"
                            className="btn-bulk-clean"
                            onClick={() => setShowPurgeTestModal(true)}
                            title="ล้างงวดทดลองทั้งหมดที่ค้างอยู่ในขอบเขตนี้ทิ้งถาวร"
                            style={{
                                background: 'linear-gradient(135deg, #0891b2, #0e7490)',
                                borderColor: 'rgba(34, 211, 238, 0.45)'
                            }}
                        >
                            <FiTrash2 /> ล้างงวดทดลอง ({testRoundsInScope.length})
                        </button>
                    )}
                </div>
            </div>

            {/* 3. Rounds Grid */}
            {loading ? (
                <div className="rounds-loading-state">
                    <div className="spinner-large" />
                    <p>กำลังโหลดข้อมูลรอบหวยและคำนวณจำนวนโพย...</p>
                </div>
            ) : filteredRounds.length === 0 ? (
                <div className="rounds-empty-state">
                    <FiLayers className="empty-icon" />
                    <h4>ไม่พบงวดหวยตามเงื่อนไขที่เลือก</h4>
                    <p>
                        {dateFilterType === 'before' && dateFilterValue && `ไม่มีงวดหวยก่อนวันที่ ${formatDateValueThai(dateFilterValue)} • `}
                        {dateFilterType === 'exact' && dateFilterValue && `ไม่มีงวดหวยเฉพาะวันที่ ${formatDateValueThai(dateFilterValue)} • `}
                        ลองเปลี่ยนตัวกรองเจ้ามือ, สถานะ หรือปรับเงื่อนไขวันที่ใหม่
                    </p>
                </div>
            ) : (
                <div className="rounds-cards-grid">
                    {filteredRounds.map(round => {
                        const isAnnounced = isEffectiveRoundAnnounced(round)
                        const isClosed = isEffectiveRoundClosed(round)
                        const isDealerDeleted = Boolean(round.dealer_deleted_at)
                        const isAuditLocked = Boolean(round.audit_locked_at)
                        const resultEditCount = Number(round.result_edit_count) || 0
                        const centralKey = `${round.lottery_type}_${getRoundDateISO(round)}`
                        const centralResult = centralMap.get(centralKey)
                        const centralCmp = compareRoundWithCentral(round, centralResult)
                        const isSuspicious = resultEditCount > 0 || centralCmp.mismatch
                        const chargedFee = Number(round.charged_credit_amount) || 0
                        const dealerPkgInfo = formatDealerPackageInfo(packageByDealerId.get(round.dealer_id))
                        const subCount = Number(round.submission_count) || 0
                        const billCount = Number(round.bill_count) || 0
                        const totalAmt = Number(round.total_amount) || 0
                        const {
                            totalComm,
                            totalPayout,
                            netProfit,
                            netPending,
                            isProfit,
                            isLoss
                        } = getRoundFinancialMetrics(round)

                        return (
                            <div
                                key={round.id}
                                className={`round-card-item ${isAnnounced ? 'is-announced' : isClosed ? 'is-closed' : 'is-open'} ${isDealerDeleted ? 'is-dealer-deleted' : ''} ${isAuditLocked ? 'is-audit-locked' : ''} ${isSuspicious ? 'is-suspicious' : ''}`}
                            >
                                {isDealerDeleted && (
                                    <div className="dealer-deleted-banner">
                                        <span>🗑️ เจ้ามือลบออกจากหน้าจัดการแล้ว (ซ่อนเก็บไว้ตรวจสอบ)</span>
                                        <small>{formatThaiDateTime(round.dealer_deleted_at)}</small>
                                    </div>
                                )}
                                {!isDealerDeleted && isAuditLocked && (
                                    <div className="audit-locked-banner">
                                        <span><FiLock /> แสดงให้เจ้ามือตรวจสอบ (อ่านอย่างเดียว — ห้ามแก้ไข/ลบ)</span>
                                        <small>{formatThaiDateTime(round.audit_locked_at)}</small>
                                    </div>
                                )}

                                {/* Card Header */}
                                <div className="card-top-header">
                                    <div className="lottery-title-block">
                                        <h4 className="lottery-name">
                                            {round.lottery_name || round.lottery_type}
                                        </h4>
                                        <span className="lottery-type-tag">
                                            {round.lottery_type}
                                        </span>
                                    </div>
                                    <div className="card-header-badges">
                                        {round.is_test_round && (
                                            <span
                                                className="status-tag"
                                                title="งวดทดลอง (ไม่หักเครดิต / ไม่บันทึกประวัติจริง)"
                                                style={{
                                                    background: 'rgba(6, 182, 212, 0.16)',
                                                    color: '#67e8f9',
                                                    border: '1px solid rgba(34, 211, 238, 0.45)'
                                                }}
                                            >
                                                🧪 ทดลอง
                                            </span>
                                        )}
                                        {isSuspicious && (
                                            <span className="status-tag suspicious" title="ตรวจพบการแก้ไขผลหรือเลขไม่ตรงผลกลาง">
                                                ⚠️ น่าสงสัย
                                            </span>
                                        )}
                                        <span className={`status-tag ${isAnnounced ? 'announced' : isClosed ? 'closed' : 'open'}`}>
                                            {isAnnounced ? 'ประกาศผลแล้ว' : isClosed ? 'ปิดรอผล' : 'เปิดรับแทง'}
                                        </span>
                                    </div>
                                </div>

                                {/* Card Body */}
                                <div className="card-body-content">
                                    {/* Dealer row */}
                                    <div className="card-info-row dealer-row">
                                        <div className="dealer-avatar-badge">
                                            <FiUser />
                                        </div>
                                        <div className="dealer-text-wrap">
                                            <span className="dealer-name">{round.dealer_name}</span>
                                            {round.dealer_email && (
                                                <span className="dealer-email">{round.dealer_email}</span>
                                            )}
                                        </div>
                                    </div>

                                    {/* Round date (close date) and close time */}
                                    <div className="card-info-row time-row">
                                        <div className="time-item">
                                            <FiCalendar className="time-icon" />
                                            <span>
                                                {formatRoundDate(round)}
                                            </span>
                                        </div>
                                        {round.close_time && (
                                            <div className="time-item">
                                                <FiClock className="time-icon" />
                                                <span>
                                                    ปิด:{' '}
                                                    {new Date(round.close_time).toLocaleTimeString('th-TH', {
                                                        hour: '2-digit',
                                                        minute: '2-digit'
                                                    })}
                                                </span>
                                            </div>
                                        )}
                                    </div>

                                    {/* Submissions & Amount metric bar */}
                                    <div className={`submissions-metric-box ${subCount > 1000 ? 'warning-load' : ''}`}>
                                        <div className="metric-col">
                                            <span className="metric-label">ใบโพย / รายการแทง</span>
                                            <span className="metric-value count">
                                                <FiDatabase style={{ marginRight: '4px', verticalAlign: 'middle' }} />
                                                {billCount.toLocaleString('th-TH')} ใบโพย ({subCount.toLocaleString('th-TH')} รายการ)
                                            </span>
                                        </div>
                                        <div className="metric-col right">
                                            <span className="metric-label">ยอดแทงรวม</span>
                                            <span className="metric-value amount">
                                                ฿{totalAmt.toLocaleString('th-TH', { maximumFractionDigits: 0 })}
                                            </span>
                                        </div>
                                    </div>

                                    {/* Financial metric box: Profit/Loss or Net Pending */}
                                    <div className="financial-metric-box">
                                        {isAnnounced ? (
                                            <>
                                                <div className="metric-col">
                                                    <span className="metric-label">ยอดจ่ายรางวัล</span>
                                                    <span className="metric-value payout-amount">
                                                        ฿{totalPayout.toLocaleString('th-TH', { maximumFractionDigits: 0 })}
                                                    </span>
                                                </div>
                                                <div className="metric-col right">
                                                    <span className="metric-label">
                                                        {isProfit ? 'กำไรสุทธิ' : isLoss ? 'ขาดทุน' : 'เสมอตัว'}
                                                    </span>
                                                    <span className={`metric-value profit-amount ${isProfit ? 'profit-positive' : isLoss ? 'profit-negative' : 'profit-neutral'}`}>
                                                        {isProfit ? `+฿${netProfit.toLocaleString('th-TH', { maximumFractionDigits: 0 })}` : isLoss ? `-฿${Math.abs(netProfit).toLocaleString('th-TH', { maximumFractionDigits: 0 })}` : '฿0'}
                                                    </span>
                                                </div>
                                            </>
                                        ) : (
                                            <>
                                                <div className="metric-col">
                                                    <span className="metric-label">คอมมิชชั่น</span>
                                                    <span className="metric-value comm-amount">
                                                        ฿{totalComm.toLocaleString('th-TH', { maximumFractionDigits: 0 })}
                                                    </span>
                                                </div>
                                                <div className="metric-col right">
                                                    <span className="metric-label">
                                                        ยอดแทง - คอม <span className="pending-badge">รอผลรางวัล</span>
                                                    </span>
                                                    <span className="metric-value pending-amount">
                                                        ฿{netPending.toLocaleString('th-TH', { maximumFractionDigits: 0 })}
                                                    </span>
                                                </div>
                                            </>
                                        )}
                                    </div>

                                    {/* Winning numbers if announced */}
                                    {isAnnounced && round.winning_numbers && (() => {
                                        const winCols = getWinningDisplayColumns(round.winning_numbers)
                                        if (winCols.length === 0) return null
                                        return (
                                            <div className="winning-numbers-box">
                                                <div className="winning-columns-grid">
                                                    {winCols.map(col => (
                                                        <div key={col.key} className="winning-col-item">
                                                            <span className="winning-col-label">{col.label}</span>
                                                            <strong className="winning-col-value">{col.value}</strong>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        )
                                    })()}

                                    {/* Audit & Anti-Cheat Alert Box (always show charged fee & package on announced rounds) */}
                                    {(isSuspicious || chargedFee > 0 || isAnnounced) && (
                                        <div className={`round-audit-alert-box ${isSuspicious ? 'has-warning' : 'fee-only'}`}>
                                            {(chargedFee > 0 || isAnnounced) && (
                                                <>
                                                    <div className="audit-line fee-line">
                                                        <span><FiShield /> ค่าธรรมเนียมระบบที่ตัดไว้:</span>
                                                        <strong>฿{chargedFee.toLocaleString('th-TH', { minimumFractionDigits: 2 })}</strong>
                                                    </div>
                                                    <div className="audit-line package-line">
                                                        <span>แพ็คเกจงวดนี้:</span>
                                                        <span
                                                            className={`package-pill ${dealerPkgInfo.isFree ? 'is-free' : 'is-paid'}`}
                                                            title={dealerPkgInfo.detail}
                                                        >
                                                            {dealerPkgInfo.name}
                                                        </span>
                                                    </div>
                                                </>
                                            )}
                                            {resultEditCount > 0 && (
                                                <div className="audit-line warn-line">
                                                    <div className="audit-warn-title">
                                                        ⚠️ มีการแก้ไขผลรางวัลหลังประกาศแล้ว {resultEditCount} ครั้ง
                                                    </div>
                                                    {round.initial_winning_numbers && (
                                                        <div className="audit-diff-detail">
                                                            <span>เลขครั้งแรก: <code>{summarizeWinningNumbers(round.initial_winning_numbers)}</code></span>
                                                            <span>เลขล่าสุด: <code>{summarizeWinningNumbers(round.winning_numbers)}</code></span>
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                            {centralCmp.mismatch && (
                                                <div className="audit-line danger-line">
                                                    <div className="audit-warn-title">
                                                        🚨 ผลรางวัลไม่ตรงกับผลกลางในระบบ:
                                                    </div>
                                                    <div className="audit-diff-detail">
                                                        {centralCmp.diffs.map(d => (
                                                            <span key={d.field}>
                                                                {d.label}: เจ้ามือ <code>{d.roundVal}</code> ≠ ผลกลาง <code>{d.centralVal}</code>
                                                            </span>
                                                        ))}
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    {/* Archive indicator */}
                                    {round.is_archived && (
                                        <div className="archive-badge-tag" title="งวดนี้มีข้อมูลสรุปใน round_history แล้ว">
                                            <FiArchive /> บันทึกประวัติแล้ว
                                        </div>
                                    )}
                                </div>

                                {/* Card Footer / Audit & Delete Actions */}
                                <div className="card-footer-action">
                                    {(isAnnounced || isClosed || isDealerDeleted) && (
                                        <button
                                            type="button"
                                            className="btn-delete-card btn-audit-recalc"
                                            onClick={() => openAuditModal(round)}
                                            title="ตรวจสอบ แก้ไขเลขผลรางวัล และคำนวณค่าธรรมเนียมใหม่"
                                        >
                                            <FiEdit2 /> แก้ผล & คำนวณค่าธรรมเนียม
                                        </button>
                                    )}
                                    {isDealerDeleted && (
                                        <button
                                            type="button"
                                            className="btn-delete-card btn-restore-round"
                                            onClick={() => handleRestoreRound(round)}
                                            disabled={restoringRoundId === round.id}
                                            title="แสดงคืนในหน้าเจ้ามือแบบอ่านอย่างเดียวเพื่อตรวจสอบ/โต้แย้ง (เจ้ามือแก้ไขหรือลบไม่ได้)"
                                        >
                                            <FiEye /> {restoringRoundId === round.id ? 'กำลังแสดง...' : 'แสดงให้เจ้ามือดู (อ่านอย่างเดียว)'}
                                        </button>
                                    )}
                                    {!isDealerDeleted && isAuditLocked && (
                                        <button
                                            type="button"
                                            className="btn-delete-card btn-hide-round"
                                            onClick={() => handleHideRoundFromDealer(round)}
                                            disabled={restoringRoundId === round.id}
                                            title="ซ่อนงวดนี้กลับจากหน้าเจ้ามือ"
                                        >
                                            <FiEyeOff /> {restoringRoundId === round.id ? 'กำลังซ่อน...' : 'ซ่อนกลับจากเจ้ามือ'}
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        className={`btn-delete-card ${isAnnounced ? 'btn-archive-clean' : 'btn-danger-clean'}`}
                                        onClick={() => setDeletingRound(round)}
                                        title="ลบงวดนี้ออกจากฐานข้อมูลถาวร"
                                    >
                                        <FiTrash2 /> {isDealerDeleted ? 'ลบถาวร' : isAnnounced ? 'ลบงวด (สรุปบัญชี)' : 'ลบงวดนี้'}
                                    </button>
                                </div>
                            </div>
                        )
                    })}
                </div>
            )}

            {/* 4. Modals */}
            <DeleteRoundConfirmModal
                round={deletingRound}
                isOpen={Boolean(deletingRound)}
                onClose={() => setDeletingRound(null)}
                onConfirm={handleConfirmDelete}
                isDeleting={isDeleting}
            />

            <BulkCleanupConfirmModal
                isOpen={showBulkModal}
                onClose={() => setShowBulkModal(false)}
                onConfirm={handleConfirmBulkCleanup}
                isCleaning={isCleaning}
                dealerName={selectedDealerName}
                roundCount={announcedInScope.length}
                totalSubmissions={totalAnnouncedSubsInScope}
                dateScopeText={dateScopeText}
            />

            {/* Purge Test Rounds Confirmation Modal */}
            {showPurgeTestModal && (
                <div className="modal-overlay" onClick={() => !isPurgingTest && setShowPurgeTestModal(false)}>
                    <div className="delete-round-modal" onClick={e => e.stopPropagation()}>
                        <div className="modal-header">
                            <div className="modal-title">
                                <FiTrash2 style={{ color: '#22d3ee', fontSize: '1.3rem' }} />
                                <div>
                                    <h3>ยืนยันการล้างงวดทดลอง</h3>
                                    <span className="modal-subtitle">
                                        ขอบเขต: {selectedDealerName}{dateScopeText ? ` • ${dateScopeText}` : ''}
                                    </span>
                                </div>
                            </div>
                            <button
                                type="button"
                                className="modal-close-btn"
                                onClick={() => !isPurgingTest && setShowPurgeTestModal(false)}
                                disabled={isPurgingTest}
                            >
                                <FiX />
                            </button>
                        </div>
                        <div className="modal-body">
                            <p style={{ marginBottom: '0.75rem', lineHeight: 1.55 }}>
                                ต้องการลบ <strong>งวดทดลองทั้งหมด {testRoundsInScope.length} งวด</strong> (รวมโพยทดลอง {totalTestSubsInScope.toLocaleString()} รายการ) ออกจากฐานข้อมูลถาวรหรือไม่?
                            </p>
                            <div style={{
                                padding: '0.65rem 0.85rem',
                                borderRadius: '8px',
                                background: 'rgba(6, 182, 212, 0.1)',
                                border: '1px solid rgba(34, 211, 238, 0.3)',
                                color: '#67e8f9',
                                fontSize: '0.8rem'
                            }}>
                                🧪 งวดทดลองจะถูกลบทิ้งถาวรโดยไม่บันทึกเข้าประวัติการเงินจริง และไม่กระทบโควตางวดทดลองที่เจ้ามือใช้ไปแล้ว
                            </div>
                        </div>
                        <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '1rem' }}>
                            <button
                                type="button"
                                className="btn btn-outline"
                                onClick={() => setShowPurgeTestModal(false)}
                                disabled={isPurgingTest}
                            >
                                ยกเลิก
                            </button>
                            <button
                                type="button"
                                className="btn btn-danger"
                                onClick={handleConfirmPurgeTestRounds}
                                disabled={isPurgingTest}
                            >
                                <FiTrash2 /> {isPurgingTest ? 'กำลังล้างงวดทดลอง...' : `ยืนยันล้าง ${testRoundsInScope.length} งวด`}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* SuperAdmin Audit & Recalculate Result + System Fee Modal */}
            {auditingRound && (
                <div className="modal-overlay" onClick={() => !isAuditing && setAuditingRound(null)}>
                    <div className="delete-round-modal audit-recalc-modal" onClick={e => e.stopPropagation()}>
                        <div className="modal-header">
                            <div className="modal-title">
                                <FiShield style={{ color: '#38bdf8', fontSize: '1.3rem' }} />
                                <div>
                                    <h3>ตรวจผลรางวัล & คำนวณค่าธรรมเนียมใหม่</h3>
                                    <span className="modal-subtitle">
                                        {auditingRound.lottery_name || auditingRound.lottery_type} • {auditingRound.dealer_name} • งวด {formatRoundDate(auditingRound)}
                                    </span>
                                </div>
                            </div>
                            <button
                                type="button"
                                className="modal-close-btn"
                                onClick={() => !isAuditing && setAuditingRound(null)}
                                disabled={isAuditing}
                            >
                                <FiX />
                            </button>
                        </div>

                        <div className="modal-body audit-modal-body">
                            <div className="target-round-summary-card">
                                <div className="summary-row">
                                    <span className="summary-label">ใบโพย / รายการแทง / ยอดแทง:</span>
                                    <span className="summary-value">
                                        {(Number(auditingRound.bill_count) || 0).toLocaleString('th-TH')} ใบโพย ({(Number(auditingRound.submission_count) || 0).toLocaleString('th-TH')} รายการ) • ฿{(Number(auditingRound.total_amount) || 0).toLocaleString('th-TH')}
                                    </span>
                                </div>
                                <div className="summary-row">
                                    <span className="summary-label">ค่าธรรมเนียมระบบที่ตัดไปแล้ว:</span>
                                    <span className="summary-value">
                                        ฿{(Number(auditingRound.charged_credit_amount) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                                    </span>
                                </div>
                                {(() => {
                                    const modalPkg = formatDealerPackageInfo(packageByDealerId.get(auditingRound.dealer_id))
                                    return (
                                        <div className="summary-row">
                                            <span className="summary-label">แพ็คเกจเจ้ามือ:</span>
                                            <span
                                                className="summary-value"
                                                style={{ color: modalPkg.isFree ? '#94a3b8' : '#7dd3fc' }}
                                                title={modalPkg.detail}
                                            >
                                                {modalPkg.name}
                                            </span>
                                        </div>
                                    )
                                })()}
                                {auditingRound.initial_winning_numbers && (Number(auditingRound.result_edit_count) || 0) > 0 && (
                                    <div className="summary-row">
                                        <span className="summary-label">ผลครั้งแรกก่อนถูกแก้ ({auditingRound.result_edit_count} ครั้ง):</span>
                                        <span className="summary-value" style={{ color: '#fbbf24' }}>
                                            {summarizeWinningNumbers(auditingRound.initial_winning_numbers)}
                                        </span>
                                    </div>
                                )}
                                {centralMap.get(`${auditingRound.lottery_type}_${getRoundDateISO(auditingRound)}`) && (
                                    <div className="summary-row" style={{ alignItems: 'center' }}>
                                        <span className="summary-label">ผลกลางในระบบ:</span>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                                            <span className="summary-value" style={{ color: '#4ade80' }}>
                                                {summarizeWinningNumbers(extractCentralWinningNumbers(
                                                    centralMap.get(`${auditingRound.lottery_type}_${getRoundDateISO(auditingRound)}`),
                                                    auditingRound.lottery_type
                                                ))}
                                            </span>
                                            <button
                                                type="button"
                                                className="btn-pull-central"
                                                onClick={fillAuditFromCentral}
                                            >
                                                ดึงจากผลกลาง
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </div>

                            {auditingRound.lottery_type === 'thai' && (
                                <div className="audit-form-grid">
                                    <div className="audit-field full">
                                        <label>รางวัลที่ 1 (6 ตัวบน)</label>
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            maxLength={6}
                                            value={auditForm['6_top']}
                                            onChange={e => setAuditForm({ ...auditForm, '6_top': e.target.value.replace(/\D/g, '') })}
                                            placeholder="000000"
                                        />
                                    </div>
                                    <div className="audit-field">
                                        <label>2 ตัวล่าง</label>
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            maxLength={2}
                                            value={auditForm['2_bottom']}
                                            onChange={e => setAuditForm({ ...auditForm, '2_bottom': e.target.value.replace(/\D/g, '') })}
                                            placeholder="00"
                                        />
                                    </div>
                                    <div className="audit-field">
                                        <label>คำนวณอัตโนมัติ (3 บน / 2 บน)</label>
                                        <div className="audit-derived-box">
                                            3 บน: <strong>{auditForm['6_top'].slice(-3) || '-'}</strong> | 2 บน: <strong>{auditForm['6_top'].slice(-2) || '-'}</strong>
                                        </div>
                                    </div>
                                    <div className="audit-field full">
                                        <label>3 ตัวล่าง (4 ชุด ถ้ามี)</label>
                                        <div className="audit-3bot-grid">
                                            {['3_bottom_1', '3_bottom_2', '3_bottom_3', '3_bottom_4'].map((k, idx) => (
                                                <input
                                                    key={k}
                                                    type="text"
                                                    inputMode="numeric"
                                                    maxLength={3}
                                                    value={auditForm[k]}
                                                    onChange={e => setAuditForm({ ...auditForm, [k]: e.target.value.replace(/\D/g, '') })}
                                                    placeholder={`ชุดที่ ${idx + 1}`}
                                                />
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            )}

                            {(auditingRound.lottery_type === 'lao' || auditingRound.lottery_type === 'hanoi') && (
                                <div className="audit-form-grid">
                                    <div className="audit-field full">
                                        <label>เลขชุด 4 ตัว</label>
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            maxLength={4}
                                            value={auditForm['4_set']}
                                            onChange={e => setAuditForm({ ...auditForm, '4_set': e.target.value.replace(/\D/g, '') })}
                                            placeholder="0000"
                                        />
                                    </div>
                                    {auditingRound.lottery_type === 'hanoi' && (
                                        <div className="audit-field full">
                                            <label>2 ตัวล่าง (ฮานอยกรอกเอง)</label>
                                            <input
                                                type="text"
                                                inputMode="numeric"
                                                maxLength={2}
                                                value={auditForm['2_bottom']}
                                                onChange={e => setAuditForm({ ...auditForm, '2_bottom': e.target.value.replace(/\D/g, '') })}
                                                placeholder="00"
                                            />
                                        </div>
                                    )}
                                    <div className="audit-field full">
                                        <div className="audit-derived-box">
                                            3 ตรง: <strong>{auditForm['4_set'].slice(-3) || '-'}</strong> | 2 บน: <strong>{auditForm['4_set'].slice(-2) || '-'}</strong> | 2 ล่าง: <strong>{auditingRound.lottery_type === 'lao' ? (auditForm['4_set'].slice(0, 2) || '-') : (auditForm['2_bottom'] || '-')}</strong>
                                        </div>
                                    </div>
                                </div>
                            )}

                            {auditingRound.lottery_type === 'stock' && (
                                <div className="audit-form-grid">
                                    <div className="audit-field">
                                        <label>2 ตัวบน</label>
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            maxLength={2}
                                            value={auditForm['2_top']}
                                            onChange={e => setAuditForm({ ...auditForm, '2_top': e.target.value.replace(/\D/g, '') })}
                                            placeholder="00"
                                        />
                                    </div>
                                    <div className="audit-field">
                                        <label>2 ตัวล่าง</label>
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            maxLength={2}
                                            value={auditForm['2_bottom']}
                                            onChange={e => setAuditForm({ ...auditForm, '2_bottom': e.target.value.replace(/\D/g, '') })}
                                            placeholder="00"
                                        />
                                    </div>
                                </div>
                            )}

                            <label className="bulk-confirm-checkbox-label" style={{ marginTop: '0.85rem' }}>
                                <input
                                    type="checkbox"
                                    checked={auditRecalculateFee}
                                    onChange={e => setAuditRecalculateFee(e.target.checked)}
                                />
                                <span>คำนวณผู้ถูกรางวัล กำไร และหัก/คืนส่วนต่างค่าธรรมเนียมระบบ (เครดิต) ให้ตรงตามจริงทันที</span>
                            </label>
                            {auditRecalculateFee && (
                                <label className="bulk-confirm-checkbox-label" style={{ marginTop: '0.5rem' }}>
                                    <input
                                        type="checkbox"
                                        checked={auditBlockIfInsufficient}
                                        onChange={e => setAuditBlockIfInsufficient(e.target.checked)}
                                    />
                                    <span>หากเครดิตไม่พอชำระส่วนต่าง ให้บันทึกเป็นยอดค้างชำระและบล็อกการรับแทงชั่วคราว (หักคืนอัตโนมัติเมื่อเติมเครดิตครั้งถัดไป)</span>
                                </label>
                            )}
                        </div>

                        <div className="modal-footer">
                            <button
                                type="button"
                                className="btn-cancel"
                                onClick={() => setAuditingRound(null)}
                                disabled={isAuditing}
                            >
                                ยกเลิก
                            </button>
                            <button
                                type="button"
                                className="btn-confirm-audit"
                                onClick={handleConfirmAuditRecalculate}
                                disabled={isAuditing}
                            >
                                {isAuditing ? <><span className="spinner-small" /> กำลังคำนวณใหม่...</> : <><FiCheck /> บันทึกผล & ประมวลผลใหม่</>}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}
