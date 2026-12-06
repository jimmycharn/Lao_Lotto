import { useState, useEffect, useRef, useMemo } from 'react'
import { supabase, fetchAllRows } from '../../lib/supabase'
import { useToast } from '../../contexts/ToastContext'
import { updatePendingDeduction } from '../../utils/creditCheck'
import { confirmDialog } from '../../utils/confirmDialog'
import {
    FiCalendar,
    FiClock,
    FiEdit2,
    FiTrash2,
    FiCheck,
    FiCheckCircle,
    FiX,
    FiAlertTriangle,
    FiAlertCircle,
    FiEye,
    FiLock,
    FiSend,
    FiRotateCcw,
    FiSearch,
    FiCopy,
    FiFileText,
    FiRefreshCw,
    FiChevronRight,
    FiChevronDown,
    FiPower,
    FiSlash,
    FiCheckSquare,
    FiTag,
    FiHash,
    FiBarChart2,
    FiMessageSquare
} from 'react-icons/fi'
import {
    LOTTERY_TYPES,
    BET_TYPES,
    BET_TYPES_BY_LOTTERY,
    DEFAULT_COMMISSIONS,
    DEFAULT_PAYOUTS,
    DEFAULT_4_SET_SETTINGS,
    normalizeNumber,
    generateBatchId,
    getDefaultLimitsForType,
    getLotteryTypeKey,
    calculate4SetPrizes,
    normalizeBetType,
    getLimitLookupBetType
} from '../../constants/lotteryTypes'
import { findMatchingLimit, getEffectivePayoutPercent, isRateLimitDefault, resolveEffectivePayoutPercent } from '../../utils/numberLimits'
import { shouldUseFullSummary } from '../../utils/roundHeaderSummaryHelper'
import { checkBetWin, deriveWinningNumbers } from '../../utils/scenarioCalculator'
import { resolveSubmissionWinInfo } from '../../utils/submissionPayoutHelper'
import { hasCustomInactiveMessage, resolveRoundInactiveMessage } from '../../utils/roundInactiveNotice'
import {
    mergeTodToTopExcessItems,
    encodeTodConversionNote,
    parseTodConversionNote,
    calculateTransferDeduction,
    getRemainingBetTypeDisplay,
    calculateRemainingItemTransfer,
    calculateExcessItemTransfer
} from '../../utils/layoffTodConverter'
import { sortRemainingItems, sortTransferModalItems, sortExcessItems } from '../../utils/remainingSortHelper'
import BetTypeChipsFilter from './BetTypeChipsFilter'
import {
    isBetTypeMatched,
    isSearchNumberMatched,
    isSearchNoteMatched,
    isSearchBillIdMatched,
    getDisplayBillCode,
    isSubmissionSearchMatched,
    isBillItemSearchMatched
} from '../../utils/betTypeFilterHelper'
import { isMemberMatched } from '../../utils/memberFilterHelper'
import MemberChipsFilter from './MemberChipsFilter'
import TotalLayoffPanel from './TotalLayoffPanel'
import DealerWriteSubmissionWrapper from './DealerWriteSubmissionWrapper'
import AIAnalysisModal from './AIAnalysisModal'
import MemberTimeExtensionModal from './MemberTimeExtensionModal'
import GraphLayoffModal from './GraphLayoffModal'

// Helper functions for default fallbacks
const getFallbackCommission = (betType, lotteryType) => {
    const normalized = normalizeBetType(betType)
    const lotteryKey = lotteryType === 'lao' || lotteryType === 'hanoi' ? 'lao' : lotteryType || 'thai'
    if (lotteryKey === 'lao') {
        const LAO_DEFAULTS = {
            'run_top': 10, 'run_bottom': 10,
            'pak_top': 20, 'pak_bottom': 20,
            '2_top': 20, '2_bottom': 20, '2_front': 20, '2_center': 20, '2_spread': 20, '2_run': 20,
            '3_top': 20, '3_tod': 20, '3_bottom': 20,
            '4_top': 25, '4_set': 25, '4_float': 20,
            '5_float': 20
        }
        return LAO_DEFAULTS[normalized] !== undefined ? LAO_DEFAULTS[normalized] : (LAO_DEFAULTS[betType] !== undefined ? LAO_DEFAULTS[betType] : 20)
    }
    return DEFAULT_COMMISSIONS[normalized] || DEFAULT_COMMISSIONS[betType] || 15
}

const getFallbackPayout = (betType, lotteryType) => {
    const normalized = normalizeBetType(betType)
    const lotteryKey = lotteryType === 'lao' || lotteryType === 'hanoi' ? 'lao' : lotteryType || 'thai'
    if (lotteryKey === 'lao') {
        if (['2_top', '2_front', '2_center', '2_spread', '2_bottom'].includes(normalized)) {
            return 70
        }
    }
    return DEFAULT_PAYOUTS[normalized] || DEFAULT_PAYOUTS[betType] || 1
}

const is3DigitBetType = (bt) => {
    return ['3_top', '3_straight', '3_tod', '3_tod_single', '3_front', '3_bottom', '3_set'].includes(bt)
}
const is2DigitBetType = (bt) => {
    return ['2_top', '2_bottom', '2_front', '2_center', '2_spread', '2_run', '2_teng', '2_tang', '2_have'].includes(bt)
}
const isRunBetType = (bt) => {
    return ['run_top', 'run_bottom', '1_top', '1_bottom', 'pak_top', 'pak_bottom', 'front_top_1', 'middle_top_1', 'back_top_1'].includes(bt)
}

// Helper: chunked Supabase update to avoid URL query string overflow (max ~100 IDs per batch)
const CHUNK_SIZE = 100
async function chunkedUpdate(table, updateData, ids) {
    for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
        const chunk = ids.slice(i, i + CHUNK_SIZE)
        const { error } = await supabase
            .from(table)
            .update(updateData)
            .in('id', chunk)
        if (error) throw error
    }
}
async function chunkedDelete(table, ids) {
    if (table === 'submissions') {
        try {
            const { data, error } = await supabase.rpc('delete_submissions_permanently', {
                p_submission_ids: ids
            })
            if (!error && data?.success) {
                return data
            }
            if (error) {
                console.warn('[chunkedDelete] RPC delete_submissions_permanently error, fallback to direct delete:', error)
            }
        } catch (rpcErr) {
            console.warn('[chunkedDelete] RPC exception, fallback to direct delete:', rpcErr)
        }
    }
    for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
        const chunk = ids.slice(i, i + CHUNK_SIZE)
        const { error } = await supabase
            .from(table)
            .delete()
            .in('id', chunk)
        if (error) throw error
    }
}

export default function RoundAccordionItem({ 
    round, 
    isSelected, 
    onSelect, 
    onShowSubmissions, 
    onCloseRound, 
    onToggleActive,
    onEditInactiveMessage,
    onEditRound, 
    onShowNumberLimits, 
    onDeleteRound, 
    onSyncRoundToHistory,
    isSyncingHistory = false,
    onShowResults, 
    getStatusBadge, 
    formatDate, 
    formatTime, 
    user,
    allMembers = [], // All members of the dealer
    onCreditUpdate, // Callback to refresh dealer credit after bet submission
    pendingCreditRefresh, // Counter to trigger re-fetch of pending credits
    roundPendingData, // Direct pending credit data from parent (avoids stale DB fetch)
    isExpanded: isExpandedProp, // Controlled expanded state from parent
    onToggle, // Callback to toggle expanded state
    onRoundUpdate, // Optional callback when round is updated
    upstreamDealersProp, // Pre-fetched upstream dealers from parent (avoids N*2 duplicate fetches)
    cachedHeaderSummary, // Pre-cached header summary from parent across tab switches
    onHeaderSummaryLoaded, // Callback to store header summary in parent cache
    cachedUpstreamSummary, // Pre-cached upstream summary from parent across tab switches
    onUpstreamSummaryLoaded // Callback to store upstream summary in parent cache
}) {
    const { toast } = useToast()
    // Use controlled state if provided, otherwise use internal state
    const [internalExpanded, setInternalExpanded] = useState(false)
    const isExpanded = isExpandedProp !== undefined ? isExpandedProp : internalExpanded
    const setIsExpanded = onToggle || setInternalExpanded
    const [headerSummary, setHeaderSummary] = useState(() => (
        cachedHeaderSummary
            ? { ...cachedHeaderSummary, loading: false, loaded: true, fetchedAt: cachedHeaderSummary.fetchedAt || 0 }
            : { loading: false, loaded: false, totalRows: 0, activeCount: 0, totalBet: 0, totalCommission: 0, totalWin: 0, fetchedAt: 0 }
    ))
    const [summaryData, setSummaryData] = useState({ loading: false, submissions: [], userSettings: {}, fetchedAt: 0 })
    const [isRefreshingCard, setIsRefreshingCard] = useState(false)
    const needsExpandRefreshRef = useRef(false)
    const inlineFetchedRoundRef = useRef(null)
    const inlineFetchingRef = useRef(false)
    const [allMemberSettings, setAllMemberSettings] = useState({}) // { userId: { lottery_settings: {...} } }

    // Inline submissions view states
    const [viewMode, setViewMode] = useState('summary')
    const [inlineTab, setInlineTab] = useState('total')
    // Tab for closed rounds: 'submissions' or 'results'
    const [closedRoundTab, setClosedRoundTab] = useState('submissions')
    const [inlineSubmissions, setInlineSubmissions] = useState([])
    const [inlineTypeLimits, setInlineTypeLimits] = useState({})
    const [inlineNumberLimits, setInlineNumberLimits] = useState([])
    const [inlineTransfers, setInlineTransfers] = useState([])
    const [inlineTransferCommissions, setInlineTransferCommissions] = useState({}) // { dealerId: { totalCommission, ... } }
    const [inlineIncomingCommissions, setInlineIncomingCommissions] = useState({}) // { dealerEmail: { totalCommission, ... } }
    const [inlineLoading, setInlineLoading] = useState(false)
    const [inlineSelectedMembers, setInlineSelectedMembers] = useState([])
    const [inlineMemberSelectMode, setInlineMemberSelectMode] = useState('include') // 'include' | 'exclude'
    const [inlineSelectedBetTypes, setInlineSelectedBetTypes] = useState([])
    const [inlineSearch, setInlineSearch] = useState('')
    const [inlineSearchNumbers, setInlineSearchNumbers] = useState([])
    const [inlineIsCompositeSearch, setInlineIsCompositeSearch] = useState(true)
    const [inlineSearchMode, setInlineSearchMode] = useState('include') // 'include' | 'exclude'
    const isExcludeMode = inlineSearchMode === 'exclude'

    // Active search numbers (includes confirmed number chips + current text input if any)
    const activeSearchNumbers = useMemo(() => {
        const list = [...inlineSearchNumbers]
        const trimmed = (inlineSearch || '').trim()
        if (trimmed && !list.includes(trimmed)) {
            list.push(trimmed)
        }
        return list
    }, [inlineSearchNumbers, inlineSearch])

    const isSearchActive = activeSearchNumbers.length > 0

    const handleAddSearchNumber = (rawText) => {
        if (!rawText) return
        const normalizedText = String(rawText)
            .replace(/^\s*(?:\/ยกเลิก\s+|(?:เลขที่)?(?:ใบ)?โพย(?:เลขที่)?\s*[:：]?\s*)/i, '')
        const tokens = normalizedText
            .split(/[\s,;]+/)
            .map(t => t.trim())
            .filter(Boolean)
        if (tokens.length === 0) return

        setInlineSearchNumbers(prev => {
            const next = [...prev]
            tokens.forEach(t => {
                if (!next.includes(t)) {
                    next.push(t)
                }
            })
            return next
        })
        setInlineSearch('')
    }

    const handleRemoveSearchNumber = (numToRemove) => {
        setInlineSearchNumbers(prev => prev.filter(n => n !== numToRemove))
    }

    const handleClearSearchNumbers = () => {
        setInlineSearchNumbers([])
    }

    // Check if bill note matches search text or any active number chips
    const checkNoteMatch = (note) => {
        return isSearchNoteMatched(note, activeSearchNumbers)
    }
    // Member filter: 'all' = all members, 'submitted' = only members who submitted
    const [memberFilterMode, setMemberFilterMode] = useState('all')
    // Total tab view mode: 'all' = ทั้งหมด (รวมเลข), 'bills' = แยกใบโพย
    const [totalViewMode, setTotalViewMode] = useState('bills')
    // Display mode for submissions: 'summary' = ย่อ, 'detailed' = เต็มไม่รวม, 'grouped' = เต็มรวมเลข
    const [displayMode, setDisplayMode] = useState('grouped')
    // Display mode for bills tab: 'summary' = ย่อ (group by entry_id), 'detailed' = เต็ม (show all items)
    const [billDisplayMode, setBillDisplayMode] = useState('summary')
    // Sort order for bills by time: 'asc' or 'desc'
    const [billSortOrder, setBillSortOrder] = useState('desc')
    // Sort mode for items inside bills: 'asc', 'desc', 'original'
    const [itemSortMode, setItemSortMode] = useState('original')
    // Sort for "รวม" view: 'time' or 'number'
    const [allViewSortBy, setAllViewSortBy] = useState('time')
    const [allViewSortOrder, setAllViewSortOrder] = useState('desc')
    // Selected items for bulk delete
    const [selectedItems, setSelectedItems] = useState({})
    const [deletingItems, setDeletingItems] = useState(false)
    // Expanded bills for collapsible view
    const [expandedBills, setExpandedBills] = useState([])
    // Expanded user groups for collapsible view
    const [expandedUserGroups, setExpandedUserGroups] = useState([])

    // Write bet on behalf of user states
    const [showWriteBetModal, setShowWriteBetModal] = useState(false)
    const [selectedMemberForBet, setSelectedMemberForBet] = useState(null)
    const [editingBillData, setEditingBillData] = useState(null)
    const [billActionModal, setBillActionModal] = useState(null)
    const [timeExtensionModal, setTimeExtensionModal] = useState({ isOpen: false, member: null })
    const [, setTicker] = useState(0)

    useEffect(() => {
        const hasActiveExt = Object.values(round.temp_open_members || {}).some(e => e?.expires_at && new Date(e.expires_at) > new Date())
        if (!hasActiveExt) return
        const interval = setInterval(() => setTicker(t => t + 1), 1000)
        return () => clearInterval(interval)
    }, [round.temp_open_members])

    // Inline excess transfer states
    const [selectedExcessItems, setSelectedExcessItems] = useState({})
    const [aiRecommendedItems, setAiRecommendedItems] = useState([]) // AI-recommended transfer items (excess-item format)
    const [showTransferModal, setShowTransferModal] = useState(false)
    const [transferModalBetTypes, setTransferModalBetTypes] = useState({}) // { [betType]: true/false }
    const [showAIAnalysis, setShowAIAnalysis] = useState(false)
    const [isConvertTodToTopActive, setIsConvertTodToTopActive] = useState(false)
    const [transferForm, setTransferForm] = useState({ target_dealer_name: '', target_dealer_contact: '', notes: '' })
    const [savingTransfer, setSavingTransfer] = useState(false)
    
    // Inline remaining layoff states
    const [selectedRemainingItems, setSelectedRemainingItems] = useState({})
    const [isConvertTodToTopRemainingActive, setIsConvertTodToTopRemainingActive] = useState(false)
    const [transferSource, setTransferSource] = useState('excess') // 'excess' | 'remaining' | 'total'
    const [remainingRetainByType, setRemainingRetainByType] = useState({}) // { [bet_type]: number | '' }
    const [remainingMaxCapByType, setRemainingMaxCapByType] = useState({}) // { [bet_type]: number | '' }
    const [excessMaxCapByType, setExcessMaxCapByType] = useState({}) // { [bet_type]: number | '' }
    const [remainingSortBy, setRemainingSortBy] = useState('number') // 'number' | 'remaining' | 'total'
    const [remainingSortOrder, setRemainingSortOrder] = useState('asc') // 'asc' | 'desc'

    // Inline total-tab layoff states (supports member filter + amount/% retain + split cap + tod conversion)
    const [isTotalLayoffMode, setIsTotalLayoffMode] = useState(false)
    const [deductExistingTransfersInTotal, setDeductExistingTransfersInTotal] = useState(true)
    const [selectedTotalLayoffItems, setSelectedTotalLayoffItems] = useState({})
    const [isConvertTodToTopTotalActive, setIsConvertTodToTopTotalActive] = useState(false)
    const [totalRetainByType, setTotalRetainByType] = useState({}) // { [bet_type]: number | '' }
    const [totalRetainModeByType, setTotalRetainModeByType] = useState({}) // { [bet_type]: 'amount' | 'percent' }
    const [totalPercentRounding, setTotalPercentRounding] = useState('floor') // 'floor' | 'ceil'
    const [totalMaxCapByType, setTotalMaxCapByType] = useState({}) // { [bet_type]: number | '' }
    const [totalLayoffSortBy, setTotalLayoffSortBy] = useState('number') // 'number' | 'remaining' | 'total'
    const [totalLayoffSortOrder, setTotalLayoffSortOrder] = useState('asc') // 'asc' | 'desc'
    const [excessSortBy, setExcessSortBy] = useState('number') // 'number' | 'excess'
    const [excessSortOrder, setExcessSortOrder] = useState('asc') // 'asc' | 'desc'
    const [modalTransferSortBy, setModalTransferSortBy] = useState('number') // 'number' | 'amount'
    const [modalTransferSortOrder, setModalTransferSortOrder] = useState('asc') // 'asc' | 'desc'
    
    // Graph-based Layoff states
    const [showGraphLayoffModal, setShowGraphLayoffModal] = useState(false)
    const [graphLayoffSource, setGraphLayoffSource] = useState('excess') // 'excess' | 'remaining'
    const [graphTransferItems, setGraphTransferItems] = useState(null)

    // Upstream dealers for transfer selection
    const [upstreamDealers, setUpstreamDealers] = useState([])
    const [selectedUpstreamDealer, setSelectedUpstreamDealer] = useState(null) // null = manual, object = linked
    const [upstreamRoundStatus, setUpstreamRoundStatus] = useState(null) // null = not checked, 'checking', 'available', 'unavailable'

    // Inline revert transfer states
    const [selectedTransferBatches, setSelectedTransferBatches] = useState({})
    const [revertingTransfer, setRevertingTransfer] = useState(false)
    // Transfer tab: dealer filter and collapsible batches
    const [transferDealerFilter, setTransferDealerFilter] = useState('all')
    const [expandedTransferBatches, setExpandedTransferBatches] = useState([])
    
    // Incoming transfer return states (for receiving dealer)
    const [selectedIncomingItems, setSelectedIncomingItems] = useState({})
    const [returningIncoming, setReturningIncoming] = useState(false)

    // Summary tab for results: 'incoming' = รับเข้า, 'outgoing' = ตีออก
    const [summaryTab, setSummaryTab] = useState('incoming')
    // Upstream summaries data (for outgoing tab)
    const [upstreamSummaries, setUpstreamSummaries] = useState(() => (
        cachedUpstreamSummary
            ? { ...cachedUpstreamSummary, loading: false }
            : { loading: false, dealers: [] }
    ))

    const isAuditLocked = Boolean(round.audit_locked_at)
    const isAnnounced = round.is_result_announced === true || round.status === 'announced'
    const isClosed = isAuditLocked || round.status === 'closed' || (round.status !== 'announced' && !round.is_result_announced && new Date() > new Date(round.close_time))

    const isOpen = (() => {
        if (isAuditLocked) return false
        if (round.status === 'announced' || round.status === 'closed' || round.is_result_announced === true) return false
        const now = new Date()
        const closeTime = new Date(round.close_time)
        return now <= closeTime
    })()

    const formatAuditNumbersSummary = (wn) => {
        if (!wn || typeof wn !== 'object') return '-'
        const parts = []
        if (wn['6_top']) parts.push(`ที่1: ${wn['6_top']}`)
        else if (wn['4_set']) parts.push(`4ตัว: ${wn['4_set']}`)
        if (wn['3_top']) parts.push(`3บน: ${wn['3_top']}`)
        if (wn['2_top']) parts.push(`2บน: ${wn['2_top']}`)
        if (wn['2_bottom']) parts.push(`2ล่าง: ${wn['2_bottom']}`)
        return parts.length > 0 ? parts.join(' | ') : '-'
    }

    // Handlers for Member-Specific Time Extension (supports single ID or array of IDs)
    const handleSaveTimeExtension = async (memberIds, expiresAtISO, extensionInfos) => {
        if (isAuditLocked) {
            toast.error('งวดนี้ถูกล็อกเพื่อตรวจสอบ (อ่านอย่างเดียว) ไม่สามารถขยายเวลาได้')
            return
        }
        const ids = Array.isArray(memberIds) ? memberIds : [memberIds]
        if (ids.length === 0) return

        const currentExtensions = { ...(round.temp_open_members || {}) }
        ids.forEach(id => {
            const info = (extensionInfos && extensionInfos[id]) ? extensionInfos[id] : (extensionInfos || {})
            currentExtensions[id] = info
        })

        const primaryId = ids[0]

        let { error } = await supabase
            .from('lottery_rounds')
            .update({
                temp_open_members: currentExtensions,
                temp_open_member_id: primaryId,
                temp_open_expires_at: expiresAtISO,
                updated_at: new Date().toISOString()
            })
            .eq('id', round.id)

        if (error && error.message?.includes('temp_open_members')) {
            console.warn('temp_open_members column cache pending, falling back to temp_open_member_id:', error)
            const fallbackRes = await supabase
                .from('lottery_rounds')
                .update({
                    temp_open_member_id: primaryId,
                    temp_open_expires_at: expiresAtISO,
                    updated_at: new Date().toISOString()
                })
                .eq('id', round.id)
            error = fallbackRes.error
        }

        if (error) throw error

        toast.success(ids.length === 1 
            ? `ตั้งเวลาปิดรับให้ ${extensionInfos[primaryId]?.member_name || 'สมาชิก'} ถึง ${new Date(expiresAtISO).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.`
            : `ตั้งเวลาปิดรับให้สมาชิก ${ids.length} คน ถึง ${new Date(expiresAtISO).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.`
        )

        const updatedRound = {
            ...round,
            temp_open_members: currentExtensions,
            temp_open_member_id: primaryId,
            temp_open_expires_at: expiresAtISO
        }
        if (onRoundUpdate) {
            onRoundUpdate(updatedRound)
        } else {
            round.temp_open_members = currentExtensions
            round.temp_open_member_id = primaryId
            round.temp_open_expires_at = expiresAtISO
        }
    }

    const handleRevokeTimeExtension = async (memberIds) => {
        const ids = Array.isArray(memberIds) ? memberIds : [memberIds]
        if (ids.length === 0) return

        const currentExtensions = { ...(round.temp_open_members || {}) }
        ids.forEach(id => {
            delete currentExtensions[id]
        })

        const remainingEntries = Object.entries(currentExtensions).filter(([_, info]) => info?.expires_at && new Date(info.expires_at) > new Date())
        const nextActive = remainingEntries.length > 0 ? remainingEntries[0] : null

        let { error } = await supabase
            .from('lottery_rounds')
            .update({
                temp_open_members: currentExtensions,
                temp_open_member_id: nextActive ? nextActive[0] : null,
                temp_open_expires_at: nextActive ? nextActive[1].expires_at : null,
                updated_at: new Date().toISOString()
            })
            .eq('id', round.id)

        if (error && error.message?.includes('temp_open_members')) {
            const fallbackRes = await supabase
                .from('lottery_rounds')
                .update({
                    temp_open_member_id: nextActive ? nextActive[0] : null,
                    temp_open_expires_at: nextActive ? nextActive[1].expires_at : null,
                    updated_at: new Date().toISOString()
                })
                .eq('id', round.id)
            error = fallbackRes.error
        }

        if (error) throw error

        toast.info(`ยกเลิกสิทธิ์ขยายเวลาให้สมาชิก ${ids.length} คน เรียบร้อยแล้ว`)

        const updatedRound = {
            ...round,
            temp_open_members: currentExtensions,
            temp_open_member_id: nextActive ? nextActive[0] : null,
            temp_open_expires_at: nextActive ? nextActive[1].expires_at : null
        }
        if (onRoundUpdate) {
            onRoundUpdate(updatedRound)
        } else {
            round.temp_open_members = currentExtensions
            round.temp_open_member_id = nextActive ? nextActive[0] : null
            round.temp_open_expires_at = nextActive ? nextActive[1].expires_at : null
        }
    }


    // Fetch fast header summary on mount or when results change; defer full rows until expanded
    useEffect(() => {
        fetchHeaderSummary()
        if (summaryData.submissions.length > 0 || (isExpanded && closedRoundTab === 'results')) {
            fetchSummaryData()
        }
    }, [round.id, round.is_result_announced, JSON.stringify(round.winning_numbers)])

    // Auto-load full inline submissions whenever the card is expanded (including remounting after switching main tabs).
    // When collapsed, only fetchHeaderSummary() runs so switching tabs stays fast.
    useEffect(() => {
        if (!isExpanded || !round?.id) return
        const shouldForceRefresh = needsExpandRefreshRef.current
        const needsInitialLoad = inlineFetchedRoundRef.current !== round.id
        if (needsInitialLoad || shouldForceRefresh) {
            needsExpandRefreshRef.current = false
            fetchInlineSubmissions(shouldForceRefresh || needsInitialLoad)
            if (shouldForceRefresh && summaryData.submissions.length > 0) {
                fetchSummaryData()
            }
        }
    }, [isExpanded, round.id])

    // Fetch all member settings (for blocked lottery types)
    useEffect(() => {
        if (user?.id && allMembers.length > 0) {
            fetchAllMemberSettings()
        }
    }, [user?.id, allMembers.length])

    async function fetchAllMemberSettings() {
        try {
            const memberIds = allMembers.map(m => m.id)
            if (memberIds.length === 0) return
            const { data } = await supabase
                .from('user_settings')
                .select('user_id, lottery_settings')
                .in('user_id', memberIds)
                .eq('dealer_id', user.id)
            if (data) {
                const map = {}
                data.forEach(s => { map[s.user_id] = s })
                setAllMemberSettings(map)
            }
        } catch (err) {
            console.error('Error fetching member settings:', err)
        }
    }

    // Check if a member is blocked for this round's lottery type
    const isMemberBlockedForRound = (memberId) => {
        const settings = allMemberSettings[memberId]
        const blocked = settings?.lottery_settings?._blocked_lottery_types || []
        return blocked.includes(round.lottery_type)
    }

    // Get allMembers filtered to exclude blocked members for this round
    const allowedMembers = allMembers.filter(m => !isMemberBlockedForRound(m.id))

    // Check if dealer can key on behalf of a member (user explicitly allows dealerCanSubmit).
    // Note: password_changed is NO longer a gate here - user's checkbox is the sole authority.
    const canDealerKeyForMember = (member) => {
        if (!member) return false
        const s = allMemberSettings[member.id]
        const dealerCanSubmit = s?.lottery_settings?.[round.lottery_type]?.dealerCanSubmit
        // default true when undefined
        return dealerCanSubmit !== false
    }

    // Members that the dealer is allowed to key bets for (used in write modal dropdown & button visibility)
    const keyableMembers = allowedMembers.filter(canDealerKeyForMember)

    // Use pre-fetched upstream dealers from parent when provided; only fetch locally if absent
    useEffect(() => {
        if (upstreamDealersProp !== undefined) {
            setUpstreamDealers(upstreamDealersProp)
            return
        }
        if (user?.id) {
            fetchUpstreamDealers()
        }
    }, [user?.id, upstreamDealersProp])

    // Fetch upstream summaries for closed/announced rounds (needed for header stats and outgoing tab)
    useEffect(() => {
        if (isClosed || isAnnounced) {
            fetchUpstreamSummaries()
        }
    }, [isClosed, isAnnounced, round.status, round.is_result_announced, JSON.stringify(round.winning_numbers)])

    async function fetchUpstreamDealers() {
        try {
            // Fetch from dealer_upstream_connections (เจ้ามือตีออก tab)
            const { data: manualData, error: manualError } = await supabase
                .from('dealer_upstream_connections')
                .select(`
                    *,
                    upstream_profile:upstream_dealer_id (id, full_name, email, phone)
                `)
                .eq('dealer_id', user.id)
                .eq('is_blocked', false)
                .order('is_linked', { ascending: false })
                .order('upstream_name', { ascending: true })

            // Also fetch dealers that user was a member of (for users who became dealers before the fix)
            // Only include dealers with role='dealer' (not superadmin)
            const { data: membershipData, error: membershipError } = await supabase
                .from('user_dealer_memberships')
                .select(`
                    dealer_id,
                    status,
                    profiles:dealer_id (id, full_name, email, phone, role)
                `)
                .eq('user_id', user.id)
                .eq('status', 'active')
                .neq('dealer_id', user.id)

            let allDealers = []
            
            if (!manualError && manualData) {
                allDealers = [...manualData]
            }
            
            // Add dealers from memberships (only role='dealer')
            if (!membershipError && membershipData) {
                const membershipDealers = membershipData
                    .filter(m => m.profiles?.id && m.profiles?.role === 'dealer')
                    .map(m => ({
                        id: `membership-${m.dealer_id}`,
                        dealer_id: user.id,
                        upstream_dealer_id: m.dealer_id,
                        upstream_name: m.profiles?.full_name || m.profiles?.email || 'ไม่ระบุชื่อ',
                        upstream_contact: m.profiles?.phone || m.profiles?.email || '',
                        upstream_profile: m.profiles,
                        is_linked: true,
                        is_from_membership: true
                    }))
                
                // Merge, avoiding duplicates
                const existingIds = allDealers.map(d => d.upstream_dealer_id).filter(Boolean)
                const newDealers = membershipDealers.filter(d => !existingIds.includes(d.upstream_dealer_id))
                allDealers = [...allDealers, ...newDealers]
            }
            
            setUpstreamDealers(allDealers)
        } catch (error) {
            console.error('Error fetching upstream dealers:', error)
        }
    }

    // Handle selecting upstream dealer
    async function handleSelectUpstreamDealer(dealer) {
        setSelectedUpstreamDealer(dealer)
        setUpstreamRoundStatus(null)
        
        if (dealer) {
            setTransferForm(prev => ({
                ...prev,
                target_dealer_name: dealer.upstream_name,
                target_dealer_contact: dealer.upstream_contact || ''
            }))
            
            // Check if linked dealer has an active round for same lottery type
            if (dealer.is_linked && dealer.upstream_dealer_id) {
                setUpstreamRoundStatus('checking')
                try {
                    const { data: upstreamRounds, error } = await supabase
                        .from('lottery_rounds')
                        .select('id, round_date, close_time, status, lottery_type')
                        .eq('dealer_id', dealer.upstream_dealer_id)
                        .eq('lottery_type', round.lottery_type)
                        .in('status', ['open', 'active'])
                    
                    // Filter for rounds that haven't closed yet
                    const openRounds = upstreamRounds?.filter(r => 
                        new Date(r.close_time) >= new Date()
                    )
                    
                    if (!error && openRounds && openRounds.length > 0) {
                        setUpstreamRoundStatus('available')
                    } else {
                        setUpstreamRoundStatus('unavailable')
                    }
                } catch (err) {
                    console.error('Error checking upstream round:', err)
                    setUpstreamRoundStatus('unavailable')
                }
            }
        } else {
            setTransferForm(prev => ({
                ...prev,
                target_dealer_name: '',
                target_dealer_contact: ''
            }))
        }
    }

    useEffect(() => {
        if (inlineSubmissions.length > 0) {
            fetchInlineSubmissions(true)
        }
    }, [round.is_result_announced, JSON.stringify(round.winning_numbers)])

    async function fetchHeaderSummary() {
        if (!round?.id) return
        setHeaderSummary(prev => (prev.loaded ? prev : { ...prev, loading: true }))
        try {
            const { data, error } = await supabase.rpc('get_round_header_summary', {
                p_round_id: round.id
            })
            if (error || !data) {
                throw error || new Error('Empty header summary')
            }
            const nextStats = {
                loading: false,
                loaded: true,
                totalRows: Number(data.total_rows || 0),
                activeCount: Number(data.active_count || 0),
                totalBet: Number(data.total_bet || 0),
                totalCommission: Number(data.total_commission || 0),
                totalWin: Number(data.total_win || 0),
                fetchedAt: Date.now()
            }
            setHeaderSummary(nextStats)
            if (onHeaderSummaryLoaded) {
                onHeaderSummaryLoaded(round.id, nextStats)
            }
        } catch (err) {
            console.warn('Fast header summary RPC unavailable, falling back to full fetch:', err)
            setHeaderSummary(prev => ({ ...prev, loading: false }))
            fetchSummaryData()
        }
    }

    async function fetchSummaryData() {
        // fetchSummaryData called
        setSummaryData(prev => ({ ...prev, loading: true }))
        try {
            const [submissionsRes, numLimitsRes] = await Promise.all([
                fetchAllRows(
                    (from, to) => supabase
                        .from('submissions')
                        .select('*, profiles:user_id(id, full_name, email)', { count: 'exact' })
                        .eq('round_id', round.id)
                        .order('created_at', { ascending: false })
                        .range(from, to)
                ),
                fetchAllRows(
                    (from, to) => supabase
                        .from('number_limits')
                        .select('*', { count: 'exact' })
                        .eq('round_id', round.id)
                        .order('created_at', { ascending: false })
                        .range(from, to)
                )
            ])
            const submissionsData = submissionsRes.data
            if (numLimitsRes.data) {
                setInlineNumberLimits(numLimitsRes.data)
            }
            
            const userIds = [...new Set((submissionsData || []).map(s => s.user_id))]
            const settingsMap = {}

            if (userIds.length > 0 && user?.id) {
                // Fetch settings for regular members (where we are the dealer)
                const { data: settingsData } = await supabase
                    .from('user_settings')
                    .select('*')
                    .in('user_id', userIds)
                    .eq('dealer_id', user.id)

                if (settingsData) {
                    settingsData.forEach(s => { settingsMap[s.user_id] = s })
                }

                // For transfer submissions, the user_id is the downstream dealer who sent bets to us
                // We need to fetch settings where they are the member and we are the dealer
                // This gets the commission rates that WE set for THEM
                const transferUserIds = [...new Set(
                    (submissionsData || [])
                        .filter(s => s.source === 'transfer')
                        .map(s => s.user_id)
                )]

                if (transferUserIds.length > 0) {
                    // Fetch settings where transfer user is member and we are dealer
                    const { data: transferSettingsData } = await supabase
                        .from('user_settings')
                        .select('*')
                        .in('user_id', transferUserIds)
                        .eq('dealer_id', user.id)

                    if (transferSettingsData) {
                        // Map by user_id (the downstream dealer who sent us bets)
                        transferSettingsData.forEach(s => {
                            if (!settingsMap[s.user_id]) {
                                settingsMap[s.user_id] = s
                            }
                        })
                    }
                }
            }

            setSummaryData({ submissions: submissionsData || [], userSettings: settingsMap, loading: false, fetchedAt: Date.now() })
        } catch (error) {
            console.error('Error fetching summary:', error)
            setSummaryData(prev => ({ ...prev, loading: false }))
        }
    }

    // Fetch summaries from upstream dealers we transferred bets to (both linked and non-linked/external)
    async function fetchUpstreamSummaries() {
        // Only show loading spinner if we do not already have cached upstream dealers
        setUpstreamSummaries(prev => (prev.dealers.length > 0 ? prev : { ...prev, loading: true }))
        try {
            // Get ALL transfers from this round (linked + non-linked/external)
            const { data: transfers, error: transferError } = await supabase
                .from('bet_transfers')
                .select('*')
                .eq('round_id', round.id)
            
            // transfers fetched
            if (transferError) throw transferError
            if (!transfers || transfers.length === 0) {
                const emptySummary = { loading: false, dealers: [] }
                setUpstreamSummaries(emptySummary)
                if (onUpstreamSummaryLoaded) onUpstreamSummaryLoaded(round.id, emptySummary)
                return
            }

            // Group transfers by dealer:
            // - Linked transfers: group by upstream_dealer_id
            // - Non-linked (external): group by target_dealer_name (since no upstream_dealer_id)
            const dealerTransfers = {}
            transfers.forEach(t => {
                // Use upstream_dealer_id for linked, or target_dealer_name for external
                const groupKey = t.upstream_dealer_id || `external_${t.target_dealer_name || 'ไม่ระบุ'}`
                
                if (!dealerTransfers[groupKey]) {
                    dealerTransfers[groupKey] = {
                        dealerId: t.upstream_dealer_id || groupKey,
                        dealerName: t.target_dealer_name || 'ไม่ระบุชื่อ',
                        dealerContact: t.target_dealer_contact || '',
                        targetRoundId: t.target_round_id,
                        isLinked: t.is_linked || false,
                        transfers: [],
                        totalBet: 0,
                        totalWin: 0,
                        totalCommission: 0,
                        winCount: 0,
                        ticketCount: 0
                    }
                }
                dealerTransfers[groupKey].transfers.push(t)
                dealerTransfers[groupKey].totalBet += t.amount || 0
                dealerTransfers[groupKey].ticketCount++
            })

            const lotteryKey = getLotteryTypeKey(round.lottery_type)
            
            // Helper to get settings key for bet type (with position mapping)
            const getBetSettingsKey = (betType, lKey) => {
                const POSITION_MAP = {
                    'front_top_1': 'pak_top', 'middle_top_1': 'pak_top', 'back_top_1': 'pak_top',
                    'front_bottom_1': 'pak_bottom', 'back_bottom_1': 'pak_bottom'
                }
                const mapped = POSITION_MAP[betType] || betType
                if (lKey === 'lao' || lKey === 'hanoi') {
                    const LAO_MAP = { '3_top': '3_straight', '3_tod': '3_tod_single' }
                    return LAO_MAP[mapped] || mapped
                }
                return mapped
            }

            // For each group, fetch details in parallel
            const groupKeys = Object.keys(dealerTransfers)
            await Promise.all(groupKeys.map(async (groupKey) => {
                const dealer = dealerTransfers[groupKey]
                
                // For linked transfers: fetch upstream round info and win data
                if (dealer.isLinked && dealer.targetRoundId) {
                    // Fetch the upstream round to check if announced
                    const { data: upstreamRound } = await supabase
                        .from('lottery_rounds')
                        .select('id, status, is_result_announced, winning_numbers, currency_symbol')
                        .eq('id', dealer.targetRoundId)
                        .single()

                    dealer.upstreamRound = upstreamRound
                    dealer.isAnnounced = upstreamRound?.is_result_announced === true
                    dealer.currencySymbol = upstreamRound?.currency_symbol || round.currency_symbol

                    // Fetch user_settings for commission calculation
                    const { data: settings } = await supabase
                        .from('user_settings')
                        .select('*')
                        .eq('user_id', user.id)
                        .eq('dealer_id', dealer.dealerId)
                        .maybeSingle()

                    // Calculate commission for each transfer
                    dealer.transfers.forEach(t => {
                        const settingsKey = getBetSettingsKey(t.bet_type, lotteryKey)
                        const betSettings = settings?.lottery_settings?.[lotteryKey]?.[settingsKey]
                        // 4_set: commission is fixed amount per set (บาท/ชุด), not percentage
                        if (t.bet_type === '4_set') {
                            const setPrice = betSettings?.setPrice || round?.set_prices?.['4_top'] || 120
                            const numSets = Math.floor((t.amount || 0) / setPrice)
                            const commRate = betSettings?.commission !== undefined ? betSettings.commission : (DEFAULT_4_SET_SETTINGS.commission || 25)
                            dealer.totalCommission += numSets * commRate
                        } else {
                            const commissionRate = betSettings?.commission !== undefined 
                                ? betSettings.commission 
                                : getFallbackCommission(t.bet_type, round.lottery_type)
                            dealer.totalCommission += (t.amount || 0) * (commissionRate / 100)
                        }
                    })

                    // Only fetch win data if announced
                    if (dealer.isAnnounced) {
                        const targetSubmissionIds = dealer.transfers
                            .map(t => t.target_submission_id)
                            .filter(Boolean)

                        if (targetSubmissionIds.length > 0) {
                            const { data: upstreamSubs } = await supabase
                                .from('submissions')
                                .select('*')
                                .in('id', targetSubmissionIds)
                                .eq('is_deleted', false)

                            if (upstreamSubs) {
                                upstreamSubs.forEach(sub => {
                                    if (sub.is_winner) {
                                        dealer.winCount++
                                        // For 4_set, DB stores SINGLE-SET prize — multiply by numSets
                                        if (sub.bet_type === '4_set') {
                                            const setPrice = upstreamRound?.set_prices?.['4_top'] || round?.set_prices?.['4_top'] || 120
                                            const numSets = Math.max(1, Math.floor((sub.amount || 0) / setPrice))
                                            dealer.totalWin += (sub.prize_amount || 0) * numSets
                                        } else {
                                            dealer.totalWin += sub.prize_amount || 0
                                        }
                                    }
                                })
                            }
                        }
                    }
                } else {
                    // Non-linked (external) transfers: use our own round data
                    dealer.isExternal = true
                    dealer.currencySymbol = round.currency_symbol
                    
                    // Fetch lottery_settings from dealer_upstream_connections for this external dealer
                    let extSettings = null
                    if (dealer.dealerName && dealer.dealerName !== 'ไม่ระบุชื่อ') {
                        const { data: connData } = await supabase
                            .from('dealer_upstream_connections')
                            .select('lottery_settings')
                            .eq('dealer_id', user.id)
                            .eq('upstream_name', dealer.dealerName)
                            .maybeSingle()
                        extSettings = connData?.lottery_settings
                    }
                    
                    // Calculate commission using upstream connection settings, fallback to defaults
                    dealer.transfers.forEach(t => {
                        const settingsKey = getBetSettingsKey(t.bet_type, lotteryKey)
                        const betSettings = extSettings?.[lotteryKey]?.[settingsKey]
                        // 4_set: commission is fixed amount per set (บาท/ชุด), not percentage
                        if (t.bet_type === '4_set') {
                            const setPrice = betSettings?.setPrice || round?.set_prices?.['4_top'] || 120
                            const numSets = Math.floor((t.amount || 0) / setPrice)
                            const commRate = betSettings?.commission !== undefined ? betSettings.commission : (DEFAULT_4_SET_SETTINGS.commission || 25)
                            dealer.totalCommission += numSets * commRate
                        } else {
                            const commissionRate = betSettings?.commission !== undefined 
                                ? betSettings.commission 
                                : getFallbackCommission(t.bet_type, round.lottery_type)
                            dealer.totalCommission += (t.amount || 0) * (commissionRate / 100)
                        }
                    })

                    // Check winners against our own round's winning_numbers
                    const wn = round.winning_numbers
                    if (wn && isAnnounced) {
                        dealer.isAnnounced = true
                        // Derive winning numbers based on lottery type
                        const lt = round.lottery_type
                        const w4set = wn['4_set'] || ''
                        const w3top = wn['3_top'] || (lt !== 'thai' && w4set.length >= 3 ? w4set.slice(1) : '') || ''
                        const w2top = wn['2_top'] || (lt !== 'thai' && w4set.length >= 2 ? w4set.slice(2) : '') || ''
                        const w2bottom = wn['2_bottom'] || (lt === 'lao' && w4set.length >= 2 ? w4set.slice(0, 2) : '') || ''
                        const w3topSorted = w3top.split('').sort().join('')

                        // Helper: check if all digits of src exist in target (removing each once found)
                        const floatCheck = (src, target) => {
                            let temp = target
                            for (const ch of src) {
                                const idx = temp.indexOf(ch)
                                if (idx === -1) return false
                                temp = temp.slice(0, idx) + temp.slice(idx + 1)
                            }
                            return true
                        }

                        dealer.transfers.forEach(t => {
                            const num = t.numbers || ''
                            const bt = t.bet_type
                            let isWinner = false
                            let prize = 0

                            const settingsKey = getBetSettingsKey(bt, lotteryKey)
                            const betSettings = extSettings?.[lotteryKey]?.[settingsKey]

                            // Payout rate from custom settings, fallback to DEFAULT_PAYOUTS
                            let payoutRate = DEFAULT_PAYOUTS[bt] || 1
                            if (betSettings?.payout !== undefined && betSettings?.payout !== null && !isNaN(Number(betSettings.payout))) {
                                payoutRate = Number(betSettings.payout)
                            }

                            if (bt === 'run_top' && w3top && num.length === 1) {
                                isWinner = w3top.includes(num)
                            } else if (bt === 'run_bottom' && w2bottom && num.length === 1) {
                                isWinner = w2bottom.includes(num)
                            } else if (bt === 'front_top_1' && w3top && w3top.length === 3 && num.length === 1) {
                                isWinner = num === w3top[0]
                            } else if (bt === 'middle_top_1' && w3top && w3top.length === 3 && num.length === 1) {
                                isWinner = num === w3top[1]
                            } else if (bt === 'back_top_1' && w3top && w3top.length === 3 && num.length === 1) {
                                isWinner = num === w3top[2]
                            } else if (bt === 'front_bottom_1' && w2bottom && w2bottom.length === 2 && num.length === 1) {
                                isWinner = num === w2bottom[0]
                            } else if (bt === 'back_bottom_1' && w2bottom && w2bottom.length === 2 && num.length === 1) {
                                isWinner = num === w2bottom[1]
                            } else if (bt === 'pak_top' && w3top && w3top.length === 3 && num.length === 1) {
                                isWinner = w3top.includes(num)
                            } else if (bt === 'pak_bottom' && w2bottom && w2bottom.length === 2 && num.length === 1) {
                                isWinner = w2bottom.includes(num)
                            } else if (bt === '2_bottom' && w2bottom && num.length === 2) {
                                isWinner = num === w2bottom
                            } else if (bt === '2_top' && w2top && num.length === 2) {
                                isWinner = num === w2top
                            } else if (bt === '2_front' && w3top && w3top.length === 3 && num.length === 2) {
                                isWinner = num === w3top.slice(0, 2)
                            } else if ((bt === '2_center' || bt === '2_spread') && w3top && w3top.length === 3 && num.length === 2) {
                                isWinner = num === (w3top[0] + w3top[2])
                            } else if (bt === '2_run' && w3top && num.length === 2) {
                                isWinner = w3top.includes(num[0]) && w3top.includes(num[1])
                            } else if ((bt === '3_top' || bt === '3_straight') && w3top && num.length === 3) {
                                isWinner = num === w3top
                            } else if ((bt === '3_tod' || bt === '3_tod_single') && w3top && num.length === 3) {
                                isWinner = num.split('').sort().join('') === w3topSorted
                            } else if (bt === '4_float' && w3top && w3top.length === 3 && num.length === 4) {
                                isWinner = floatCheck(w3top, num)
                            } else if (bt === '5_float' && w3top && w3top.length === 3 && num.length === 5) {
                                isWinner = floatCheck(w3top, num)
                            } else if (bt === '4_set' && w4set && num.length === 4) {
                                // 4_set uses calculate4SetPrizes logic (fixed prize per set)
                                const prizesConfig = betSettings?.prizes || (round.set_prizes?.['4_top'] ? undefined : undefined)
                                const { totalPrize } = calculate4SetPrizes(num, w4set, prizesConfig)
                                if (totalPrize > 0) {
                                    isWinner = true
                                    prize = totalPrize // Single-set prize
                                }
                            }

                            if (isWinner) {
                                dealer.winCount++
                                if (bt === '4_set') {
                                    // Multiply single-set prize by numSets the user purchased
                                    const setPrice = round?.set_prices?.['4_top'] || 120
                                    const numSets = Math.max(1, Math.floor((t.amount || 0) / setPrice))
                                    dealer.totalWin += prize * numSets
                                } else {
                                    dealer.totalWin += (t.amount || 0) * payoutRate
                                }
                            }
                        })
                    } else {
                        dealer.isAnnounced = false
                    }
                }
            }))

            const finalSummary = { loading: false, dealers: Object.values(dealerTransfers) }
            setUpstreamSummaries(finalSummary)
            if (onUpstreamSummaryLoaded) onUpstreamSummaryLoaded(round.id, finalSummary)
        } catch (error) {
            console.error('Error fetching upstream summaries:', error)
            setUpstreamSummaries(prev => ({ loading: false, dealers: prev.dealers || [] }))
        }
    }

    async function fetchInlineSubmissions(forceRefresh = false) {
        // Skip if already have data and not forcing refresh, or if a fetch is already in flight
        if (!forceRefresh && inlineFetchedRoundRef.current === round.id && !inlineLoading) return
        if (inlineFetchingRef.current && !forceRefresh) return
        inlineFetchingRef.current = true
        setInlineLoading(true)
        
        // Timeout to prevent infinite loading
        const timeoutId = setTimeout(() => {
            console.warn('fetchInlineSubmissions timeout')
            inlineFetchingRef.current = false
            setInlineLoading(false)
        }, 10000)
        
        try {
            const [subsResult, typeLimitsResult, numLimitsResult, transfersResult] = await Promise.all([
                fetchAllRows(
                    (from, to) => supabase
                        .from('submissions')
                        .select(`*, profiles:user_id (full_name, email)`, { count: 'exact' })
                        .eq('round_id', round.id)
                        .order('created_at', { ascending: false })
                        .range(from, to)
                ),
                supabase
                    .from('type_limits')
                    .select('*')
                    .eq('round_id', round.id),
                supabase
                    .from('number_limits')
                    .select('*')
                    .eq('round_id', round.id),
                supabase
                    .from('bet_transfers')
                    .select('*')
                    .eq('round_id', round.id)
                    .order('created_at', { ascending: false })
            ])
            
            clearTimeout(timeoutId)
            
            inlineFetchedRoundRef.current = round.id
            setInlineSubmissions(subsResult.data || [])

            const defaultLimits = getDefaultLimitsForType(round.lottery_type)
            const limitsObj = { ...defaultLimits }
            typeLimitsResult.data?.forEach(l => { limitsObj[l.bet_type] = l.max_per_number })
            setInlineTypeLimits(limitsObj)
            // DEBUG: log limits difference to find 200 discrepancy
            console.log('[ExcessDebug] round.id:', round.id, 'lottery_type:', round.lottery_type)
            console.log('[ExcessDebug] defaultLimits:', defaultLimits)
            console.log('[ExcessDebug] DB typeLimits raw:', typeLimitsResult.data)
            console.log('[ExcessDebug] merged limitsObj:', limitsObj)

            setInlineNumberLimits(numLimitsResult.data || [])
            setInlineTransfers(transfersResult.data || [])
            
            // Calculate commissions for transfers
            if (transfersResult.data && transfersResult.data.length > 0) {
                calculateInlineTransferCommissions(transfersResult.data)
            }
            
            // Calculate commissions for incoming transfers (submissions with source='transfer')
            const incomingTransfers = subsResult.data?.filter(s => s.source === 'transfer') || []
            if (incomingTransfers.length > 0) {
                calculateInlineIncomingCommissions(incomingTransfers)
            }
        } catch (error) {
            clearTimeout(timeoutId)
            console.error('Error fetching inline submissions:', error)
        } finally {
            inlineFetchingRef.current = false
            setInlineLoading(false)
        }
    }

    // Open AI analysis: ensure submissions are loaded first
    async function handleOpenAIAnalysis() {
        if (inlineSubmissions.length === 0 && !inlineLoading) {
            await fetchInlineSubmissions(true)
        }
        setShowAIAnalysis(true)
    }

    // Calculate commissions for inline transfers
    async function calculateInlineTransferCommissions(transfersData) {
        if (!user?.id || !transfersData || transfersData.length === 0) return

        const lotteryKey = getLotteryTypeKey(round.lottery_type)
        
        // Helper to get settings key for bet type (with position mapping)
        const getBetSettingsKey = (betType, lKey) => {
            const POSITION_MAP = {
                'front_top_1': 'pak_top', 'middle_top_1': 'pak_top', 'back_top_1': 'pak_top',
                'front_bottom_1': 'pak_bottom', 'back_bottom_1': 'pak_bottom'
            }
            const mapped = POSITION_MAP[betType] || betType
            if (lKey === 'lao' || lKey === 'hanoi') {
                const LAO_MAP = { '3_top': '3_straight', '3_tod': '3_tod_single' }
                return LAO_MAP[mapped] || mapped
            }
            return mapped
        }

        // Group transfers by upstream_dealer_id (linked) or target_dealer_name (external)
        const dealerTransfers = {}
        transfersData.forEach(t => {
            const groupKey = t.upstream_dealer_id || `external_${t.target_dealer_name || 'ไม่ระบุ'}`
            if (!dealerTransfers[groupKey]) {
                dealerTransfers[groupKey] = {
                    isLinked: !!(t.upstream_dealer_id && t.is_linked),
                    upstreamDealerId: t.upstream_dealer_id,
                    transfers: []
                }
            }
            dealerTransfers[groupKey].transfers.push(t)
        })

        const commissions = {}

        // For each group, fetch settings and calculate commission
        for (const groupKey of Object.keys(dealerTransfers)) {
            const group = dealerTransfers[groupKey]
            let settings = null

            // For linked transfers, fetch upstream dealer's settings for us
            if (group.isLinked && group.upstreamDealerId) {
                const { data: settingsData } = await supabase
                    .from('user_settings')
                    .select('*')
                    .eq('user_id', user.id)
                    .eq('dealer_id', group.upstreamDealerId)
                    .maybeSingle()
                settings = settingsData
            } else {
                // External: fetch lottery_settings from dealer_upstream_connections
                const dealerName = group.transfers[0]?.target_dealer_name
                if (dealerName) {
                    const { data: connData } = await supabase
                        .from('dealer_upstream_connections')
                        .select('lottery_settings')
                        .eq('dealer_id', user.id)
                        .eq('upstream_name', dealerName)
                        .maybeSingle()
                    if (connData?.lottery_settings) {
                        settings = { lottery_settings: connData.lottery_settings }
                    }
                }
            }

            let totalCommission = 0
            group.transfers.forEach(t => {
                const settingsKey = getBetSettingsKey(t.bet_type, lotteryKey)
                const betSettings = settings?.lottery_settings?.[lotteryKey]?.[settingsKey]
                // 4_set: commission is fixed amount per set (บาท/ชุด), not percentage
                if (t.bet_type === '4_set') {
                    const setPrice = betSettings?.setPrice || round?.set_prices?.['4_top'] || 120
                    const numSets = Math.floor((t.amount || 0) / setPrice)
                    const commRate = betSettings?.commission !== undefined ? betSettings.commission : (DEFAULT_4_SET_SETTINGS.commission || 25)
                    totalCommission += numSets * commRate
                } else {
                    const commissionRate = betSettings?.commission !== undefined 
                        ? betSettings.commission 
                        : getFallbackCommission(t.bet_type, round.lottery_type)
                    totalCommission += (t.amount || 0) * (commissionRate / 100)
                }
            })

            commissions[groupKey] = {
                totalCommission,
                transferCount: group.transfers.length,
                totalAmount: group.transfers.reduce((sum, t) => sum + (t.amount || 0), 0)
            }
        }

        setInlineTransferCommissions(commissions)
    }

    // Calculate commissions for incoming transfers (what we pay to downstream dealers)
    async function calculateInlineIncomingCommissions(incomingData) {
        if (!user?.id || !incomingData || incomingData.length === 0) return

        const lotteryKey = getLotteryTypeKey(round.lottery_type)
        
        // Helper to get settings key for bet type
        const getBetSettingsKey = (betType, lKey) => {
            if (lKey === 'lao' || lKey === 'hanoi') {
                const LAO_MAP = { '3_top': '3_straight', '3_tod': '3_tod_single' }
                return LAO_MAP[betType] || betType
            }
            return betType
        }

        // Extract email from bill_note (format: "ตีออกจาก email")
        const extractEmail = (billNote) => {
            if (!billNote) return null
            return billNote.replace(/^ตีออกจาก\s*/, '')
        }

        // Group by bill_note (which contains dealer email)
        const dealerGroups = {}
        incomingData.forEach(sub => {
            const dealerKey = sub.bill_note || 'ไม่ระบุ'
            if (!dealerGroups[dealerKey]) {
                dealerGroups[dealerKey] = []
            }
            dealerGroups[dealerKey].push(sub)
        })

        const commissions = {}

        // For each downstream dealer, fetch their settings and calculate commission we pay them
        for (const billNote of Object.keys(dealerGroups)) {
            const dealerEmail = extractEmail(billNote)
            
            // Find the downstream dealer's user_id and full_name from their email
            const { data: dealerProfile } = await supabase
                .from('profiles')
                .select('id, full_name')
                .eq('email', dealerEmail)
                .maybeSingle()

            if (!dealerProfile?.id) {
                // If we can't find the dealer, use default commission
                let totalCommission = 0
                dealerGroups[billNote].forEach(sub => {
                    const commissionRate = getFallbackCommission(sub.bet_type, round.lottery_type)
                    // 4_set: commission is fixed amount per set (บาท/ชุด), not percentage
                    if (sub.bet_type === '4_set') {
                        const setPrice = round?.set_prices?.['4_top'] || 120
                        const numSets = Math.floor((sub.amount || 0) / setPrice)
                        totalCommission += numSets * (DEFAULT_4_SET_SETTINGS.commission || 25)
                    } else {
                        totalCommission += (sub.amount || 0) * (commissionRate / 100)
                    }
                })
                commissions[billNote] = {
                    totalCommission,
                    itemCount: dealerGroups[billNote].length,
                    totalAmount: dealerGroups[billNote].reduce((sum, s) => sum + (s.amount || 0), 0),
                    dealerName: dealerEmail || 'ไม่ระบุ'
                }
                continue
            }

            // Fetch user_settings: settings that we (as dealer) set for the downstream dealer
            const { data: settings } = await supabase
                .from('user_settings')
                .select('*')
                .eq('user_id', dealerProfile.id)
                .eq('dealer_id', user.id)
                .maybeSingle()

            let totalCommission = 0
            const itemsList = dealerGroups[billNote]

            itemsList.forEach(sub => {
                const settingsKey = getBetSettingsKey(sub.bet_type, lotteryKey)
                const betSettings = settings?.lottery_settings?.[lotteryKey]?.[settingsKey]
                // 4_set: commission is fixed amount per set (บาท/ชุด), not percentage
                if (sub.bet_type === '4_set') {
                    const setPrice = betSettings?.setPrice || round?.set_prices?.['4_top'] || 120
                    const numSets = Math.floor((sub.amount || 0) / setPrice)
                    const commRate = betSettings?.commission !== undefined ? betSettings.commission : (DEFAULT_4_SET_SETTINGS.commission || 25)
                    totalCommission += numSets * commRate
                } else {
                    const commissionRate = betSettings?.commission !== undefined 
                        ? betSettings.commission 
                        : getFallbackCommission(sub.bet_type, round.lottery_type)
                    totalCommission += (sub.amount || 0) * (commissionRate / 100)
                }
            })

            commissions[billNote] = {
                totalCommission,
                itemCount: itemsList.length,
                totalAmount: itemsList.reduce((sum, s) => sum + (s.amount || 0), 0),
                dealerName: dealerProfile.full_name || dealerEmail || 'ไม่ระบุ'
            }
            // incoming commission calculated
        }

        // inlineIncomingCommissions ready
        setInlineIncomingCommissions(commissions)
    }

    const handleRefreshCard = async (e) => {
        e.stopPropagation()
        if (isRefreshingCard) return
        setIsRefreshingCard(true)
        if (!isExpanded) {
            needsExpandRefreshRef.current = true
        } else {
            needsExpandRefreshRef.current = false
        }
        try {
            const tasks = [
                fetchHeaderSummary(),
                fetchUpstreamSummaries(),
                ...(isExpanded ? [fetchSummaryData(), fetchInlineSubmissions(true)] : []),
                ...(onCreditUpdate ? [Promise.resolve(onCreditUpdate())] : [])
            ]
            await Promise.allSettled(tasks)
        } finally {
            setIsRefreshingCard(false)
        }
    }

    const handleHeaderClick = () => {
        if (!isExpanded) {
            // If using controlled state (onToggle), just call it; useEffect([isExpanded, round.id]) auto-loads submissions
            if (onToggle) {
                onToggle()
            } else {
                setInternalExpanded(true)
            }
        } else {
            if (onToggle) {
                onToggle()
            } else {
                setInternalExpanded(false)
            }
        }
    }

    // Open write bet modal for selected member
    const handleOpenWriteBet = () => {
        // Only allow when exactly 1 member is selected in 'include' mode
        if (inlineMemberSelectMode !== 'include' || inlineSelectedMembers.length !== 1) return
        const memberName = inlineSelectedMembers[0]
        const member = allowedMembers.find(m => 
            (m.full_name || m.email || 'ไม่ระบุ') === memberName
        )
        if (member) {
            // Gate by dealerCanSubmit (user's explicit permission). password_changed is no longer checked.
            if (!canDealerKeyForMember(member)) {
                toast.error('สมาชิกไม่อนุญาตให้เจ้ามือคีย์แทน')
                return
            }
            setSelectedMemberForBet(member)
            setEditingBillData(null) // Clear editing data for new submission
            setShowWriteBetModal(true)
        }
    }

    // Check if selected member can have bets written on their behalf
    const canWriteBetForSelectedMember = () => {
        if (inlineMemberSelectMode !== 'include') return false
        if (inlineSelectedMembers.length !== 1) return false
        const memberName = inlineSelectedMembers[0]
        const member = allowedMembers.find(m => 
            (m.full_name || m.email || 'ไม่ระบุ') === memberName
        )
        // Can write bet only if member exists, hasn't changed password, not blocked,
        // and user allows dealer to key on their behalf for this round's lottery type
        return canDealerKeyForMember(member)
    }

    // Check if dealer can edit/delete a specific user's bill.
    // Gate solely by user's dealerCanSubmit permission for this round's lottery type.
    const canEditBillForUser = (userId) => {
        const member = allMembers.find(m => m.id === userId)
        return canDealerKeyForMember(member)
    }

    // Edit bill - open WriteSubmissionModal with existing data
    const handleEditBill = (billId, billItems, userId) => {
        if (isAuditLocked) {
            toast.error('งวดนี้ถูกล็อกเพื่อตรวจสอบ (อ่านอย่างเดียว) ไม่สามารถแก้ไขใบโพยได้')
            return
        }
        // Prevent editing cancelled bill
        if (billItems.length > 0 && billItems.every(i => i.is_deleted)) {
            toast.error('ไม่สามารถแก้ไขใบโพยที่ยกเลิกแล้วได้')
            return
        }

        // Find the member object
        const member = allMembers.find(m => m.id === userId)
        if (!member) {
            toast.error('ไม่พบข้อมูลสมาชิก')
            return
        }

        // Sort items by created_at to maintain original order (only active items for lines reconstruction)
        const activeItems = billItems.filter(item => !item.is_deleted)
        const sortedItems = [...activeItems].sort((a, b) => 
            new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
        )

        // Group items by entry_id to reconstruct original lines, preserving order
        const entryGroups = new Map()
        sortedItems.forEach(item => {
            const key = item.entry_id || item.id
            if (!entryGroups.has(key)) {
                entryGroups.set(key, {
                    items: [],
                    originalLine: item.display_numbers || null,
                    created_at: item.created_at
                })
            }
            entryGroups.get(key).items.push(item)
        })

        // Reconstruct original lines from grouped entries (Map preserves insertion order)
        const originalLines = Array.from(entryGroups.values()).map(group => {
            const firstItem = group.items[0]
            
            // If we have the original line stored, use it directly
            if (group.originalLine) {
                // Defensive check: if it's 4_set, verify setCount in originalLine matches actual amount
                if (firstItem.bet_type === '4_set') {
                    const setPrice = round?.set_prices?.['4_set'] || round?.set_prices?.['4_top'] || 120
                    const actualSets = Math.round((firstItem.amount || 0) / setPrice)
                    if (actualSets > 0) {
                        return `${firstItem.numbers}=${actualSets} 4ตัวชุด`
                    }
                }
                return group.originalLine
            }
            
            // Fallback: reconstruct from individual fields
            const numbers = firstItem.numbers
            if (firstItem.bet_type === '4_set') {
                const setPrice = round?.set_prices?.['4_set'] || round?.set_prices?.['4_top'] || 120
                const actualSets = Math.round((firstItem.amount || 0) / setPrice)
                return `${numbers}=${actualSets > 0 ? actualSets : 1} 4ตัวชุด`
            }
            const amount = firstItem.amount
            return `${numbers}=${amount}`
        })

        // Set editing data and open WriteSubmissionModal
        // Pass billItems (all items in this bill) so any previous duplicate/stale rows are completely replaced
        setSelectedMemberForBet(member)
        setEditingBillData({
            billId,
            billNote: (sortedItems[0] || billItems[0])?.bill_note || '',
            isPaid: (sortedItems[0] || billItems[0])?.is_paid || false,
            originalLines,
            originalItems: billItems
        })
        setShowWriteBetModal(true)
    }

    const calculateExcessItems = () => {
        const grouped = {}
        const isSetBasedLottery = ['lao', 'hanoi'].includes(round.lottery_type)
        const setPrice = round?.set_prices?.['4_top'] || 120

        inlineSubmissions.filter(s => !s.is_deleted).forEach(sub => {
            const normalizedNumbers = normalizeNumber(sub.numbers, sub.bet_type)
            const lookupBetType = getLimitLookupBetType(sub.bet_type)
            const key = `${lookupBetType}|${normalizedNumbers}`
            if (!grouped[key]) {
                grouped[key] = {
                    bet_type: lookupBetType,
                    numbers: normalizedNumbers,
                    originalNumbers: [sub.numbers],
                    total: 0,
                    setCount: 0,
                    submissions: []
                }
            } else {
                if (!grouped[key].originalNumbers.includes(sub.numbers)) {
                    grouped[key].originalNumbers.push(sub.numbers)
                }
            }
            grouped[key].total += sub.amount
            grouped[key].submissions.push(sub)

            if (isSetBasedLottery && (sub.bet_type === '4_set' || sub.bet_type === '4_top')) {
                grouped[key].setCount += Math.ceil(sub.amount / setPrice)
            }
        })

        const excessItems = []
        
        // For Lao/Hanoi: Calculate 3_set excess (3 ตัวตรงชุด - last 3 digits match)
        if (isSetBasedLottery) {
            const limit3Set = inlineTypeLimits['3_set'] ?? 999999999
            const limit4Set = inlineTypeLimits['4_set'] ?? inlineTypeLimits['4_top'] ?? 999999999
            
            // Group 4-digit submissions by their last 3 digits
            const groupedByLast3 = {}
            Object.values(grouped).forEach(group => {
                if ((group.bet_type === '4_set' || group.bet_type === '4_top') && group.numbers?.length === 4) {
                    const last3 = group.numbers.slice(-3)
                    if (!groupedByLast3[last3]) {
                        groupedByLast3[last3] = {
                            last3Digits: last3,
                            exactMatches: {},
                            totalSets: 0,
                            submissions: []
                        }
                    }
                    
                    if (!groupedByLast3[last3].exactMatches[group.numbers]) {
                        groupedByLast3[last3].exactMatches[group.numbers] = {
                            numbers: group.numbers,
                            setCount: 0,
                            submissions: []
                        }
                    }
                    groupedByLast3[last3].exactMatches[group.numbers].setCount += group.setCount
                    groupedByLast3[last3].exactMatches[group.numbers].submissions.push(...group.submissions)
                    groupedByLast3[last3].totalSets += group.setCount
                    groupedByLast3[last3].submissions.push(...group.submissions)
                }
            })
            
            // Process each last-3-digit group
            Object.values(groupedByLast3).forEach(group3 => {
                const exactMatchGroups = Object.values(group3.exactMatches)
                
                // Sort by earliest submission (FIFO)
                exactMatchGroups.sort((a, b) => {
                    const aTime = Math.min(...a.submissions.map(s => new Date(s.created_at).getTime()))
                    const bTime = Math.min(...b.submissions.map(s => new Date(s.created_at).getTime()))
                    return aTime - bTime
                })
                
                // Calculate transferred sets
                const transferred4Set = inlineTransfers
                    .filter(t => (t.bet_type === '4_set' || t.bet_type === '4_top'))
                    .reduce((sum, t) => {
                        if (t.numbers?.slice(-3) === group3.last3Digits) {
                            return sum + Math.floor((t.amount || 0) / setPrice)
                        }
                        return sum
                    }, 0)
                
                // Note: transferred3Set is calculated per-number below, not used here anymore
                const transferred3Set = 0 // Kept for reference, actual calculation is per-number
                
                // Process 4_set excess first
                exactMatchGroups.forEach(exactGroup => {
                    exactGroup.submissions.sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
                    
                    const exactTransferred = inlineTransfers
                        .filter(t => (t.bet_type === '4_set' || t.bet_type === '4_top') && t.numbers === exactGroup.numbers)
                        .reduce((sum, t) => sum + Math.floor((t.amount || 0) / setPrice), 0)
                    
                    const effectiveLimit = limit4Set + exactTransferred
                    
                    if (exactGroup.setCount > effectiveLimit) {
                        const excess4 = exactGroup.setCount - effectiveLimit
                        excessItems.push({
                            bet_type: '4_set',
                            numbers: exactGroup.numbers,
                            total: exactGroup.setCount * setPrice,
                            setCount: exactGroup.setCount,
                            submissions: exactGroup.submissions,
                            limit: limit4Set,
                            excess: excess4,
                            transferredSets: exactTransferred,
                            isSetBased: true,
                            excessType: '4_set'
                        })
                    }
                })
                
                // Calculate excess for numbers with same last 3 digits
                // Rule: Total sets across ALL numbers with same last 3 digits must not exceed limit3Set
                // If total exceeds limit3Set, the excess comes from later numbers (FIFO)
                // NOTE: Must check all numbers regardless of count (including single-number groups)
                // to match Line bot behavior
                const uniqueNumbers = Object.keys(group3.exactMatches)
                
                const sortedNumbers = uniqueNumbers.sort((a, b) => {
                    const aTime = Math.min(...group3.exactMatches[a].submissions.map(s => new Date(s.created_at).getTime()))
                    const bTime = Math.min(...group3.exactMatches[b].submissions.map(s => new Date(s.created_at).getTime()))
                    return aTime - bTime
                })
                
                // Calculate total transferred for all numbers with same last 3 digits
                const totalTransferred3Set = inlineTransfers
                    .filter(t => (t.bet_type === '4_set' || t.bet_type === '3_set') && t.numbers?.slice(-3) === group3.last3Digits)
                    .reduce((sum, t) => sum + Math.floor((t.amount || 0) / setPrice), 0)
                
                // Remaining limit for 3-digit match = limit3Set + transferred
                let remaining3SetLimit = limit3Set + totalTransferred3Set
                
                sortedNumbers.forEach((num) => {
                    const exactGroup = group3.exactMatches[num]
                    
                    // Calculate transferred sets for this specific 4-digit number
                    const transferredForThisNum = inlineTransfers
                        .filter(t => (t.bet_type === '4_set' || t.bet_type === '3_set') && t.numbers === num)
                        .reduce((sum, t) => sum + Math.floor((t.amount || 0) / setPrice), 0)
                    
                    // How many sets can we keep from this number?
                    const setsToKeep = Math.min(exactGroup.setCount, remaining3SetLimit)
                    remaining3SetLimit -= setsToKeep
                    
                    // Excess = total sets - sets we can keep
                    const excessSets = exactGroup.setCount - setsToKeep
                    
                    if (excessSets > 0) {
                        excessItems.push({
                            bet_type: '4_set', // Display as 4_set since it's still a 4-digit number
                            numbers: num,
                            displayNumbers: `${num} (3ตัวหลัง: ${group3.last3Digits})`,
                            total: excessSets * setPrice,
                            setCount: exactGroup.setCount,
                            submissions: exactGroup.submissions.slice(-excessSets),
                            limit: limit3Set,
                            excess: excessSets,
                            transferredSets: transferredForThisNum,
                            isSetBased: true,
                            excessType: '3_digit_match', // Mark as 3-digit match excess
                            last3Digits: group3.last3Digits
                        })
                    }
                })
            })
        }
        
        // Process non-4_set bets normally
        Object.values(grouped).forEach(group => {
            // Skip 4_set for Lao/Hanoi - already handled above
            if (isSetBasedLottery && (group.bet_type === '4_set' || group.bet_type === '4_top')) {
                return
            }

            const limitLookupBetType = getLimitLookupBetType(group.bet_type)

            const numberLimit = findMatchingLimit(inlineNumberLimits, limitLookupBetType, group.numbers)
            const isRateLimitDef = isRateLimitDefault(numberLimit)
            const numLimit = (numberLimit !== undefined && numberLimit !== null && !isRateLimitDef) ? Number(numberLimit.max_amount) : undefined
            const typeLimit = inlineTypeLimits[limitLookupBetType]
            const limit = numLimit !== undefined ? numLimit : (typeLimit !== undefined ? typeLimit : 999999999)

            const transferredAmount = calculateTransferDeduction(inlineTransfers, limitLookupBetType, group.numbers)

            const isSetBased = isSetBasedLottery && (group.bet_type === '4_set' || group.bet_type === '4_top')
            const transferredSets = isSetBased ? Math.floor(transferredAmount / setPrice) : 0

            const limitType = numberLimit?.limit_type || 'limited'
            const payoutPercent = numberLimit ? getEffectivePayoutPercent(numberLimit) : 100

            if (isSetBased) {
                const effectiveExcess = group.setCount - limit - transferredSets
                if (effectiveExcess > 0) {
                    excessItems.push({
                        ...group,
                        limit,
                        excess: effectiveExcess,
                        transferredSets,
                        transferredAmount: transferredSets,
                        isSetBased: true,
                        limitType,
                        payoutPercent,
                        isNumberLimit: !!numberLimit
                    })
                }
            } else {
                const effectiveExcess = group.total - limit - transferredAmount
                if (effectiveExcess > 0) {
                    excessItems.push({
                        ...group,
                        limit,
                        excess: effectiveExcess,
                        transferredAmount,
                        limitType,
                        payoutPercent,
                        isNumberLimit: !!numberLimit
                    })
                }
            }
        })
        return excessItems.sort((a, b) => {
            // Sort by number of digits (ascending), then by number value (ascending)
            const aLen = (a.numbers || '').length
            const bLen = (b.numbers || '').length
            if (aLen !== bLen) return aLen - bLen
            return (a.numbers || '').localeCompare(b.numbers || '', undefined, { numeric: true })
        })
    }

    const baseExcessItems = calculateExcessItems()
    // Merge AI-recommended items with type-limit excess items.
    // If AI recommends a higher transfer amount for the same bet, use the AI amount.
    const excessItems = (() => {
        if (aiRecommendedItems.length === 0) return baseExcessItems
        const aiMap = new Map()
        aiRecommendedItems.forEach(aiItem => {
            aiMap.set(`${aiItem.bet_type}|${aiItem.numbers}`, aiItem)
        })
        // Update existing items if AI recommends higher excess
        const merged = baseExcessItems.map(item => {
            const key = `${item.bet_type}|${item.numbers}`
            const aiItem = aiMap.get(key)
            if (aiItem && aiItem.excess > item.excess) {
                // Use AI's higher transfer amount, keep base item's metadata
                aiMap.delete(key) // mark as handled
                return { ...item, excess: aiItem.excess, isAIRecommended: true, reason: aiItem.reason }
            }
            if (aiItem) aiMap.delete(key) // handled (base already >= AI)
            return item
        })
        // Add AI items that don't exist in base at all
        aiMap.forEach(aiItem => merged.push(aiItem))
        return merged
    })()

    const activeExcessItems = useMemo(() => {
        if (!isConvertTodToTopActive) return excessItems
        return mergeTodToTopExcessItems(excessItems, round?.lottery_type)
    }, [excessItems, isConvertTodToTopActive, round?.lottery_type])

    const toggleExcessItem = (item) => {
        const key = `${item.bet_type}|${item.numbers}`
        setSelectedExcessItems(prev => ({ ...prev, [key]: !prev[key] }))
    }

    const selectedCount = activeExcessItems.filter(item => selectedExcessItems[`${item.bet_type}|${item.numbers}`]).length

    const baseRemainingItems = useMemo(() => {
        if (!inlineSubmissions || !Array.isArray(inlineSubmissions)) return []
        const remainingByKey = {}
        inlineSubmissions.filter(s => s && !s.is_deleted).forEach(s => {
            let normNum = String(s.numbers ?? '')
            if (s.bet_type === '3_tod' || s.bet_type === '4_tod') {
                normNum = normNum.split('').sort().join('')
            }
            const key = `${normNum}|${s.bet_type}`
            if (!remainingByKey[key]) {
                remainingByKey[key] = {
                    numbers: normNum,
                    bet_type: s.bet_type,
                    display_bet_type: getRemainingBetTypeDisplay(s.bet_type, round?.lottery_type),
                    totalAmount: 0,
                    transferredAmount: 0
                }
            }
            remainingByKey[key].totalAmount += Number(s.amount) || 0
        })

        // Deduct transfers using calculateTransferDeduction
        Object.values(remainingByKey).forEach(item => {
            item.transferredAmount = calculateTransferDeduction(inlineTransfers || [], item.bet_type, item.numbers)
        })

        const isSetBasedLottery = ['lao', 'hanoi'].includes(round?.lottery_type)
        const setPrice = round?.set_prices?.['4_top'] || 120
        return Object.values(remainingByKey)
            .map(item => {
                const total = Number(item.totalAmount) || 0
                const trans = Number(item.transferredAmount) || 0
                const rem = Math.max(0, total - trans)
                const isSetBased = isSetBasedLottery && (item.bet_type === '4_set' || item.bet_type === '4_top')
                return {
                    ...item,
                    totalAmount: total,
                    transferredAmount: trans,
                    remainingAmount: rem,
                    excess: isSetBased ? Math.floor(rem / setPrice) : rem,
                    isSetBased,
                    setPrice
                }
            })
            .filter(item => (item.remainingAmount || 0) > 0)
    }, [inlineSubmissions, inlineTransfers, round?.lottery_type, round?.set_prices])

    // In remaining tab, table displays base items (unconverted).
    // Conversion of selected 3_tod to 3_top only takes place when transferring to modal.
    const activeRemainingItems = baseRemainingItems

    const toggleRemainingItem = (item) => {
        const key = `${item.bet_type}|${item.numbers}`
        setSelectedRemainingItems(prev => ({ ...prev, [key]: !prev[key] }))
    }

    const handleToggleRemainingSort = (colKey) => {
        if (remainingSortBy === colKey) {
            setRemainingSortOrder(prev => prev === 'asc' ? 'desc' : 'asc')
        } else {
            setRemainingSortBy(colKey)
            setRemainingSortOrder(colKey === 'number' ? 'asc' : 'desc')
        }
    }

    const handleToggleModalTransferSort = (colKey) => {
        if (modalTransferSortBy === colKey) {
            setModalTransferSortOrder(prev => prev === 'asc' ? 'desc' : 'asc')
        } else {
            setModalTransferSortBy(colKey)
            setModalTransferSortOrder(colKey === 'number' ? 'asc' : 'desc')
        }
    }

    const handleToggleExcessSort = (colKey) => {
        if (excessSortBy === colKey) {
            setExcessSortOrder(prev => prev === 'asc' ? 'desc' : 'asc')
        } else {
            setExcessSortBy(colKey)
            setExcessSortOrder(colKey === 'number' ? 'asc' : 'desc')
        }
    }

    // Filtered items matching the current user filter, search chips, and sort order:
    const filteredRemainingItems = useMemo(() => {
        const raw = activeRemainingItems.filter(item => {
            if (!isBetTypeMatched(item.bet_type, inlineSelectedBetTypes)) return false
            if (isSearchActive) {
                const numMatched = isSearchNumberMatched(item.numbers, activeSearchNumbers, inlineIsCompositeSearch)
                if (inlineSearchMode === 'exclude' ? numMatched : !numMatched) return false
            }
            return true
        })
        return sortRemainingItems(raw, remainingSortBy, remainingSortOrder)
    }, [activeRemainingItems, inlineSelectedBetTypes, isSearchActive, activeSearchNumbers, inlineIsCompositeSearch, inlineSearchMode, remainingSortBy, remainingSortOrder])

    const filteredExcessItems = useMemo(() => {
        const raw = activeExcessItems.filter(item => {
            if (!isBetTypeMatched(item.bet_type, inlineSelectedBetTypes)) return false
            if (isSearchActive) {
                const numMatched = isSearchNumberMatched(item.numbers, activeSearchNumbers, inlineIsCompositeSearch)
                if (inlineSearchMode === 'exclude' ? numMatched : !numMatched) return false
            }
            return true
        })
        const setPrice = round?.set_prices?.['4_top'] || 120
        return sortExcessItems(raw, excessSortBy, excessSortOrder, setPrice)
    }, [activeExcessItems, inlineSelectedBetTypes, isSearchActive, activeSearchNumbers, inlineIsCompositeSearch, inlineSearchMode, excessSortBy, excessSortOrder, round?.set_prices])

    // Calculate items for remaining transfer:
    // 1. Take user-selected items from filteredRemainingItems (strictly matching current view/filters)
    // 2. Apply retain amount per bet type (remainingRetainByType):
    //    - If not specified: retain = 0, transfer 100% of remainingAmount
    //    - If specified: keep up to retain amount, transfer remaining - retain (if remaining <= retain, keep all -> transfer 0)
    // 3. Apply split cap per bet type (remainingMaxCapByType):
    //    - If specified: cap transfer amount at maxCap per number
    // 4. Keep only items with excess > 0
    // 5. If isConvertTodToTopRemainingActive is true: convert ONLY selected 3_tod items with excess > 0 to 3_top permutations
    const calculatedRemainingTransferItems = useMemo(() => {
        const rawSelected = filteredRemainingItems.filter(item => selectedRemainingItems[`${item.bet_type}|${item.numbers}`])
        if (rawSelected.length === 0) return []

        const itemsWithExcess = rawSelected.map(item => {
            const retainVal = remainingRetainByType[item.bet_type]
            const capVal = remainingMaxCapByType[item.bet_type]
            const { transferUnits, retainAmount, maxCap, availableAfterRetain } = calculateRemainingItemTransfer(item, retainVal, capVal)

            return {
                ...item,
                excess: transferUnits,
                originalRemaining: item.remainingAmount,
                retainAmount,
                maxCap,
                availableAfterRetain
            }
        }).filter(item => item.excess > 0)

        if (itemsWithExcess.length === 0) return []

        if (isConvertTodToTopRemainingActive) {
            return mergeTodToTopExcessItems(itemsWithExcess, round?.lottery_type)
        }

        return itemsWithExcess
    }, [filteredRemainingItems, selectedRemainingItems, remainingRetainByType, remainingMaxCapByType, isConvertTodToTopRemainingActive, round?.lottery_type])

    const totalRemainingTransferAmount = useMemo(() => {
        return calculatedRemainingTransferItems.reduce((sum, item) => {
            const setPrice = round?.set_prices?.['4_top'] || 120
            return sum + (item.isSetBased ? item.excess * setPrice : item.excess)
        }, 0)
    }, [calculatedRemainingTransferItems, round])

    // Calculate items for excess transfer:
    // 1. Take user-selected items from filteredExcessItems (strictly matching current view/filters)
    // 2. Apply split cap per bet type (excessMaxCapByType):
    //    - If not specified: transfer 100% of excess
    //    - If specified: cap transfer amount at maxCap per number (or sets)
    // 3. Keep only items with excess > 0
    const calculatedExcessTransferItems = useMemo(() => {
        const rawSelected = filteredExcessItems.filter(item => selectedExcessItems[`${item.bet_type}|${item.numbers}`])
        if (rawSelected.length === 0) return []

        return rawSelected.map(item => {
            const capVal = excessMaxCapByType[item.bet_type]
            const { transferAmount, maxCap } = calculateExcessItemTransfer(item, capVal)

            return {
                ...item,
                excess: transferAmount,
                originalExcess: item.excess,
                maxCap
            }
        }).filter(item => item.excess > 0)
    }, [filteredExcessItems, selectedExcessItems, excessMaxCapByType])

    // Helper to open transfer modal from Remaining tab
    const handleOpenRemainingTransferModal = () => {
        if (isAuditLocked) {
            toast.error('งวดนี้ถูกล็อกเพื่อตรวจสอบ (อ่านอย่างเดียว) ไม่สามารถตีออกได้')
            return
        }
        const rawSelectedCount = filteredRemainingItems.filter(item => selectedRemainingItems[`${item.bet_type}|${item.numbers}`]).length
        if (rawSelectedCount === 0) {
            toast.warning('กรุณาเลือกรายการที่ต้องการตีออก')
            return
        }
        if (calculatedRemainingTransferItems.length === 0) {
            toast.warning('ไม่มีรายการที่จะตีออก (ทุกเลขที่เลือกมียอดไม่เกินจำนวนเงินที่ตั้งเก็บไว้)')
            return
        }
        setModalTransferSortBy('number')
        setModalTransferSortOrder('asc')
        setGraphTransferItems(null)
        setTransferSource('remaining')
        setShowTransferModal(true)
    }

    // Aggregate items for Total-tab layoff mode (strictly bounded by member, bet type, and search filters)
    const baseTotalLayoffItems = useMemo(() => {
        if (!inlineSubmissions || !Array.isArray(inlineSubmissions)) return []
        const byKey = {}
        inlineSubmissions.filter(s => s && !s.is_deleted).forEach(s => {
            const userName = s.profiles?.full_name || s.profiles?.email || 'ไม่ระบุ'
            if (!isMemberMatched(userName, inlineSelectedMembers, inlineMemberSelectMode)) return
            if (!isBetTypeMatched(s.bet_type, inlineSelectedBetTypes)) return
            if (isSearchActive && !isSubmissionSearchMatched({
                numbers: s.numbers,
                note: s.bill_note,
                billId: s.bill_id,
                searchTargets: activeSearchNumbers,
                isComposite: inlineIsCompositeSearch,
                searchMode: inlineSearchMode
            })) return

            let normNum = String(s.numbers ?? '')
            if (s.bet_type === '3_tod' || s.bet_type === '4_tod') {
                normNum = normNum.split('').sort().join('')
            }
            const key = `${normNum}|${s.bet_type}`
            if (!byKey[key]) {
                byKey[key] = {
                    numbers: normNum,
                    bet_type: s.bet_type,
                    display_bet_type: getRemainingBetTypeDisplay(s.bet_type, round?.lottery_type),
                    totalAmount: 0,
                    transferredAmount: 0
                }
            }
            byKey[key].totalAmount += Number(s.amount) || 0
        })

        Object.values(byKey).forEach(item => {
            item.transferredAmount = calculateTransferDeduction(inlineTransfers || [], item.bet_type, item.numbers)
        })

        const isSetBasedLottery = ['lao', 'hanoi'].includes(round?.lottery_type)
        const setPrice = round?.set_prices?.['4_top'] || 120

        return Object.values(byKey)
            .map(item => {
                const total = Number(item.totalAmount) || 0
                const trans = Number(item.transferredAmount) || 0
                const rem = deductExistingTransfersInTotal ? Math.max(0, total - trans) : total
                const isSetBased = isSetBasedLottery && (item.bet_type === '4_set' || item.bet_type === '4_top')
                return {
                    ...item,
                    totalAmount: total,
                    transferredAmount: trans,
                    remainingAmount: rem,
                    excess: isSetBased ? Math.floor(rem / setPrice) : rem,
                    isSetBased,
                    setPrice
                }
            })
            .filter(item => (item.remainingAmount || 0) > 0)
    }, [
        inlineSubmissions,
        inlineTransfers,
        inlineSelectedMembers,
        inlineMemberSelectMode,
        inlineSelectedBetTypes,
        isSearchActive,
        activeSearchNumbers,
        inlineIsCompositeSearch,
        inlineSearchMode,
        deductExistingTransfersInTotal,
        round?.lottery_type,
        round?.set_prices
    ])

    const filteredTotalLayoffItems = useMemo(() => {
        if (totalLayoffSortBy === 'remaining') {
            // Sort by calculated transferAmount (ตีออก)
            return [...baseTotalLayoffItems].sort((a, b) => {
                const ta = calculateRemainingItemTransfer(
                    a,
                    totalRetainByType[a.bet_type],
                    totalMaxCapByType[a.bet_type],
                    totalRetainModeByType[a.bet_type],
                    totalPercentRounding
                ).transferAmount
                const tb = calculateRemainingItemTransfer(
                    b,
                    totalRetainByType[b.bet_type],
                    totalMaxCapByType[b.bet_type],
                    totalRetainModeByType[b.bet_type],
                    totalPercentRounding
                ).transferAmount
                if (ta !== tb) return totalLayoffSortOrder === 'asc' ? ta - tb : tb - ta
                return String(a.numbers).localeCompare(String(b.numbers), undefined, { numeric: true })
            })
        }
        return sortRemainingItems(baseTotalLayoffItems, totalLayoffSortBy, totalLayoffSortOrder)
    }, [
        baseTotalLayoffItems,
        totalLayoffSortBy,
        totalLayoffSortOrder,
        totalRetainByType,
        totalRetainModeByType,
        totalPercentRounding,
        totalMaxCapByType
    ])

    const handleToggleTotalLayoffSort = (colKey) => {
        if (totalLayoffSortBy === colKey) {
            setTotalLayoffSortOrder(prev => prev === 'asc' ? 'desc' : 'asc')
        } else {
            setTotalLayoffSortBy(colKey)
            setTotalLayoffSortOrder(colKey === 'number' ? 'asc' : 'desc')
        }
    }

    const calculatedTotalTransferItems = useMemo(() => {
        const rawSelected = filteredTotalLayoffItems.filter(item => selectedTotalLayoffItems[`${item.bet_type}|${item.numbers}`])
        if (rawSelected.length === 0) return []

        const itemsWithExcess = rawSelected.map(item => {
            const retainVal = totalRetainByType[item.bet_type]
            const retainMode = totalRetainModeByType[item.bet_type] === 'percent' ? 'percent' : 'amount'
            const capVal = totalMaxCapByType[item.bet_type]
            const { transferUnits, retainAmount, maxCap, availableAfterRetain } = calculateRemainingItemTransfer(item, retainVal, capVal, retainMode, totalPercentRounding)

            return {
                ...item,
                excess: transferUnits,
                originalRemaining: item.remainingAmount,
                retainAmount,
                maxCap,
                availableAfterRetain
            }
        }).filter(item => item.excess > 0)

        if (itemsWithExcess.length === 0) return []

        if (isConvertTodToTopTotalActive) {
            return mergeTodToTopExcessItems(itemsWithExcess, round?.lottery_type)
        }

        return itemsWithExcess
    }, [
        filteredTotalLayoffItems,
        selectedTotalLayoffItems,
        totalRetainByType,
        totalRetainModeByType,
        totalPercentRounding,
        totalMaxCapByType,
        isConvertTodToTopTotalActive,
        round?.lottery_type
    ])

    const totalTotalTransferAmount = useMemo(() => {
        return calculatedTotalTransferItems.reduce((sum, item) => {
            const setPrice = round?.set_prices?.['4_top'] || 120
            return sum + (item.isSetBased ? item.excess * setPrice : item.excess)
        }, 0)
    }, [calculatedTotalTransferItems, round])

    const handleOpenTotalTransferModal = () => {
        if (isAuditLocked) {
            toast.error('งวดนี้ถูกล็อกเพื่อตรวจสอบ (อ่านอย่างเดียว) ไม่สามารถตีออกได้')
            return
        }
        const rawSelectedCount = filteredTotalLayoffItems.filter(item => selectedTotalLayoffItems[`${item.bet_type}|${item.numbers}`]).length
        if (rawSelectedCount === 0) {
            toast.warning('กรุณาเลือกรายการที่ต้องการตีออก')
            return
        }
        if (calculatedTotalTransferItems.length === 0) {
            toast.warning('ไม่มีรายการที่จะตีออก (ทุกเลขที่เลือกมียอดไม่เกินจำนวนที่ตั้งเก็บไว้)')
            return
        }
        setModalTransferSortBy('number')
        setModalTransferSortOrder('asc')
        setGraphTransferItems(null)
        setTransferSource('total')
        setShowTransferModal(true)
    }

    // Helper to open transfer modal with pre-initialized bet types
    const handleOpenTransferModal = () => {
        if (isAuditLocked) {
            toast.error('งวดนี้ถูกล็อกเพื่อตรวจสอบ (อ่านอย่างเดียว) ไม่สามารถตีออกได้')
            return
        }
        const rawSelected = filteredExcessItems.filter(item => selectedExcessItems[`${item.bet_type}|${item.numbers}`])
        if (rawSelected.length === 0) {
            toast.warning('กรุณาเลือกรายการที่ต้องการตีออก')
            return
        }
        if (calculatedExcessTransferItems.length === 0) {
            toast.warning('ไม่มีรายการที่จะตีออก')
            return
        }
        setModalTransferSortBy('number')
        setModalTransferSortOrder('asc')
        setGraphTransferItems(null)
        setTransferSource('excess')
        const initialTypes = {}
        calculatedExcessTransferItems.forEach(item => {
            initialTypes[item.bet_type] = true
        })
        setTransferModalBetTypes(initialTypes)
        setShowTransferModal(true)
    }

    // Helper to open transfer modal from Graph Layoff Modal
    const handleOpenTransferFromGraph = (stagedItems, source) => {
        if (isAuditLocked) {
            toast.error('งวดนี้ถูกล็อกเพื่อตรวจสอบ (อ่านอย่างเดียว) ไม่สามารถตีออกได้')
            return
        }
        if (!stagedItems || stagedItems.length === 0) {
            toast.warning('ไม่มีรายการในตะกร้าที่จะตีออก')
            return
        }
        const shouldConvertTodToTop = (source === 'remaining' && isConvertTodToTopRemainingActive) || (source === 'excess' && isConvertTodToTopActive)
        const stagedItemsToTransfer = (shouldConvertTodToTop && stagedItems.some(i => i.bet_type === '3_tod'))
            ? mergeTodToTopExcessItems(stagedItems, round?.lottery_type)
            : stagedItems

        setModalTransferSortBy('number')
        setModalTransferSortOrder('asc')
        setGraphTransferItems(stagedItemsToTransfer)
        setTransferSource(source)
        const initialTypes = {}
        stagedItemsToTransfer.forEach(item => {
            initialTypes[item.bet_type] = true
        })
        setTransferModalBetTypes(initialTypes)
        setShowTransferModal(true)
    }

    const modalBetTypeBreakdown = useMemo(() => {
        if (graphTransferItems && graphTransferItems.length > 0) {
            const breakdown = {}
            graphTransferItems.forEach(item => {
                const bt = item.bet_type
                if (!breakdown[bt]) {
                    breakdown[bt] = {
                        bet_type: bt,
                        label: BET_TYPES_BY_LOTTERY[round.lottery_type]?.[bt]?.label || BET_TYPES[bt] || bt,
                        count: 0,
                        amount: 0,
                        isSetBased: item.isSetBased,
                        excessSets: 0
                    }
                }
                const setPrice = round?.set_prices?.['4_top'] || 120
                const excessAmt = item.isSetBased ? item.excess * setPrice : item.excess
                if (item.excess > 0) {
                    breakdown[bt].count += 1
                    breakdown[bt].amount += excessAmt
                    if (item.isSetBased) breakdown[bt].excessSets += item.excess
                }
            })
            return breakdown
        }

        if (transferSource === 'remaining' || transferSource === 'total') {
            const sourceItems = transferSource === 'total' ? calculatedTotalTransferItems : calculatedRemainingTransferItems
            const breakdown = {}
            sourceItems.forEach(item => {
                const bt = item.bet_type
                if (!breakdown[bt]) {
                    breakdown[bt] = {
                        bet_type: bt,
                        label: BET_TYPES_BY_LOTTERY[round.lottery_type]?.[bt]?.label || BET_TYPES[bt] || bt,
                        count: 0,
                        amount: 0,
                        isSetBased: item.isSetBased,
                        excessSets: 0
                    }
                }
                const setPrice = round?.set_prices?.['4_top'] || 120
                const excessAmt = item.isSetBased ? item.excess * setPrice : item.excess
                if (item.excess > 0) {
                    breakdown[bt].count += 1
                    breakdown[bt].amount += excessAmt
                    if (item.isSetBased) breakdown[bt].excessSets += item.excess
                }
            })
            return breakdown
        }

        const selected = calculatedExcessTransferItems
        const breakdown = {}
        selected.forEach(item => {
            const bt = item.bet_type
            if (!breakdown[bt]) {
                breakdown[bt] = {
                    bet_type: bt,
                    label: BET_TYPES_BY_LOTTERY[round.lottery_type]?.[bt]?.label || BET_TYPES[bt] || bt,
                    count: 0,
                    amount: 0,
                    isSetBased: item.isSetBased,
                    excessSets: 0
                }
            }
            const setPrice = round?.set_prices?.['4_top'] || 120
            const excessAmt = item.isSetBased ? item.excess * setPrice : item.excess
            breakdown[bt].count += 1
            breakdown[bt].amount += excessAmt
            if (item.isSetBased) breakdown[bt].excessSets += item.excess
        })
        return breakdown
    }, [graphTransferItems, transferSource, calculatedRemainingTransferItems, calculatedTotalTransferItems, calculatedExcessTransferItems, round])

    const modalSelectedItems = useMemo(() => {
        if (graphTransferItems && graphTransferItems.length > 0) {
            return graphTransferItems.filter(item => transferModalBetTypes[item.bet_type] !== false)
        }
        if (transferSource === 'remaining') {
            return calculatedRemainingTransferItems
        }
        if (transferSource === 'total') {
            return calculatedTotalTransferItems
        }
        const selected = calculatedExcessTransferItems
        return selected.filter(item => transferModalBetTypes[item.bet_type] !== false)
    }, [graphTransferItems, transferSource, calculatedRemainingTransferItems, calculatedTotalTransferItems, calculatedExcessTransferItems, transferModalBetTypes])

    const modalSelectedCount = modalSelectedItems.length
    const modalSelectedAmount = useMemo(() => {
        return modalSelectedItems.reduce((sum, item) => {
            const setPrice = round?.set_prices?.['4_top'] || 120
            return sum + (item.isSetBased ? item.excess * setPrice : item.excess)
        }, 0)
    }, [modalSelectedItems, round])

    const sortedModalSelectedItems = useMemo(() => {
        return sortTransferModalItems(modalSelectedItems, modalTransferSortBy, modalTransferSortOrder)
    }, [modalSelectedItems, modalTransferSortBy, modalTransferSortOrder])

    const handleSaveTransfer = async () => {
        if (!transferForm.target_dealer_name) {
            toast.warning('กรุณากรอกชื่อเจ้ามือที่ต้องการตีออก')
            return
        }
        
        // Check if still checking upstream round status
        if (upstreamRoundStatus === 'checking') {
            toast.warning('กรุณารอการตรวจสอบงวดหวยของเจ้ามือปลายทาง')
            return
        }
        
        const selectedItems = sortedModalSelectedItems
        if (selectedItems.length === 0) {
            toast.warning('กรุณาเลือกประเภทเลขที่ต้องการตีออกอย่างน้อย 1 ประเภท')
            return
        }

        setSavingTransfer(true)
        try {
            const batchId = generateBatchId()
            const isLinked = !!(selectedUpstreamDealer?.is_linked && selectedUpstreamDealer?.upstream_dealer_id)
            const canSendToUpstream = isLinked && upstreamRoundStatus === 'available'

            // If linked dealer with available round, find their active round and create submission
            let targetRoundId = null
            let targetSubmissionIds = []

            if (canSendToUpstream) {
                // Find upstream dealer's active round for same lottery type
                const { data: upstreamRounds } = await supabase
                    .from('lottery_rounds')
                    .select('id')
                    .eq('dealer_id', selectedUpstreamDealer.upstream_dealer_id)
                    .eq('lottery_type', round.lottery_type)
                    .in('status', ['open', 'active'])
                    .gte('close_time', new Date().toISOString())
                    .order('round_date', { ascending: false })
                    .limit(1)

                if (upstreamRounds && upstreamRounds.length > 0) {
                    targetRoundId = upstreamRounds[0].id

                    // Fetch our settings with the upstream dealer to get commission rates
                    let ourSettings = null
                    const { data: settingsData } = await supabase
                        .from('user_settings')
                        .select('*')
                        .eq('user_id', user.id)
                        .eq('dealer_id', selectedUpstreamDealer.upstream_dealer_id)
                        .maybeSingle()
                    ourSettings = settingsData

                    // Create submissions in upstream dealer's round
                    const lotteryKey = getLotteryTypeKey(round.lottery_type)
                    // Helper to get settings key for bet type
                    const getBetSettingsKey = (betType, lKey) => {
                        if (lKey === 'lao' || lKey === 'hanoi') {
                            const LAO_MAP = { '3_top': '3_straight', '3_tod': '3_tod_single' }
                            return LAO_MAP[betType] || betType
                        }
                        return betType
                    }
                    const submissionInserts = selectedItems.map(item => {
                        const amount = item.isSetBased ? item.excess * (round?.set_prices?.['4_top'] || 120) : item.excess
                        // Calculate commission based on our settings with upstream dealer
                        let commissionAmount = 0
                        const settingsKey = getBetSettingsKey(item.bet_type, lotteryKey)
                        const betSettings = ourSettings?.lottery_settings?.[lotteryKey]?.[settingsKey]
                        // 4_set: commission is fixed amount per set (บาท/ชุด), not percentage
                        if (item.bet_type === '4_set') {
                            const setPrice = betSettings?.setPrice || round?.set_prices?.['4_top'] || 120
                            const numSets = Math.floor((amount || 0) / setPrice)
                            const commRate = betSettings?.commission !== undefined ? betSettings.commission : (DEFAULT_4_SET_SETTINGS.commission || 25)
                            commissionAmount = numSets * commRate
                        } else if (betSettings?.commission !== undefined) {
                            commissionAmount = betSettings.isFixed ? betSettings.commission : amount * (betSettings.commission / 100)
                        } else {
                            // Use default commission rate (15% if not specified)
                            commissionAmount = amount * (getFallbackCommission(item.bet_type, round.lottery_type) / 100)
                        }
                        return {
                            round_id: targetRoundId,
                            user_id: user.id,
                            bet_type: item.bet_type,
                            numbers: item.numbers,
                            amount: amount,
                            source: 'transfer',
                            bill_note: `ตีออกจาก ${user.email || 'dealer'}`,
                            commission_amount: commissionAmount
                        }
                    })

                    const { data: newSubmissions, error: subError } = await supabase
                        .from('submissions')
                        .insert(submissionInserts)
                        .select('id')

                    if (subError) {
                        console.error('Error creating submissions in upstream round:', subError)
                        // Continue anyway - just record the transfer
                    } else {
                        targetSubmissionIds = newSubmissions?.map(s => s.id) || []
                    }
                }
            }

            // Record the transfers
            const inserts = selectedItems.map((item, index) => ({
                round_id: round.id,
                bet_type: item.bet_type,
                numbers: item.numbers,
                amount: item.isSetBased ? item.excess * (round?.set_prices?.['4_top'] || 120) : item.excess,
                target_dealer_name: transferForm.target_dealer_name,
                target_dealer_contact: transferForm.target_dealer_contact || null,
                notes: encodeTodConversionNote(item, transferForm.notes || '') || null,
                transfer_batch_id: batchId,
                upstream_dealer_id: selectedUpstreamDealer?.upstream_dealer_id || null,
                is_linked: isLinked || false,
                target_round_id: targetRoundId,
                target_submission_id: targetSubmissionIds[index] || null
            }))

            const { error } = await supabase.from('bet_transfers').insert(inserts)
            if (error) throw error

            // Update pending deduction for upstream dealer's credit (if linked)
            // Only the RECEIVING dealer (upstream) should have their credit affected
            if (canSendToUpstream && selectedUpstreamDealer?.upstream_dealer_id) {
                try {
                    await updatePendingDeduction(selectedUpstreamDealer.upstream_dealer_id)
                } catch (err) {
                    // Error updating upstream pending deduction
                }
            }
            
            // NOTE: Do NOT update current dealer's pending deduction when transferring OUT
            // The dealer who transfers OUT does not get charged - only the RECEIVING dealer does
            // Just refresh the credit display to show updated values
            if (onCreditUpdate) onCreditUpdate()

            await fetchInlineSubmissions(true)
            setShowTransferModal(false)
            setGraphTransferItems(null)
            if (transferSource === 'remaining') {
                setSelectedRemainingItems(prev => {
                    const next = { ...prev }
                    selectedItems.forEach(item => {
                        delete next[`${item.bet_type}|${item.numbers}`]
                        if (item.isConvertedFromTod && item.originalTodNumbers) {
                            delete next[`3_tod|${item.originalTodNumbers}`]
                        }
                    })
                    return next
                })
            } else if (transferSource === 'total') {
                setSelectedTotalLayoffItems(prev => {
                    const next = { ...prev }
                    selectedItems.forEach(item => {
                        delete next[`${item.bet_type}|${item.numbers}`]
                        if (item.isConvertedFromTod && item.originalTodNumbers) {
                            delete next[`3_tod|${item.originalTodNumbers}`]
                        }
                    })
                    return next
                })
            } else {
                setSelectedExcessItems(prev => {
                    const next = { ...prev }
                    selectedItems.forEach(item => {
                        delete next[`${item.bet_type}|${item.numbers}`]
                        if (item.isConvertedFromTod && item.originalTodNumbers) {
                            delete next[`3_tod|${item.originalTodNumbers}`]
                        }
                    })
                    return next
                })
                setAiRecommendedItems([])
            }
            setSelectedUpstreamDealer(null)
            setTransferForm({ target_dealer_name: '', target_dealer_contact: '', notes: '' })
            setTransferModalBetTypes({})
            
            setUpstreamRoundStatus(null)
            
            if (canSendToUpstream && targetRoundId) {
                toast.success(`ตีออกสำเร็จ ${selectedItems.length} รายการ! เลขถูกส่งไปยังงวดของ ${selectedUpstreamDealer.upstream_name} แล้ว`)
            } else if (isLinked && !canSendToUpstream) {
                toast.success(`บันทึกยอดตีออก ${selectedItems.length} รายการสำเร็จ! (เจ้ามือไม่มีงวดเปิดรับ)`)
            } else {
                toast.success(`ตีออกสำเร็จ ${selectedItems.length} รายการ!`)
            }
        } catch (error) {
            console.error('Error saving transfer:', error)
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        } finally {
            setSavingTransfer(false)
        }
    }

    const toggleTransferBatch = (batchId) => {
        setSelectedTransferBatches(prev => ({ ...prev, [batchId]: !prev[batchId] }))
    }

    const toggleSelectAllBatches = (batchIds) => {
        const allSelected = batchIds.every(id => selectedTransferBatches[id])
        if (allSelected) {
            setSelectedTransferBatches({})
        } else {
            const newSelected = {}
            batchIds.forEach(id => { newSelected[id] = true })
            setSelectedTransferBatches(newSelected)
        }
    }

    const getSelectedBatchCount = (batchIds) => batchIds.filter(id => selectedTransferBatches[id]).length

    const handleRevertTransfers = async (batchIds) => {
        if (isAuditLocked) {
            toast.error('งวดนี้ถูกล็อกเพื่อตรวจสอบ (อ่านอย่างเดียว) ไม่สามารถแก้ไขรายการตีออกได้')
            return
        }
        const selectedBatchIds = batchIds.filter(id => selectedTransferBatches[id])
        if (selectedBatchIds.length === 0) {
            toast.warning('กรุณาเลือกรายการที่ต้องการเอาคืน')
            return
        }
        if (!(await confirmDialog({ title: 'ยืนยันการเอาคืน', message: `ต้องการเอาคืน ${selectedBatchIds.length} รายการหรือไม่?`, confirmText: 'เอาคืน' }))) return

        setRevertingTransfer(true)
        try {
            const transferIdsToDelete = inlineTransfers
                .filter(t => selectedBatchIds.includes(t.transfer_batch_id || t.id))
                .map(t => t.id)

            await chunkedDelete('bet_transfers', transferIdsToDelete)

            await fetchInlineSubmissions(true)
            setSelectedTransferBatches({})
            toast.success(`เอาคืนสำเร็จ ${selectedBatchIds.length} รายการ!`)
        } catch (error) {
            console.error('Error reverting transfers:', error)
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        } finally {
            setRevertingTransfer(false)
        }
    }

    // Return incoming transfers back to sender (for receiving dealer)
    const handleReturnIncomingTransfers = async (submissionIds) => {
        const selectedIds = submissionIds.filter(id => selectedIncomingItems[id])
        if (selectedIds.length === 0) {
            toast.warning('กรุณาเลือกรายการที่ต้องการคืน')
            return
        }
        if (!(await confirmDialog({ title: 'ยืนยันการคืนเลข', message: `ต้องการคืนเลข ${selectedIds.length} รายการกลับไปยังเจ้ามือต้นทางหรือไม่?`, confirmText: 'คืนเลข' }))) return

        setReturningIncoming(true)
        try {
            // Get the submissions to be returned (to match with bet_transfers)
            const submissionsToReturn = inlineSubmissions.filter(s => selectedIds.includes(s.id))
            
            // Soft delete the submissions (mark as deleted)
            await chunkedUpdate('submissions', { is_deleted: true }, selectedIds)

            // Update bet_transfers to mark them as returned
            // Try multiple methods to find matching transfers
            for (const sub of submissionsToReturn) {
                // Method 1: Try by target_submission_id
                let { data: updated, error } = await supabase
                    .from('bet_transfers')
                    .update({ status: 'returned' })
                    .eq('target_submission_id', sub.id)
                    .select()

                // Method 2: If no match, try by target_round_id + numbers + bet_type
                if (!updated || updated.length === 0) {
                    const { data: updated2, error: err2 } = await supabase
                        .from('bet_transfers')
                        .update({ status: 'returned' })
                        .eq('target_round_id', round.id)
                        .eq('numbers', sub.numbers)
                        .eq('bet_type', sub.bet_type)
                        .eq('status', 'active')
                        .select()
                    
                    // updated via target_round_id
                } else {
                    // updated via target_submission_id
                }
            }

            await fetchInlineSubmissions(true)
            setSelectedIncomingItems({})
            toast.success(`คืนเลขสำเร็จ ${selectedIds.length} รายการ!`)
        } catch (error) {
            console.error('Error returning incoming transfers:', error)
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        } finally {
            setReturningIncoming(false)
        }
    }

    const toggleIncomingItem = (id) => {
        setSelectedIncomingItems(prev => ({ ...prev, [id]: !prev[id] }))
    }

    const toggleSelectAllIncoming = (ids) => {
        const allSelected = ids.every(id => selectedIncomingItems[id])
        if (allSelected) {
            setSelectedIncomingItems({})
        } else {
            const newSelected = {}
            ids.forEach(id => { newSelected[id] = true })
            setSelectedIncomingItems(newSelected)
        }
    }

    const getSelectedIncomingCount = (ids) => ids.filter(id => selectedIncomingItems[id]).length

    // Toggle select submission item
    const toggleSelectItem = (id) => {
        setSelectedItems(prev => ({ ...prev, [id]: !prev[id] }))
    }

    // Toggle select all submissions
    const toggleSelectAllItems = (ids) => {
        const allSelected = ids.every(id => selectedItems[id])
        if (allSelected) {
            setSelectedItems({})
        } else {
            const newSelected = {}
            ids.forEach(id => { newSelected[id] = true })
            setSelectedItems(newSelected)
        }
    }

    const getSelectedItemsCount = (ids) => ids.filter(id => selectedItems[id]).length

    // Copy selected submissions to clipboard
    const handleCopySelectedItems = async (filteredData, selectedIds) => {
        const itemsToCopy = filteredData.filter(sub => {
            const itemIds = sub.ids || [sub.id]
            return itemIds.some(id => selectedIds.includes(id))
        })
        
        if (itemsToCopy.length === 0) {
            toast.warning('กรุณาเลือกรายการที่ต้องการคัดลอก')
            return
        }

        const lotteryName = round.lottery_name || LOTTERY_TYPES[round.lottery_type] || 'หวย'
        const closeTime = new Date(round.close_time)
        const formattedCloseTime = closeTime.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' }) + ' ' + closeTime.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
        
        // Determine sender name
        let senderName = 'ทั้งหมด'
        if (inlineSelectedMembers.length > 0) {
            senderName = inlineMemberSelectMode === 'exclude'
                ? `ยกเว้น (${inlineSelectedMembers.join(', ')})`
                : inlineSelectedMembers.join(', ')
        }
        
        const grandTotal = itemsToCopy.reduce((sum, s) => sum + s.amount, 0)
        
        let text = `📋 ${lotteryName}\n`
        text += `📅 งวดวันที่: ${formattedCloseTime}\n`
        text += `👤 ผู้ส่ง: ${senderName}\n`
        text += `📊 ทั้งหมด (${itemsToCopy.length} รายการ)\n`
        text += `💰 ยอดรวม: ${round.currency_symbol}${grandTotal.toLocaleString()}\n`
        text += `━━━━━━━━━━━━━━━━\n`
        
        // Group by bet type with specific order
        const betTypeOrder = ['run_top', 'run_bottom', '2_bottom', '2_top', '2_run', '2_front', '2_spread', '2_have', '2_teng', '3_tod', '3_top', '3_front', '3_bottom', '4_set', '4_top', '4_float', '5_top', '5_float', '6_top']
        const byType = {}
        itemsToCopy.forEach(sub => {
            const betType = sub.bet_type
            if (!byType[betType]) byType[betType] = []
            byType[betType].push(sub)
        })
        
        // Sort bet types by order
        const sortedBetTypes = Object.keys(byType).sort((a, b) => {
            const indexA = betTypeOrder.indexOf(a)
            const indexB = betTypeOrder.indexOf(b)
            if (indexA === -1 && indexB === -1) return a.localeCompare(b)
            if (indexA === -1) return 1
            if (indexB === -1) return -1
            return indexA - indexB
        })
        
        sortedBetTypes.forEach((betType, idx) => {
            const items = byType[betType]
            const label = BET_TYPES_BY_LOTTERY[round.lottery_type]?.[betType]?.label || BET_TYPES[betType] || betType
            text += `${label}\n`
            
            items.forEach(sub => {
                // Format: number=amount (NO bet type label or total)
                // numbers field may contain display_numbers like "374=10*6 คูณชุด" or just "374"
                // display_amount may contain "100*100 เต็งโต๊ด=200"
                // We need to extract: just the number (e.g., "374") and just the amount (e.g., "10*6")
                
                let numberOnly = sub.numbers
                let amountOnly = sub.amount
                
                // Extract number from numbers field (may be "374=10*6 คูณชุด" or "374")
                if (sub.numbers && sub.numbers.includes('=')) {
                    // Format: "374=10*6 คูณชุด" -> extract "374" and "10*6"
                    const parts = sub.numbers.split('=')
                    numberOnly = parts[0].trim()
                    // Extract amount part (before any Thai text)
                    if (parts[1]) {
                        const amountMatch = parts[1].match(/^[\d*]+/)
                        if (amountMatch) {
                            amountOnly = amountMatch[0]
                        }
                    }
                }
                
                text += `${numberOnly}=${amountOnly}\n`
            })
            
            // Add separator between bet types
            if (idx < sortedBetTypes.length - 1) {
                text += `------------------\n`
            }
        })
        
        text += `━━━━━━━━━━━━━━━━\n`

        try {
            await navigator.clipboard.writeText(text)
            toast.success(`คัดลอก ${itemsToCopy.length} รายการแล้ว!`)
        } catch (err) {
            // Fallback for older browsers
            const textArea = document.createElement('textarea')
            textArea.value = text
            document.body.appendChild(textArea)
            textArea.select()
            document.execCommand('copy')
            document.body.removeChild(textArea)
            toast.success(`คัดลอก ${itemsToCopy.length} รายการแล้ว!`)
        }
    }

    // Copy remaining items (ยอดที่เหลือ) to clipboard
    const handleCopyRemainingItems = async (remainingItems, totalRemaining) => {
        if (remainingItems.length === 0) return

        const lotteryName = round.lottery_name || LOTTERY_TYPES[round.lottery_type] || 'หวย'
        const closeTime = new Date(round.close_time)
        const formattedDate = closeTime.toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' })

        let text = `📤 ยอดที่เหลือ - ${lotteryName}\n`
        text += `📅 วันที่ ${formattedDate}\n`
        text += `📅 ทั้งหมด (${remainingItems.length} รายการ)\n`
        text += `💰 ยอดรวม: ${round.currency_symbol}${totalRemaining.toLocaleString()}\n`
        text += `━━━━━━━━━━━━━━━━\n`

        const betTypeOrder = ['run_top', 'run_bottom', '2_bottom', '2_top', '2_run', '2_front', '2_spread', '2_have', '2_teng', '3_tod', '3_top', '3_front', '3_bottom', '4_set', '4_top', '4_float', '5_top', '5_float', '6_top']
        const byType = {}
        remainingItems.forEach(item => {
            if (!byType[item.bet_type]) byType[item.bet_type] = []
            byType[item.bet_type].push(item)
        })
        const sortedBetTypes = Object.keys(byType).sort((a, b) => {
            const indexA = betTypeOrder.indexOf(a)
            const indexB = betTypeOrder.indexOf(b)
            if (indexA === -1 && indexB === -1) return a.localeCompare(b)
            if (indexA === -1) return 1
            if (indexB === -1) return -1
            return indexA - indexB
        })

        sortedBetTypes.forEach((betType, idx) => {
            const items = byType[betType]
            const label = BET_TYPES_BY_LOTTERY[round.lottery_type]?.[betType]?.label || BET_TYPES[betType] || betType
            text += `${label}\n`
            items.forEach(item => {
                text += `${item.numbers}=${item.remainingAmount}\n`
            })
            if (idx < sortedBetTypes.length - 1) {
                text += `-----------------\n`
            }
        })
        text += `━━━━━━━━━━━━━━━━\n`

        try {
            await navigator.clipboard.writeText(text)
            toast.success(`คัดลอก ${remainingItems.length} รายการแล้ว!`)
        } catch (err) {
            const textArea = document.createElement('textarea')
            textArea.value = text
            document.body.appendChild(textArea)
            textArea.select()
            document.execCommand('copy')
            document.body.removeChild(textArea)
            toast.success(`คัดลอก ${remainingItems.length} รายการแล้ว!`)
        }
    }

    // Copy excess items (ยอดเกิน) to clipboard
    const handleCopyExcessItems = async (filteredExcessItems) => {
        if (filteredExcessItems.length === 0) return

        const lotteryName = round.lottery_name || LOTTERY_TYPES[round.lottery_type] || 'หวย'
        const closeTime = new Date(round.close_time)
        const formattedDate = closeTime.toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' })
        const setPrice = round?.set_prices?.['4_top'] || 120
        const grandTotal = filteredExcessItems.reduce((sum, i) => {
            const capVal = excessMaxCapByType[i.bet_type]
            const { transferAmount } = calculateExcessItemTransfer(i, capVal)
            return sum + (i.isSetBased ? transferAmount * setPrice : transferAmount)
        }, 0)

        let text = `📤 ยอดที่เกิน - ${lotteryName}\n`
        text += `📅 วันที่ ${formattedDate}\n`
        text += `📅 ทั้งหมด (${filteredExcessItems.length} รายการ)\n`
        text += `💰 ยอดรวม: ${round.currency_symbol}${grandTotal.toLocaleString()}\n`
        text += `━━━━━━━━━━━━━━━━\n`

        const betTypeOrder = ['run_top', 'run_bottom', '2_bottom', '2_top', '2_run', '2_front', '2_spread', '2_have', '2_teng', '3_tod', '3_top', '3_front', '3_bottom', '4_set', '4_top', '4_float', '5_top', '5_float', '6_top']
        const byType = {}
        filteredExcessItems.forEach(item => {
            if (!byType[item.bet_type]) byType[item.bet_type] = []
            byType[item.bet_type].push(item)
        })
        const sortedBetTypes = Object.keys(byType).sort((a, b) => {
            const indexA = betTypeOrder.indexOf(a)
            const indexB = betTypeOrder.indexOf(b)
            if (indexA === -1 && indexB === -1) return a.localeCompare(b)
            if (indexA === -1) return 1
            if (indexB === -1) return -1
            return indexA - indexB
        })

        sortedBetTypes.forEach((betType, idx) => {
            const items = byType[betType]
            const label = BET_TYPES_BY_LOTTERY[round.lottery_type]?.[betType]?.label || BET_TYPES[betType] || betType
            text += `${label}\n`
            items.forEach(item => {
                const capVal = excessMaxCapByType[item.bet_type]
                const { transferAmount } = calculateExcessItemTransfer(item, capVal)
                const excessAmount = item.isSetBased ? transferAmount * setPrice : transferAmount
                text += `${item.numbers}=${excessAmount}\n`
            })
            if (idx < sortedBetTypes.length - 1) {
                text += `-----------------\n`
            }
        })
        text += `━━━━━━━━━━━━━━━━\n`

        try {
            await navigator.clipboard.writeText(text)
            toast.success(`คัดลอก ${filteredExcessItems.length} รายการแล้ว!`)
        } catch (err) {
            const textArea = document.createElement('textarea')
            textArea.value = text
            document.body.appendChild(textArea)
            textArea.select()
            document.execCommand('copy')
            document.body.removeChild(textArea)
            toast.success(`คัดลอก ${filteredExcessItems.length} รายการแล้ว!`)
        }
    }

    // Delete selected submissions
    const handleDeleteSelectedItems = async (ids) => {
        const selectedIds = ids.filter(id => selectedItems[id])
        if (selectedIds.length === 0) {
            toast.warning('กรุณาเลือกรายการที่ต้องการลบ')
            return
        }

        if (!(await confirmDialog({ title: 'ยืนยันการลบ', message: `ต้องการลบ ${selectedIds.length} รายการ?`, confirmText: 'ลบเลย' }))) return

        setDeletingItems(true)
        try {
            await chunkedUpdate('submissions', { is_deleted: true }, selectedIds)

            toast.success(`ลบ ${selectedIds.length} รายการสำเร็จ`)
            setSelectedItems({})
            await fetchInlineSubmissions(true)
            if (onCreditUpdate) onCreditUpdate()
            if (onSyncRoundToHistory && (round.is_result_announced || round.status === 'announced')) {
                onSyncRoundToHistory(round.id, true)
            }
        } catch (error) {
            console.error('Error deleting submissions:', error)
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        } finally {
            setDeletingItems(false)
        }
    }

    // Delete single submission or group of submissions
    const handleDeleteSingleItem = async (idOrIds) => {
        if (!(await confirmDialog({ title: 'ยืนยันการลบ', message: 'ต้องการลบรายการนี้?', confirmText: 'ลบเลย' }))) return

        try {
            // Support both single id and array of ids (for summary mode groups)
            const ids = Array.isArray(idOrIds) ? idOrIds : [idOrIds]
            
            await chunkedUpdate('submissions', { is_deleted: true }, ids)

            toast.success('ลบรายการสำเร็จ')
            await fetchInlineSubmissions(true)
            if (onCreditUpdate) onCreditUpdate()
            if (onSyncRoundToHistory && (round.is_result_announced || round.status === 'announced')) {
                onSyncRoundToHistory(round.id, true)
            }
        } catch (error) {
            console.error('Error deleting submission:', error)
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        }
    }

    // Group submissions by bill_id and user
    const getSubmissionsByBills = () => {
        const bills = {}
        inlineSubmissions.forEach(sub => {
            const billId = sub.bill_id || sub.id
            const userName = sub.profiles?.full_name || sub.profiles?.email || 'ไม่ระบุ'
            const key = `${billId}|${userName}`
            if (!bills[key]) {
                bills[key] = {
                    bill_id: billId,
                    user_name: userName,
                    user_id: sub.user_id,
                    items: [],
                    originalTotal: 0,
                    activeTotal: 0,
                    created_at: sub.created_at,
                    bill_note: sub.bill_note,
                    is_paid: sub.is_paid || false
                }
            }
            bills[key].items.push(sub)
            bills[key].originalTotal += (sub.amount || 0)
            if (!sub.is_deleted) {
                bills[key].activeTotal += (sub.amount || 0)
            }
        })
        return Object.values(bills).sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    }

    // Toggle bill expansion
    const toggleBillExpand = (billKey) => {
        setExpandedBills(prev => 
            prev.includes(billKey) 
                ? prev.filter(k => k !== billKey)
                : [...prev, billKey]
        )
    }

    // Toggle user group expansion
    const toggleUserGroupExpand = (userKey) => {
        setExpandedUserGroups(prev => 
            prev.includes(userKey) 
                ? prev.filter(k => k !== userKey)
                : [...prev, userKey]
        )
    }

    // Toggle paid status for entire bill
    const handleToggleBillPaid = async (billItems) => {
        try {
            const currentPaid = billItems[0]?.is_paid || false
            const newPaid = !currentPaid
            const ids = billItems.map(i => i.id)
            await chunkedUpdate('submissions', { is_paid: newPaid }, ids)

            toast.success(newPaid ? 'ทำเครื่องหมายชำระเงินแล้ว' : 'ยกเลิกเครื่องหมายชำระเงิน')
            await fetchInlineSubmissions(true)
        } catch (error) {
            console.error('Error toggling paid status:', error)
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        }
    }

    // Cancel entire bill (soft delete: set is_deleted = true so it displays as cancelled dashed red)
    const handleCancelBillConfirm = async (billItems) => {
        if (isAuditLocked) {
            toast.error('งวดนี้ถูกล็อกเพื่อตรวจสอบ (อ่านอย่างเดียว) ไม่สามารถยกเลิกใบโพยได้')
            return
        }
        setBillActionModal(null)
        setDeletingItems(true)
        try {
            const ids = billItems.map(i => i.id)
            await chunkedUpdate('submissions', { is_deleted: true, deleted_at: new Date().toISOString() }, ids)

            toast.success(`ยกเลิกใบโพย ${billItems.length} รายการสำเร็จ`)
            await fetchInlineSubmissions(true)
            fetchHeaderSummary()
            if (summaryData.submissions.length > 0) fetchSummaryData()
            if (onCreditUpdate) onCreditUpdate()
            if (onSyncRoundToHistory && (round.is_result_announced || round.status === 'announced')) {
                onSyncRoundToHistory(round.id, true)
            }
        } catch (error) {
            console.error('Error cancelling bill:', error)
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        } finally {
            setDeletingItems(false)
        }
    }

    // Permanently delete entire bill from database
    const handlePermanentDeleteBillConfirm = async (billItems) => {
        if (isAuditLocked) {
            toast.error('งวดนี้ถูกล็อกเพื่อตรวจสอบ (อ่านอย่างเดียว) ไม่สามารถลบใบโพยได้')
            return
        }
        setBillActionModal(null)
        setDeletingItems(true)
        try {
            const ids = billItems.map(i => i.id)
            // Optimistically remove from inline list immediately
            setInlineSubmissions(prev => prev.filter(s => !ids.includes(s.id)))

            await chunkedDelete('submissions', ids)

            toast.success(`ลบใบโพย ${billItems.length} รายการออกจากฐานข้อมูลสำเร็จ`)
            await fetchInlineSubmissions(true)
            fetchHeaderSummary()
            if (summaryData.submissions.length > 0) fetchSummaryData()
            if (onCreditUpdate) onCreditUpdate()
            if (onSyncRoundToHistory && (round.is_result_announced || round.status === 'announced')) {
                onSyncRoundToHistory(round.id, true)
            }
        } catch (error) {
            console.error('Error permanently deleting bill:', error)
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
            await fetchInlineSubmissions(true)
        } finally {
            setDeletingItems(false)
        }
    }

    // Delete or cancel bill
    const handleDeleteBill = async (billItems, bill) => {
        if (isAuditLocked) {
            toast.error('งวดนี้ถูกล็อกเพื่อตรวจสอบ (อ่านอย่างเดียว) ไม่สามารถลบหรือยกเลิกใบโพยได้')
            return
        }
        const isCancelled = billItems.length > 0 && billItems.every(i => i.is_deleted)
        if (isCancelled) {
            // Bill is already cancelled (red dashed border): confirm permanent removal from database
            if (!(await confirmDialog({
                title: 'ยืนยันการลบถาวร',
                message: `ต้องการลบใบโพยที่ยกเลิกนี้ (${billItems.length} รายการ) ออกจากฐานข้อมูลอย่างถาวรหรือไม่?\n(ข้อมูลจะถูกลบออกจากฐานข้อมูลและไม่สามารถกู้คืนได้)`,
                confirmText: 'ลบถาวร',
                variant: 'danger'
            }))) return

            setDeletingItems(true)
            try {
                const ids = billItems.map(i => i.id)
                // Optimistically remove from inline list immediately
                setInlineSubmissions(prev => prev.filter(s => !ids.includes(s.id)))

                await chunkedDelete('submissions', ids)

                toast.success(`ลบใบโพย ${billItems.length} รายการออกจากฐานข้อมูลสำเร็จ`)
                await fetchInlineSubmissions(true)
                fetchHeaderSummary()
                if (summaryData.submissions.length > 0) fetchSummaryData()
                if (onCreditUpdate) onCreditUpdate()
                if (onSyncRoundToHistory && (round.is_result_announced || round.status === 'announced')) {
                    onSyncRoundToHistory(round.id, true)
                }
            } catch (error) {
                console.error('Error permanently deleting bill:', error)
                toast.error('เกิดข้อผิดพลาด: ' + error.message)
                await fetchInlineSubmissions(true)
            } finally {
                setDeletingItems(false)
            }
            return
        }

        // Active bill: show choice modal to Cancel (soft delete) or Delete (hard delete)
        setBillActionModal({
            billId: bill?.bill_id,
            items: billItems,
            billNote: bill?.bill_note,
            billTime: bill?.created_at ? new Date(bill.created_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) : '',
            billDate: bill?.created_at ? new Date(bill.created_at).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' }) : '',
            totalAmount: bill?.originalTotal ?? billItems.reduce((sum, item) => sum + (item.amount || 0), 0)
        })
    }

    // Delete multiple items by IDs (for deleting all user submissions)
    const handleDeleteMultipleItems = async (ids) => {
        setDeletingItems(true)
        try {
            await chunkedUpdate('submissions', { is_deleted: true }, ids)

            toast.success(`ลบ ${ids.length} รายการสำเร็จ`)
            await fetchInlineSubmissions(true)
            if (onCreditUpdate) onCreditUpdate()
            if (onSyncRoundToHistory && (round.is_result_announced || round.status === 'announced')) {
                onSyncRoundToHistory(round.id, true)
            }
        } catch (error) {
            console.error('Error deleting items:', error)
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        } finally {
            setDeletingItems(false)
        }
    }

    // Reclaim returned transfers back into the system (for sending dealer)
    const handleReclaimReturnedTransfers = async (transferItems) => {
        if (transferItems.length === 0) {
            toast.warning('ไม่มีรายการที่ต้องการเอาคืน')
            return
        }
        if (!(await confirmDialog({ title: 'ยืนยันการเอาคืน', message: `ต้องการเอาคืน ${transferItems.length} รายการที่ถูกคืนกลับเข้าระบบหรือไม่?`, confirmText: 'เอาคืน' }))) return

        setRevertingTransfer(true)
        try {
            // Delete the bet_transfers records (this effectively "reclaims" them)
            const transferIds = transferItems.map(t => t.id)
            await chunkedDelete('bet_transfers', transferIds)

            await fetchInlineSubmissions(true)
            toast.success(`เอาคืนสำเร็จ ${transferItems.length} รายการ!`)
        } catch (error) {
            console.error('Error reclaiming returned transfers:', error)
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        } finally {
            setRevertingTransfer(false)
        }
    }

    const generateTransferCopyText = async (batchesToCopy) => {
        const lotteryName = round.lottery_name || LOTTERY_TYPES[round.lottery_type] || 'หวย'
        const totalItems = batchesToCopy.reduce((sum, b) => sum + b.items.length, 0)
        const grandTotal = batchesToCopy.reduce((sum, b) => sum + b.totalAmount, 0)
        const targetDealer = batchesToCopy[0]?.target_dealer_name || ''
        const isSetBasedLottery = ['lao', 'hanoi'].includes(round.lottery_type)
        
        // Get set price from target dealer's settings if available
        let setPrice = round?.set_prices?.['4_top'] || 120
        const targetDealerId = batchesToCopy[0]?.items?.[0]?.upstream_dealer_id
        if (targetDealerId) {
            try {
                const { data: targetSettings } = await supabase
                    .from('user_settings')
                    .select('lottery_settings')
                    .eq('user_id', targetDealerId)
                    .single()
                
                if (targetSettings?.lottery_settings) {
                    const lotteryKey = round.lottery_type
                    const targetSetPrice = targetSettings.lottery_settings[lotteryKey]?.['4_set']?.setPrice
                    if (targetSetPrice) {
                        setPrice = targetSetPrice
                    }
                }
            } catch (err) {
                // Could not fetch target dealer settings, using default
            }
        }

        // Format date in Thai
        const roundDate = new Date(round.round_date)
        const thaiMonths = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม']
        const thaiYear = roundDate.getFullYear() + 543
        const formattedDate = `${roundDate.getDate()} ${thaiMonths[roundDate.getMonth()]} ${thaiYear}`

        // Group items by bet type
        const byType = {}
        let totalSetCount = 0
        batchesToCopy.forEach(batch => {
            batch.items.forEach(item => {
                const betType = item.bet_type
                const typeName = BET_TYPES_BY_LOTTERY[round.lottery_type]?.[betType]?.label || BET_TYPES[betType] || betType
                const isSetType = betType === '4_set' || betType === '4_top' || betType === '3_set' || betType === '3_straight_set'
                if (!byType[typeName]) byType[typeName] = { items: [], betType, isSetType }
                byType[typeName].items.push(item)
                
                // Count sets for set-based types
                if (isSetBasedLottery && isSetType) {
                    totalSetCount += Math.ceil((item.amount || 0) / setPrice)
                }
            })
        })

        let text = `📤 ยอดตีออก - ${lotteryName}\n`
        text += `📅 วันที่ ${formattedDate}\n`
        text += `📅 ทั้งหมด (${totalItems} รายการ)\n`
        text += `👤 ตีออกให้: ${targetDealer}\n`
        text += `💰 ยอดรวม: ${round.currency_symbol}${grandTotal.toLocaleString()}\n`
        if (isSetBasedLottery && totalSetCount > 0) {
            text += `💰 รวมเลขชุด: ${totalSetCount} ชุด\n`
        }
        text += `━━━━━━━━━━━━━━━━\n`

        // Separate set types and regular types
        const regularTypes = {}
        const setTypes = {}
        Object.entries(byType).forEach(([typeName, typeData]) => {
            if (isSetBasedLottery && typeData.isSetType) {
                setTypes[typeName] = typeData
            } else {
                regularTypes[typeName] = typeData
            }
        })

        // Output regular types first
        Object.entries(regularTypes).forEach(([typeName, typeData]) => {
            text += `${typeName}\n`
            typeData.items.forEach(item => { text += `${item.numbers}=${item.amount?.toLocaleString()}\n` })
            text += `-----------------\n`
        })

        // Output set types with special format (only set count, no amount)
        Object.entries(setTypes).forEach(([typeName, typeData]) => {
            text += `${typeName}\n`
            const grouped = {}
            typeData.items.forEach(item => {
                if (!grouped[item.numbers]) {
                    grouped[item.numbers] = { amount: 0, count: 0 }
                }
                grouped[item.numbers].amount += item.amount || 0
                grouped[item.numbers].count += 1
            })
            Object.entries(grouped).forEach(([numbers, data]) => {
                const setCount = Math.ceil(data.amount / setPrice)
                text += `${numbers}= (${setCount} ชุด)\n`
            })
            text += `-----------------\n`
        })

        text += `━━━━━━━━━━━━━━━━\n`
        return text
    }

    const handleCopySelectedBatches = async (allBatches) => {
        const selectedBatchIds = Object.keys(selectedTransferBatches).filter(id => selectedTransferBatches[id])
        const batchesToCopy = allBatches.filter(b => selectedBatchIds.includes(b.id))
        if (batchesToCopy.length === 0) {
            toast.warning('กรุณาเลือกรายการที่ต้องการคัดลอก')
            return
        }

        const text = await generateTransferCopyText(batchesToCopy)
        try {
            await navigator.clipboard.writeText(text)
            toast.success(`คัดลอก ${batchesToCopy.length} รายการแล้ว!`)
        } catch (err) {
            const textArea = document.createElement('textarea')
            textArea.value = text
            textArea.style.position = 'fixed'
            textArea.style.left = '-9999px'
            document.body.appendChild(textArea)
            textArea.select()
            document.execCommand('copy')
            document.body.removeChild(textArea)
            toast.success(`คัดลอก ${batchesToCopy.length} รายการแล้ว!`)
        }
    }

    const handleCopySingleBatch = async (batch) => {
        const text = await generateTransferCopyText([batch])
        try {
            await navigator.clipboard.writeText(text)
            toast.success('คัดลอกแล้ว!')
        } catch (err) {
            const textArea = document.createElement('textarea')
            textArea.value = text
            textArea.style.position = 'fixed'
            textArea.style.left = '-9999px'
            document.body.appendChild(textArea)
            textArea.select()
            document.execCommand('copy')
            document.body.removeChild(textArea)
            toast.success('คัดลอกแล้ว!')
        }
    }

    // Generate copy text for total submissions (ยอดรับรวม)
    const generateTotalCopyText = (submissions) => {
        const lotteryName = round.lottery_name || LOTTERY_TYPES[round.lottery_type] || 'หวย'
        const totalItems = submissions.length
        const grandTotal = submissions.reduce((sum, s) => sum + (s.amount || 0), 0)
        const isSetBasedLottery = ['lao', 'hanoi'].includes(round.lottery_type)
        const setPrice = round?.set_prices?.['4_top'] || 120

        // Format date in Thai
        const roundDate = new Date(round.round_date)
        const thaiMonths = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม']
        const thaiYear = roundDate.getFullYear() + 543
        const formattedDate = `${roundDate.getDate()} ${thaiMonths[roundDate.getMonth()]} ${thaiYear}`

        // Group items by bet type
        const byType = {}
        let totalSetCount = 0
        submissions.forEach(item => {
            const betType = item.bet_type
            const typeName = BET_TYPES_BY_LOTTERY[round.lottery_type]?.[betType]?.label || BET_TYPES[betType] || betType
            const isSetType = betType === '4_set' || betType === '4_top' || betType === '3_set' || betType === '3_straight_set'
            if (!byType[typeName]) byType[typeName] = { items: [], betType, isSetType }
            byType[typeName].items.push(item)
            
            // Count sets for set-based types
            if (isSetBasedLottery && isSetType) {
                totalSetCount += Math.ceil((item.amount || 0) / setPrice)
            }
        })

        let text = `📤 ยอดรับรวม - ${lotteryName}\n`
        text += `📅 วันที่ ${formattedDate}\n`
        text += `📅 ทั้งหมด (${totalItems} รายการ)\n`
        text += `💰 ยอดรวม: ${round.currency_symbol}${grandTotal.toLocaleString()}\n`
        if (isSetBasedLottery && totalSetCount > 0) {
            text += `💰 รวมเลขชุด: ${totalSetCount} ชุด\n`
        }
        text += `━━━━━━━━━━━━━━━━\n`

        // Separate set types and regular types
        const regularTypes = {}
        const setTypes = {}
        Object.entries(byType).forEach(([typeName, typeData]) => {
            if (isSetBasedLottery && typeData.isSetType) {
                setTypes[typeName] = typeData
            } else {
                regularTypes[typeName] = typeData
            }
        })

        // Output set types first (for Lao/Hanoi)
        Object.entries(setTypes).forEach(([typeName, typeData]) => {
            text += `${typeName}\n`
            // Group by numbers and sum amounts
            const grouped = {}
            typeData.items.forEach(item => {
                if (!grouped[item.numbers]) {
                    grouped[item.numbers] = { amount: 0, count: 0 }
                }
                grouped[item.numbers].amount += item.amount || 0
                grouped[item.numbers].count += 1
            })
            Object.entries(grouped).forEach(([numbers, data]) => {
                const setCount = Math.ceil(data.amount / setPrice)
                text += `${numbers}= (${setCount} ชุด)\n`
            })
            text += `-----------------\n`
        })

        // Output regular types
        Object.entries(regularTypes).forEach(([typeName, typeData]) => {
            text += `${typeName}\n`
            // Group by numbers and sum actual amounts
            const grouped = {}
            typeData.items.forEach(item => {
                const key = item.numbers
                if (!grouped[key]) {
                    grouped[key] = { amount: 0 }
                }
                grouped[key].amount += item.amount || 0
            })
            Object.entries(grouped).forEach(([numbers, data]) => {
                text += `${numbers}=${data.amount}\n`
            })
            text += `-----------------\n`
        })

        text += `━━━━━━━━━━━━━━━━\n`
        return text
    }

    // Handle copy total submissions
    const handleCopyTotal = async () => {
        // Use filtered submissions based on current filter
        const submissionsToCopy = inlineSubmissions.filter(s => {
            if (s.is_deleted) return false
            const userName = s.profiles?.full_name || s.profiles?.email || 'ไม่ระบุ'
            return isMemberMatched(userName, inlineSelectedMembers, inlineMemberSelectMode)
        })
        
        if (submissionsToCopy.length === 0) {
            toast.warning('ไม่มีรายการที่จะคัดลอก')
            return
        }

        const text = generateTotalCopyText(submissionsToCopy)
        try {
            await navigator.clipboard.writeText(text)
            toast.success(`คัดลอก ${submissionsToCopy.length} รายการแล้ว!`)
        } catch (err) {
            const textArea = document.createElement('textarea')
            textArea.value = text
            textArea.style.position = 'fixed'
            textArea.style.left = '-9999px'
            document.body.appendChild(textArea)
            textArea.select()
            document.execCommand('copy')
            document.body.removeChild(textArea)
            toast.success(`คัดลอก ${submissionsToCopy.length} รายการแล้ว!`)
        }
    }

    // Map bet_type to settings key for Lao/Hanoi lottery and position bet types
    const getSettingsKey = (betType, lotteryKey) => {
        const normalized = normalizeBetType(betType)
        // Position bet types use pak_top/pak_bottom settings
        const POSITION_MAP = {
            'front_top_1': 'pak_top', 'middle_top_1': 'pak_top', 'back_top_1': 'pak_top',
            'front_bottom_1': 'pak_bottom', 'back_bottom_1': 'pak_bottom'
        }
        const mapped = POSITION_MAP[normalized] || normalized
        if (lotteryKey === 'lao' || lotteryKey === 'hanoi') {
            const LAO_BET_TYPE_MAP = {
                '3_top': '3_straight',
                '3_tod': '3_tod_single'
            }
            return LAO_BET_TYPE_MAP[mapped] || mapped
        }
        return mapped
    }

    const getCommission = (sub) => {
        // Always recalculate commission from current user_settings so that
        // when the dealer changes commission rates, all entries (old and new)
        // reflect the updated rate — matching user dashboard behaviour.
        const lotteryKey = getLotteryTypeKey(round.lottery_type)
        const settingsKey = getSettingsKey(sub.bet_type, lotteryKey)
        const settings = summaryData.userSettings[sub.user_id]?.lottery_settings?.[lotteryKey]?.[settingsKey]
        
        // Special handling for 4_set - commission is fixed amount per set
        if (sub.bet_type === '4_set' || sub.bet_type === '4_top') {
            if (settings?.isSet && settings?.commission !== undefined) {
                // Calculate number of sets: amount / setPrice
                const setPrice = settings.setPrice || round?.set_prices?.['4_top'] || 120
                const numSets = Math.floor((sub.amount || 0) / setPrice)
                // Commission = numSets * commission per set
                return numSets * settings.commission
            }
            // Default: 25 baht per set
            const defaultSetPrice = round?.set_prices?.['4_top'] || 120
            const numSets = Math.floor((sub.amount || 0) / defaultSetPrice)
            return numSets * 25 // Default 25 baht per set
        }
        
        if (settings?.commission !== undefined) {
            return settings.isFixed ? settings.commission : sub.amount * (settings.commission / 100)
        }
        // Use default rates if no settings found
        const defaultRate = getFallbackCommission(sub.bet_type, round.lottery_type)
        return sub.amount * (defaultRate / 100)
    }

    // Check if a submission item is a winner and calculate payout
    const getWinInfo = (sub) => {
        if (!round.is_result_announced || !round.winning_numbers) return null
        const wn = round.winning_numbers
        const lt = round.lottery_type
        // Derive primary number based on lottery type
        let primaryNumber = ''
        let bottomNumber = ''
        if (lt === 'thai') {
            primaryNumber = wn['6_top'] || wn['3_top'] || ''
            bottomNumber = wn['2_bottom'] || ''
        } else if (lt === 'lao' || lt === 'hanoi') {
            primaryNumber = wn['4_set'] || ''
        } else if (lt === 'stock') {
            primaryNumber = wn['2_top'] || ''
        }
        const winNums = primaryNumber ? deriveWinningNumbers(primaryNumber, lt, bottomNumber) : null
        // Get payout rate from user settings if available
        const lotteryKey = getLotteryTypeKey(lt)
        const settingsKey = getSettingsKey(sub.bet_type, lotteryKey)
        const settings = summaryData.userSettings?.[sub.user_id]?.lottery_settings?.[lotteryKey]?.[settingsKey]
        const payoutRate = settings?.payout !== undefined ? settings.payout : getFallbackPayout(sub.bet_type, round.lottery_type)
        const setPrizes = settings?.prizes || DEFAULT_4_SET_SETTINGS.prizes
        return resolveSubmissionWinInfo({
            sub,
            round,
            winNums,
            payoutRate,
            setPrizes,
            numberLimits: inlineNumberLimits
        })
    }

    const getExpectedPayout = (sub) => {
        if (sub.is_winner) {
            // For 4_set, DB stores prize_amount as the SINGLE-SET prize (e.g. 3000 for
            // 3_tod_set). Actual payout must be multiplied by the number of sets the
            // user bought (sub.amount / setPrice).
            if (sub.bet_type === '4_set') {
                const setPrice = round?.set_prices?.['4_top'] || 120
                const numSets = Math.max(1, Math.floor((sub.amount || 0) / setPrice))
                return (sub.prize_amount || 0) * numSets
            }
            if (sub.prize_amount !== undefined && sub.prize_amount !== null && Number(sub.prize_amount) > 0) {
                return Number(sub.prize_amount)
            }
            
            const lotteryKey = getLotteryTypeKey(round.lottery_type)
            const settingsKey = getSettingsKey(sub.bet_type, lotteryKey)
            const settings = summaryData.userSettings[sub.user_id]?.lottery_settings?.[lotteryKey]?.[settingsKey]
            const payoutPct = resolveEffectivePayoutPercent(sub, inlineNumberLimits) / 100
            if (settings?.payout !== undefined) return sub.amount * settings.payout * payoutPct
            return sub.amount * getFallbackPayout(sub.bet_type, round.lottery_type) * payoutPct
        }

        // Fallback: If round result is announced and winning numbers exist, evaluate dynamically!
        if (round.is_result_announced && round.winning_numbers) {
            const wi = getWinInfo(sub)
            if (wi && wi.payout > 0) return wi.payout
        }

        return 0
    }

    // Check if a transfer item is a winner (uses round's own winning numbers + DEFAULT_PAYOUTS)
    const getTransferWinInfo = (item) => {
        if (!round.is_result_announced || !round.winning_numbers) return null
        const wn = round.winning_numbers
        const lt = round.lottery_type
        let primaryNumber = ''
        let bottomNumber = ''
        if (lt === 'thai') {
            primaryNumber = wn['6_top'] || wn['3_top'] || ''
            bottomNumber = wn['2_bottom'] || ''
        } else if (lt === 'lao' || lt === 'hanoi') {
            primaryNumber = wn['4_set'] || ''
        } else if (lt === 'stock') {
            primaryNumber = wn['2_top'] || ''
        }
        if (!primaryNumber) return null
        const winNums = deriveWinningNumbers(primaryNumber, lt, bottomNumber)

        // Find dealer connection from upstreamDealers state (by ID, dealer ID, or name)
        const itemDealerName = (item.target_dealer_name || item.dealerName || '').trim().toLowerCase()
        const targetUpstreamId = item.upstream_dealer_id || item.dealerId
        const targetConn = (upstreamDealers || []).find(d => {
            if (targetUpstreamId && (d.upstream_dealer_id === targetUpstreamId || d.id === targetUpstreamId)) {
                return true
            }
            const dName = (d.upstream_name || '').trim().toLowerCase()
            return itemDealerName && dName && itemDealerName === dName
        })

        const lotteryKey = getLotteryTypeKey(lt)
        const POSITION_MAP = {
            'front_top_1': 'pak_top', 'middle_top_1': 'pak_top', 'back_top_1': 'pak_top',
            'front_bottom_1': 'pak_bottom', 'back_bottom_1': 'pak_bottom'
        }
        let settingsKey = POSITION_MAP[item.bet_type] || item.bet_type
        if (lotteryKey === 'lao' || lotteryKey === 'hanoi') {
            const LAO_MAP = { '3_top': '3_straight', '3_tod': '3_tod_single' }
            settingsKey = LAO_MAP[settingsKey] || settingsKey
        }

        const connSettings = targetConn?.lottery_settings
        const betSettings = connSettings?.[lotteryKey]?.[settingsKey] || connSettings?.[lt]?.[settingsKey]

        let payoutRate = getFallbackPayout(item.bet_type, round.lottery_type)
        if (betSettings?.payout !== undefined && betSettings?.payout !== null && !isNaN(Number(betSettings.payout))) {
            payoutRate = Number(betSettings.payout)
        }
        const currentSetPrice = betSettings?.setPrice || round?.set_prices?.['4_top'] || 120
        const setPrizes = betSettings?.prizes || DEFAULT_4_SET_SETTINGS.prizes
        const result = checkBetWin(item.bet_type, item.numbers, winNums, payoutRate, item.amount, currentSetPrice, setPrizes)
        if (result.wins) {
            return { amount: item.amount, payout: Math.round(result.payout) }
        }
        return null
    }

    const userSummaries = !summaryData.loading && summaryData.submissions.length > 0 ? Object.values(
        summaryData.submissions.filter(s => !s.is_deleted).reduce((acc, sub) => {
            const userId = sub.user_id
            if (!acc[userId]) {
                acc[userId] = {
                    userId, userName: sub.profiles?.full_name || sub.profiles?.email || 'ไม่ระบุชื่อ',
                    email: sub.profiles?.email || '', totalBet: 0, totalWin: 0, totalCommission: 0, winCount: 0, ticketCount: 0
                }
            }
            const expectedPayout = getExpectedPayout(sub)
            acc[userId].totalBet += sub.amount || 0
            acc[userId].totalWin += expectedPayout
            acc[userId].totalCommission += getCommission(sub)
            acc[userId].ticketCount++
            if (sub.is_winner || expectedPayout > 0) acc[userId].winCount++
            return acc
        }, {})
    ).sort((a, b) => (b.totalWin + b.totalCommission - b.totalBet) - (a.totalWin + a.totalCommission - a.totalBet)) : []

    // Debug: log userSummaries
    // userSummaries ready

    // Incoming (รับเข้า) totals: prefer full userSummaries when loaded, else fast SQL RPC headerSummary
    const fullGrandTotalBet = userSummaries.reduce((sum, u) => sum + u.totalBet, 0)
    const fullGrandTotalWin = userSummaries.reduce((sum, u) => sum + u.totalWin, 0)
    const fullGrandTotalCommission = userSummaries.reduce((sum, u) => sum + u.totalCommission, 0)
    const hasLoadedFullSummary = shouldUseFullSummary({ summaryData, headerSummary })
    const headerIncomingCount = hasLoadedFullSummary
        ? summaryData.submissions.length
        : (headerSummary.loaded ? headerSummary.totalRows : 0)
    const isHeaderStatsLoading = hasLoadedFullSummary
        ? false
        : (headerSummary.loaded ? false : (headerSummary.loading || summaryData.loading))
    const roundedGrandTotalBet = hasLoadedFullSummary ? Math.round(fullGrandTotalBet) : Math.round(headerSummary.totalBet || 0)
    const roundedGrandTotalCommission = hasLoadedFullSummary ? Math.round(fullGrandTotalCommission) : Math.round(headerSummary.totalCommission || 0)
    const roundedGrandTotalWin = hasLoadedFullSummary ? Math.round(fullGrandTotalWin) : Math.round(headerSummary.totalWin || 0)
    // Displayed profit matches displayed components: ยอดรวม - ค่าคอม - จ่าย = กำไร
    const dealerProfit = roundedGrandTotalBet - roundedGrandTotalCommission - roundedGrandTotalWin

    // Outgoing (ตีออก) totals - calculate from upstreamSummaries
    const outgoingTotalBet = upstreamSummaries.dealers.reduce((sum, d) => sum + d.totalBet, 0)
    const outgoingTotalWin = upstreamSummaries.dealers.reduce((sum, d) => sum + d.totalWin, 0)
    const outgoingTotalCommission = upstreamSummaries.dealers.reduce((sum, d) => sum + d.totalCommission, 0)
    const outgoingTicketCount = upstreamSummaries.dealers.reduce((sum, d) => sum + d.ticketCount, 0)
    const roundedOutgoingBet = Math.round(outgoingTotalBet)
    const roundedOutgoingCommission = Math.round(outgoingTotalCommission)
    const roundedOutgoingWin = Math.round(outgoingTotalWin)
    // For outgoing: we sent bets, if they win we get paid, plus commission
    const outgoingProfit = roundedOutgoingWin + roundedOutgoingCommission - roundedOutgoingBet

    // Combined total profit
    const totalCombinedProfit = dealerProfit + outgoingProfit

    return (
        <div className={`round-accordion-item ${round.lottery_type} ${isExpanded ? 'expanded' : ''} ${isAuditLocked ? 'is-audit-locked' : ''}`}>
            <div className="round-accordion-header card" onClick={handleHeaderClick} style={{ cursor: 'pointer', ...(isAuditLocked ? { border: '1.5px solid rgba(56, 189, 248, 0.55)', boxShadow: '0 0 0 1px rgba(56, 189, 248, 0.18)' } : {}) }}>
                {isAuditLocked && (
                    <div
                        style={{
                            marginBottom: '0.65rem',
                            padding: '0.6rem 0.8rem',
                            borderRadius: '8px',
                            background: 'rgba(14, 165, 233, 0.12)',
                            border: '1px solid rgba(56, 189, 248, 0.35)',
                            color: '#7dd3fc',
                            fontSize: '0.8rem',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '0.3rem'
                        }}
                    >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontWeight: 700, color: '#38bdf8' }}>
                            <FiLock /> งวดนี้อยู่ระหว่างตรวจสอบความถูกต้อง (อ่านอย่างเดียว — ไม่สามารถแก้ไขหรือลบได้)
                        </div>
                        {round.audit_lock_reason && (
                            <div style={{ fontSize: '0.76rem', opacity: 0.95 }}>
                                เหตุผล: {round.audit_lock_reason}
                            </div>
                        )}
                        {(Number(round.result_edit_count) > 0 || Number(round.charged_credit_amount) > 0) && (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', fontSize: '0.75rem', marginTop: '0.15rem' }}>
                                {round.initial_winning_numbers && Number(round.result_edit_count) > 0 && (
                                    <span>
                                        ผลครั้งแรก: <strong style={{ color: '#fbbf24' }}>{formatAuditNumbersSummary(round.initial_winning_numbers)}</strong>
                                    </span>
                                )}
                                {round.winning_numbers && Number(round.result_edit_count) > 0 && (
                                    <span>
                                        ผลล่าสุด: <strong style={{ color: '#4ade80' }}>{formatAuditNumbersSummary(round.winning_numbers)}</strong>
                                    </span>
                                )}
                                {Number(round.charged_credit_amount) > 0 && (
                                    <span>
                                        ค่าธรรมเนียมระบบที่ตัด/ปรับไว้: <strong style={{ color: '#93c5fd' }}>฿{Number(round.charged_credit_amount).toLocaleString('th-TH', { minimumFractionDigits: 2 })}</strong>
                                    </span>
                                )}
                            </div>
                        )}
                    </div>
                )}
                {/* New Layout for Closed/Announced Rounds */}
                {(round.status === 'closed' || round.status === 'announced' || isAnnounced || isClosed) ? (
                    <div className="closed-round-layout">
                        {/* Top Row: Logo, Name, Status + Delete at top-right */}
                        <div className="closed-round-top">
                            <div className="closed-round-header-row">
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flex: 1, minWidth: 0, flexWrap: 'wrap' }}>
                                    <span className={`lottery-badge ${round.lottery_type}`}>{LOTTERY_TYPES[round.lottery_type]}</span>
                                    <h3 className="lottery-title">{round.lottery_name || LOTTERY_TYPES[round.lottery_type]}</h3>
                                    {getStatusBadge(round)}
                                </div>
                                {!isAuditLocked && (
                                    <button className="icon-btn-sm danger" onClick={(e) => { e.stopPropagation(); onDeleteRound(); }} title="ลบ" style={{ marginLeft: 'auto', flexShrink: 0 }}><FiTrash2 /></button>
                                )}
                            </div>
                            <div className="closed-round-meta">
                                <FiCalendar /> {formatDate(round.open_time)} {formatTime(round.open_time)} - {formatDate(round.close_time)} {formatTime(round.close_time)}
                            </div>
                            <div className="closed-round-actions-row">
                                <div className="action-buttons-left">
                                    {!isAnnounced && !isAuditLocked && (
                                        <>
                                            <button className="icon-btn-sm" onClick={(e) => { e.stopPropagation(); onEditRound(); }} title="แก้ไขงวด"><FiEdit2 /></button>
                                            <button className="icon-btn-sm warning" onClick={(e) => { e.stopPropagation(); onShowNumberLimits(); }} title="ตั้งค่าเลขอั้น"><FiAlertTriangle /></button>
                                        </>
                                    )}
                                    <button className="icon-btn-sm" onClick={handleRefreshCard} disabled={isRefreshingCard} title="รีเฟรชทั้งหมด"><FiRefreshCw style={isRefreshingCard ? { animation: 'spin 0.8s linear infinite' } : undefined} /></button>
                                </div>
                                <svg className={`chevron ${isExpanded ? 'rotated' : ''}`} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                    <polyline points="6 9 12 15 18 9"></polyline>
                                </svg>
                            </div>
                            <div className="open-round-extra-actions">
                                {!isAuditLocked && keyableMembers.length > 0 && (
                                    <button
                                        className="extra-action-btn write-bet-btn"
                                        onClick={(e) => {
                                            e.stopPropagation()
                                            setSelectedMemberForBet(keyableMembers[0])
                                            setEditingBillData(null)
                                            setShowWriteBetModal(true)
                                        }}
                                        title="เขียนโพย"
                                    >
                                        <FiFileText /> เขียนโพย
                                    </button>
                                )}
                                {!isAuditLocked && (
                                    <button
                                        className="extra-action-btn ai-btn"
                                        onClick={(e) => { e.stopPropagation(); handleOpenAIAnalysis(); }}
                                        title="AI วิเคราะห์ตีออก"
                                    >
                                        🤖 AI วิเคราะห์
                                    </button>
                                )}
                                {!isAuditLocked && onSyncRoundToHistory && (round.status === 'announced' || isAnnounced || round.status === 'closed') && (
                                    <button
                                        className="extra-action-btn sync-history-btn"
                                        disabled={isSyncingHistory}
                                        onClick={(e) => {
                                            e.stopPropagation()
                                            onSyncRoundToHistory(round.id)
                                        }}
                                        title={isSyncingHistory ? "กำลังซิงค์ยอดเข้าประวัติ..." : "ซิงค์ยอดปัจจุบันเข้าแท็บประวัติ"}
                                        style={{
                                            background: isSyncingHistory ? 'rgba(59, 130, 246, 0.25)' : 'rgba(59, 130, 246, 0.15)',
                                            color: '#60a5fa',
                                            border: '1px solid rgba(59, 130, 246, 0.3)',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '0.35rem',
                                            cursor: isSyncingHistory ? 'not-allowed' : 'pointer',
                                            opacity: isSyncingHistory ? 0.8 : 1
                                        }}
                                    >
                                        <FiRefreshCw 
                                            className={isSyncingHistory ? 'spin' : ''} 
                                            style={{ animation: isSyncingHistory ? 'spin 1s linear infinite' : 'none' }}
                                        />
                                        {isSyncingHistory ? 'กำลังซิงค์...' : 'ซิงค์ยอดประวัติ'}
                                    </button>
                                )}
                            </div>
                        </div>
                        
                        {/* Stats Section */}
                        {!isHeaderStatsLoading && (
                            <div className="closed-round-stats">
                                {/* ยอดรับ Row */}
                                <div className="stats-row incoming-stats">
                                    <div className="stats-section">
                                        <span className="section-label">ยอดรับ {headerIncomingCount} รายการ</span>
                                        <div className="stats-items">
                                            <span className="stat-box">
                                                <span className="stat-label">ยอดรวม</span>
                                                <span className="stat-value success">+{round.currency_symbol}{roundedGrandTotalBet.toLocaleString()}</span>
                                            </span>
                                            <span className="stat-box">
                                                <span className="stat-label">ค่าคอม</span>
                                                <span className="stat-value danger">-{round.currency_symbol}{roundedGrandTotalCommission.toLocaleString()}</span>
                                            </span>
                                            <span className="stat-box">
                                                <span className="stat-label">จ่าย</span>
                                                <span className={`stat-value ${roundedGrandTotalWin > 0 ? 'danger' : ''}`}>{roundedGrandTotalWin > 0 ? `-${round.currency_symbol}${roundedGrandTotalWin.toLocaleString()}` : `${round.currency_symbol}0`}</span>
                                            </span>
                                            <span className="stat-box">
                                                <span className="stat-label">กำไร</span>
                                                <span className={`stat-value ${dealerProfit >= 0 ? 'success' : 'danger'}`}>
                                                    {dealerProfit >= 0 ? '+' : '-'}{round.currency_symbol}{Math.abs(dealerProfit).toLocaleString()}
                                                </span>
                                            </span>
                                        </div>
                                    </div>
                                </div>
                                
                                {/* ยอดส่ง Row - only show if there are outgoing transfers */}
                                {outgoingTicketCount > 0 && (
                                    <div className="stats-row outgoing-stats">
                                        <div className="stats-section">
                                            <span className="section-label">ยอดส่ง  {outgoingTicketCount} รายการ</span>
                                            <div className="stats-items">
                                                <span className="stat-box">
                                                    <span className="stat-label">ยอดรวม</span>
                                                    <span className="stat-value danger">-{round.currency_symbol}{roundedOutgoingBet.toLocaleString()}</span>
                                                </span>
                                                <span className="stat-box">
                                                    <span className="stat-label">ค่าคอม</span>
                                                    <span className="stat-value success">+{round.currency_symbol}{roundedOutgoingCommission.toLocaleString()}</span>
                                                </span>
                                                <span className="stat-box">
                                                    <span className="stat-label">รับ</span>
                                                    <span className={`stat-value ${roundedOutgoingWin > 0 ? 'success' : ''}`}>{roundedOutgoingWin > 0 ? '+' : ''}{round.currency_symbol}{roundedOutgoingWin.toLocaleString()}</span>
                                                </span>
                                                <span className="stat-box">
                                                    <span className="stat-label">กำไร</span>
                                                    <span className={`stat-value ${outgoingProfit >= 0 ? 'success' : 'danger'}`}>
                                                        {outgoingProfit >= 0 ? '+' : '-'}{round.currency_symbol}{Math.abs(outgoingProfit).toLocaleString()}
                                                    </span>
                                                </span>
                                            </div>
                                        </div>
                                    </div>
                                )}
                                
                                {/* กำไรรวม Row */}
                                <div className="stats-row total-stats">
                                    <div className="total-profit-display">
                                        <span className="total-label">กำไรรวม</span>
                                        <span className={`total-value ${totalCombinedProfit >= 0 ? 'profit-positive' : 'profit-negative'}`}>
                                            {totalCombinedProfit >= 0 ? '+' : '-'}{round.currency_symbol}{Math.abs(totalCombinedProfit).toLocaleString()}
                                        </span>
                                    </div>
                                </div>
                            </div>
                        )}
                        {isHeaderStatsLoading && (
                            <div className="stats-loading">
                                <div className="spinner-sm"></div>
                            </div>
                        )}
                    </div>
                ) : (
                    /* Original Layout for Open Rounds */
                    <>
                        <div className="open-round-layout">
                            {/* Row 1: Logo, Name, Status + Delete button at top-right */}
                            <div className="open-round-header-row">
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flex: 1, minWidth: 0 }}>
                                    <span className={`lottery-badge ${round.lottery_type}`}>{LOTTERY_TYPES[round.lottery_type]}</span>
                                    <span className="round-name">{round.lottery_name || LOTTERY_TYPES[round.lottery_type]}</span>
                                    {getStatusBadge(round)}
                                </div>
                                <button className="icon-btn danger" onClick={(e) => { e.stopPropagation(); onDeleteRound(); }} title="ลบ" style={{ marginLeft: 'auto', flexShrink: 0 }}><FiTrash2 /></button>
                            </div>
                            
                            {/* Row 2: Date/Time */}
                            <div className="open-round-datetime">
                                <FiCalendar /> {formatDate(round.open_time)} {formatTime(round.open_time)} - {formatDate(round.close_time)} {formatTime(round.close_time)}
                            </div>
                            
                            {/* Row 3: Icon actions + Chevron */}
                            <div className="open-round-actions-row">
                                <div className="round-actions">
                                    <button className="icon-btn" onClick={(e) => { e.stopPropagation(); onEditRound(); }} title="แก้ไขงวด"><FiEdit2 /></button>
                                    {round.status === 'open' && !isAnnounced && <button className="icon-btn warning" onClick={(e) => { e.stopPropagation(); onCloseRound(); }} title="ปิดงวด"><FiLock /></button>}
                                    <button className="icon-btn warning" onClick={(e) => { e.stopPropagation(); onShowNumberLimits(); }} title="ตั้งค่าเลขอั้น"><FiAlertTriangle /></button>
                                    <button className="icon-btn" onClick={handleRefreshCard} disabled={isRefreshingCard} title="รีเฟรชทั้งหมด"><FiRefreshCw style={isRefreshingCard ? { animation: 'spin 0.8s linear infinite' } : undefined} /></button>
                                    <button
                                        className="icon-btn"
                                        onClick={(e) => { e.stopPropagation(); if (onEditInactiveMessage) onEditInactiveMessage(round); }}
                                        title={`ข้อความแจ้งสมาชิกเมื่อปิดอยู่: ${resolveRoundInactiveMessage(round)}`}
                                        style={hasCustomInactiveMessage(round) ? { color: 'var(--color-primary)' } : undefined}
                                    >
                                        <FiMessageSquare />
                                    </button>
                                </div>
                                <svg className={`chevron ${isExpanded ? 'rotated' : ''}`} width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                    <polyline points="6 9 12 15 18 9"></polyline>
                                </svg>
                            </div>

                            {/* Row 4: Active toggle + เขียนโพย + AI วิเคราะห์ */}
                            <div className="open-round-extra-actions">
                                {(() => {
                                    const isRoundActive = round.is_active === true
                                    return (
                                        <button 
                                            className={`extra-action-btn ${isRoundActive ? 'active-on' : 'active-off'}`}
                                            onClick={(e) => { e.stopPropagation(); if (onToggleActive) onToggleActive(); }} 
                                            title={isRoundActive ? 'ปิดใช้งาน (ซ่อนจากสมาชิก)' : 'เปิดใช้งาน (แสดงให้สมาชิกเห็น)'}
                                        >
                                            <FiPower /> {isRoundActive ? 'เปิดอยู่' : 'ปิดอยู่'}
                                        </button>
                                    )
                                })()}
                                {keyableMembers.length > 0 && (
                                    <button
                                        className="extra-action-btn write-bet-btn"
                                        onClick={(e) => {
                                            e.stopPropagation()
                                            setSelectedMemberForBet(keyableMembers[0])
                                            setEditingBillData(null)
                                            setShowWriteBetModal(true)
                                        }}
                                        title="เขียนโพย"
                                    >
                                        <FiFileText /> เขียนโพย
                                    </button>
                                )}
                                <button
                                    className="extra-action-btn ai-btn"
                                    onClick={(e) => { e.stopPropagation(); handleOpenAIAnalysis(); }}
                                    title="AI วิเคราะห์ตีออก"
                                >
                                    🤖 AI วิเคราะห์
                                </button>
                            </div>
                            
                            {/* Row 3: Stats - ยอดรับ/ยอดส่ง (แสดงเฉพาะเมื่อมีรายการ) */}
                            {!isHeaderStatsLoading && (headerIncomingCount > 0 || outgoingTicketCount > 0) && (
                                <div className="open-round-stats">
                                    {/* ยอดรับ - only show if there are submissions */}
                                    {headerIncomingCount > 0 && (
                                        <div className="stats-block incoming">
                                            <div className="stats-block-header">ยอดรับ  {headerIncomingCount} รายการ</div>
                                            <div className="stats-block-items">
                                                <span className="stat-item">
                                                    <span className="stat-label">ยอดรวม</span>
                                                    <span className="stat-value success">+{round.currency_symbol}{roundedGrandTotalBet.toLocaleString()}</span>
                                                </span>
                                                <span className="stat-item">
                                                    <span className="stat-label">ค่าคอม</span>
                                                    <span className="stat-value danger">-{round.currency_symbol}{roundedGrandTotalCommission.toLocaleString()}</span>
                                                </span>
                                                <span className="stat-item">
                                                    <span className="stat-label">จ่าย</span>
                                                    <span className="stat-value">{round.currency_symbol}0</span>
                                                </span>
                                                <span className="stat-item">
                                                    <span className="stat-label">กำไร</span>
                                                    <span className={`stat-value ${(roundedGrandTotalBet - roundedGrandTotalCommission) >= 0 ? 'success' : 'danger'}`}>
                                                        {(roundedGrandTotalBet - roundedGrandTotalCommission) >= 0 ? '+' : '-'}{round.currency_symbol}{Math.abs(roundedGrandTotalBet - roundedGrandTotalCommission).toLocaleString()}
                                                    </span>
                                                </span>
                                            </div>
                                        </div>
                                    )}
                                    
                                    {/* ยอดส่ง - only show if there are outgoing transfers */}
                                    {outgoingTicketCount > 0 && (
                                        <div className="stats-block outgoing">
                                            <div className="stats-block-header">ยอดส่ง  {outgoingTicketCount} รายการ</div>
                                            <div className="stats-block-items">
                                                <span className="stat-item">
                                                    <span className="stat-label">ยอดรวม</span>
                                                    <span className="stat-value danger">-{round.currency_symbol}{Math.round(outgoingTotalBet).toLocaleString()}</span>
                                                </span>
                                                <span className="stat-item">
                                                    <span className="stat-label">ค่าคอม</span>
                                                    <span className="stat-value success">+{round.currency_symbol}{Math.round(outgoingTotalCommission).toLocaleString()}</span>
                                                </span>
                                                <span className="stat-item">
                                                    <span className="stat-label">รับ</span>
                                                    <span className="stat-value">{round.currency_symbol}0</span>
                                                </span>
                                                <span className="stat-item">
                                                    <span className="stat-label">กำไร</span>
                                                    <span className={`stat-value ${outgoingProfit >= 0 ? 'success' : 'danger'}`}>
                                                        {outgoingProfit >= 0 ? '+' : '-'}{round.currency_symbol}{Math.abs(Math.round(outgoingProfit)).toLocaleString()}
                                                    </span>
                                                </span>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}
                            
                            {/* Per-round pending credit display — uses prop directly from parent */}
                            {roundPendingData && roundPendingData.pending_fee > 0 && (
                                <div className="round-pending-credit" style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    padding: '0.35rem 0.6rem',
                                    borderRadius: '6px',
                                    background: 'rgba(245, 158, 11, 0.1)',
                                    border: '1px solid rgba(245, 158, 11, 0.3)',
                                    fontSize: '0.75rem',
                                    marginTop: '0.25rem'
                                }}>
                                    <span style={{ color: 'var(--color-text-muted)', display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                                        <FiAlertCircle style={{ color: '#f59e0b', fontSize: '0.85rem' }} />
                                        เครดิตรอตัดงวดนี้
                                    </span>
                                    <span style={{ color: '#f59e0b', fontWeight: 700 }}>
                                        ฿{roundPendingData.pending_fee.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                                    </span>
                                </div>
                            )}
                        </div>
                    </>
                )}
            </div>

            {isExpanded && (
                <div className="round-accordion-content">
                    {/* For CLOSED rounds (not open): Show tabs for submissions and results */}
                    {!isOpen && (
                        <div className="closed-round-tabs">
                            <button
                                className={`btn btn-sm ${closedRoundTab === 'submissions' ? 'btn-primary' : 'btn-outline'}`}
                                onClick={() => setClosedRoundTab('submissions')}
                            >
                                <FiEye /> เลขรับ/เลขตีออก
                            </button>
                            <button
                                className={`btn btn-sm ${closedRoundTab === 'results' ? 'btn-primary' : 'btn-outline'}`}
                                onClick={() => {
                                    setClosedRoundTab('results')
                                    // Fetch summary data when switching to results tab
                                    if (summaryData.submissions.length === 0 && !summaryData.loading) {
                                        fetchSummaryData()
                                    }
                                }}
                            >
                                <FiCheck /> ผลรางวัล
                            </button>
                        </div>
                    )}

                    {/* Results Tab Content for closed rounds */}
                    {!isOpen && closedRoundTab === 'results' && (
                        <div className="results-tab-content">
                            {/* Winning Numbers Display - แสดงเสมอถ้ามี winning_numbers */}
                            {round.winning_numbers && (
                                <div className="winning-numbers-display" style={{
                                    background: 'var(--color-surface)',
                                    border: '2px solid var(--color-primary)',
                                    borderRadius: 'var(--radius-lg)',
                                    padding: '1rem',
                                    marginBottom: '1rem'
                                }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                                        <h4 style={{ margin: 0, color: 'var(--color-primary)', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                            🏆 ผลรางวัล
                                        </h4>
                                        {!isAuditLocked && (
                                            <button className="btn btn-sm btn-outline" onClick={onShowResults}>
                                                <FiEdit2 /> แก้ไข
                                            </button>
                                        )}
                                    </div>
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem' }}>
                                        {(() => {
                                            const wn = round.winning_numbers
                                            const isLaoHanoi = ['lao', 'hanoi'].includes(round.lottery_type)
                                            const isThai = round.lottery_type === 'thai'
                                            const displayOrder = isLaoHanoi
                                                ? ['4_set', '3_top', '2_top', '2_bottom']
                                                : isThai
                                                    ? ['6_top', '3_bottom', '2_bottom']
                                                    : ['6_top', '3_top', '2_bottom', '3_bottom']

                                            const betTypeLabels = {
                                                '6_top': 'รางวัลที่ 1',
                                                '4_set': 'เลขชุด 4 ตัว',
                                                '3_top': '3 ตัวบน',
                                                '3_bottom': '3 ตัวล่าง',
                                                '2_top': '2 ตัวบน',
                                                '2_bottom': '2 ตัวล่าง'
                                            }

                                            return displayOrder.map(key => {
                                                const number = wn[key]
                                                if (!number) return null
                                                const label = betTypeLabels[key] || key
                                                const displayNumber = Array.isArray(number) ? number.join(', ') : number
                                                const isMain = ['6_top', '4_set'].includes(key)

                                                return (
                                                    <div key={key} style={{ textAlign: 'center' }}>
                                                        <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)' }}>{label}</div>
                                                        <div style={{
                                                            fontSize: isMain ? '1.5rem' : '1.25rem',
                                                            fontWeight: isMain ? 700 : 600,
                                                            color: isMain ? 'var(--color-primary)' : 'var(--color-text)',
                                                            fontFamily: 'monospace',
                                                            letterSpacing: '0.1em'
                                                        }}>{displayNumber}</div>
                                                    </div>
                                                )
                                            })
                                        })()}
                                    </div>
                                </div>
                            )}

                            {/* ถ้ายังไม่มีผลรางวัล แสดงข้อความและปุ่มใส่ผลรางวัล */}
                            {!round.winning_numbers && (
                                <div style={{
                                    background: 'var(--color-surface)',
                                    border: '2px dashed var(--color-border)',
                                    borderRadius: 'var(--radius-lg)',
                                    padding: '2rem',
                                    marginBottom: '1rem',
                                    textAlign: 'center'
                                }}>
                                    <p style={{ color: 'var(--color-text-muted)', marginBottom: '1rem' }}>ยังไม่ได้ใส่ผลรางวัล</p>
                                    {!isAuditLocked && (
                                        <button className="btn btn-accent" onClick={onShowResults}>
                                            <FiCheck /> ใส่ผลรางวัล
                                        </button>
                                    )}
                                </div>
                            )}

                            {/* User summaries for announced rounds */}
                            {isAnnounced && (
                                summaryData.loading ? (
                                    <div className="loading-state"><div className="spinner"></div></div>
                                ) : (
                                    <>
                                        <div className="user-summary-list">
                                            <h4 style={{ marginBottom: '0.75rem', color: 'var(--color-text-muted)' }}>รายละเอียดแต่ละคน</h4>
                                            
                                            {/* Tabs for incoming/outgoing */}
                                            <div className="inline-tabs" style={{ marginBottom: '1rem' }}>
                                                <button 
                                                    className={`inline-tab ${summaryTab === 'incoming' ? 'active' : ''}`} 
                                                    onClick={() => setSummaryTab('incoming')}
                                                >
                                                    รับเข้า <span className="tab-count">{userSummaries.length}</span>
                                                </button>
                                                <button 
                                                    className={`inline-tab ${summaryTab === 'outgoing' ? 'active' : ''}`} 
                                                    onClick={() => setSummaryTab('outgoing')}
                                                >
                                                    ตีออก <span className="tab-count">{upstreamSummaries.dealers.length}</span>
                                                </button>
                                            </div>

                                            {/* Incoming Tab Content */}
                                            {summaryTab === 'incoming' && (
                                                <>
                                                    {userSummaries.length > 0 ? (
                                                        userSummaries.map(usr => {
                                                            const userNet = usr.totalWin + usr.totalCommission - usr.totalBet
                                                            const dealerNet = -userNet
                                                            return (
                                                                <div key={usr.userId} className={`user-summary-card ${dealerNet < 0 ? 'loser' : dealerNet > 0 ? 'winner' : ''}`}>
                                                                    <div className="user-summary-header">
                                                                        <div className="user-info">
                                                                            <span className="user-name">{usr.userName}</span>
                                                                            <span className="user-email">{usr.email}</span>
                                                                        </div>
                                                                        <div className={`net-amount ${dealerNet < 0 ? 'negative' : dealerNet > 0 ? 'positive' : ''}`}>
                                                                            {dealerNet > 0 ? '+' : dealerNet < 0 ? '-' : ''}{round.currency_symbol}{Math.abs(Math.round(dealerNet)).toLocaleString()}
                                                                        </div>
                                                                    </div>
                                                                    <div className="user-summary-details">
                                                                        <div className="detail-item"><span className="detail-label">แทง</span><span className="detail-value">({usr.ticketCount})</span></div>
                                                                        <div className="detail-item"><span className="detail-label">ยอดแทง</span><span className="detail-value">{round.currency_symbol}{Math.round(usr.totalBet).toLocaleString()}</span></div>
                                                                        <div className="detail-item"><span className="detail-label">ค่าคอม</span><span className="detail-value" style={{ color: 'var(--color-warning)' }}>{round.currency_symbol}{Math.round(usr.totalCommission).toLocaleString()}</span></div>
                                                                        <div className="detail-item"><span className="detail-label">ถูก/ยอดได้</span><span className={`detail-value ${usr.totalWin > 0 ? 'text-success' : ''}`}>{usr.winCount > 0 ? `${usr.winCount}/${round.currency_symbol}${Math.round(usr.totalWin).toLocaleString()}` : '-'}</span></div>
                                                                    </div>
                                                                    <div className="user-summary-footer">
                                                                        {dealerNet < 0 ? <span className="status-badge lost">ต้องจ่าย {round.currency_symbol}{Math.abs(Math.round(dealerNet)).toLocaleString()}</span>
                                                                            : dealerNet > 0 ? <span className="status-badge won">ต้องเก็บ {round.currency_symbol}{Math.round(dealerNet).toLocaleString()}</span>
                                                                                : <span className="status-badge pending">เสมอ</span>}
                                                                    </div>
                                                                </div>
                                                            )
                                                        })
                                                    ) : (
                                                        <div className="empty-state" style={{ padding: '2rem', textAlign: 'center', color: 'var(--color-text-muted)' }}>
                                                            <p>ไม่มียอดรับเข้าในงวดนี้</p>
                                                        </div>
                                                    )}
                                                </>
                                            )}

                                            {/* Outgoing Tab Content */}
                                            {summaryTab === 'outgoing' && (
                                                <>
                                                    {upstreamSummaries.loading ? (
                                                        <div className="loading-state"><div className="spinner"></div></div>
                                                    ) : upstreamSummaries.dealers.length > 0 ? (
                                                        upstreamSummaries.dealers.map(dealer => {
                                                            // Calculate net: we sent bets to upstream, if they win we get paid, minus commission
                                                            const ourNet = dealer.totalWin + dealer.totalCommission - dealer.totalBet
                                                            return (
                                                                <div key={dealer.dealerId} className={`user-summary-card ${ourNet > 0 ? 'winner' : ourNet < 0 ? 'loser' : ''}`}>
                                                                    <div className="user-summary-header">
                                                                        <div className="user-info">
                                                                            <span className="user-name">{dealer.dealerName} {dealer.isExternal && <span style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)', fontWeight: 400 }}>(นอกระบบ)</span>}</span>
                                                                            <span className="user-email">{dealer.dealerContact}</span>
                                                                        </div>
                                                                        <div className={`net-amount ${ourNet > 0 ? 'positive' : ourNet < 0 ? 'negative' : ''}`}>
                                                                            {ourNet > 0 ? '+' : ourNet < 0 ? '-' : ''}{dealer.currencySymbol}{Math.abs(Math.round(ourNet)).toLocaleString()}
                                                                        </div>
                                                                    </div>
                                                                    <div className="user-summary-details">
                                                                        <div className="detail-item"><span className="detail-label">แทง</span><span className="detail-value">({dealer.ticketCount})</span></div>
                                                                        <div className="detail-item"><span className="detail-label">ยอดแทง</span><span className="detail-value">{dealer.currencySymbol}{Math.round(dealer.totalBet).toLocaleString()}</span></div>
                                                                        <div className="detail-item"><span className="detail-label">ค่าคอม</span><span className="detail-value" style={{ color: 'var(--color-warning)' }}>{dealer.currencySymbol}{Math.round(dealer.totalCommission).toLocaleString()}</span></div>
                                                                        <div className="detail-item"><span className="detail-label">ถูก/ยอดได้</span><span className={`detail-value ${dealer.totalWin > 0 ? 'text-success' : ''}`}>{dealer.winCount > 0 ? `${dealer.winCount}/${dealer.currencySymbol}${Math.round(dealer.totalWin).toLocaleString()}` : '-'}</span></div>
                                                                    </div>
                                                                    <div className="user-summary-footer">
                                                                        {dealer.isExternal && !dealer.isAnnounced ? (
                                                                            <span className="status-badge pending">นอกระบบ</span>
                                                                        ) : !dealer.isAnnounced ? (
                                                                            <span className="status-badge pending">รอประกาศผล</span>
                                                                        ) : ourNet > 0 ? (
                                                                            <span className="status-badge won">ต้องเก็บ {dealer.currencySymbol}{Math.round(ourNet).toLocaleString()}</span>
                                                                        ) : ourNet < 0 ? (
                                                                            <span className="status-badge lost">ต้องจ่าย {dealer.currencySymbol}{Math.abs(Math.round(ourNet)).toLocaleString()}</span>
                                                                        ) : (
                                                                            <span className="status-badge pending">เสมอ</span>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                            )
                                                        })
                                                    ) : (
                                                        <div className="empty-state" style={{ padding: '2rem', textAlign: 'center', color: 'var(--color-text-muted)' }}>
                                                            <p>ไม่มียอดตีออกในงวดนี้</p>
                                                        </div>
                                                    )}
                                                </>
                                            )}
                                        </div>
                                    </>
                                )
                            )}

                            {/* Message for non-announced closed rounds */}
                            {!isAnnounced && (
                                <div className="empty-state" style={{ padding: '2rem', textAlign: 'center', color: 'var(--color-text-muted)' }}>
                                    <p>กรุณาใส่ผลรางวัลเพื่อดูสรุปผล</p>
                                </div>
                            )}
                        </div>
                    )}

                    {/* Submissions Tab Content - for both open rounds and closed rounds with submissions tab */}
                    {(isOpen || (!isOpen && closedRoundTab === 'submissions')) && (
                        <div className="inline-submissions-view">
                            <div className="inline-global-filters" style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', width: '100%', flexWrap: 'wrap' }}>
                                    <div className="search-input-wrapper" style={{ flex: '1 1 200px', minWidth: '160px', position: 'relative' }}>
                                        <FiSearch className="search-icon" />
                                        <input
                                            type="text"
                                            value={inlineSearch}
                                            onChange={(e) => setInlineSearch(e.target.value)}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter' || e.key === ',') {
                                                    e.preventDefault()
                                                    handleAddSearchNumber(inlineSearch)
                                                }
                                            }}
                                            placeholder={
                                                inlineSearchNumbers.length > 0
                                                    ? (isExcludeMode ? "พิมพ์เลข/โน๊ต/เลขใบโพยที่ยกเว้นแล้วกด Enter..." : "พิมพ์เลข/เลขใบโพยเพิ่มแล้วกด Enter...")
                                                    : (isExcludeMode ? "ค้นหาเลข, โน๊ต หรือเลขใบโพยที่จะยกเว้น (Enter)..." : "ค้นหาเลข, บันทึกช่วยจำ หรือเลขใบโพย (Enter)...")
                                            }
                                            className="form-input search-input"
                                            style={{ fontSize: '0.85rem', height: '32px', width: '100%', paddingRight: inlineSearch ? '65px' : '30px' }}
                                        />
                                        {inlineSearch && (
                                            <div style={{ position: 'absolute', right: '6px', top: '50%', transform: 'translateY(-50%)', display: 'flex', alignItems: 'center', gap: '3px' }}>
                                                <button
                                                    type="button"
                                                    onClick={() => handleAddSearchNumber(inlineSearch)}
                                                    style={{
                                                        border: isExcludeMode ? '1px solid rgba(239, 68, 68, 0.5)' : '1px solid rgba(245, 158, 11, 0.4)',
                                                        background: isExcludeMode ? 'rgba(239, 68, 68, 0.2)' : 'rgba(245, 158, 11, 0.2)',
                                                        color: isExcludeMode ? '#ef4444' : '#f59e0b',
                                                        borderRadius: '4px',
                                                        padding: '1px 6px',
                                                        fontSize: '0.68rem',
                                                        fontWeight: 600,
                                                        cursor: 'pointer',
                                                        lineHeight: '18px'
                                                    }}
                                                    title={isExcludeMode ? "เพิ่มในรายการยกเว้น (หรือกด Enter)" : "เพิ่มเป็นปุ่มกรองเลข (หรือกด Enter)"}
                                                >
                                                    + เพิ่ม
                                                </button>
                                                <button 
                                                    className="search-clear-btn" 
                                                    onClick={() => setInlineSearch('')}
                                                    style={{ position: 'static', transform: 'none', padding: '0 2px' }}
                                                >
                                                    <FiX />
                                                </button>
                                            </div>
                                        )}
                                    </div>

                                    {/* Search Filter Mode Segmented Control: แสดงเฉพาะ vs ไม่เอา (ยกเว้น) */}
                                    <div style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        borderRadius: '6px',
                                        border: '1px solid var(--color-border)',
                                        background: 'rgba(255, 255, 255, 0.04)',
                                        padding: '2px',
                                        height: '32px',
                                        boxSizing: 'border-box'
                                    }}>
                                        <button
                                            type="button"
                                            onClick={() => setInlineSearchMode('include')}
                                            style={{
                                                padding: '2px 9px',
                                                fontSize: '0.78rem',
                                                fontWeight: !isExcludeMode ? 600 : 400,
                                                color: !isExcludeMode ? '#f59e0b' : 'var(--color-text-muted, #94a3b8)',
                                                background: !isExcludeMode ? 'rgba(245, 158, 11, 0.2)' : 'transparent',
                                                border: !isExcludeMode ? '1px solid rgba(245, 158, 11, 0.5)' : '1px solid transparent',
                                                borderRadius: '4px',
                                                cursor: 'pointer',
                                                transition: 'all 0.15s ease',
                                                whiteSpace: 'nowrap'
                                            }}
                                            title="เลือกเฉพาะรายการที่ตรงกับเลขหรือโน๊ตที่ระบุ"
                                        >
                                            เลือก
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setInlineSearchMode('exclude')}
                                            style={{
                                                padding: '2px 9px',
                                                fontSize: '0.78rem',
                                                fontWeight: isExcludeMode ? 600 : 400,
                                                color: isExcludeMode ? '#ef4444' : 'var(--color-text-muted, #94a3b8)',
                                                background: isExcludeMode ? 'rgba(239, 68, 68, 0.2)' : 'transparent',
                                                border: isExcludeMode ? '1px solid rgba(239, 68, 68, 0.5)' : '1px solid transparent',
                                                borderRadius: '4px',
                                                cursor: 'pointer',
                                                transition: 'all 0.15s ease',
                                                whiteSpace: 'nowrap'
                                            }}
                                            title="ไม่เลือก/ยกเว้นรายการที่ตรงกับเลขหรือโน๊ตที่ระบุ (ซ่อนออกไป)"
                                        >
                                            🚫 ไม่เลือก
                                        </button>
                                    </div>

                                    <label
                                        style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '0.35rem',
                                            fontSize: '0.78rem',
                                            color: inlineIsCompositeSearch ? '#f59e0b' : 'var(--color-text-muted, #94a3b8)',
                                            cursor: 'pointer',
                                            whiteSpace: 'nowrap',
                                            userSelect: 'none',
                                            padding: '4px 10px',
                                            height: '32px',
                                            borderRadius: '6px',
                                            background: inlineIsCompositeSearch ? 'rgba(245, 158, 11, 0.15)' : 'rgba(255, 255, 255, 0.05)',
                                            border: inlineIsCompositeSearch ? '1px solid rgba(245, 158, 11, 0.5)' : '1px solid rgba(255, 255, 255, 0.12)',
                                            transition: 'all 0.15s ease'
                                        }}
                                        title="ค้นหาเลขที่มีเลขที่ค้นหาประกอบอยู่ครบทุกตัว (เช่น ค้น 123 จะเจอ 123, 321, 1243, 2513)"
                                    >
                                        <input
                                            type="checkbox"
                                            checked={inlineIsCompositeSearch}
                                            onChange={(e) => setInlineIsCompositeSearch(e.target.checked)}
                                            style={{ cursor: 'pointer', accentColor: '#f59e0b' }}
                                        />
                                        <span style={{ fontWeight: inlineIsCompositeSearch ? 600 : 400 }}>เลขประกอบ</span>
                                    </label>
                                </div>

                                {/* Active Number Search Chips */}
                                {inlineSearchNumbers.length > 0 && (
                                    <div 
                                        style={{
                                            display: 'flex',
                                            flexWrap: 'wrap',
                                            alignItems: 'center',
                                            gap: '0.35rem',
                                            padding: '3px 0 4px 0',
                                            borderBottom: isExcludeMode
                                                ? '1px dashed rgba(239, 68, 68, 0.3)'
                                                : '1px dashed rgba(255, 255, 255, 0.08)'
                                        }}
                                    >
                                        <span 
                                            style={{ 
                                                fontSize: '0.73rem', 
                                                color: isExcludeMode ? '#ef4444' : 'var(--color-text-muted, #94a3b8)',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '0.2rem',
                                                marginRight: '2px',
                                                fontWeight: isExcludeMode ? 600 : 400
                                            }}
                                        >
                                            {isExcludeMode ? (
                                                <FiSlash size={11} style={{ color: '#ef4444' }} />
                                            ) : (
                                                <FiTag size={11} style={{ color: '#f59e0b' }} />
                                            )}
                                            <span>
                                                {isExcludeMode
                                                    ? `ยกเว้น (${inlineSearchNumbers.length}):`
                                                    : `เลขที่กรอง (${inlineSearchNumbers.length}):`}
                                            </span>
                                        </span>

                                        {inlineSearchNumbers.map(num => (
                                            <div
                                                key={num}
                                                style={{
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '0.35rem',
                                                    padding: '2px 8px',
                                                    borderRadius: '16px',
                                                    fontSize: '0.75rem',
                                                    fontWeight: 600,
                                                    fontFamily: 'monospace, sans-serif',
                                                    border: isExcludeMode ? '1px solid rgba(239, 68, 68, 0.5)' : '1px solid rgba(245, 158, 11, 0.45)',
                                                    background: isExcludeMode ? 'rgba(239, 68, 68, 0.15)' : 'rgba(245, 158, 11, 0.14)',
                                                    color: isExcludeMode ? '#ef4444' : '#f59e0b',
                                                    userSelect: 'none'
                                                }}
                                            >
                                                <span>{num}</span>
                                                <button
                                                    type="button"
                                                    onClick={() => handleRemoveSearchNumber(num)}
                                                    style={{
                                                        border: 'none',
                                                        background: 'transparent',
                                                        color: isExcludeMode ? '#ef4444' : '#f59e0b',
                                                        cursor: 'pointer',
                                                        padding: '0 1px',
                                                        fontSize: '0.75rem',
                                                        lineHeight: 1,
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        opacity: 0.8
                                                    }}
                                                    title={`เอา ${num} ออกจากตัวกรอง`}
                                                    onMouseEnter={(e) => { e.currentTarget.style.opacity = '1' }}
                                                    onMouseLeave={(e) => { e.currentTarget.style.opacity = '0.8' }}
                                                >
                                                    ✕
                                                </button>
                                            </div>
                                        ))}

                                        <button
                                            type="button"
                                            onClick={handleClearSearchNumbers}
                                            style={{
                                                padding: '2px 7px',
                                                borderRadius: '12px',
                                                border: isExcludeMode ? '1px solid rgba(239, 68, 68, 0.3)' : '1px solid rgba(255, 255, 255, 0.15)',
                                                background: 'transparent',
                                                color: isExcludeMode ? '#ef4444' : 'var(--color-text-muted, #94a3b8)',
                                                fontSize: '0.7rem',
                                                cursor: 'pointer',
                                                transition: 'all 0.15s ease',
                                                marginLeft: 'auto'
                                            }}
                                            title="ล้างตัวกรองทั้งหมด"
                                        >
                                            {isExcludeMode ? 'ล้างรายการยกเว้น' : 'ล้างเลข'}
                                        </button>
                                    </div>
                                )}

                                <BetTypeChipsFilter
                                    lotteryType={round.lottery_type}
                                    selectedTypes={inlineSelectedBetTypes}
                                    onChange={setInlineSelectedBetTypes}
                                    collapsible
                                    defaultExpanded={false}
                                />
                            </div>

                            <div className="inline-tabs">
                                <button className={`inline-tab ${inlineTab === 'total' ? 'active' : ''}`} onClick={() => setInlineTab('total')}>
                                    ยอดรวม <span className="tab-count">({(() => {
                                        const grouped = {}
                                        inlineSubmissions.filter(s => !s.is_deleted).forEach(s => {
                                            const normalized = normalizeNumber(s.numbers, s.bet_type)
                                            const key = `${normalized}|${s.bet_type}`
                                            grouped[key] = true
                                        })
                                        return Object.keys(grouped).length
                                    })()})</span>
                                </button>
                                <button className={`inline-tab ${inlineTab === 'remaining' ? 'active' : ''}`} onClick={() => setInlineTab('remaining')}>
                                    ยอดเหลือ <span className="tab-count">({baseRemainingItems.length})</span>
                                </button>
                                <button className={`inline-tab ${inlineTab === 'excess' ? 'active' : ''}`} onClick={() => setInlineTab('excess')}>
                                    ยอดเกิน <span className="tab-count">({excessItems.length})</span>
                                </button>
                                <button className={`inline-tab ${inlineTab === 'transferred' ? 'active' : ''}`} onClick={() => setInlineTab('transferred')}>
                                    ยอดตีออก <span className="tab-count">({inlineTransfers.length})</span>
                                </button>
                            </div>
                            

                            {inlineLoading ? (
                                <div className="loading-state"><div className="spinner"></div></div>
                            ) : (
                                <>
                                    {inlineTab === 'total' && (
                                        <div className="inline-tab-content">
                                            {/* Member filter chips and actions */}
                                            <MemberChipsFilter
                                                memberFilterMode={memberFilterMode}
                                                onMemberFilterModeChange={(mode) => setMemberFilterMode(mode)}
                                                allMembersCount={allowedMembers.length}
                                                submittedMembersCount={[...new Set(inlineSubmissions.map(s => s.user_id))].length}
                                                selectedMembers={inlineSelectedMembers}
                                                onSelectedMembersChange={(members) => setInlineSelectedMembers(members)}
                                                mode={inlineMemberSelectMode}
                                                onModeChange={(mode) => setInlineMemberSelectMode(mode)}
                                                memberOptions={[
                                                    { label: 'ทุกคน (ล้างการเลือก)', value: 'all' },
                                                    ...(memberFilterMode === 'all'
                                                        ? allowedMembers.map(member => {
                                                              const name = member.full_name || member.email || 'ไม่ระบุ'
                                                              return { label: name, value: name }
                                                          })
                                                        : [...new Set(inlineSubmissions.map(s => s.profiles?.full_name || s.profiles?.email || 'ไม่ระบุ'))].map(name => ({
                                                              label: name,
                                                              value: name
                                                          }))
                                                    )
                                                ]}
                                                canWriteBet={canWriteBetForSelectedMember()}
                                                onWriteBet={handleOpenWriteBet}
                                                onCopy={handleCopyTotal}
                                                onExtend={() => {
                                                    const preselectedMember = (inlineSelectedMembers.length === 1 && inlineMemberSelectMode === 'include')
                                                        ? allowedMembers.find(m => (m.full_name || m.email) === inlineSelectedMembers[0])
                                                        : null
                                                    setTimeExtensionModal({
                                                        isOpen: true,
                                                        member: preselectedMember ? { id: preselectedMember.id, name: preselectedMember.full_name || preselectedMember.email, code: preselectedMember.member_code } : null
                                                    })
                                                }}
                                                isAnnounced={isAnnounced}
                                                hasSubmissions={inlineSubmissions.length > 0}
                                                canLayoff={!isAuditLocked}
                                                isLayoffMode={isTotalLayoffMode}
                                                onToggleLayoffMode={() => setIsTotalLayoffMode(prev => !prev)}
                                            />

                                            {isTotalLayoffMode ? (
                                                <TotalLayoffPanel
                                                    round={round}
                                                    items={filteredTotalLayoffItems}
                                                    isAuditLocked={isAuditLocked}
                                                    deductExistingTransfers={deductExistingTransfersInTotal}
                                                    onToggleDeductExistingTransfers={setDeductExistingTransfersInTotal}
                                                    selectedItems={selectedTotalLayoffItems}
                                                    onSelectedItemsChange={setSelectedTotalLayoffItems}
                                                    retainByType={totalRetainByType}
                                                    onRetainByTypeChange={setTotalRetainByType}
                                                    retainModeByType={totalRetainModeByType}
                                                    onRetainModeByTypeChange={setTotalRetainModeByType}
                                                    percentRounding={totalPercentRounding}
                                                    onPercentRoundingChange={setTotalPercentRounding}
                                                    maxCapByType={totalMaxCapByType}
                                                    onMaxCapByTypeChange={setTotalMaxCapByType}
                                                    isConvertTodToTop={isConvertTodToTopTotalActive}
                                                    onToggleConvertTodToTop={() => setIsConvertTodToTopTotalActive(prev => !prev)}
                                                    hasAny3Tod={baseTotalLayoffItems.some(i => i.bet_type === '3_tod')}
                                                    calculatedTransferItems={calculatedTotalTransferItems}
                                                    totalTransferAmount={totalTotalTransferAmount}
                                                    sortBy={totalLayoffSortBy}
                                                    sortOrder={totalLayoffSortOrder}
                                                    onToggleSort={handleToggleTotalLayoffSort}
                                                    onCopyItems={handleCopyRemainingItems}
                                                    onOpenTransferModal={handleOpenTotalTransferModal}
                                                />
                                            ) : (
                                            <>
                                                {/* Row 1: View mode toggle (รวม/ใบโพย) + Display mode toggle */}
                                                <div style={{ 
                                                    display: 'flex', 
                                                    justifyContent: 'space-between', 
                                                    alignItems: 'center',
                                                    gap: '0.5rem',
                                                    flexWrap: 'wrap'
                                                }}>
                                                    {/* View mode toggle: รวม / ใบโพย */}
                                                    <div style={{ 
                                                        display: 'flex', 
                                                        gap: '2px', 
                                                        background: 'var(--color-surface)', 
                                                        borderRadius: '8px', 
                                                        padding: '3px'
                                                    }}>
                                                        <button
                                                            onClick={() => setTotalViewMode('all')}
                                                            style={{
                                                                padding: '0.4rem 0.75rem',
                                                                borderRadius: '6px',
                                                                border: 'none',
                                                                background: totalViewMode === 'all' ? 'var(--color-primary)' : 'transparent',
                                                                color: totalViewMode === 'all' ? '#000' : 'var(--color-text-muted)',
                                                                fontSize: '0.8rem',
                                                                fontWeight: '500',
                                                                cursor: 'pointer',
                                                                transition: 'all 0.2s ease',
                                                                minWidth: '50px'
                                                            }}
                                                        >
                                                            รวม
                                                        </button>
                                                        <button
                                                            onClick={() => setTotalViewMode('bills')}
                                                            style={{
                                                                padding: '0.4rem 0.75rem',
                                                                borderRadius: '6px',
                                                                border: 'none',
                                                                background: totalViewMode === 'bills' ? 'var(--color-primary)' : 'transparent',
                                                                color: totalViewMode === 'bills' ? '#000' : 'var(--color-text-muted)',
                                                                fontSize: '0.8rem',
                                                                fontWeight: '500',
                                                                cursor: 'pointer',
                                                                transition: 'all 0.2s ease',
                                                                minWidth: '50px'
                                                            }}
                                                        >
                                                            ใบโพย
                                                        </button>
                                                    </div>
                                                    
                                                    {/* Display mode toggle - changes based on view mode */}
                                                    <div style={{ 
                                                        display: 'flex', 
                                                        gap: '2px', 
                                                        background: 'var(--color-surface)', 
                                                        borderRadius: '8px', 
                                                        padding: '3px'
                                                    }}>
                                                        {totalViewMode === 'all' ? (
                                                            <>
                                                                <button
                                                                    onClick={() => setDisplayMode('summary')}
                                                                    style={{
                                                                        padding: '0.4rem 0.6rem',
                                                                        borderRadius: '6px',
                                                                        border: 'none',
                                                                        background: displayMode === 'summary' ? 'var(--color-primary)' : 'transparent',
                                                                        color: displayMode === 'summary' ? '#000' : 'var(--color-text-muted)',
                                                                        fontSize: '0.8rem',
                                                                        fontWeight: '500',
                                                                        cursor: 'pointer',
                                                                        transition: 'all 0.2s ease'
                                                                    }}
                                                                    title="แสดงแบบย่อตามที่ป้อน"
                                                                >
                                                                    ย่อ
                                                                </button>
                                                                <button
                                                                    onClick={() => setDisplayMode('detailed')}
                                                                    style={{
                                                                        padding: '0.4rem 0.6rem',
                                                                        borderRadius: '6px',
                                                                        border: 'none',
                                                                        background: displayMode === 'detailed' ? 'var(--color-primary)' : 'transparent',
                                                                        color: displayMode === 'detailed' ? '#000' : 'var(--color-text-muted)',
                                                                        fontSize: '0.8rem',
                                                                        fontWeight: '500',
                                                                        cursor: 'pointer',
                                                                        transition: 'all 0.2s ease'
                                                                    }}
                                                                    title="แสดงเต็มทุกรายการ"
                                                                >
                                                                    เต็ม
                                                                </button>
                                                                <button
                                                                    onClick={() => setDisplayMode('grouped')}
                                                                    style={{
                                                                        padding: '0.4rem 0.6rem',
                                                                        borderRadius: '6px',
                                                                        border: 'none',
                                                                        background: displayMode === 'grouped' ? 'var(--color-primary)' : 'transparent',
                                                                        color: displayMode === 'grouped' ? '#000' : 'var(--color-text-muted)',
                                                                        fontSize: '0.8rem',
                                                                        fontWeight: '500',
                                                                        cursor: 'pointer',
                                                                        transition: 'all 0.2s ease'
                                                                    }}
                                                                    title="รวมเลขที่เหมือนกัน"
                                                                >
                                                                    รวมเลข
                                                                </button>
                                                            </>
                                                        ) : (
                                                            <>
                                                                <button
                                                                    onClick={() => setBillDisplayMode('summary')}
                                                                    style={{
                                                                        padding: '0.4rem 0.75rem',
                                                                        borderRadius: '6px',
                                                                        border: 'none',
                                                                        background: billDisplayMode === 'summary' ? 'var(--color-primary)' : 'transparent',
                                                                        color: billDisplayMode === 'summary' ? '#000' : 'var(--color-text-muted)',
                                                                        fontSize: '0.8rem',
                                                                        fontWeight: '500',
                                                                        cursor: 'pointer',
                                                                        transition: 'all 0.2s ease',
                                                                        minWidth: '50px'
                                                                    }}
                                                                    title="แสดงแบบย่อตามที่ป้อน"
                                                                >
                                                                    ย่อ
                                                                </button>
                                                                <button
                                                                    onClick={() => setBillDisplayMode('detailed')}
                                                                    style={{
                                                                        padding: '0.4rem 0.75rem',
                                                                        borderRadius: '6px',
                                                                        border: 'none',
                                                                        background: billDisplayMode === 'detailed' ? 'var(--color-primary)' : 'transparent',
                                                                        color: billDisplayMode === 'detailed' ? '#000' : 'var(--color-text-muted)',
                                                                        fontSize: '0.8rem',
                                                                        fontWeight: '500',
                                                                        cursor: 'pointer',
                                                                        transition: 'all 0.2s ease',
                                                                        minWidth: '50px'
                                                                    }}
                                                                    title="แสดงเต็มทุกรายการ"
                                                                >
                                                                    เต็ม
                                                                </button>
                                                            </>
                                                        )}
                                                    </div>
                                                    
                                                    {/* Sort toggle - different for bills vs all view */}
                                                    {totalViewMode === 'bills' ? (
                                                        <>
                                                            {/* Bill sort by time */}
                                                            <div style={{ 
                                                                display: 'flex', 
                                                                gap: '2px', 
                                                                background: 'var(--color-surface)', 
                                                                borderRadius: '8px', 
                                                                padding: '3px'
                                                            }}>
                                                                <button
                                                                    onClick={() => setBillSortOrder(billSortOrder === 'desc' ? 'asc' : 'desc')}
                                                                    style={{
                                                                        padding: '0.4rem 0.6rem',
                                                                        borderRadius: '6px',
                                                                        border: 'none',
                                                                        background: 'var(--color-primary)',
                                                                        color: '#000',
                                                                        fontSize: '0.8rem',
                                                                        fontWeight: '500',
                                                                        cursor: 'pointer',
                                                                        transition: 'all 0.2s ease'
                                                                    }}
                                                                    title="เรียงใบโพยตามเวลา"
                                                                >
                                                                    เวลา {billSortOrder === 'desc' ? '↓' : '↑'}
                                                                </button>
                                                            </div>
                                                            {/* Item sort inside bills - 2 toggle buttons */}
                                                            <div style={{ 
                                                                display: 'flex', 
                                                                gap: '2px', 
                                                                background: 'var(--color-surface)', 
                                                                borderRadius: '8px', 
                                                                padding: '3px'
                                                            }}>
                                                                <button
                                                                    onClick={() => setItemSortMode(itemSortMode === 'asc' ? 'desc' : 'asc')}
                                                                    style={{
                                                                        padding: '0.4rem 0.5rem',
                                                                        borderRadius: '6px',
                                                                        border: 'none',
                                                                        background: (itemSortMode === 'asc' || itemSortMode === 'desc') ? 'var(--color-primary)' : 'transparent',
                                                                        color: (itemSortMode === 'asc' || itemSortMode === 'desc') ? '#000' : 'var(--color-text-muted)',
                                                                        fontSize: '0.75rem',
                                                                        fontWeight: '500',
                                                                        cursor: 'pointer',
                                                                        transition: 'all 0.2s ease'
                                                                    }}
                                                                    title={itemSortMode === 'asc' ? 'เรียงเลขน้อยไปมาก' : 'เรียงเลขมากไปน้อย'}
                                                                >
                                                                    เลข {(itemSortMode === 'asc' || itemSortMode === 'desc') ? (itemSortMode === 'asc' ? '↑' : '↓') : ''}
                                                                </button>
                                                                <button
                                                                    onClick={() => setItemSortMode(itemSortMode === 'original' ? 'original_rev' : 'original')}
                                                                    style={{
                                                                        padding: '0.4rem 0.5rem',
                                                                        borderRadius: '6px',
                                                                        border: 'none',
                                                                        background: (itemSortMode === 'original' || itemSortMode === 'original_rev') ? 'var(--color-primary)' : 'transparent',
                                                                        color: (itemSortMode === 'original' || itemSortMode === 'original_rev') ? '#000' : 'var(--color-text-muted)',
                                                                        fontSize: '0.75rem',
                                                                        fontWeight: '500',
                                                                        cursor: 'pointer',
                                                                        transition: 'all 0.2s ease'
                                                                    }}
                                                                    title={itemSortMode === 'original' ? 'เรียงตามที่ป้อน (บนลงล่าง)' : 'เรียงตามที่ป้อน (ล่างขึ้นบน)'}
                                                                >
                                                                    ป้อน {(itemSortMode === 'original' || itemSortMode === 'original_rev') ? (itemSortMode === 'original' ? '↓' : '↑') : ''}
                                                                </button>
                                                            </div>
                                                        </>
                                                    ) : (
                                                        <div style={{ 
                                                            display: 'flex', 
                                                            gap: '2px', 
                                                            background: 'var(--color-surface)', 
                                                            borderRadius: '8px', 
                                                            padding: '3px'
                                                        }}>
                                                            <button
                                                                onClick={() => {
                                                                    if (allViewSortBy === 'time') {
                                                                        setAllViewSortOrder(allViewSortOrder === 'desc' ? 'asc' : 'desc')
                                                                    } else {
                                                                        setAllViewSortBy('time')
                                                                        setAllViewSortOrder('desc')
                                                                    }
                                                                }}
                                                                style={{
                                                                    padding: '0.4rem 0.6rem',
                                                                    borderRadius: '6px',
                                                                    border: 'none',
                                                                    background: allViewSortBy === 'time' ? 'var(--color-primary)' : 'transparent',
                                                                    color: allViewSortBy === 'time' ? '#000' : 'var(--color-text-muted)',
                                                                    fontSize: '0.8rem',
                                                                    fontWeight: '500',
                                                                    cursor: 'pointer',
                                                                    transition: 'all 0.2s ease'
                                                                }}
                                                                title="เรียงตามเวลา"
                                                            >
                                                                เวลา {allViewSortBy === 'time' && (allViewSortOrder === 'desc' ? '↓' : '↑')}
                                                            </button>
                                                            <button
                                                                onClick={() => {
                                                                    if (allViewSortBy === 'number') {
                                                                        setAllViewSortOrder(allViewSortOrder === 'asc' ? 'desc' : 'asc')
                                                                    } else {
                                                                        setAllViewSortBy('number')
                                                                        setAllViewSortOrder('asc')
                                                                    }
                                                                }}
                                                                style={{
                                                                    padding: '0.4rem 0.6rem',
                                                                    borderRadius: '6px',
                                                                    border: 'none',
                                                                    background: allViewSortBy === 'number' ? 'var(--color-primary)' : 'transparent',
                                                                    color: allViewSortBy === 'number' ? '#000' : 'var(--color-text-muted)',
                                                                    fontSize: '0.8rem',
                                                                    fontWeight: '500',
                                                                    cursor: 'pointer',
                                                                    transition: 'all 0.2s ease'
                                                                }}
                                                                title="เรียงตามเลข"
                                                            >
                                                                เลข {allViewSortBy === 'number' && (allViewSortOrder === 'asc' ? '↑' : '↓')}
                                                            </button>
                                                            <button
                                                                onClick={() => {
                                                                    if (allViewSortBy === 'amount') {
                                                                        setAllViewSortOrder(allViewSortOrder === 'desc' ? 'asc' : 'desc')
                                                                    } else {
                                                                        setAllViewSortBy('amount')
                                                                        setAllViewSortOrder('desc')
                                                                    }
                                                                }}
                                                                style={{
                                                                    padding: '0.4rem 0.6rem',
                                                                    borderRadius: '6px',
                                                                    border: 'none',
                                                                    background: allViewSortBy === 'amount' ? 'var(--color-primary)' : 'transparent',
                                                                    color: allViewSortBy === 'amount' ? '#000' : 'var(--color-text-muted)',
                                                                    fontSize: '0.8rem',
                                                                    fontWeight: '500',
                                                                    cursor: 'pointer',
                                                                    transition: 'all 0.2s ease'
                                                                }}
                                                                title="เรียงตามจำนวนเงิน"
                                                            >
                                                                เงิน {allViewSortBy === 'amount' && (allViewSortOrder === 'desc' ? '↓' : '↑')}
                                                            </button>
                                                        </div>
                                                    )}
                                                </div>

                                            {/* แสดงผลแบบตาราง 2 แถว: หัวข้อ + ค่า */}
                                            {(() => {
                                                const filtered = inlineSubmissions.filter(s => {
                                                    if (s.is_deleted) return false
                                                    const userName = s.profiles?.full_name || s.profiles?.email || 'ไม่ระบุ'
                                                    if (!isMemberMatched(userName, inlineSelectedMembers, inlineMemberSelectMode)) return false
                                                    if (!isBetTypeMatched(s.bet_type, inlineSelectedBetTypes)) return false
                                                    if (isSearchActive && !isSubmissionSearchMatched({
                                                        numbers: s.numbers,
                                                        note: s.bill_note,
                                                        billId: s.bill_id,
                                                        searchTargets: activeSearchNumbers,
                                                        isComposite: inlineIsCompositeSearch,
                                                        searchMode: inlineSearchMode
                                                    })) return false
                                                    return true
                                                })
                                                const currentMode = totalViewMode === 'bills' ? billDisplayMode : displayMode
                                                let itemCount = filtered.length
                                                if (currentMode === 'summary') {
                                                    const entries = new Set()
                                                    filtered.forEach(s => entries.add(s.entry_id || s.id))
                                                    itemCount = entries.size
                                                } else if (currentMode === 'grouped') {
                                                    const grouped = {}
                                                    filtered.forEach(s => {
                                                        const key = `${normalizeNumber(s.numbers, s.bet_type)}|${s.bet_type}`
                                                        if (!grouped[key]) grouped[key] = true
                                                    })
                                                    itemCount = Object.keys(grouped).length
                                                }
                                                const totalAmount = filtered.reduce((sum, s) => sum + s.amount, 0)
                                                const totalCommission = filtered.reduce((sum, s) => sum + getCommission(s), 0)
                                                let totalPayout = 0
                                                if (isAnnounced) {
                                                    filtered.forEach(s => {
                                                        const wi = getWinInfo(s)
                                                        if (wi) totalPayout += wi.payout
                                                    })
                                                }
                                                const roundedTotalAmount = Math.round(totalAmount)
                                                const roundedTotalCommission = Math.round(totalCommission)
                                                const roundedNet = roundedTotalAmount - roundedTotalCommission
                                                const roundedTotalPayout = Math.round(totalPayout)
                                                const profit = roundedNet - roundedTotalPayout
                                                const cellLeftStyle = { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', justifyContent: 'center', textAlign: 'left', gap: '0.15rem', minWidth: 0 }
                                                const cellCenterStyle = { display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', gap: '0.15rem', minWidth: 0 }
                                                const cellRightStyle = { display: 'flex', flexDirection: 'column', alignItems: 'flex-end', justifyContent: 'center', textAlign: 'right', gap: '0.15rem', minWidth: 0 }
                                                const lblStyle = { fontSize: '0.78rem', color: 'var(--color-text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontWeight: 500 }
                                                const valStyle = { fontSize: '1rem', fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }
                                                return (
                                                    <div style={{ 
                                                        display: 'flex',
                                                        flexDirection: 'column',
                                                        gap: '0.55rem',
                                                        background: 'var(--color-surface)',
                                                        border: '1px solid var(--color-border)',
                                                        borderRadius: 'var(--radius-md)',
                                                        padding: '0.75rem 0.75rem',
                                                        marginBottom: '0.75rem'
                                                    }}>
                                                        {/* Row 1: ยอดรวม (ซ้าย) | ค่าคอม (กลาง) | เหลือรับ (ขวา) */}
                                                        <div style={{
                                                            display: 'grid',
                                                            gridTemplateColumns: 'repeat(3, 1fr)',
                                                            gap: '0.4rem',
                                                            alignItems: 'center'
                                                        }}>
                                                            <div style={cellLeftStyle}>
                                                                <span style={{ ...lblStyle, textAlign: 'left' }}>ยอดรวม</span>
                                                                <span style={{ ...valStyle, textAlign: 'left', color: 'var(--color-success)' }}>
                                                                    +{round.currency_symbol}{roundedTotalAmount.toLocaleString()}
                                                                </span>
                                                            </div>
                                                            <div style={cellCenterStyle}>
                                                                <span style={{ ...lblStyle, textAlign: 'center' }}>ค่าคอม</span>
                                                                <span style={{ ...valStyle, textAlign: 'center', color: 'var(--color-danger)' }}>
                                                                    -{round.currency_symbol}{roundedTotalCommission.toLocaleString()}
                                                                </span>
                                                            </div>
                                                            <div style={cellRightStyle}>
                                                                <span style={{ ...lblStyle, textAlign: 'right' }}>เหลือรับ</span>
                                                                <span style={{ ...valStyle, textAlign: 'right', color: 'var(--color-success)' }}>
                                                                    +{round.currency_symbol}{roundedNet.toLocaleString()}
                                                                </span>
                                                            </div>
                                                        </div>

                                                        {/* Row 2: ถูกรางวัล (เสมอซ้ายบน) | กำไร (เสมอขวาบน) */}
                                                        <div style={{
                                                            display: 'flex',
                                                            justifyContent: 'space-between',
                                                            alignItems: 'center',
                                                            gap: '0.5rem',
                                                            paddingTop: '0.55rem',
                                                            borderTop: '1px dashed var(--color-border)'
                                                        }}>
                                                            <div style={cellLeftStyle}>
                                                                <span style={{ ...lblStyle, textAlign: 'left' }}>ถูกรางวัล</span>
                                                                <span style={{ ...valStyle, textAlign: 'left', color: roundedTotalPayout > 0 ? 'var(--color-danger)' : 'var(--color-text-muted)' }}>
                                                                    {roundedTotalPayout > 0 ? `-${round.currency_symbol}${roundedTotalPayout.toLocaleString()}` : `${round.currency_symbol}0`}
                                                                </span>
                                                            </div>
                                                            <div style={cellRightStyle}>
                                                                <span style={{ ...lblStyle, textAlign: 'right' }}>กำไร</span>
                                                                <span style={{ ...valStyle, textAlign: 'right', color: profit >= 0 ? 'var(--color-success)' : 'var(--color-danger)' }}>
                                                                    {profit >= 0 ? '+' : '-'}{round.currency_symbol}{Math.abs(profit).toLocaleString()}
                                                                </span>
                                                            </div>
                                                        </div>
                                                    </div>
                                                )
                                            })()}

                                            {/* View Mode: ทั้งหมด (รวมเลข) */}
                                            {totalViewMode === 'all' && (
                                                <div className="inline-table-wrap">
                                                    {(() => {
                                                        // Pre-calculate filteredData for action row - must match table display logic
                                                        let preFilteredData = inlineSubmissions.filter(s => {
                                                            const userName = s.profiles?.full_name || s.profiles?.email || 'ไม่ระบุ'
                                                            if (!isMemberMatched(userName, inlineSelectedMembers, inlineMemberSelectMode)) return false
                                                            if (!isBetTypeMatched(s.bet_type, inlineSelectedBetTypes)) return false
                                                            if (isSearchActive && !isSubmissionSearchMatched({
                                                        numbers: s.numbers,
                                                        note: s.bill_note,
                                                        billId: s.bill_id,
                                                        searchTargets: activeSearchNumbers,
                                                        isComposite: inlineIsCompositeSearch,
                                                        searchMode: inlineSearchMode
                                                    })) return false
                                                            return true
                                                        })
                                                        
                                                        // Apply same grouping logic as table display
                                                        let processedData = preFilteredData
                                                        if (displayMode === 'summary') {
                                                            const byEntry = {}
                                                            preFilteredData.forEach(s => {
                                                                const entryId = s.entry_id || s.id
                                                                if (!byEntry[entryId]) {
                                                                    byEntry[entryId] = {
                                                                        id: entryId,
                                                                        numbers: s.display_numbers || s.numbers,
                                                                        bet_type: s.bet_type,
                                                                        display_bet_type: s.display_bet_type || BET_TYPES_BY_LOTTERY[round.lottery_type]?.[s.bet_type]?.label || BET_TYPES[s.bet_type] || s.bet_type,
                                                                        amount: 0,
                                                                        display_amount: s.display_amount,
                                                                        count: 0,
                                                                        ids: [],
                                                                        created_at: s.created_at
                                                                    }
                                                                }
                                                                byEntry[entryId].amount += s.amount
                                                                byEntry[entryId].count += 1
                                                                byEntry[entryId].ids.push(s.id)
                                                            })
                                                            processedData = Object.values(byEntry)
                                                        } else if (displayMode === 'grouped') {
                                                            const grouped = {}
                                                            preFilteredData.forEach(s => {
                                                                const normalizedNumbers = normalizeNumber(s.numbers, s.bet_type)
                                                                const key = `${normalizedNumbers}|${s.bet_type}`
                                                                if (!grouped[key]) {
                                                                    grouped[key] = { numbers: normalizedNumbers, originalNumbers: [s.numbers], bet_type: s.bet_type, amount: 0, count: 0, id: key, ids: [], created_at: s.created_at }
                                                                } else {
                                                                    if (!grouped[key].originalNumbers.includes(s.numbers)) grouped[key].originalNumbers.push(s.numbers)
                                                                }
                                                                grouped[key].amount += s.amount
                                                                grouped[key].count += 1
                                                                grouped[key].ids.push(s.id)
                                                            })
                                                            processedData = Object.values(grouped)
                                                        }
                                                        
                                                        const preUseGroupedIds = displayMode === 'summary' || displayMode === 'grouped'
                                                        const preAllIds = preUseGroupedIds ? processedData.flatMap(g => g.ids) : processedData.map(s => s.id)
                                                        const hasEditableMemberPre = !isOpen && preFilteredData.some(sub => canEditBillForUser(sub.user_id))
                                                        const canBulkEditPre = isOpen || hasEditableMemberPre
                                                        const displayCount = processedData.length

                                                        return (
                                                            <>
                                                                {/* Action Row - เลือกทั้งหมด/ลบ/คัดลอก (moved above table) */}
                                                                {processedData.length > 0 && (
                                                                    <div style={{ 
                                                                        display: 'flex', 
                                                                        alignItems: 'center', 
                                                                        gap: '0.75rem', 
                                                                        padding: '0.5rem 0.75rem',
                                                                        background: 'var(--color-surface)',
                                                                        borderRadius: '0.5rem 0.5rem 0 0',
                                                                        borderBottom: '1px solid var(--color-border)',
                                                                        flexWrap: 'wrap'
                                                                    }}>
                                                                        <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                                                                            <input 
                                                                                type="checkbox" 
                                                                                checked={preAllIds.length > 0 && preAllIds.every(id => selectedItems[id])}
                                                                                onChange={() => toggleSelectAllItems(preAllIds)}
                                                                                style={{ width: '16px', height: '16px' }}
                                                                            />
                                                                            <span style={{ fontSize: '0.85rem' }}>เลือกทั้งหมด</span>
                                                                        </label>
                                                                        {getSelectedItemsCount(preAllIds) > 0 && (
                                                                            <button 
                                                                                className="btn btn-danger btn-sm"
                                                                                onClick={() => handleDeleteSelectedItems(preAllIds)}
                                                                                disabled={deletingItems}
                                                                                style={{ fontSize: '0.8rem', padding: '0.25rem 0.5rem' }}
                                                                            >
                                                                                <FiTrash2 /> ลบ ({getSelectedItemsCount(preAllIds)})
                                                                            </button>
                                                                        )}
                                                                        {/* Copy button - always visible */}
                                                                        <button 
                                                                            className="btn btn-sm"
                                                                            onClick={() => handleCopySelectedItems(processedData, getSelectedItemsCount(preAllIds) > 0 ? preAllIds.filter(id => selectedItems[id]) : preAllIds)}
                                                                            style={{ 
                                                                                fontSize: '0.8rem', 
                                                                                padding: '0.25rem 0.5rem',
                                                                                background: 'var(--color-primary)',
                                                                                color: 'white'
                                                                            }}
                                                                        >
                                                                            <FiCopy /> คัดลอก ({getSelectedItemsCount(preAllIds) > 0 ? getSelectedItemsCount(preAllIds) : displayCount})
                                                                        </button>
                                                                    </div>
                                                                )}
                                                            </>
                                                        )
                                                    })()}
                                                    <table className="inline-table">
                                                        <thead>
                                                            <tr>
                                                                <th style={{ width: '30px' }}></th>
                                                                <th>เลข</th>
                                                                {displayMode !== 'summary' && <th>ประเภท</th>}
                                                                <th style={{ textAlign: 'right' }}>จำนวน</th>
                                                                {displayMode === 'detailed' && <th style={{ textAlign: 'right' }}>จ่าย</th>}
                                                            </tr>
                                                        </thead>
                                                        <tbody>
                                                            {(() => {
                                                                let filteredData = inlineSubmissions.filter(s => {
                                                                    const userName = s.profiles?.full_name || s.profiles?.email || 'ไม่ระบุ'
                                                                    if (!isMemberMatched(userName, inlineSelectedMembers, inlineMemberSelectMode)) return false
                                                                    if (!isBetTypeMatched(s.bet_type, inlineSelectedBetTypes)) return false
                                                                    if (isSearchActive && !isSubmissionSearchMatched({
                                                        numbers: s.numbers,
                                                        note: s.bill_note,
                                                        billId: s.bill_id,
                                                        searchTargets: activeSearchNumbers,
                                                        isComposite: inlineIsCompositeSearch,
                                                        searchMode: inlineSearchMode
                                                    })) return false
                                                                    return true
                                                                })

                                                                // Display mode logic:
                                                                // 'summary' = แสดงแบบย่อตาม entry_id (ตามที่ป้อน)
                                                                // 'detailed' = แสดงเต็มทุกรายการไม่รวม
                                                                // 'grouped' = แสดงเต็มรวมเลขที่เหมือนกัน
                                                                
                                                                if (displayMode === 'summary') {
                                                                    // Group by entry_id to show as entered
                                                                    const byEntry = {}
                                                                    filteredData.forEach(s => {
                                                                        const entryId = s.entry_id || s.id
                                                                        if (!byEntry[entryId]) {
                                                                            byEntry[entryId] = {
                                                                                id: entryId,
                                                                                numbers: s.display_numbers || s.numbers,
                                                                                bet_type: s.bet_type,
                                                                                display_bet_type: s.display_bet_type || BET_TYPES_BY_LOTTERY[round.lottery_type]?.[s.bet_type]?.label || BET_TYPES[s.bet_type] || s.bet_type,
                                                                                amount: 0,
                                                                                display_amount: s.display_amount,
                                                                                count: 0,
                                                                                ids: [],
                                                                                created_at: s.created_at
                                                                            }
                                                                        }
                                                                        byEntry[entryId].amount += s.amount
                                                                        byEntry[entryId].count += 1
                                                                        byEntry[entryId].ids.push(s.id)
                                                                    })
                                                                    // Sort by created_at to maintain original order
                                                                    filteredData = Object.values(byEntry).sort((a, b) => 
                                                                        new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
                                                                    )
                                                                } else if (displayMode === 'grouped') {
                                                                    // Group by normalized numbers + bet_type
                                                                    const grouped = {}
                                                                    filteredData.forEach(s => {
                                                                        const normalizedNumbers = normalizeNumber(s.numbers, s.bet_type)
                                                                        const key = `${normalizedNumbers}|${s.bet_type}`
                                                                        if (!grouped[key]) {
                                                                            grouped[key] = { numbers: normalizedNumbers, originalNumbers: [s.numbers], bet_type: s.bet_type, amount: 0, count: 0, id: key, ids: [], created_at: s.created_at, min_payout_percent: null }
                                                                        } else {
                                                                            if (!grouped[key].originalNumbers.includes(s.numbers)) grouped[key].originalNumbers.push(s.numbers)
                                                                        }
                                                                        grouped[key].amount += s.amount
                                                                        grouped[key].count += 1
                                                                        grouped[key].ids.push(s.id)
                                                                        if (s.actual_payout_percent != null && s.actual_payout_percent < 100) {
                                                                            if (grouped[key].min_payout_percent == null || s.actual_payout_percent < grouped[key].min_payout_percent) {
                                                                                grouped[key].min_payout_percent = s.actual_payout_percent
                                                                            }
                                                                        }
                                                                    })
                                                                    filteredData = Object.values(grouped)
                                                                }
                                                                // 'detailed' mode: keep filteredData as-is (individual submissions)
                                                                
                                                                // Sort based on allViewSortBy and allViewSortOrder
                                                                filteredData = [...filteredData].sort((a, b) => {
                                                                    if (allViewSortBy === 'time') {
                                                                        const timeA = new Date(a.created_at).getTime()
                                                                        const timeB = new Date(b.created_at).getTime()
                                                                        return allViewSortOrder === 'desc' ? timeB - timeA : timeA - timeB
                                                                    } else if (allViewSortBy === 'number') {
                                                                        const numA = a.numbers || ''
                                                                        const numB = b.numbers || ''
                                                                        // Group by digit count first, then sort within groups
                                                                        const digitDiff = numA.length - numB.length
                                                                        if (digitDiff !== 0) {
                                                                            return allViewSortOrder === 'asc' ? digitDiff : -digitDiff
                                                                        }
                                                                        // Same digit count, sort by number value
                                                                        const comparison = numA.localeCompare(numB, undefined, { numeric: true })
                                                                        return allViewSortOrder === 'asc' ? comparison : -comparison
                                                                    } else if (allViewSortBy === 'amount') {
                                                                        const amtA = a.amount || 0
                                                                        const amtB = b.amount || 0
                                                                        return allViewSortOrder === 'desc' ? amtB - amtA : amtA - amtB
                                                                    }
                                                                    return 0
                                                                })

                                                                const isSetBasedLottery = ['lao', 'hanoi'].includes(round.lottery_type)
                                                                const setPrice = round?.set_prices?.['4_top'] || 120
                                                                const useGroupedIds = displayMode === 'summary' || displayMode === 'grouped'
                                                                const allIds = useGroupedIds ? filteredData.flatMap(g => g.ids) : filteredData.map(s => s.id)

                                                                // Check if any member in the filtered data hasn't changed password (for closed/announced rounds)
                                                                const hasEditableMember = !isOpen && filteredData.some(sub => canEditBillForUser(sub.user_id))
                                                                const canBulkEdit = isOpen || hasEditableMember

                                                                return (
                                                                    <>
                                                                        {filteredData.map(sub => {
                                                                            const isSet4Digit = sub.bet_type === '4_set' || sub.bet_type === '4_top'
                                                                            const setCount = isSetBasedLottery && isSet4Digit ? Math.ceil(sub.amount / setPrice) : 0
                                                                            const itemIds = useGroupedIds ? sub.ids : [sub.id]
                                                                            const isSelected = itemIds.some(id => selectedItems[id])

                                                                            // Display label based on mode
                                                                            let displayLabel = BET_TYPES_BY_LOTTERY[round.lottery_type]?.[sub.bet_type]?.label || BET_TYPES[sub.bet_type] || sub.bet_type
                                                                            if (displayMode === 'summary' && sub.display_bet_type) {
                                                                                displayLabel = sub.display_bet_type
                                                                            }

                                                                            const isCancelled = sub.is_deleted
                                                                            return (
                                                                                <tr key={sub.id} style={{ background: isSelected ? 'rgba(239, 68, 68, 0.1)' : (isCancelled ? 'rgba(239, 68, 68, 0.06)' : 'transparent'), opacity: isCancelled ? 0.65 : 1 }}>
                                                                                    <td>
                                                                                        <input 
                                                                                            type="checkbox" 
                                                                                            checked={itemIds.every(id => selectedItems[id])}
                                                                                            onChange={() => itemIds.forEach(id => toggleSelectItem(id))}
                                                                                            style={{ width: '16px', height: '16px' }}
                                                                                        />
                                                                                    </td>
                                                                                    <td className="number-cell">
                                                                                        <div className="number-value" style={{ textDecoration: isCancelled ? 'line-through' : 'none' }}>
                                                                                            {sub.numbers}
                                                                                            {isCancelled && <span style={{ color: '#ef4444', fontSize: '0.75rem', marginLeft: '0.3rem', fontWeight: 600 }}>[🚫 ยกเลิก]</span>}
                                                                                        </div>
                                                                                        {(displayMode === 'summary' || displayMode === 'grouped') && sub.count > 1 && (
                                                                                            <div className="count-sub-label">({sub.count})</div>
                                                                                        )}
                                                                                    </td>
                                                                                    {displayMode !== 'summary' && (
                                                                                        <td style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)', textDecoration: isCancelled ? 'line-through' : 'none' }}>
                                                                                            {displayLabel}
                                                                                        </td>
                                                                                    )}
                                                                                    <td style={{ textAlign: 'right', textDecoration: isCancelled ? 'line-through' : 'none' }}>
                                                                                        {displayMode === 'summary' && sub.display_amount ? (
                                                                                            <>{round.currency_symbol}{sub.display_amount}</>
                                                                                        ) : (
                                                                                            <>{round.currency_symbol}{sub.amount.toLocaleString()}</>
                                                                                        )}
                                                                                        {isSetBasedLottery && isSet4Digit && setCount > 0 && displayMode !== 'summary' && (
                                                                                            <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)' }}>({setCount} ชุด)</div>
                                                                                        )}
                                                                                    </td>
                                                                                    {displayMode === 'detailed' && (() => {
                                                                                        const effectivePct = resolveEffectivePayoutPercent(sub, inlineNumberLimits)
                                                                                        return (
                                                                                            <td style={{ textAlign: 'right', fontSize: '0.8rem', color: 'var(--color-danger)' }}>
                                                                                                {effectivePct < 100 ? `${effectivePct}%` : ''}
                                                                                            </td>
                                                                                        )
                                                                                    })()}
                                                                                </tr>
                                                                            )
                                                                        })}
                                                                    </>
                                                                )
                                                            })()}
                                                        </tbody>
                                                    </table>
                                                </div>
                                            )}

                                            {/* View Mode: แยกใบโพย */}
                                            {totalViewMode === 'bills' && (
                                                <div className="bills-view" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                                    {(() => {
                                                        const bills = getSubmissionsByBills()
                                                        // Filter by user, bet types, and search text
                                                        const filteredBills = bills.filter(b => {
                                                            if (!isMemberMatched(b.user_name, inlineSelectedMembers, inlineMemberSelectMode)) return false
                                                            const isBillCancelled = b.items.length > 0 && b.items.every(item => item.is_deleted)
                                                            const hasMatchingNote = checkNoteMatch(b.bill_note)
                                                            const hasMatchingBillId = isSearchBillIdMatched(b.bill_id, activeSearchNumbers)
                                                            
                                                            // Each bill must contain at least one item matching BOTH betType and search filter
                                                            const hasMatchingItem = b.items.some(item => {
                                                                if (!isBillCancelled && item.is_deleted) return false
                                                                const betTypeMatch = inlineSelectedBetTypes.length === 0 || isBetTypeMatched(item.bet_type, inlineSelectedBetTypes)
                                                                const searchMatch = !isSearchActive || isBillItemSearchMatched({
                                                                    numbers: item.numbers,
                                                                    hasBillNoteMatch: hasMatchingNote,
                                                                    hasBillIdMatch: hasMatchingBillId,
                                                                    searchTargets: activeSearchNumbers,
                                                                    isComposite: inlineIsCompositeSearch,
                                                                    searchMode: inlineSearchMode
                                                                })
                                                                return betTypeMatch && searchMatch
                                                            })
                                                            
                                                            return hasMatchingItem
                                                        })
                                                        
                                                        // Sort bills by time only
                                                        const sortedBills = [...filteredBills].sort((a, b) => {
                                                            const timeA = new Date(a.created_at).getTime()
                                                            const timeB = new Date(b.created_at).getTime()
                                                            return billSortOrder === 'desc' ? timeB - timeA : timeA - timeB
                                                        })
                                                        
                                                        // Group bills by user
                                                        const billsByUser = {}
                                                        sortedBills.forEach(bill => {
                                                            if (!billsByUser[bill.user_name]) {
                                                                billsByUser[bill.user_name] = { user_name: bill.user_name, user_id: bill.user_id, bills: [], total: 0, totalCommission: 0 }
                                                            }
                                                            billsByUser[bill.user_name].bills.push(bill)
                                                            billsByUser[bill.user_name].total += bill.activeTotal
                                                            billsByUser[bill.user_name].totalCommission += bill.items.filter(item => !item.is_deleted).reduce((sum, item) => sum + getCommission(item), 0)
                                                        })

                                                        if (Object.keys(billsByUser).length === 0) {
                                                            return <div className="empty-state" style={{ padding: '2rem', textAlign: 'center', color: 'var(--color-text-muted)' }}>ไม่มีข้อมูล</div>
                                                        }

                                                        return Object.values(billsByUser).map(userGroup => {
                                                            const userKey = userGroup.user_id || userGroup.user_name
                                                            const hasBillIdAutoExpand = !isExcludeMode && isSearchActive && userGroup.bills.some(b => isSearchBillIdMatched(b.bill_id, activeSearchNumbers))
                                                            const isUserExpanded = expandedUserGroups.includes(userKey) || hasBillIdAutoExpand
                                                            // Check if this user has any winning items and calculate total win payout
                                                            let userTotalWinPayout = 0
                                                            if (round.is_result_announced && round.winning_numbers) {
                                                                userGroup.bills.forEach(bill => bill.items.forEach(sub => {
                                                                    const wi = getWinInfo(sub)
                                                                    if (wi) userTotalWinPayout += wi.payout
                                                                }))
                                                            }
                                                            const userHasWin = userTotalWinPayout > 0
                                                            // Calculate total items, bills count, total amount and commission based on billDisplayMode and filter
                                                            let filteredBillsCount = 0
                                                            let filteredTotal = 0
                                                            let filteredCommission = 0
                                                            const totalItems = userGroup.bills.reduce((sum, bill) => {
                                                                const isBillCancelled = bill.items.length > 0 && bill.items.every(i => i.is_deleted)
                                                                // Filter items by bet type if selected
                                                                let filteredItems = bill.items
                                                                if (!isBillCancelled) {
                                                                    filteredItems = filteredItems.filter(item => !item.is_deleted)
                                                                }
                                                                if (inlineSelectedBetTypes.length > 0) {
                                                                    filteredItems = filteredItems.filter(item => isBetTypeMatched(item.bet_type, inlineSelectedBetTypes))
                                                                }
                                                                const hasBillNoteMatch = checkNoteMatch(bill.bill_note)
                                                                const hasBillIdMatch = isSearchBillIdMatched(bill.bill_id, activeSearchNumbers)
                                                                if (isSearchActive) {
                                                                    filteredItems = filteredItems.filter(item => isBillItemSearchMatched({
                                                                        numbers: item.numbers,
                                                                        hasBillNoteMatch,
                                                                        hasBillIdMatch,
                                                                        searchTargets: activeSearchNumbers,
                                                                        isComposite: inlineIsCompositeSearch,
                                                                        searchMode: inlineSearchMode
                                                                    }))
                                                                }
                                                                // Only count bill if it has filtered items
                                                                if (filteredItems.length > 0) {
                                                                    filteredBillsCount++
                                                                    filteredTotal += filteredItems.reduce((s, item) => s + item.amount, 0)
                                                                    filteredCommission += filteredItems.reduce((s, item) => s + getCommission(item), 0)
                                                                }
                                                                if (billDisplayMode === 'summary') {
                                                                    const byEntry = {}
                                                                    filteredItems.forEach(item => {
                                                                        const entryId = item.entry_id || item.id
                                                                        if (!byEntry[entryId]) byEntry[entryId] = true
                                                                    })
                                                                    return sum + Object.keys(byEntry).length
                                                                }
                                                                return sum + filteredItems.length
                                                            }, 0)

                                                            if ((inlineSelectedBetTypes.length > 0 || isSearchActive) && filteredBillsCount === 0) {
                                                                return null
                                                            }

                                                            return (
                                                            <div key={userKey} style={{ marginBottom: '0.5rem' }}>
                                                                {/* User header - clickable to expand/collapse */}
                                                                <div 
                                                                    onClick={() => toggleUserGroupExpand(userKey)}
                                                                    style={{ 
                                                                        padding: '0.5rem 0.6rem',
                                                                        background: userHasWin ? '#a8c090' : 'var(--color-primary)',
                                                                        color: '#000',
                                                                        borderRadius: isUserExpanded ? '8px 8px 0 0' : '8px',
                                                                        fontWeight: '600',
                                                                        cursor: 'pointer',
                                                                        transition: 'all 0.2s ease'
                                                                    }}
                                                                >
                                                                    {/* Row 1: name + N ใบโพย (M) + delete button */}
                                                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.15rem' }}>
                                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                                                            <span style={{ transition: 'transform 0.2s', transform: isUserExpanded ? 'rotate(90deg)' : 'rotate(0deg)', flexShrink: 0 }}>
                                                                                <FiChevronRight size={14} />
                                                                            </span>
                                                                            <span style={{ fontSize: '0.9rem' }}>👤 {userGroup.user_name}</span>
                                                                            <span style={{ fontSize: '0.8rem', fontWeight: '400', opacity: 0.8 }}>
                                                                                {filteredBillsCount} ใบโพย ({totalItems})
                                                                            </span>
                                                                            {!isAnnounced && (() => {
                                                                                const ext = round.temp_open_members?.[userGroup.user_id] || (
                                                                                    round.temp_open_member_id === userGroup.user_id && round.temp_open_expires_at
                                                                                        ? { expires_at: round.temp_open_expires_at }
                                                                                        : null
                                                                                )
                                                                                const isExtActive = ext?.expires_at && new Date(ext.expires_at) > new Date()
                                                                                const isRoundPastClose = round?.close_time && new Date() > new Date(round.close_time)

                                                                                if (isExtActive) {
                                                                                    if (isRoundPastClose) {
                                                                                        const diffSecs = Math.max(0, Math.floor((new Date(ext.expires_at).getTime() - Date.now()) / 1000))
                                                                                        const m = Math.floor(diffSecs / 60)
                                                                                        const s = diffSecs % 60
                                                                                        const timeStr = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
                                                                                        return (
                                                                                            <button
                                                                                                type="button"
                                                                                                onClick={(e) => {
                                                                                                    e.stopPropagation()
                                                                                                    setTimeExtensionModal({
                                                                                                        isOpen: true,
                                                                                                        member: { id: userGroup.user_id, name: userGroup.user_name }
                                                                                                    })
                                                                                                }}
                                                                                                title={`กำลังเปิดรับชั่วคราวถึง ${new Date(ext.expires_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น. (คลิกเพื่อแก้ไขเวลาหรือยกเลิก)`}
                                                                                                style={{
                                                                                                    padding: '1px 8px',
                                                                                                    borderRadius: '12px',
                                                                                                    background: '#047857',
                                                                                                    color: '#fff',
                                                                                                    border: '1px solid #10b981',
                                                                                                    fontSize: '0.72rem',
                                                                                                    fontWeight: '700',
                                                                                                    display: 'inline-flex',
                                                                                                    alignItems: 'center',
                                                                                                    gap: '3px',
                                                                                                    cursor: 'pointer',
                                                                                                    boxShadow: '0 1px 3px rgba(0,0,0,0.2)'
                                                                                                }}
                                                                                            >
                                                                                                <FiClock size={11} /> เหลือ {timeStr}
                                                                                            </button>
                                                                                        )
                                                                                    } else {
                                                                                        const extTimeStr = new Date(ext.expires_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
                                                                                        return (
                                                                                            <button
                                                                                                type="button"
                                                                                                onClick={(e) => {
                                                                                                    e.stopPropagation()
                                                                                                    setTimeExtensionModal({
                                                                                                        isOpen: true,
                                                                                                        member: { id: userGroup.user_id, name: userGroup.user_name }
                                                                                                    })
                                                                                                }}
                                                                                                title={`ตั้งเวลาปิดรับพิเศษไว้ถึง ${extTimeStr} น. (คลิกเพื่อแก้ไขเวลาหรือยกเลิก)`}
                                                                                                style={{
                                                                                                    padding: '1px 8px',
                                                                                                    borderRadius: '12px',
                                                                                                    background: '#047857',
                                                                                                    color: '#fff',
                                                                                                    border: '1px solid #10b981',
                                                                                                    fontSize: '0.72rem',
                                                                                                    fontWeight: '700',
                                                                                                    display: 'inline-flex',
                                                                                                    alignItems: 'center',
                                                                                                    gap: '3px',
                                                                                                    cursor: 'pointer',
                                                                                                    boxShadow: '0 1px 3px rgba(0,0,0,0.2)'
                                                                                                }}
                                                                                            >
                                                                                                <FiClock size={11} /> ปิด {extTimeStr}
                                                                                            </button>
                                                                                        )
                                                                                    }
                                                                                }
                                                                                return (
                                                                                    <button
                                                                                        type="button"
                                                                                        onClick={(e) => {
                                                                                            e.stopPropagation()
                                                                                            setTimeExtensionModal({
                                                                                                isOpen: true,
                                                                                                member: { id: userGroup.user_id, name: userGroup.user_name }
                                                                                            })
                                                                                        }}
                                                                                        title="ตั้งเวลาปิดรับ หรือยืดเวลาเฉพาะสมาชิกท่านนี้"
                                                                                        style={{
                                                                                            padding: '2px 5px',
                                                                                            borderRadius: '8px',
                                                                                            background: 'rgba(0, 0, 0, 0.15)',
                                                                                            color: '#000',
                                                                                            border: '1px dashed rgba(0, 0, 0, 0.35)',
                                                                                            display: 'inline-flex',
                                                                                            alignItems: 'center',
                                                                                            justifyContent: 'center',
                                                                                            cursor: 'pointer',
                                                                                            flexShrink: 0
                                                                                        }}
                                                                                    >
                                                                                        <FiClock size={13} />
                                                                                    </button>
                                                                                )
                                                                            })()}
                                                                        </div>
                                                                        {(isOpen || canEditBillForUser(userGroup.user_id)) && (
                                                                            <button 
                                                                                className="btn btn-icon btn-sm"
                                                                                onClick={(e) => {
                                                                                    e.stopPropagation()
                                                                                    const allItemIds = userGroup.bills.flatMap(bill => bill.items.map(item => item.id))
                                                                                    confirmDialog({ title: 'ยืนยันการลบ', message: `ต้องการลบข้อมูลทั้งหมดของ ${userGroup.user_name} (${allItemIds.length}) หรือไม่?`, confirmText: 'ลบเลย' }).then((ok) => {
                                                                                        if (ok) handleDeleteMultipleItems(allItemIds)
                                                                                    })
                                                                                }}
                                                                                title={`ลบข้อมูลทั้งหมดของ ${userGroup.user_name}`}
                                                                                style={{ padding: '0.2rem 0.35rem', background: 'rgba(0,0,0,0.2)', border: 'none', borderRadius: '4px' }}
                                                                            >
                                                                                <FiTrash2 size={14} style={{ color: '#000' }} />
                                                                            </button>
                                                                        )}
                                                                    </div>
                                                                    {/* Row 2: amount + commission + (leftover or winning total) */}
                                                                    {(() => {
                                                                        const userAmount = (inlineSelectedBetTypes.length === 0 && !isSearchActive) ? userGroup.total : filteredTotal
                                                                        const userCom = (inlineSelectedBetTypes.length === 0 && !isSearchActive) ? userGroup.totalCommission : filteredCommission
                                                                        const userLeftover = userAmount - userCom
                                                                        const userProfit = userAmount - userCom - userTotalWinPayout
                                                                        return (
                                                                            <>
                                                                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingLeft: '1.3rem' }}>
                                                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                                                                        <span>{round.currency_symbol}{userAmount.toLocaleString()}</span>
                                                                                        <span style={{ fontSize: '0.8rem', fontWeight: '400', opacity: 0.8 }}>
                                                                                            คอม {round.currency_symbol}{Math.round(userCom).toLocaleString()}
                                                                                        </span>
                                                                                    </div>
                                                                                    <span style={{ fontSize: '0.85rem', fontWeight: '600' }}>
                                                                                        เหลือ {round.currency_symbol}{Math.round(userLeftover).toLocaleString()}
                                                                                    </span>
                                                                                </div>
                                                                                {/* Row 3: payout & profit for winning users */}
                                                                                {userHasWin && (
                                                                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingLeft: '1.3rem', marginTop: '0.15rem' }}>
                                                                                        <span style={{ fontSize: '0.85rem', fontWeight: '600', color: '#842029' }}>
                                                                                            จ่าย -{round.currency_symbol}{Math.round(userTotalWinPayout).toLocaleString()}
                                                                                        </span>
                                                                                        <span style={{ fontSize: '0.9rem', fontWeight: '700', color: userProfit >= 0 ? '#0f5132' : '#842029' }}>
                                                                                            กำไร {userProfit >= 0 ? '+' : '-'}{round.currency_symbol}{Math.round(Math.abs(userProfit)).toLocaleString()}
                                                                                        </span>
                                                                                    </div>
                                                                                )}
                                                                            </>
                                                                        )
                                                                    })()}
                                                                </div>
                                                                
                                                                {/* Bills for this user - Collapsible cards */}
                                                                {isUserExpanded && (
                                                                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', padding: '0.5rem', background: 'rgba(255,255,255,0.02)', borderRadius: '0 0 8px 8px', border: '1px solid var(--color-border)', borderTop: 'none' }}>
                                                                    {userGroup.bills.map((bill, billIdx) => {
                                                                        const billKey = `${bill.user_id}|${bill.bill_id}`
                                                                        const hasBillNoteMatch = checkNoteMatch(bill.bill_note)
                                                                        const hasBillIdMatch = isSearchBillIdMatched(bill.bill_id, activeSearchNumbers)
                                                                        const isExpanded = expandedBills.includes(billKey) || (!isExcludeMode && isSearchActive && hasBillIdMatch)
                                                                        const billDate = new Date(bill.created_at).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' })
                                                                        const billTime = new Date(bill.created_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
                                                                        const isBillAllCancelled = bill.items.length > 0 && bill.items.every(item => item.is_deleted)
                                                                        const isFilterActive = inlineSelectedBetTypes.length > 0 || isSearchActive
                                                                        const matchingCount = bill.items.filter(item => {
                                                                            if (!isBillAllCancelled && item.is_deleted) return false
                                                                            const btMatch = inlineSelectedBetTypes.length === 0 || isBetTypeMatched(item.bet_type, inlineSelectedBetTypes)
                                                                            const sMatch = !isSearchActive || isBillItemSearchMatched({
                                                                                numbers: item.numbers,
                                                                                hasBillNoteMatch,
                                                                                hasBillIdMatch,
                                                                                searchTargets: activeSearchNumbers,
                                                                                isComposite: inlineIsCompositeSearch,
                                                                                searchMode: inlineSearchMode
                                                                            })
                                                                            return btMatch && sMatch
                                                                        }).length
                                                                        if (isFilterActive && matchingCount === 0) return null
                                                                        // Check if this bill has any winning items and calculate total win payout
                                                                        let billTotalWinPayout = 0
                                                                        if (round.is_result_announced && round.winning_numbers) {
                                                                            bill.items.forEach(sub => {
                                                                                const wi = getWinInfo(sub)
                                                                                if (wi) billTotalWinPayout += wi.payout
                                                                            })
                                                                        }
                                                                        const billHasWin = billTotalWinPayout > 0 && !isBillAllCancelled
                                                                        
                                                                        return (
                                                                            <div key={bill.bill_id} className={`bill-card-new ${isExpanded ? 'expanded' : ''} ${isBillAllCancelled ? 'is-cancelled' : ''}`} style={{ 
                                                                                border: isBillAllCancelled ? '1.5px dashed #ef4444' : (billHasWin ? '2px solid var(--color-success)' : '1px solid var(--color-border)'),
                                                                                borderRadius: '8px',
                                                                                background: isBillAllCancelled ? 'rgba(239, 68, 68, 0.05)' : 'var(--color-surface)',
                                                                                overflow: 'hidden'
                                                                            }}>
                                                                                {/* Bill header - clickable to expand/collapse */}
                                                                                <div 
                                                                                    onClick={() => toggleBillExpand(billKey)}
                                                                                    style={{ 
                                                                                        padding: '0.6rem 0.75rem',
                                                                                        background: isBillAllCancelled
                                                                                            ? 'rgba(239, 68, 68, 0.12)'
                                                                                            : (billHasWin 
                                                                                                ? (isExpanded ? 'rgba(0, 210, 106, 0.2)' : 'rgba(0, 210, 106, 0.12)') 
                                                                                                : (isExpanded ? 'rgba(255,193,7,0.15)' : 'rgba(255,193,7,0.08)')),
                                                                                        cursor: 'pointer',
                                                                                        transition: 'background 0.2s ease'
                                                                                    }}
                                                                                >
                                                                                    {/* Line 1: [note] date time (N items) ฿✓ + edit/delete buttons */}
                                                                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.25rem' }}>
                                                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem' }}>
                                                                                            <span style={{ color: isBillAllCancelled ? '#ef4444' : (billHasWin ? 'var(--color-success)' : 'var(--color-text-muted)'), transition: 'transform 0.2s', transform: isExpanded ? 'rotate(90deg)' : 'rotate(0deg)', flexShrink: 0 }}>
                                                                                                <FiChevronRight size={14} />
                                                                                            </span>
                                                                                            {bill.bill_id && (() => {
                                                                                                const billCode = getDisplayBillCode(bill.bill_id)
                                                                                                return billCode ? (
                                                                                                    <span
                                                                                                        title={`เลขที่ใบโพย: ${bill.bill_id} (คลิกเพื่อคัดลอกรหัส)`}
                                                                                                        onClick={(e) => {
                                                                                                            e.stopPropagation()
                                                                                                            navigator.clipboard?.writeText(billCode)
                                                                                                            toast.success(`คัดลอกเลขใบโพย ${billCode} แล้ว`)
                                                                                                        }}
                                                                                                        style={{
                                                                                                            fontFamily: "'Monaco', 'Menlo', monospace",
                                                                                                            fontSize: '0.72rem',
                                                                                                            fontWeight: '700',
                                                                                                            padding: '1px 6px',
                                                                                                            borderRadius: '4px',
                                                                                                            background: hasBillIdMatch ? 'rgba(245, 158, 11, 0.28)' : 'rgba(245, 158, 11, 0.14)',
                                                                                                            color: '#f59e0b',
                                                                                                            border: hasBillIdMatch ? '1px solid rgba(245, 158, 11, 0.7)' : '1px solid rgba(245, 158, 11, 0.3)',
                                                                                                            flexShrink: 0,
                                                                                                            textDecoration: isBillAllCancelled ? 'line-through' : 'none'
                                                                                                        }}
                                                                                                    >
                                                                                                        #{billCode}
                                                                                                    </span>
                                                                                                ) : null
                                                                                            })()}
                                                                                            {bill.bill_note && (
                                                                                                <span style={{ fontWeight: '600', color: 'var(--color-text)', textDecoration: isBillAllCancelled ? 'line-through' : 'none' }}>{bill.bill_note}</span>
                                                                                            )}
                                                                                            <span style={{ color: 'var(--color-text-muted)', fontSize: '0.8rem', textDecoration: isBillAllCancelled ? 'line-through' : 'none' }}>
                                                                                                {billDate} {billTime}
                                                                                            </span>
                                                                                            <span style={{ color: 'var(--color-text-muted)', fontSize: '0.8rem' }}>
                                                                                                ({(() => {
                                                                                                     let filteredItems = bill.items
                                                                                                     if (!isBillAllCancelled) {
                                                                                                         filteredItems = filteredItems.filter(item => !item.is_deleted)
                                                                                                     }
                                                                                                     if (inlineSelectedBetTypes.length > 0) {
                                                                                                         filteredItems = filteredItems.filter(item => isBetTypeMatched(item.bet_type, inlineSelectedBetTypes))
                                                                                                     }
                                                                                                     if (isSearchActive) {
                                                                                                         filteredItems = filteredItems.filter(item => isBillItemSearchMatched({
                                                                                                             numbers: item.numbers,
                                                                                                             hasBillNoteMatch,
                                                                                                             hasBillIdMatch,
                                                                                                             searchTargets: activeSearchNumbers,
                                                                                                             isComposite: inlineIsCompositeSearch,
                                                                                                             searchMode: inlineSearchMode
                                                                                                         }))
                                                                                                     }
                                                                                                     if (billDisplayMode === 'summary') {
                                                                                                         const byEntry = {}
                                                                                                         filteredItems.forEach(item => {
                                                                                                             const entryId = item.entry_id || item.id
                                                                                                             if (!byEntry[entryId]) byEntry[entryId] = true
                                                                                                         })
                                                                                                         return Object.keys(byEntry).length
                                                                                                     }
                                                                                                     return filteredItems.length
                                                                                                 })()})
                                                                                            </span>
                                                                                            {bill.is_paid && <span title="ชำระเงินแล้ว" style={{ color: 'var(--color-success)', fontSize: '0.85rem', fontWeight: '700' }}>฿✓</span>}
                                                                                        </div>
                                                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                                                                                            {!isAuditLocked && (isOpen || canEditBillForUser(bill.user_id) || isBillAllCancelled) && (
                                                                                                <>
                                                                                                    {!isBillAllCancelled && (
                                                                                                        <button 
                                                                                                            className="btn btn-icon btn-sm"
                                                                                                            onClick={(e) => {
                                                                                                                e.stopPropagation()
                                                                                                                handleEditBill(bill.bill_id, bill.items, bill.user_id)
                                                                                                            }}
                                                                                                            title="แก้ไขใบโพย"
                                                                                                            style={{ padding: '0.25rem 0.4rem', color: 'var(--color-primary)' }}
                                                                                                        >
                                                                                                            <FiEdit2 size={14} />
                                                                                                        </button>
                                                                                                    )}
                                                                                                    <button 
                                                                                                        className="btn btn-icon btn-sm btn-danger"
                                                                                                        onClick={(e) => {
                                                                                                            e.stopPropagation()
                                                                                                            handleDeleteBill(bill.items, bill)
                                                                                                        }}
                                                                                                        title={isBillAllCancelled ? "ลบใบโพยออกจากฐานข้อมูล" : "ลบหรือยกเลิกใบโพย"}
                                                                                                        style={{ padding: '0.25rem 0.4rem' }}
                                                                                                    >
                                                                                                        <FiTrash2 size={14} />
                                                                                                    </button>
                                                                                                </>
                                                                                            )}
                                                                                        </div>
                                                                                    </div>
                                                                                    {/* Line 2: amount, commission + winning total */}
                                                                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingLeft: '1.4rem' }}>
                                                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                                                                                            <span style={{ fontWeight: '600', fontSize: '0.95rem', textDecoration: isBillAllCancelled ? 'line-through' : 'none', color: isBillAllCancelled ? '#ef4444' : 'inherit' }}>
                                                                                                {round.currency_symbol}{(() => {
                                                                                                    if (!isFilterActive) return (isBillAllCancelled ? bill.originalTotal : bill.activeTotal).toLocaleString()
                                                                                                    return bill.items.filter(item => (isBillAllCancelled || !item.is_deleted) && isBetTypeMatched(item.bet_type, inlineSelectedBetTypes) && (!isSearchActive || isBillItemSearchMatched({
                                                                                                        numbers: item.numbers,
                                                                                                        hasBillNoteMatch,
                                                                                                        hasBillIdMatch,
                                                                                                        searchTargets: activeSearchNumbers,
                                                                                                        isComposite: inlineIsCompositeSearch,
                                                                                                        searchMode: inlineSearchMode
                                                                                                    }))).reduce((sum, item) => sum + item.amount, 0).toLocaleString()
                                                                                                })()}
                                                                                            </span>
                                                                                            <span style={{ fontSize: '0.8rem', color: isBillAllCancelled ? '#ef4444' : 'var(--color-warning)', textDecoration: isBillAllCancelled ? 'line-through' : 'none' }}>
                                                                                                คอม {round.currency_symbol}{(() => {
                                                                                                    if (!isFilterActive) return Math.round(bill.items.filter(item => isBillAllCancelled || !item.is_deleted).reduce((sum, item) => sum + getCommission(item), 0)).toLocaleString()
                                                                                                    return Math.round(bill.items.filter(item => (isBillAllCancelled || !item.is_deleted) && isBetTypeMatched(item.bet_type, inlineSelectedBetTypes) && (!isSearchActive || isBillItemSearchMatched({
                                                                                                        numbers: item.numbers,
                                                                                                        hasBillNoteMatch,
                                                                                                        hasBillIdMatch,
                                                                                                        searchTargets: activeSearchNumbers,
                                                                                                        isComposite: inlineIsCompositeSearch,
                                                                                                        searchMode: inlineSearchMode
                                                                                                    }))).reduce((sum, item) => sum + getCommission(item), 0)).toLocaleString()
                                                                                                })()}
                                                                                            </span>
                                                                                        </div>
                                                                                        {billHasWin && (
                                                                                            <span style={{ fontWeight: '700', color: 'var(--color-success)', fontSize: '0.9rem' }}>
                                                                                                ถูก {round.currency_symbol}{billTotalWinPayout.toLocaleString()}
                                                                                            </span>
                                                                                        )}
                                                                                    </div>
                                                                                </div>
                                                                                
                                                                                {/* Bill items - Collapsible */}
                                                                                {isExpanded && (
                                                                                    <div style={{ borderTop: '1px solid var(--color-border)' }}>
                                                                                        {/* Table Header */}
                                                                                        <div style={{ 
                                                                                            display: 'flex', 
                                                                                            justifyContent: 'space-between', 
                                                                                            alignItems: 'center',
                                                                                            padding: '0.4rem 0.75rem',
                                                                                            background: 'var(--color-surface-light)',
                                                                                            borderBottom: '1px solid var(--color-border)',
                                                                                            fontSize: '0.75rem',
                                                                                            color: 'var(--color-text-muted)',
                                                                                            fontWeight: '600'
                                                                                        }}>
                                                                                            <div style={{ display: 'flex', gap: '1rem' }}>
                                                                                                <span style={{ minWidth: '60px' }}>เลข</span>
                                                                                                {billDisplayMode !== 'summary' && <span>ประเภท</span>}
                                                                                            </div>
                                                                                            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                                                                                                <span>จำนวน</span>
                                                                                                {billDisplayMode === 'detailed' && <span style={{ width: '45px', textAlign: 'right' }}>จ่าย</span>}
                                                                                            </div>
                                                                                        </div>
                                                                                        {(() => {
                                                                                            // Sort items by created_at first to ensure correct order
                                                                                            let displayItems = [...bill.items]
                                                                                                .filter(item => isBillAllCancelled || !item.is_deleted)
                                                                                                .sort((a, b) => 
                                                                                                    new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
                                                                                                )
                                                                                            // Filter items by bet type if selected
                                                                                            if (inlineSelectedBetTypes.length > 0) {
                                                                                                displayItems = displayItems.filter(item => isBetTypeMatched(item.bet_type, inlineSelectedBetTypes))
                                                                                            }
                                                                                            if (isSearchActive) {
                                                                                                displayItems = displayItems.filter(item => isBillItemSearchMatched({
                                                                                                    numbers: item.numbers,
                                                                                                    hasBillNoteMatch,
                                                                                                    hasBillIdMatch,
                                                                                                    searchTargets: activeSearchNumbers,
                                                                                                    isComposite: inlineIsCompositeSearch,
                                                                                                    searchMode: inlineSearchMode
                                                                                                }))
                                                                                            }
                                                                                            // Group items by entry_id for summary mode
                                                                                            if (billDisplayMode === 'summary') {
                                                                                                const byEntry = {}
                                                                                                displayItems.forEach(item => {
                                                                                                    const entryId = item.entry_id || item.id
                                                                                                    if (!byEntry[entryId]) {
                                                                                                        byEntry[entryId] = {
                                                                                                            id: entryId,
                                                                                                            numbers: (() => {
                                                                                                                if (item.bet_type === '4_set') {
                                                                                                                    const setPrice = round?.set_prices?.['4_set'] || round?.set_prices?.['4_top'] || 120
                                                                                                                    const sets = Math.round((item.amount || 0) / setPrice)
                                                                                                                    if (sets > 0) return `${item.numbers}=${sets} 4ตัวชุด`
                                                                                                                }
                                                                                                                return item.display_numbers || item.numbers
                                                                                                            })(),
                                                                                                            bet_type: item.bet_type,
                                                                                                            display_bet_type: item.display_bet_type || BET_TYPES_BY_LOTTERY[round.lottery_type]?.[item.bet_type]?.label || BET_TYPES[item.bet_type] || item.bet_type,
                                                                                                            amount: 0,
                                                                                                            display_amount: item.display_amount,
                                                                                                            count: 0,
                                                                                                            ids: [],
                                                                                                            created_at: item.created_at
                                                                                                        }
                                                                                                    }
                                                                                                    byEntry[entryId].amount += item.amount
                                                                                                    byEntry[entryId].count += 1
                                                                                                    byEntry[entryId].ids.push(item.id)
                                                                                                })
                                                                                                // Sort by created_at to maintain original order
                                                                                                displayItems = Object.values(byEntry).sort((a, b) => 
                                                                                                    new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
                                                                                                )
                                                                                            }
                                                                                            
                                                                                            // Sort items based on itemSortMode
                                                                                            const sortedItems = (() => {
                                                                                                if (itemSortMode === 'original') {
                                                                                                    // Sort by created_at ascending (oldest first)
                                                                                                    return [...displayItems].sort((a, b) => 
                                                                                                        new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
                                                                                                    )
                                                                                                } else if (itemSortMode === 'original_rev') {
                                                                                                    // Sort by created_at descending (newest first)
                                                                                                    return [...displayItems].sort((a, b) => 
                                                                                                        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
                                                                                                    )
                                                                                                } else {
                                                                                                    // asc or desc - sort by number
                                                                                                    return [...displayItems].sort((a, b) => {
                                                                                                        const numA = a.numbers || ''
                                                                                                        const numB = b.numbers || ''
                                                                                                        const comparison = numA.localeCompare(numB, undefined, { numeric: true })
                                                                                                        return itemSortMode === 'asc' ? comparison : -comparison
                                                                                                    })
                                                                                                }
                                                                                            })()
                                                                                            
                                                                                            return sortedItems.map((item, itemIdx) => {
                                                                                                // Check if this item is a winner
                                                                                                const winInfo = (() => {
                                                                                                    if (!round.is_result_announced || !round.winning_numbers) return null
                                                                                                    if (billDisplayMode === 'summary' && item.ids) {
                                                                                                        // Summary mode: check original sub-items
                                                                                                        const origItems = bill.items.filter(s => item.ids.includes(s.id))
                                                                                                        let totalPayout = 0
                                                                                                        let totalWinAmount = 0
                                                                                                        for (const sub of origItems) {
                                                                                                            const wi = getWinInfo(sub)
                                                                                                            if (wi) { totalWinAmount += wi.amount; totalPayout += wi.payout }
                                                                                                        }
                                                                                                        return totalPayout > 0 ? { amount: totalWinAmount, payout: totalPayout } : null
                                                                                                    }
                                                                                                    return getWinInfo(item)
                                                                                                })()
                                                                                                return (
                                                                                                <div key={item.id} style={{ 
                                                                                                    borderBottom: itemIdx < sortedItems.length - 1 ? '1px dashed var(--color-border)' : 'none',
                                                                                                    background: winInfo ? 'rgba(0, 210, 106, 0.08)' : 'var(--color-surface)'
                                                                                                }}>
                                                                                                    <div style={{ 
                                                                                                        display: 'flex', 
                                                                                                        justifyContent: 'space-between', 
                                                                                                        alignItems: 'center',
                                                                                                        padding: '0.5rem 0.75rem'
                                                                                                    }}>
                                                                                                        <div style={{ display: 'flex', gap: '1rem', alignItems: 'center' }}>
                                                                                                            <span style={{ fontWeight: '600', fontSize: '0.95rem', minWidth: '60px', fontFamily: "'Monaco', 'Menlo', monospace", color: winInfo ? 'var(--color-success)' : 'var(--color-primary)', letterSpacing: '0.1em' }}>
                                                                                                                {item.numbers}
                                                                                                            </span>
                                                                                                            {billDisplayMode !== 'summary' && (
                                                                                                                <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>
                                                                                                                    {BET_TYPES_BY_LOTTERY[round.lottery_type]?.[item.bet_type]?.label || BET_TYPES[item.bet_type] || item.bet_type}
                                                                                                                </span>
                                                                                                            )}
                                                                                                            {billDisplayMode === 'summary' && item.count > 1 && (
                                                                                                                <span style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)' }}>
                                                                                                                    ({item.count})
                                                                                                                </span>
                                                                                                            )}
                                                                                                        </div>
                                                                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                                                                            <span style={{ fontWeight: '500' }}>
                                                                                                                {round.currency_symbol}{item.amount.toLocaleString()}
                                                                                                            </span>
                                                                                                            {billDisplayMode === 'detailed' && (() => {
                                                                                                                const effectivePct = resolveEffectivePayoutPercent(item, inlineNumberLimits)
                                                                                                                return (
                                                                                                                    <span style={{ width: '45px', textAlign: 'right', fontSize: '0.75rem', color: 'var(--color-danger)', flexShrink: 0 }}>
                                                                                                                        {effectivePct < 100 ? `${effectivePct}%` : ''}
                                                                                                                    </span>
                                                                                                                )
                                                                                                            })()}
                                                                                                        </div>
                                                                                                    </div>
                                                                                                    {winInfo && (
                                                                                                        <div style={{ 
                                                                                                            padding: '0.15rem 0.75rem 0.4rem',
                                                                                                            fontSize: '0.8rem',
                                                                                                            fontWeight: '600',
                                                                                                            color: 'var(--color-success)'
                                                                                                        }}>
                                                                                                            {item.bet_type === '4_set' ? (
                                                                                                                <>ถูก {Math.max(1, Math.floor(winInfo.amount / (round?.set_prices?.['4_top'] || 120)))} ชุด → {round.currency_symbol}{winInfo.payout.toLocaleString()}</>
                                                                                                            ) : (
                                                                                                                <>ถูก {round.currency_symbol}{winInfo.amount.toLocaleString()} → {round.currency_symbol}{winInfo.payout.toLocaleString()}</>
                                                                                                            )}
                                                                                                        </div>
                                                                                                    )}
                                                                                                </div>
                                                                                            )})
                                                                                        })()}
                                                                                    </div>
                                                                                )}
                                                                            </div>
                                                                        )
                                                                    })}
                                                                </div>
                                                                )}
                                                            </div>
                                                        )
                                                        })
                                                    })()}
                                                </div>
                                            )}
                                            </>
                                            )}
                                        </div>
                                    )}

                                    {inlineTab === 'remaining' && (() => {
                                        const totalRemaining = filteredRemainingItems.reduce((sum, item) => sum + (Number(item.remainingAmount) || 0), 0)
                                        const filteredSelectedCount = filteredRemainingItems.filter(item => selectedRemainingItems[`${item.bet_type}|${item.numbers}`]).length
                                        const filteredSelectedAmount = filteredRemainingItems
                                            .filter(item => selectedRemainingItems[`${item.bet_type}|${item.numbers}`])
                                            .reduce((sum, item) => sum + (Number(item.remainingAmount) || 0), 0)

                                        // Compute breakdown by bet_type for filteredRemainingItems
                                        const betTypeStats = {}
                                        filteredRemainingItems.forEach(item => {
                                            const bt = item.bet_type
                                            if (!betTypeStats[bt]) {
                                                betTypeStats[bt] = {
                                                    bet_type: bt,
                                                    label: BET_TYPES_BY_LOTTERY[round?.lottery_type]?.[bt]?.label || BET_TYPES[bt] || bt,
                                                    count: 0,
                                                    amount: 0,
                                                    selectedCount: 0
                                                }
                                            }
                                            betTypeStats[bt].count += 1
                                            betTypeStats[bt].amount += (Number(item.remainingAmount) || 0)
                                            if (selectedRemainingItems[`${item.bet_type}|${item.numbers}`]) {
                                                betTypeStats[bt].selectedCount += 1
                                            }
                                        })
                                        const betTypeList = Object.values(betTypeStats)

                                        const items3Digit = filteredRemainingItems.filter(item => is3DigitBetType(item.bet_type))
                                        const items2Digit = filteredRemainingItems.filter(item => is2DigitBetType(item.bet_type))
                                        const itemsRun = filteredRemainingItems.filter(item => isRunBetType(item.bet_type))

                                        const all3Selected = items3Digit.length > 0 && items3Digit.every(item => selectedRemainingItems[`${item.bet_type}|${item.numbers}`])
                                        const all2Selected = items2Digit.length > 0 && items2Digit.every(item => selectedRemainingItems[`${item.bet_type}|${item.numbers}`])
                                        const allRunSelected = itemsRun.length > 0 && itemsRun.every(item => selectedRemainingItems[`${item.bet_type}|${item.numbers}`])

                                        const toggleGroup = (groupItems, isAllSelected) => {
                                            const next = { ...selectedRemainingItems }
                                            if (isAllSelected) {
                                                groupItems.forEach(item => {
                                                    delete next[`${item.bet_type}|${item.numbers}`]
                                                })
                                            } else {
                                                groupItems.forEach(item => {
                                                    next[`${item.bet_type}|${item.numbers}`] = true
                                                })
                                            }
                                            setSelectedRemainingItems(next)
                                        }

                                        const toggleSingleType = (bt, isAllSelected) => {
                                            const typeItems = filteredRemainingItems.filter(item => item.bet_type === bt)
                                            const next = { ...selectedRemainingItems }
                                            if (isAllSelected) {
                                                typeItems.forEach(item => {
                                                    delete next[`${item.bet_type}|${item.numbers}`]
                                                })
                                            } else {
                                                typeItems.forEach(item => {
                                                    next[`${item.bet_type}|${item.numbers}`] = true
                                                })
                                            }
                                            setSelectedRemainingItems(next)
                                        }

                                        const allSelected = filteredRemainingItems.length > 0 && filteredRemainingItems.every(item => selectedRemainingItems[`${item.bet_type}|${item.numbers}`])

                                        return (
                                            <div className="inline-tab-content">
                                                {filteredRemainingItems.length === 0 ? (
                                                    <div className="empty-state" style={{ padding: '2rem', textAlign: 'center' }}>
                                                        <FiCheckCircle style={{ fontSize: '2rem', color: 'var(--color-success)', marginBottom: '0.5rem' }} />
                                                        <p style={{ color: 'var(--color-text-muted)' }}>{activeRemainingItems.length === 0 ? 'ตีออกหมดแล้ว ไม่มียอดที่เหลือ' : 'ไม่พบรายการที่ค้นหา'}</p>
                                                    </div>
                                                ) : (
                                                    <>
                                                        {/* Header Summary & Action Buttons */}
                                                        <div className="inline-summary" style={{ marginBottom: '0.85rem' }}>
                                                            <div className="summary-item">
                                                                <span className="label">ยอดที่เหลือ</span>
                                                                <span className="value text-warning">
                                                                    {(round?.currency_symbol || '฿')}{(totalRemaining || 0).toLocaleString()}
                                                                </span>
                                                            </div>
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
                                                                <button
                                                                    className="btn btn-sm"
                                                                    onClick={() => {
                                                                        const itemsToCopy = filteredSelectedCount > 0 
                                                                            ? filteredRemainingItems.filter(i => selectedRemainingItems[`${i.bet_type}|${i.numbers}`])
                                                                            : filteredRemainingItems
                                                                        const copyTotal = itemsToCopy.reduce((sum, i) => sum + (Number(i.remainingAmount) || 0), 0)
                                                                        handleCopyRemainingItems(itemsToCopy, copyTotal)
                                                                    }}
                                                                    title="คัดลอกยอดที่เหลือ"
                                                                    style={{ padding: '0.2rem 0.5rem', fontSize: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}
                                                                >
                                                                    <FiCopy size={12} /> คัดลอก ({filteredSelectedCount > 0 ? filteredSelectedCount : filteredRemainingItems.length})
                                                                </button>
                                                                {(baseRemainingItems.some(i => i.bet_type === '3_tod') || isConvertTodToTopRemainingActive) && (
                                                                    <button
                                                                        type="button"
                                                                        className="btn btn-sm"
                                                                        onClick={() => {
                                                                            setIsConvertTodToTopRemainingActive(prev => !prev)
                                                                        }}
                                                                        title={`สลับโหมดแปลง 3 ตัวโต๊ดเป็น 3 ตัว${round?.lottery_type === 'thai' ? 'บน' : 'ตรง'}`}
                                                                        style={{
                                                                            padding: '0.2rem 0.55rem',
                                                                            fontSize: '0.75rem',
                                                                            display: 'flex',
                                                                            alignItems: 'center',
                                                                            gap: '0.35rem',
                                                                            background: isConvertTodToTopRemainingActive ? 'rgba(245, 158, 11, 0.22)' : 'var(--color-surface-light, rgba(255,255,255,0.06))',
                                                                            border: `1px solid ${isConvertTodToTopRemainingActive ? 'var(--color-warning, #f59e0b)' : 'var(--color-border)'}`,
                                                                            color: isConvertTodToTopRemainingActive ? '#fbbf24' : 'var(--color-text-main)',
                                                                            borderRadius: '6px',
                                                                            cursor: 'pointer',
                                                                            fontWeight: isConvertTodToTopRemainingActive ? 600 : 400
                                                                        }}
                                                                    >
                                                                        <FiRotateCcw size={12} style={{ transform: isConvertTodToTopRemainingActive ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }} />
                                                                        <span>แปลงโต๊ดเป็น{round?.lottery_type === 'thai' ? 'บน' : 'ตรง'}: {isConvertTodToTopRemainingActive ? 'เปิด (ON)' : 'ปิด (OFF)'}</span>
                                                                    </button>
                                                                )}
                                                            </div>
                                                        </div>

                                                        {/* Quick Bet Type Selection Panel */}
                                                        {betTypeList.length > 0 && (
                                                            <div style={{
                                                                background: 'var(--color-surface, #1e293b)',
                                                                border: '1px solid var(--color-border, #334155)',
                                                                borderRadius: '10px',
                                                                padding: '0.75rem 0.9rem',
                                                                marginBottom: '0.85rem',
                                                                display: 'flex',
                                                                flexDirection: 'column',
                                                                gap: '0.55rem'
                                                            }}>
                                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.45rem' }}>
                                                                    <span style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--color-text-main)', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                                                        <FiCheckSquare style={{ color: 'var(--color-warning, #f59e0b)' }} /> เลือกตามประเภทเลข:
                                                                    </span>
                                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                                                                        {items3Digit.length > 0 && (
                                                                            <button
                                                                                type="button"
                                                                                className="btn btn-sm"
                                                                                onClick={() => toggleGroup(items3Digit, all3Selected)}
                                                                                style={{
                                                                                    padding: '0.2rem 0.5rem',
                                                                                    fontSize: '0.74rem',
                                                                                    background: all3Selected ? 'rgba(245, 158, 11, 0.22)' : 'var(--color-surface-light, rgba(255,255,255,0.06))',
                                                                                    border: `1px solid ${all3Selected ? 'var(--color-warning, #f59e0b)' : 'var(--color-border)'}`,
                                                                                    color: all3Selected ? '#fbbf24' : 'var(--color-text-main)',
                                                                                    borderRadius: '6px',
                                                                                    cursor: 'pointer',
                                                                                    display: 'flex',
                                                                                    alignItems: 'center',
                                                                                    gap: '0.3rem',
                                                                                    fontWeight: all3Selected ? 600 : 400
                                                                                }}
                                                                            >
                                                                                <span>🎯 3 ตัวทั้งหมด</span>
                                                                                <span style={{ opacity: 0.8, fontSize: '0.7rem' }}>({items3Digit.length})</span>
                                                                            </button>
                                                                        )}
                                                                        {items2Digit.length > 0 && (
                                                                            <button
                                                                                type="button"
                                                                                className="btn btn-sm"
                                                                                onClick={() => toggleGroup(items2Digit, all2Selected)}
                                                                                style={{
                                                                                    padding: '0.2rem 0.5rem',
                                                                                    fontSize: '0.74rem',
                                                                                    background: all2Selected ? 'rgba(245, 158, 11, 0.22)' : 'var(--color-surface-light, rgba(255,255,255,0.06))',
                                                                                    border: `1px solid ${all2Selected ? 'var(--color-warning, #f59e0b)' : 'var(--color-border)'}`,
                                                                                    color: all2Selected ? '#fbbf24' : 'var(--color-text-main)',
                                                                                    borderRadius: '6px',
                                                                                    cursor: 'pointer',
                                                                                    display: 'flex',
                                                                                    alignItems: 'center',
                                                                                    gap: '0.3rem',
                                                                                    fontWeight: all2Selected ? 600 : 400
                                                                                }}
                                                                            >
                                                                                <span>🎯 2 ตัวทั้งหมด</span>
                                                                                <span style={{ opacity: 0.8, fontSize: '0.7rem' }}>({items2Digit.length})</span>
                                                                            </button>
                                                                        )}
                                                                        {itemsRun.length > 0 && (
                                                                            <button
                                                                                type="button"
                                                                                className="btn btn-sm"
                                                                                onClick={() => toggleGroup(itemsRun, allRunSelected)}
                                                                                style={{
                                                                                    padding: '0.2rem 0.5rem',
                                                                                    fontSize: '0.74rem',
                                                                                    background: allRunSelected ? 'rgba(245, 158, 11, 0.22)' : 'var(--color-surface-light, rgba(255,255,255,0.06))',
                                                                                    border: `1px solid ${allRunSelected ? 'var(--color-warning, #f59e0b)' : 'var(--color-border)'}`,
                                                                                    color: allRunSelected ? '#fbbf24' : 'var(--color-text-main)',
                                                                                    borderRadius: '6px',
                                                                                    cursor: 'pointer',
                                                                                    display: 'flex',
                                                                                    alignItems: 'center',
                                                                                    gap: '0.3rem',
                                                                                    fontWeight: allRunSelected ? 600 : 400
                                                                                }}
                                                                            >
                                                                                <span>🎯 เลขวิ่ง</span>
                                                                                <span style={{ opacity: 0.8, fontSize: '0.7rem' }}>({itemsRun.length})</span>
                                                                            </button>
                                                                        )}
                                                                        {filteredSelectedCount > 0 && (
                                                                            <button
                                                                                type="button"
                                                                                className="btn btn-sm"
                                                                                onClick={() => setSelectedRemainingItems({})}
                                                                                style={{
                                                                                    padding: '0.2rem 0.45rem',
                                                                                    fontSize: '0.72rem',
                                                                                    background: 'transparent',
                                                                                    border: '1px solid var(--color-border)',
                                                                                    color: 'var(--color-text-muted)',
                                                                                    borderRadius: '6px',
                                                                                    cursor: 'pointer'
                                                                                }}
                                                                            >
                                                                                ล้างที่เลือก
                                                                            </button>
                                                                        )}
                                                                    </div>
                                                                </div>

                                                                {/* Individual Bet Type Chips */}
                                                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                                                                    {betTypeList.map(bt => {
                                                                        const isAll = bt.selectedCount === bt.count && bt.count > 0
                                                                        const isPartial = bt.selectedCount > 0 && bt.selectedCount < bt.count
                                                                        return (
                                                                            <button
                                                                                key={bt.bet_type}
                                                                                type="button"
                                                                                onClick={() => toggleSingleType(bt.bet_type, isAll)}
                                                                                style={{
                                                                                    display: 'inline-flex',
                                                                                    alignItems: 'center',
                                                                                    gap: '0.35rem',
                                                                                    padding: '0.3rem 0.6rem',
                                                                                    borderRadius: '20px',
                                                                                    fontSize: '0.78rem',
                                                                                    cursor: 'pointer',
                                                                                    transition: 'all 0.15s ease',
                                                                                    background: isAll 
                                                                                        ? 'rgba(245, 158, 11, 0.22)' 
                                                                                        : isPartial 
                                                                                            ? 'rgba(245, 158, 11, 0.08)' 
                                                                                            : 'rgba(255, 255, 255, 0.04)',
                                                                                    border: isAll 
                                                                                        ? '1px solid var(--color-warning, #f59e0b)' 
                                                                                        : isPartial 
                                                                                            ? '1px dashed var(--color-warning, #f59e0b)' 
                                                                                            : '1px solid var(--color-border, #334155)',
                                                                                    color: (isAll || isPartial) ? '#fbbf24' : 'var(--color-text-main)',
                                                                                    fontWeight: isAll ? 600 : 400
                                                                                }}
                                                                                title={`คลิกเพื่อ${isAll ? 'ยกเลิก' : 'เลือก'}เลข ${bt.label} ทั้งหมด`}
                                                                            >
                                                                                <span style={{
                                                                                    display: 'inline-flex',
                                                                                    alignItems: 'center',
                                                                                    justifyContent: 'center',
                                                                                    width: '13px',
                                                                                    height: '13px',
                                                                                    borderRadius: '50%',
                                                                                    background: isAll ? 'var(--color-warning, #f59e0b)' : 'transparent',
                                                                                    color: isAll ? '#1e293b' : 'inherit',
                                                                                    fontSize: '0.62rem',
                                                                                    fontWeight: 'bold',
                                                                                    border: isAll ? 'none' : '1px solid currentColor'
                                                                                }}>
                                                                                    {isAll ? '✓' : isPartial ? '–' : ''}
                                                                                </span>
                                                                                <span>{bt.label}</span>
                                                                                <span style={{
                                                                                    fontSize: '0.72rem',
                                                                                    opacity: 0.85
                                                                                }}>
                                                                                    {isPartial ? `(${bt.selectedCount}/${bt.count})` : `(${bt.count})`}
                                                                                </span>
                                                                            </button>
                                                                        )
                                                                    })}
                                                                </div>

                                                                {/* Retain & Split Cap Settings per Bet Type */}
                                                                <div style={{
                                                                    marginTop: '0.45rem',
                                                                    paddingTop: '0.65rem',
                                                                    borderTop: '1px solid rgba(255, 255, 255, 0.08)',
                                                                    display: 'flex',
                                                                    flexDirection: 'column',
                                                                    gap: '0.5rem'
                                                                }}>
                                                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.4rem' }}>
                                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                                                                            <span style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--color-text-main)' }}>
                                                                                🛡️ ตั้งค่ายอดเก็บ & 📤 แบ่งตีออกไม่เกินตัวละ (แยกตามประเภทเลข):
                                                                            </span>
                                                                            <span style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)' }}>
                                                                                (เก็บ = สำรองไว้ไม่ตี | ตีไม่เกิน = เพดานตีออก/ครั้ง)
                                                                            </span>
                                                                        </div>
                                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                                                            {Object.values(remainingRetainByType).some(v => v !== '' && v !== undefined && v !== null) && (
                                                                                <button
                                                                                    type="button"
                                                                                    onClick={() => setRemainingRetainByType({})}
                                                                                    style={{
                                                                                        background: 'transparent',
                                                                                        border: '1px solid var(--color-border)',
                                                                                        color: 'var(--color-text-muted)',
                                                                                        borderRadius: '4px',
                                                                                        padding: '0.15rem 0.5rem',
                                                                                        fontSize: '0.72rem',
                                                                                        cursor: 'pointer'
                                                                                    }}
                                                                                >
                                                                                    ล้างยอดเก็บ
                                                                                </button>
                                                                            )}
                                                                            {Object.values(remainingMaxCapByType).some(v => v !== '' && v !== undefined && v !== null) && (
                                                                                <button
                                                                                    type="button"
                                                                                    onClick={() => setRemainingMaxCapByType({})}
                                                                                    style={{
                                                                                        background: 'transparent',
                                                                                        border: '1px solid var(--color-border)',
                                                                                        color: 'var(--color-text-muted)',
                                                                                        borderRadius: '4px',
                                                                                        padding: '0.15rem 0.5rem',
                                                                                        fontSize: '0.72rem',
                                                                                        cursor: 'pointer'
                                                                                    }}
                                                                                >
                                                                                    ล้างยอดตีไม่เกิน
                                                                                </button>
                                                                            )}
                                                                        </div>
                                                                    </div>

                                                                    <div style={{
                                                                        display: 'grid',
                                                                        gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
                                                                        gap: '0.5rem'
                                                                    }}>
                                                                        {betTypeList.map(bt => {
                                                                            const retainVal = remainingRetainByType[bt.bet_type] ?? ''
                                                                            const hasRetain = retainVal !== '' && !isNaN(Number(retainVal)) && Number(retainVal) >= 0
                                                                            const capVal = remainingMaxCapByType[bt.bet_type] ?? ''
                                                                            const hasCap = capVal !== '' && !isNaN(Number(capVal)) && Number(capVal) > 0
                                                                            const isConfigured = hasRetain || hasCap
                                                                            return (
                                                                                <div
                                                                                    key={`retain-${bt.bet_type}`}
                                                                                    style={{
                                                                                        display: 'flex',
                                                                                        alignItems: 'center',
                                                                                        justifyContent: 'space-between',
                                                                                        padding: '0.4rem 0.65rem',
                                                                                        background: isConfigured ? 'rgba(245, 158, 11, 0.1)' : 'rgba(0, 0, 0, 0.25)',
                                                                                        border: `1px solid ${isConfigured ? 'rgba(245, 158, 11, 0.4)' : 'var(--color-border, #334155)'}`,
                                                                                        borderRadius: '6px',
                                                                                        gap: '0.5rem'
                                                                                    }}
                                                                                >
                                                                                    <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 }}>
                                                                                        <span style={{ fontSize: '0.78rem', fontWeight: 600, color: isConfigured ? '#fbbf24' : 'var(--color-text-main)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                                                            {bt.label}
                                                                                        </span>
                                                                                        <span style={{ fontSize: '0.68rem', color: 'var(--color-text-muted)' }}>
                                                                                            {bt.count} รายการ {hasRetain ? `(เก็บ ฿${Number(retainVal).toLocaleString()})` : ''} {hasCap ? `(ตีไม่เกิน ฿${Number(capVal).toLocaleString()})` : ''} {!isConfigured ? '(ออกหมด)' : ''}
                                                                                        </span>
                                                                                    </div>
                                                                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', alignItems: 'flex-end' }}>
                                                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                                                                                            <span style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)', minWidth: '46px', textAlign: 'right' }}>เก็บ:</span>
                                                                                            <div style={{ position: 'relative', width: '80px' }}>
                                                                                                <input
                                                                                                    type="number"
                                                                                                    min="0"
                                                                                                    placeholder="ออกหมด"
                                                                                                    value={retainVal}
                                                                                                    onChange={(e) => {
                                                                                                        const val = e.target.value
                                                                                                        setRemainingRetainByType(prev => ({
                                                                                                            ...prev,
                                                                                                            [bt.bet_type]: val
                                                                                                        }))
                                                                                                    }}
                                                                                                    style={{
                                                                                                        width: '100%',
                                                                                                        padding: '0.2rem 1.1rem 0.2rem 0.35rem',
                                                                                                        fontSize: '0.75rem',
                                                                                                        fontWeight: 600,
                                                                                                        borderRadius: '4px',
                                                                                                        border: '1px solid var(--color-border)',
                                                                                                        background: 'var(--color-surface, #0f172a)',
                                                                                                        color: hasRetain ? '#fbbf24' : 'var(--color-text-main)',
                                                                                                        textAlign: 'right'
                                                                                                    }}
                                                                                                />
                                                                                                <span style={{
                                                                                                    position: 'absolute',
                                                                                                    right: '0.3rem',
                                                                                                    top: '50%',
                                                                                                    transform: 'translateY(-50%)',
                                                                                                    fontSize: '0.68rem',
                                                                                                    color: 'var(--color-text-muted)',
                                                                                                    pointerEvents: 'none'
                                                                                                }}>
                                                                                                    {bt.isSetBased ? 'ชุด' : (round?.currency_symbol || '฿')}
                                                                                                </span>
                                                                                            </div>
                                                                                        </div>
                                                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                                                                                            <span style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)', minWidth: '46px', textAlign: 'right' }}>ตีไม่เกิน:</span>
                                                                                            <div style={{ position: 'relative', width: '80px' }}>
                                                                                                <input
                                                                                                    type="number"
                                                                                                    min="1"
                                                                                                    placeholder="ไม่จำกัด"
                                                                                                    value={capVal}
                                                                                                    onChange={(e) => {
                                                                                                        const val = e.target.value
                                                                                                        setRemainingMaxCapByType(prev => ({
                                                                                                            ...prev,
                                                                                                            [bt.bet_type]: val
                                                                                                        }))
                                                                                                    }}
                                                                                                    style={{
                                                                                                        width: '100%',
                                                                                                        padding: '0.2rem 1.1rem 0.2rem 0.35rem',
                                                                                                        fontSize: '0.75rem',
                                                                                                        fontWeight: 600,
                                                                                                        borderRadius: '4px',
                                                                                                        border: '1px solid var(--color-border)',
                                                                                                        background: 'var(--color-surface, #0f172a)',
                                                                                                        color: hasCap ? '#38bdf8' : 'var(--color-text-main)',
                                                                                                        textAlign: 'right'
                                                                                                    }}
                                                                                                />
                                                                                                <span style={{
                                                                                                    position: 'absolute',
                                                                                                    right: '0.3rem',
                                                                                                    top: '50%',
                                                                                                    transform: 'translateY(-50%)',
                                                                                                    fontSize: '0.68rem',
                                                                                                    color: 'var(--color-text-muted)',
                                                                                                    pointerEvents: 'none'
                                                                                                }}>
                                                                                                    {bt.isSetBased ? 'ชุด' : (round?.currency_symbol || '฿')}
                                                                                                </span>
                                                                                            </div>
                                                                                        </div>
                                                                                    </div>
                                                                                </div>
                                                                            )
                                                                        })}
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        )}

                                                        {/* Bulk Actions Bar with ตีออก Button */}
                                                        <div className="bulk-actions" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.85rem', padding: '0.75rem 1rem', background: 'var(--color-surface)', borderRadius: '8px', flexWrap: 'wrap', gap: '0.5rem' }}>
                                                            <label className="checkbox-container" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                                                                <input
                                                                    type="checkbox"
                                                                    checked={allSelected}
                                                                    onChange={() => {
                                                                        if (allSelected) {
                                                                            const newSelected = { ...selectedRemainingItems }
                                                                            filteredRemainingItems.forEach(item => { delete newSelected[`${item.bet_type}|${item.numbers}`] })
                                                                            setSelectedRemainingItems(newSelected)
                                                                        } else {
                                                                            const newSelected = { ...selectedRemainingItems }
                                                                            filteredRemainingItems.forEach(item => { newSelected[`${item.bet_type}|${item.numbers}`] = true })
                                                                            setSelectedRemainingItems(newSelected)
                                                                        }
                                                                    }}
                                                                    style={{ width: '18px', height: '18px', accentColor: 'var(--color-primary)' }}
                                                                />
                                                                <span style={{ fontWeight: 600 }}>เลือกทั้งหมด ({filteredRemainingItems.length})</span>
                                                            </label>
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                                                                {filteredSelectedCount > 0 && (
                                                                    <span style={{ fontSize: '0.82rem', color: 'var(--color-text-muted)' }}>
                                                                        เลือก {filteredSelectedCount} รายการ 
                                                                        {calculatedRemainingTransferItems.length > 0 ? (
                                                                            <span> (ยอดตีออก {calculatedRemainingTransferItems.length} รายการ: <strong style={{ color: 'var(--color-warning)' }}>{round?.currency_symbol || '฿'}{totalRemainingTransferAmount.toLocaleString()}</strong>)</span>
                                                                        ) : (
                                                                            <span style={{ color: '#ef4444' }}> (ไม่มียอดเกินที่ตั้งเก็บไว้)</span>
                                                                        )}
                                                                    </span>
                                                                )}
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-outline"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation()
                                                                        setGraphLayoffSource('remaining')
                                                                        setShowGraphLayoffModal(true)
                                                                    }}
                                                                    title="เปิดดูกราฟและตัดยอดที่เหลือ"
                                                                    style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', padding: '0.35rem 0.75rem', borderRadius: '6px' }}
                                                                >
                                                                    <FiBarChart2 /> ตัดจากกราฟ
                                                                </button>
                                                                {!isAuditLocked && (
                                                                    <button
                                                                        className="btn btn-warning"
                                                                        onClick={(e) => { e.stopPropagation(); handleOpenRemainingTransferModal(); }}
                                                                        disabled={filteredSelectedCount === 0 || calculatedRemainingTransferItems.length === 0}
                                                                        style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontWeight: 600 }}
                                                                    >
                                                                        <FiSend /> ตีออก ({calculatedRemainingTransferItems.length})
                                                                    </button>
                                                                )}
                                                            </div>
                                                        </div>

                                                        {/* Remaining items table */}
                                                        <div className="inline-table-wrap">
                                                            <table className="inline-table remaining-table">
                                                                <thead>
                                                                    <tr>
                                                                        <th style={{ width: '36px', textAlign: 'center' }}></th>
                                                                        <th 
                                                                            onClick={() => handleToggleRemainingSort('number')}
                                                                            style={{ cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' }}
                                                                            title="คลิกเพื่อเรียงตามเลข (น้อยไปมาก / มากไปน้อย)"
                                                                        >
                                                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', color: remainingSortBy === 'number' ? 'var(--color-warning)' : 'inherit', fontWeight: remainingSortBy === 'number' ? 700 : 600 }}>
                                                                                เลข {remainingSortBy === 'number' ? (remainingSortOrder === 'asc' ? '↑' : '↓') : <span style={{ opacity: 0.35 }}>↕</span>}
                                                                            </span>
                                                                        </th>
                                                                        <th style={{ whiteSpace: 'nowrap' }}>ประเภท</th>
                                                                        <th 
                                                                            onClick={() => handleToggleRemainingSort('total')}
                                                                            style={{ textAlign: 'right', cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' }}
                                                                            title="คลิกเพื่อเรียงตามยอดรวม (มากไปน้อย / น้อยไปมาก)"
                                                                        >
                                                                            <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: '0.25rem', color: remainingSortBy === 'total' ? 'var(--color-warning)' : 'inherit', fontWeight: remainingSortBy === 'total' ? 700 : 600 }}>
                                                                                ยอดรวม {remainingSortBy === 'total' ? (remainingSortOrder === 'asc' ? '↑' : '↓') : <span style={{ opacity: 0.35 }}>↕</span>}
                                                                            </span>
                                                                        </th>
                                                                        <th 
                                                                            onClick={() => handleToggleRemainingSort('remaining')}
                                                                            style={{ textAlign: 'right', cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' }}
                                                                            title="คลิกเพื่อเรียงตามยอดเหลือ (มากไปน้อย / น้อยไปมาก)"
                                                                        >
                                                                            <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: '0.25rem', color: remainingSortBy === 'remaining' ? 'var(--color-warning)' : 'inherit', fontWeight: remainingSortBy === 'remaining' ? 700 : 600 }}>
                                                                                เหลือ {remainingSortBy === 'remaining' ? (remainingSortOrder === 'asc' ? '↑' : '↓') : <span style={{ opacity: 0.35 }}>↕</span>}
                                                                            </span>
                                                                        </th>
                                                                    </tr>
                                                                </thead>
                                                                <tbody>
                                                                    {filteredRemainingItems.map((item, idx) => {
                                                                        const isSelected = !!selectedRemainingItems[`${item.bet_type}|${item.numbers}`]
                                                                        const retainVal = remainingRetainByType[item.bet_type]
                                                                        const capVal = remainingMaxCapByType[item.bet_type]
                                                                        const { transferAmount, hasRetain, hasCap } = calculateRemainingItemTransfer(item, retainVal, capVal)
                                                                        return (
                                                                            <tr
                                                                                key={`${item.numbers}-${item.bet_type}-${idx}`}
                                                                                className={`remaining-table-row ${isSelected ? 'selected' : ''}`}
                                                                                onClick={() => toggleRemainingItem(item)}
                                                                                style={{
                                                                                    cursor: 'pointer',
                                                                                    background: isSelected ? 'rgba(255, 193, 7, 0.15)' : undefined,
                                                                                    transition: 'background 0.15s ease'
                                                                                }}
                                                                            >
                                                                                <td style={{ textAlign: 'center', width: '36px' }} onClick={(e) => e.stopPropagation()}>
                                                                                    <input
                                                                                        type="checkbox"
                                                                                        checked={isSelected}
                                                                                        onChange={() => toggleRemainingItem(item)}
                                                                                        style={{ width: '16px', height: '16px', accentColor: 'var(--color-warning)', cursor: 'pointer' }}
                                                                                    />
                                                                                </td>
                                                                                <td className="number-cell" style={{ whiteSpace: 'nowrap' }}>
                                                                                    <div className="number-value" style={{ fontFamily: "'Monaco', 'Menlo', monospace", color: 'var(--color-primary)', fontWeight: 600, letterSpacing: '0.05em' }}>
                                                                                        {item.numbers}
                                                                                    </div>
                                                                                </td>
                                                                                <td>
                                                                                    <div style={{ fontSize: '0.85rem', color: 'var(--color-text)', fontWeight: 500 }}>
                                                                                        {item.display_bet_type || getRemainingBetTypeDisplay(item.bet_type, round?.lottery_type)}
                                                                                    </div>
                                                                                </td>
                                                                                <td style={{ color: 'var(--color-text-muted)', textAlign: 'right', whiteSpace: 'nowrap' }}>
                                                                                    {(round?.currency_symbol || '฿')}{(Number(item.totalAmount) || 0).toLocaleString()}
                                                                                </td>
                                                                                <td style={{ fontWeight: 600, color: 'var(--color-warning)', textAlign: 'right', whiteSpace: 'nowrap' }}>
                                                                                    <div>{(round?.currency_symbol || '฿')}{(Number(item.remainingAmount) || 0).toLocaleString()}</div>
                                                                                    {(hasRetain || hasCap) && (
                                                                                        <div style={{ fontSize: '0.7rem', fontWeight: 400, color: transferAmount > 0 ? '#38bdf8' : 'var(--color-text-muted)', marginTop: '0.1rem' }}>
                                                                                            {transferAmount > 0 ? `ตีออก ${(round?.currency_symbol || '฿')}${transferAmount.toLocaleString()}` : 'เก็บหมด'}
                                                                                        </div>
                                                                                    )}
                                                                                </td>
                                                                            </tr>
                                                                        )
                                                                    })}
                                                                </tbody>
                                                            </table>
                                                        </div>

                                                        {/* Sticky Bottom Action Bar when items are selected */}
                                                        {filteredSelectedCount > 0 && !isAuditLocked && (
                                                            <div className="dealer-sticky-layoff-bar">
                                                                <div className="dealer-sticky-layoff-info">
                                                                    <span>เลือก <strong>{filteredSelectedCount}</strong> รายการ</span>
                                                                    {calculatedRemainingTransferItems.length > 0 ? (
                                                                        <span className="dealer-sticky-layoff-amount">
                                                                            ตีออก {calculatedRemainingTransferItems.length} รายการ: <strong>{(round?.currency_symbol || '฿')}{totalRemainingTransferAmount.toLocaleString()}</strong>
                                                                        </span>
                                                                    ) : (
                                                                        <span style={{ color: '#ef4444' }}>ไม่มียอดเกินที่ตั้งเก็บไว้</span>
                                                                    )}
                                                                </div>
                                                                <div className="dealer-sticky-layoff-actions">
                                                                    <button
                                                                        type="button"
                                                                        className="btn btn-outline btn-sm"
                                                                        onClick={() => setSelectedRemainingItems({})}
                                                                    >
                                                                        ล้าง
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        className="btn btn-warning btn-sm"
                                                                        onClick={(e) => { e.stopPropagation(); handleOpenRemainingTransferModal() }}
                                                                        disabled={calculatedRemainingTransferItems.length === 0}
                                                                        style={{ fontWeight: 600 }}
                                                                    >
                                                                        <FiSend /> ตีออก ({calculatedRemainingTransferItems.length})
                                                                    </button>
                                                                </div>
                                                            </div>
                                                        )}
                                                    </>
                                                )}
                                            </div>
                                        )
                                    })()}

                                    {inlineTab === 'excess' && (() => {
                                        const filteredSelectedCount = filteredExcessItems.filter(item => selectedExcessItems[`${item.bet_type}|${item.numbers}`]).length
                                        const filteredSelectedAmount = filteredExcessItems
                                            .filter(item => selectedExcessItems[`${item.bet_type}|${item.numbers}`])
                                            .reduce((sum, item) => {
                                                const capVal = excessMaxCapByType[item.bet_type]
                                                const { transferAmount } = calculateExcessItemTransfer(item, capVal)
                                                const setPrice = round?.set_prices?.['4_top'] || 120
                                                return sum + (item.isSetBased ? transferAmount * setPrice : transferAmount)
                                            }, 0)

                                        // Compute breakdown by bet_type for filteredExcessItems
                                        const betTypeStats = {}
                                        filteredExcessItems.forEach(item => {
                                            const bt = item.bet_type
                                            if (!betTypeStats[bt]) {
                                                betTypeStats[bt] = {
                                                    bet_type: bt,
                                                    label: BET_TYPES_BY_LOTTERY[round.lottery_type]?.[bt]?.label || BET_TYPES[bt] || bt,
                                                    count: 0,
                                                    amount: 0,
                                                    selectedCount: 0,
                                                    isSetBased: item.isSetBased,
                                                    excessSets: 0
                                                }
                                            }
                                            const setPrice = round?.set_prices?.['4_top'] || 120
                                            const excessAmt = item.isSetBased ? item.excess * setPrice : item.excess
                                            betTypeStats[bt].count += 1
                                            betTypeStats[bt].amount += excessAmt
                                            if (item.isSetBased) betTypeStats[bt].excessSets += item.excess
                                            if (selectedExcessItems[`${item.bet_type}|${item.numbers}`]) {
                                                betTypeStats[bt].selectedCount += 1
                                            }
                                        })
                                        const betTypeList = Object.values(betTypeStats)

                                        const items3Digit = filteredExcessItems.filter(item => is3DigitBetType(item.bet_type))
                                        const items2Digit = filteredExcessItems.filter(item => is2DigitBetType(item.bet_type))
                                        const itemsRun = filteredExcessItems.filter(item => isRunBetType(item.bet_type))

                                        const all3Selected = items3Digit.length > 0 && items3Digit.every(item => selectedExcessItems[`${item.bet_type}|${item.numbers}`])
                                        const all2Selected = items2Digit.length > 0 && items2Digit.every(item => selectedExcessItems[`${item.bet_type}|${item.numbers}`])
                                        const allRunSelected = itemsRun.length > 0 && itemsRun.every(item => selectedExcessItems[`${item.bet_type}|${item.numbers}`])

                                        const toggleGroup = (groupItems, isAllSelected) => {
                                            const next = { ...selectedExcessItems }
                                            if (isAllSelected) {
                                                groupItems.forEach(item => {
                                                    delete next[`${item.bet_type}|${item.numbers}`]
                                                })
                                            } else {
                                                groupItems.forEach(item => {
                                                    next[`${item.bet_type}|${item.numbers}`] = true
                                                })
                                            }
                                            setSelectedExcessItems(next)
                                        }

                                        const toggleSingleType = (bt, isAllSelected) => {
                                            const typeItems = filteredExcessItems.filter(item => item.bet_type === bt)
                                            const next = { ...selectedExcessItems }
                                            if (isAllSelected) {
                                                typeItems.forEach(item => {
                                                    delete next[`${item.bet_type}|${item.numbers}`]
                                                })
                                            } else {
                                                typeItems.forEach(item => {
                                                    next[`${item.bet_type}|${item.numbers}`] = true
                                                })
                                            }
                                            setSelectedExcessItems(next)
                                        }

                                        return (
                                            <div className="inline-tab-content">
                                                {filteredExcessItems.length === 0 ? (
                                                    <div className="empty-state" style={{ padding: '2rem', textAlign: 'center' }}>
                                                        <FiCheck style={{ fontSize: '2rem', color: 'var(--color-success)', marginBottom: '0.5rem' }} />
                                                        <p style={{ color: 'var(--color-text-muted)' }}>{activeExcessItems.length === 0 ? 'ไม่มียอดเกิน' : 'ไม่พบรายการที่ค้นหา'}</p>
                                                    </div>
                                                ) : (
                                                    <>
                                                        <div className="inline-summary" style={{ marginBottom: '1rem' }}>
                                                            <div className="summary-item">
                                                                <span className="label">ยอดเกินรวม</span>
                                                                <span className="value text-warning">
                                                                    {filteredExcessItems.some(i => i.isSetBased)
                                                                        ? `${filteredExcessItems.reduce((sum, i) => sum + (i.isSetBased ? i.excess : 0), 0)} ชุด`
                                                                        : `${round.currency_symbol}${filteredExcessItems.reduce((sum, i) => sum + (i.excess || 0), 0).toLocaleString()}`}
                                                                </span>
                                                            </div>
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
                                                                <button
                                                                    className="btn btn-sm"
                                                                    onClick={() => handleCopyExcessItems(filteredExcessItems)}
                                                                    title="คัดลอกยอดเกิน"
                                                                    style={{ padding: '0.2rem 0.5rem', fontSize: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}
                                                                >
                                                                    <FiCopy size={12} /> คัดลอก ({filteredExcessItems.length})
                                                                </button>
                                                                {(excessItems.some(i => i.bet_type === '3_tod') || isConvertTodToTopActive) && (
                                                                    <button
                                                                        type="button"
                                                                        className="btn btn-sm"
                                                                        onClick={() => {
                                                                            setIsConvertTodToTopActive(prev => !prev)
                                                                            setSelectedExcessItems({})
                                                                        }}
                                                                        title={`สลับโหมดแปลง 3 ตัวโต๊ดเป็น 3 ตัว${round?.lottery_type === 'thai' ? 'บน' : 'ตรง'}`}
                                                                        style={{
                                                                            padding: '0.2rem 0.55rem',
                                                                            fontSize: '0.75rem',
                                                                            display: 'flex',
                                                                            alignItems: 'center',
                                                                            gap: '0.35rem',
                                                                            background: isConvertTodToTopActive ? 'rgba(245, 158, 11, 0.22)' : 'var(--color-surface-light, rgba(255,255,255,0.06))',
                                                                            border: `1px solid ${isConvertTodToTopActive ? 'var(--color-warning, #f59e0b)' : 'var(--color-border)'}`,
                                                                            color: isConvertTodToTopActive ? '#fbbf24' : 'var(--color-text-main)',
                                                                            borderRadius: '6px',
                                                                            cursor: 'pointer',
                                                                            fontWeight: isConvertTodToTopActive ? 600 : 400
                                                                        }}
                                                                    >
                                                                        <FiRotateCcw size={12} style={{ transform: isConvertTodToTopActive ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }} />
                                                                        <span>แปลงโต๊ดเป็น{round?.lottery_type === 'thai' ? 'บน' : 'ตรง'}: {isConvertTodToTopActive ? 'เปิด (ON)' : 'ปิด (OFF)'}</span>
                                                                    </button>
                                                                )}
                                                            </div>
                                                        </div>

                                                        {/* Quick Bet Type Selection Panel */}
                                                        {betTypeList.length > 0 && (
                                                            <div style={{
                                                                background: 'var(--color-surface, #1e293b)',
                                                                border: '1px solid var(--color-border, #334155)',
                                                                borderRadius: '10px',
                                                                padding: '0.75rem 0.9rem',
                                                                marginBottom: '0.85rem',
                                                                display: 'flex',
                                                                flexDirection: 'column',
                                                                gap: '0.55rem'
                                                            }}>
                                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.45rem' }}>
                                                                    <span style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--color-text-main)', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                                                        <FiCheckSquare style={{ color: 'var(--color-warning, #f59e0b)' }} /> เลือกตีออกตามประเภทเลข:
                                                                    </span>
                                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                                                                        {items3Digit.length > 0 && (
                                                                            <button
                                                                                type="button"
                                                                                className="btn btn-sm"
                                                                                onClick={() => toggleGroup(items3Digit, all3Selected)}
                                                                                style={{
                                                                                    padding: '0.2rem 0.5rem',
                                                                                    fontSize: '0.74rem',
                                                                                    background: all3Selected ? 'rgba(245, 158, 11, 0.22)' : 'var(--color-surface-light, rgba(255,255,255,0.06))',
                                                                                    border: `1px solid ${all3Selected ? 'var(--color-warning, #f59e0b)' : 'var(--color-border)'}`,
                                                                                    color: all3Selected ? '#fbbf24' : 'var(--color-text-main)',
                                                                                    borderRadius: '6px',
                                                                                    cursor: 'pointer',
                                                                                    display: 'flex',
                                                                                    alignItems: 'center',
                                                                                    gap: '0.3rem',
                                                                                    fontWeight: all3Selected ? 600 : 400
                                                                                }}
                                                                            >
                                                                                <span>🎯 3 ตัวทั้งหมด</span>
                                                                                <span style={{ opacity: 0.8, fontSize: '0.7rem' }}>({items3Digit.length})</span>
                                                                            </button>
                                                                        )}
                                                                        {items2Digit.length > 0 && (
                                                                            <button
                                                                                type="button"
                                                                                className="btn btn-sm"
                                                                                onClick={() => toggleGroup(items2Digit, all2Selected)}
                                                                                style={{
                                                                                    padding: '0.2rem 0.5rem',
                                                                                    fontSize: '0.74rem',
                                                                                    background: all2Selected ? 'rgba(245, 158, 11, 0.22)' : 'var(--color-surface-light, rgba(255,255,255,0.06))',
                                                                                    border: `1px solid ${all2Selected ? 'var(--color-warning, #f59e0b)' : 'var(--color-border)'}`,
                                                                                    color: all2Selected ? '#fbbf24' : 'var(--color-text-main)',
                                                                                    borderRadius: '6px',
                                                                                    cursor: 'pointer',
                                                                                    display: 'flex',
                                                                                    alignItems: 'center',
                                                                                    gap: '0.3rem',
                                                                                    fontWeight: all2Selected ? 600 : 400
                                                                                }}
                                                                            >
                                                                                <span>🎯 2 ตัวทั้งหมด</span>
                                                                                <span style={{ opacity: 0.8, fontSize: '0.7rem' }}>({items2Digit.length})</span>
                                                                            </button>
                                                                        )}
                                                                        {itemsRun.length > 0 && (
                                                                            <button
                                                                                type="button"
                                                                                className="btn btn-sm"
                                                                                onClick={() => toggleGroup(itemsRun, allRunSelected)}
                                                                                style={{
                                                                                    padding: '0.2rem 0.5rem',
                                                                                    fontSize: '0.74rem',
                                                                                    background: allRunSelected ? 'rgba(245, 158, 11, 0.22)' : 'var(--color-surface-light, rgba(255,255,255,0.06))',
                                                                                    border: `1px solid ${allRunSelected ? 'var(--color-warning, #f59e0b)' : 'var(--color-border)'}`,
                                                                                    color: allRunSelected ? '#fbbf24' : 'var(--color-text-main)',
                                                                                    borderRadius: '6px',
                                                                                    cursor: 'pointer',
                                                                                    display: 'flex',
                                                                                    alignItems: 'center',
                                                                                    gap: '0.3rem',
                                                                                    fontWeight: allRunSelected ? 600 : 400
                                                                                }}
                                                                            >
                                                                                <span>🎯 เลขวิ่ง</span>
                                                                                <span style={{ opacity: 0.8, fontSize: '0.7rem' }}>({itemsRun.length})</span>
                                                                            </button>
                                                                        )}
                                                                        {filteredSelectedCount > 0 && (
                                                                            <button
                                                                                type="button"
                                                                                className="btn btn-sm"
                                                                                onClick={() => setSelectedExcessItems({})}
                                                                                style={{
                                                                                    padding: '0.2rem 0.45rem',
                                                                                    fontSize: '0.72rem',
                                                                                    background: 'transparent',
                                                                                    border: '1px solid var(--color-border)',
                                                                                    color: 'var(--color-text-muted)',
                                                                                    borderRadius: '6px',
                                                                                    cursor: 'pointer'
                                                                                }}
                                                                            >
                                                                                ล้างที่เลือก
                                                                            </button>
                                                                        )}
                                                                    </div>
                                                                </div>

                                                                {/* Individual Bet Type Chips */}
                                                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                                                                    {betTypeList.map(bt => {
                                                                        const isAll = bt.selectedCount === bt.count && bt.count > 0
                                                                        const isPartial = bt.selectedCount > 0 && bt.selectedCount < bt.count
                                                                        return (
                                                                            <button
                                                                                key={bt.bet_type}
                                                                                type="button"
                                                                                onClick={() => toggleSingleType(bt.bet_type, isAll)}
                                                                                style={{
                                                                                    display: 'inline-flex',
                                                                                    alignItems: 'center',
                                                                                    gap: '0.35rem',
                                                                                    padding: '0.3rem 0.6rem',
                                                                                    borderRadius: '20px',
                                                                                    fontSize: '0.78rem',
                                                                                    cursor: 'pointer',
                                                                                    transition: 'all 0.15s ease',
                                                                                    background: isAll 
                                                                                        ? 'rgba(245, 158, 11, 0.22)' 
                                                                                        : isPartial 
                                                                                            ? 'rgba(245, 158, 11, 0.08)' 
                                                                                            : 'rgba(255, 255, 255, 0.04)',
                                                                                    border: isAll 
                                                                                        ? '1px solid var(--color-warning, #f59e0b)' 
                                                                                        : isPartial 
                                                                                            ? '1px dashed var(--color-warning, #f59e0b)' 
                                                                                            : '1px solid var(--color-border, #334155)',
                                                                                    color: (isAll || isPartial) ? '#fbbf24' : 'var(--color-text-main)',
                                                                                    fontWeight: isAll ? 600 : 400
                                                                                }}
                                                                                title={`คลิกเพื่อ${isAll ? 'ยกเลิก' : 'เลือก'}เลข ${bt.label} ทั้งหมด`}
                                                                            >
                                                                                <span style={{
                                                                                    display: 'inline-flex',
                                                                                    alignItems: 'center',
                                                                                    justifyContent: 'center',
                                                                                    width: '13px',
                                                                                    height: '13px',
                                                                                    borderRadius: '50%',
                                                                                    background: isAll ? 'var(--color-warning, #f59e0b)' : 'transparent',
                                                                                    color: isAll ? '#1e293b' : 'inherit',
                                                                                    fontSize: '0.62rem',
                                                                                    fontWeight: 'bold',
                                                                                    border: isAll ? 'none' : '1px solid currentColor'
                                                                                }}>
                                                                                    {isAll ? '✓' : isPartial ? '–' : ''}
                                                                                </span>
                                                                                <span>{bt.label}</span>
                                                                                <span style={{
                                                                                    fontSize: '0.72rem',
                                                                                    opacity: 0.85
                                                                                }}>
                                                                                    {isPartial ? `(${bt.selectedCount}/${bt.count})` : `(${bt.count})`}
                                                                                </span>
                                                                            </button>
                                                                        )
                                                                    })}
                                                                </div>

                                                                {/* Split Layoff Cap Settings per Bet Type */}
                                                                <div style={{
                                                                    marginTop: '0.45rem',
                                                                    paddingTop: '0.65rem',
                                                                    borderTop: '1px solid rgba(255, 255, 255, 0.08)',
                                                                    display: 'flex',
                                                                    flexDirection: 'column',
                                                                    gap: '0.5rem'
                                                                }}>
                                                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.4rem' }}>
                                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                                                                            <span style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--color-text-main)' }}>
                                                                                📤 แบ่งตีออกไม่เกินตัวละ (แยกตามประเภทเลข):
                                                                            </span>
                                                                            <span style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)' }}>
                                                                                (เว้นว่าง = ตีออกยอดเกินทั้งหมด 100% | ยอดเกินไม่ถึง = ตีออกเท่าที่มี)
                                                                            </span>
                                                                        </div>
                                                                        {Object.values(excessMaxCapByType).some(v => v !== '' && v !== undefined && v !== null) && (
                                                                            <button
                                                                                type="button"
                                                                                onClick={() => setExcessMaxCapByType({})}
                                                                                style={{
                                                                                    background: 'transparent',
                                                                                    border: '1px solid var(--color-border)',
                                                                                    color: 'var(--color-text-muted)',
                                                                                    borderRadius: '4px',
                                                                                    padding: '0.15rem 0.5rem',
                                                                                    fontSize: '0.72rem',
                                                                                    cursor: 'pointer'
                                                                                }}
                                                                            >
                                                                                ล้างยอดตีไม่เกินทั้งหมด
                                                                            </button>
                                                                        )}
                                                                    </div>

                                                                    <div style={{
                                                                        display: 'grid',
                                                                        gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))',
                                                                        gap: '0.5rem'
                                                                    }}>
                                                                        {betTypeList.map(bt => {
                                                                            const capVal = excessMaxCapByType[bt.bet_type] ?? ''
                                                                            const hasCap = capVal !== '' && !isNaN(Number(capVal)) && Number(capVal) > 0
                                                                            return (
                                                                                <div
                                                                                    key={`excess-cap-${bt.bet_type}`}
                                                                                    style={{
                                                                                        display: 'flex',
                                                                                        alignItems: 'center',
                                                                                        justifyContent: 'space-between',
                                                                                        padding: '0.35rem 0.65rem',
                                                                                        background: hasCap ? 'rgba(56, 189, 248, 0.1)' : 'rgba(0, 0, 0, 0.25)',
                                                                                        border: `1px solid ${hasCap ? 'rgba(56, 189, 248, 0.4)' : 'var(--color-border, #334155)'}`,
                                                                                        borderRadius: '6px',
                                                                                        gap: '0.5rem'
                                                                                    }}
                                                                                >
                                                                                    <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 }}>
                                                                                        <span style={{ fontSize: '0.78rem', fontWeight: 600, color: hasCap ? '#38bdf8' : 'var(--color-text-main)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                                                            {bt.label}
                                                                                        </span>
                                                                                        <span style={{ fontSize: '0.68rem', color: 'var(--color-text-muted)' }}>
                                                                                            {bt.count} รายการ {hasCap ? `(ไม่เกิน ${bt.isSetBased ? `${Number(capVal).toLocaleString()} ชุด` : `฿${Number(capVal).toLocaleString()}`})` : '(ออกหมด)'}
                                                                                        </span>
                                                                                    </div>
                                                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                                                                                        <span style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)' }}>ตีไม่เกิน:</span>
                                                                                        <div style={{ position: 'relative', width: '85px' }}>
                                                                                            <input
                                                                                                type="number"
                                                                                                min="1"
                                                                                                placeholder="ออกหมด"
                                                                                                value={capVal}
                                                                                                onChange={(e) => {
                                                                                                    const val = e.target.value
                                                                                                    setExcessMaxCapByType(prev => ({
                                                                                                        ...prev,
                                                                                                        [bt.bet_type]: val
                                                                                                    }))
                                                                                                }}
                                                                                                style={{
                                                                                                    width: '100%',
                                                                                                    padding: '0.25rem 1.2rem 0.25rem 0.45rem',
                                                                                                    fontSize: '0.78rem',
                                                                                                    fontWeight: 600,
                                                                                                    borderRadius: '4px',
                                                                                                    border: '1px solid var(--color-border)',
                                                                                                    background: 'var(--color-surface, #0f172a)',
                                                                                                    color: hasCap ? '#38bdf8' : 'var(--color-text-main)',
                                                                                                    textAlign: 'right'
                                                                                                }}
                                                                                            />
                                                                                            <span style={{
                                                                                                position: 'absolute',
                                                                                                right: '0.35rem',
                                                                                                top: '50%',
                                                                                                transform: 'translateY(-50%)',
                                                                                                fontSize: '0.7rem',
                                                                                                color: 'var(--color-text-muted)',
                                                                                                pointerEvents: 'none'
                                                                                            }}>
                                                                                                {bt.isSetBased ? 'ชุด' : (round?.currency_symbol || '฿')}
                                                                                            </span>
                                                                                        </div>
                                                                                    </div>
                                                                                </div>
                                                                            )
                                                                        })}
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        )}

                                                        <div className="bulk-actions" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem', padding: '0.75rem', background: 'var(--color-surface)', borderRadius: '8px' }}>
                                                            <label className="checkbox-container" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                                                                <input
                                                                    type="checkbox"
                                                                    checked={filteredExcessItems.length > 0 && filteredExcessItems.every(item => selectedExcessItems[`${item.bet_type}|${item.numbers}`])}
                                                                    onChange={() => {
                                                                        const allSelected = filteredExcessItems.every(item => selectedExcessItems[`${item.bet_type}|${item.numbers}`])
                                                                        if (allSelected) {
                                                                            const newSelected = { ...selectedExcessItems }
                                                                            filteredExcessItems.forEach(item => { delete newSelected[`${item.bet_type}|${item.numbers}`] })
                                                                            setSelectedExcessItems(newSelected)
                                                                        } else {
                                                                            const newSelected = { ...selectedExcessItems }
                                                                            filteredExcessItems.forEach(item => { newSelected[`${item.bet_type}|${item.numbers}`] = true })
                                                                            setSelectedExcessItems(newSelected)
                                                                        }
                                                                    }}
                                                                    style={{ width: '18px', height: '18px', accentColor: 'var(--color-primary)' }}
                                                                />
                                                                <span>เลือกทั้งหมด ({filteredExcessItems.length})</span>
                                                            </label>
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                                                {filteredSelectedCount > 0 && (
                                                                    <span style={{ fontSize: '0.82rem', color: 'var(--color-warning)', fontWeight: 600 }}>
                                                                        {round.currency_symbol}{filteredSelectedAmount.toLocaleString()}
                                                                    </span>
                                                                )}
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-outline"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation()
                                                                        setGraphLayoffSource('excess')
                                                                        setShowGraphLayoffModal(true)
                                                                    }}
                                                                    title="เปิดดูกราฟและตัดยอดเกิน"
                                                                    style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', padding: '0.35rem 0.75rem', borderRadius: '6px' }}
                                                                >
                                                                    <FiBarChart2 /> ตัดจากกราฟ
                                                                </button>
                                                                {!isAuditLocked && (
                                                                    <button
                                                                        className="btn btn-warning"
                                                                        onClick={(e) => { e.stopPropagation(); handleOpenTransferModal(); }}
                                                                        disabled={filteredSelectedCount === 0 || calculatedExcessTransferItems.length === 0}
                                                                    >
                                                                        <FiSend /> ตีออก ({calculatedExcessTransferItems.length})
                                                                    </button>
                                                                )}
                                                            </div>
                                                        </div>

                                                        {/* Excess items table */}
                                                        <div className="inline-table-wrap">
                                                            <table className="inline-table excess-table">
                                                                <thead>
                                                                    <tr>
                                                                        <th style={{ width: '36px', textAlign: 'center' }}></th>
                                                                        <th 
                                                                            onClick={() => handleToggleExcessSort('number')}
                                                                            style={{ cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' }}
                                                                            title="คลิกเพื่อเรียงตามเลข (น้อยไปมาก / มากไปน้อย)"
                                                                        >
                                                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', color: excessSortBy === 'number' ? 'var(--color-warning)' : 'inherit', fontWeight: excessSortBy === 'number' ? 700 : 600 }}>
                                                                                เลข {excessSortBy === 'number' ? (excessSortOrder === 'asc' ? '↑' : '↓') : <span style={{ opacity: 0.35 }}>↕</span>}
                                                                            </span>
                                                                        </th>
                                                                        <th style={{ whiteSpace: 'nowrap' }}>ประเภท</th>
                                                                        <th 
                                                                            onClick={() => handleToggleExcessSort('excess')}
                                                                            style={{ textAlign: 'right', cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' }}
                                                                            title="คลิกเพื่อเรียงตามจำนวนเงินเกิน (มากไปน้อย / น้อยไปมาก)"
                                                                        >
                                                                            <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: '0.25rem', color: excessSortBy === 'excess' ? 'var(--color-warning)' : 'inherit', fontWeight: excessSortBy === 'excess' ? 700 : 600 }}>
                                                                                จำนวน {excessSortBy === 'excess' ? (excessSortOrder === 'asc' ? '↑' : '↓') : <span style={{ opacity: 0.35 }}>↕</span>}
                                                                            </span>
                                                                        </th>
                                                                    </tr>
                                                                </thead>
                                                                <tbody>
                                                                    {filteredExcessItems.map((item, idx) => {
                                                                        const isSelected = selectedExcessItems[`${item.bet_type}|${item.numbers}`]
                                                                        const setPrice = round?.set_prices?.['4_top'] || 120
                                                                        const capVal = excessMaxCapByType[item.bet_type]
                                                                        const { transferAmount, hasCap } = calculateExcessItemTransfer(item, capVal)
                                                                        const transferTotal = item.isSetBased ? transferAmount * setPrice : transferAmount
                                                                        const excessTotal = item.isSetBased ? item.excess * setPrice : item.excess
                                                                        return (
                                                                            <tr
                                                                                key={`${item.numbers}-${item.bet_type}-${idx}`}
                                                                                className={`excess-table-row ${isSelected ? 'selected' : ''}`}
                                                                                onClick={() => toggleExcessItem(item)}
                                                                                style={{
                                                                                    cursor: 'pointer',
                                                                                    background: isSelected ? 'rgba(255, 193, 7, 0.15)' : undefined,
                                                                                    transition: 'background 0.15s ease'
                                                                                }}
                                                                            >
                                                                                <td style={{ textAlign: 'center', width: '36px' }} onClick={(e) => e.stopPropagation()}>
                                                                                    <input
                                                                                        type="checkbox"
                                                                                        checked={isSelected || false}
                                                                                        onChange={() => toggleExcessItem(item)}
                                                                                        style={{ width: '16px', height: '16px', accentColor: 'var(--color-warning)', cursor: 'pointer' }}
                                                                                    />
                                                                                </td>
                                                                                <td className="number-cell" style={{ whiteSpace: 'nowrap' }}>
                                                                                    <div className="number-value" style={{ fontFamily: "'Monaco', 'Menlo', monospace", color: 'var(--color-primary)', fontWeight: 600, letterSpacing: '0.05em' }}>
                                                                                        {item.displayNumbers || item.numbers}
                                                                                    </div>
                                                                                </td>
                                                                                <td>
                                                                                    <div style={{ fontWeight: 500, fontSize: '0.85rem', color: 'var(--color-text)' }}>
                                                                                        {BET_TYPES_BY_LOTTERY[round.lottery_type]?.[item.bet_type]?.label || BET_TYPES[item.bet_type] || item.bet_type}
                                                                                    </div>
                                                                                    <div style={{ fontSize: '0.74rem', color: 'var(--color-text-muted)', marginTop: '0.1rem', lineHeight: '1.25' }}>
                                                                                        {item.isConvertedFromTod && !item.isMergedWithTod ? (
                                                                                            <>ยอดโต๊ดเดิม: {round.currency_symbol}{(item.originalTodExcess || 0).toLocaleString()} • แตก {item.convertedPermutationsCount || 6} ชุด</>
                                                                                        ) : item.isAIRecommended && item.limitType === 'ai' ? (
                                                                                            <>ยอดปัจจุบัน: {round.currency_symbol}{(item.total || 0).toLocaleString()} → เก็บไว้: {round.currency_symbol}{(item.limit || 0).toLocaleString()}</>
                                                                                        ) : (
                                                                                            <>ยอด: {round.currency_symbol}{(item.total || 0).toLocaleString()}{item.isSetBased && ` (${item.setCount} ชุด)`} • {item.limitType === 'blocked' ? '🔴 ปิด' : 'อั้น'}: {item.isSetBased ? `${item.limit || 0} ชุด` : `${round.currency_symbol}${(item.limit || 0).toLocaleString()}`}{item.isNumberLimit && item.payoutPercent < 100 ? ` • จ่าย ${item.payoutPercent}%` : ''}</>
                                                                                        )}
                                                                                    </div>
                                                                                    {item.isMergedWithTod && (
                                                                                        <div style={{ fontSize: '0.72rem', color: '#fbbf24', marginTop: '0.15rem', fontWeight: 500 }}>
                                                                                            (ตรงเดิม {round.currency_symbol}{(item.originalTopExcess || 0).toLocaleString()} + แปลงจากโต๊ด {round.currency_symbol}{(item.convertedTodExcess || 0).toLocaleString()})
                                                                                        </div>
                                                                                    )}
                                                                                    {item.isConvertedFromTod && !item.isMergedWithTod && (
                                                                                        <div style={{ fontSize: '0.72rem', color: '#38bdf8', marginTop: '0.15rem', fontWeight: 500 }}>
                                                                                            💫 แตกจากโต๊ด {item.originalTodNumbers}
                                                                                        </div>
                                                                                    )}
                                                                                </td>
                                                                                <td style={{ textAlign: 'right', fontWeight: 600, color: 'var(--color-warning)', whiteSpace: 'nowrap' }}>
                                                                                    {item.isAIRecommended && <div style={{ fontSize: '0.65rem', color: 'var(--color-text-muted)', marginBottom: '0.1rem' }}>ตีออก</div>}
                                                                                    <div style={{ color: hasCap && transferAmount < item.excess ? '#38bdf8' : 'var(--color-warning)' }}>
                                                                                        {round.currency_symbol}{(transferTotal || 0).toLocaleString()}
                                                                                    </div>
                                                                                    {hasCap && transferAmount < item.excess && (
                                                                                        <div style={{ fontSize: '0.68rem', fontWeight: 400, color: 'var(--color-text-muted)' }}>
                                                                                            (เกินจริง {round.currency_symbol}{excessTotal.toLocaleString()})
                                                                                        </div>
                                                                                    )}
                                                                                    {item.isSetBased && <div style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)' }}>({transferAmount} ชุด)</div>}
                                                                                </td>
                                                                            </tr>
                                                                        )
                                                                    })}
                                                                </tbody>
                                                            </table>
                                                        </div>

                                                        {/* Sticky Bottom Action Bar for Excess Tab */}
                                                        {filteredSelectedCount > 0 && !isAuditLocked && (
                                                            <div className="dealer-sticky-layoff-bar">
                                                                <div className="dealer-sticky-layoff-info">
                                                                    <span>เลือก <strong>{filteredSelectedCount}</strong> รายการ</span>
                                                                    {calculatedExcessTransferItems.length > 0 && (
                                                                        <span className="dealer-sticky-layoff-amount">
                                                                            ตีออก {calculatedExcessTransferItems.length} รายการ: <strong>{(round?.currency_symbol || '฿')}{filteredSelectedAmount.toLocaleString()}</strong>
                                                                        </span>
                                                                    )}
                                                                </div>
                                                                <div className="dealer-sticky-layoff-actions">
                                                                    <button
                                                                        type="button"
                                                                        className="btn btn-outline btn-sm"
                                                                        onClick={() => setSelectedExcessItems({})}
                                                                    >
                                                                        ล้าง
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        className="btn btn-warning btn-sm"
                                                                        onClick={(e) => { e.stopPropagation(); handleOpenTransferModal() }}
                                                                        disabled={calculatedExcessTransferItems.length === 0}
                                                                        style={{ fontWeight: 600 }}
                                                                    >
                                                                        <FiSend /> ตีออก ({calculatedExcessTransferItems.length})
                                                                    </button>
                                                                </div>
                                                            </div>
                                                        )}
                                                    </>
                                                )}
                                            </div>
                                        )
                                    })()}

                                    {showTransferModal && (
                                        <div className="modal-overlay" onClick={(e) => { e.stopPropagation(); setShowTransferModal(false); setGraphTransferItems(null); }}>
                                            <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: (transferSource === 'remaining' || transferSource === 'total' || (graphTransferItems && graphTransferItems.length > 0)) ? '540px' : '450px' }}>
                                                <div className="modal-header">
                                                    <h3><FiSend /> {graphTransferItems && graphTransferItems.length > 0 ? 'ตีออกยอดตัดจากกราฟ' : (transferSource === 'total' ? 'ตีออกจากยอดรวม' : (transferSource === 'remaining' ? 'ตีออกยอดที่เหลือ' : 'ตีออกยอดเกิน'))}</h3>
                                                    <button className="modal-close" onClick={() => { setShowTransferModal(false); setGraphTransferItems(null); }}><FiX /></button>
                                                </div>
                                                <div className="modal-body">
                                                    {/* Remaining / Total / Graph Tab: Summary Banner */}
                                                    {(transferSource === 'remaining' || transferSource === 'total' || (graphTransferItems && graphTransferItems.length > 0)) && (
                                                        <div style={{
                                                            background: 'rgba(245, 158, 11, 0.08)',
                                                            border: '1px solid rgba(245, 158, 11, 0.25)',
                                                            borderRadius: '8px',
                                                            padding: '0.75rem 0.9rem',
                                                            marginBottom: '1rem',
                                                            display: 'flex',
                                                            justifyContent: 'space-between',
                                                            alignItems: 'center',
                                                            flexWrap: 'wrap',
                                                            gap: '0.5rem'
                                                        }}>
                                                            <div>
                                                                <div style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>
                                                                    สรุปยอดที่จะตีออก:
                                                                </div>
                                                                <div style={{ fontSize: '1.05rem', fontWeight: 700, color: 'var(--color-warning)' }}>
                                                                    {modalSelectedCount} รายการ • {round?.currency_symbol || '฿'}{(Number(modalSelectedAmount) || 0).toLocaleString()}
                                                                </div>
                                                            </div>
                                                            {((transferSource === 'remaining' && isConvertTodToTopRemainingActive) || (transferSource === 'total' && isConvertTodToTopTotalActive) || (transferSource === 'excess' && isConvertTodToTopActive)) && modalSelectedItems.some(item => item.isConvertedFromTod) && (
                                                                <span style={{
                                                                    fontSize: '0.74rem',
                                                                    color: '#38bdf8',
                                                                    background: 'rgba(56, 189, 248, 0.12)',
                                                                    border: '1px solid rgba(56, 189, 248, 0.3)',
                                                                    padding: '0.25rem 0.55rem',
                                                                    borderRadius: '4px',
                                                                    fontWeight: 500
                                                                }}>
                                                                    ✨ แปลง 3 ตัวโต๊ดเป็น{round?.lottery_type === 'thai' ? 'บน' : 'ตรง'}แล้ว
                                                                </span>
                                                            )}
                                                        </div>
                                                    )}

                                                    {/* Bet Type Breakdown & Selection Checklist */}
                                                    {(transferSource === 'excess' || (graphTransferItems && graphTransferItems.length > 0)) && (
                                                        <div style={{
                                                            background: 'var(--color-surface-light, rgba(255,255,255,0.04))',
                                                            border: '1px solid var(--color-border, #334155)',
                                                            borderRadius: '8px',
                                                            padding: '0.75rem 0.85rem',
                                                            marginBottom: '1rem'
                                                        }}>
                                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem' }}>
                                                                <span style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--color-text-main)' }}>
                                                                    ประเภทเลขที่จะตีออกในรอบนี้:
                                                                </span>
                                                                <span style={{ fontSize: '0.8rem', color: 'var(--color-warning)', fontWeight: 600 }}>
                                                                    {modalSelectedCount} รายการ ({round?.currency_symbol || '฿'}{(Number(modalSelectedAmount) || 0).toLocaleString()})
                                                                </span>
                                                            </div>

                                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', maxHeight: '180px', overflowY: 'auto' }}>
                                                                {Object.entries(modalBetTypeBreakdown).map(([bt, info]) => {
                                                                    const isChecked = transferModalBetTypes[bt] !== false
                                                                    return (
                                                                        <label
                                                                            key={bt}
                                                                            style={{
                                                                                display: 'flex',
                                                                                alignItems: 'center',
                                                                                justifyContent: 'space-between',
                                                                                padding: '0.45rem 0.65rem',
                                                                                background: isChecked ? 'rgba(245, 158, 11, 0.12)' : 'rgba(0,0,0,0.2)',
                                                                                border: `1px solid ${isChecked ? 'rgba(245, 158, 11, 0.35)' : 'var(--color-border)'}`,
                                                                                borderRadius: '6px',
                                                                                cursor: 'pointer',
                                                                                transition: 'all 0.15s ease'
                                                                            }}
                                                                        >
                                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
                                                                                <input
                                                                                    type="checkbox"
                                                                                    checked={isChecked}
                                                                                    onChange={() => {
                                                                                        setTransferModalBetTypes(prev => ({
                                                                                            ...prev,
                                                                                            [bt]: !isChecked
                                                                                        }))
                                                                                    }}
                                                                                    style={{ width: '16px', height: '16px', accentColor: 'var(--color-warning)' }}
                                                                                />
                                                                                <span style={{ fontSize: '0.85rem', fontWeight: 500, color: isChecked ? 'var(--color-text-main)' : 'var(--color-text-muted)' }}>
                                                                                    {info.label}
                                                                                </span>
                                                                                <span style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)' }}>
                                                                                    ({info.count} รายการ)
                                                                                </span>
                                                                            </div>
                                                                            <span style={{ fontSize: '0.82rem', fontWeight: 600, color: isChecked ? 'var(--color-warning)' : 'var(--color-text-muted)' }}>
                                                                                {info.isSetBased ? `${info.excessSets} ชุด` : `${round?.currency_symbol || '฿'}${(Number(info.amount) || 0).toLocaleString()}`}
                                                                            </span>
                                                                        </label>
                                                                    )
                                                                })}
                                                            </div>

                                                            {modalSelectedCount === 0 && (
                                                                <p style={{ color: 'var(--color-danger, #ef4444)', fontSize: '0.78rem', marginTop: '0.5rem', textAlign: 'center' }}>
                                                                    * กรุณาเลือกประเภทเลขที่จะตีออกอย่างน้อย 1 ประเภท
                                                                </p>
                                                            )}
                                                        </div>
                                                    )}

                                                    {/* Items Preview for Remaining / Total tab */}
                                                    {(transferSource === 'remaining' || transferSource === 'total' || (graphTransferItems && graphTransferItems.length > 0)) && (
                                                        <div style={{
                                                            background: 'rgba(0,0,0,0.2)',
                                                            border: '1px solid var(--color-border)',
                                                            borderRadius: '8px',
                                                            padding: '0.65rem 0.85rem',
                                                            marginBottom: '1rem'
                                                        }}>
                                                            <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: '0.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                                <span>รายการที่จะตีออก ({modalSelectedCount} รายการ):</span>
                                                                <span style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)', fontWeight: 400 }}>
                                                                    (คลิกเพื่อเรียงลำดับ)
                                                                </span>
                                                            </div>

                                                            {/* Column Sort Header */}
                                                            <div style={{
                                                                display: 'flex',
                                                                alignItems: 'center',
                                                                justifyContent: 'space-between',
                                                                padding: '0.25rem 0.55rem',
                                                                background: 'rgba(255, 255, 255, 0.03)',
                                                                border: '1px solid rgba(255, 255, 255, 0.06)',
                                                                borderRadius: '6px',
                                                                marginBottom: '0.45rem',
                                                                fontSize: '0.75rem',
                                                                fontWeight: 600,
                                                                userSelect: 'none'
                                                            }}>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleToggleModalTransferSort('number')}
                                                                    style={{
                                                                        background: modalTransferSortBy === 'number' ? 'rgba(245, 158, 11, 0.16)' : 'transparent',
                                                                        border: `1px solid ${modalTransferSortBy === 'number' ? 'rgba(245, 158, 11, 0.4)' : 'transparent'}`,
                                                                        borderRadius: '4px',
                                                                        padding: '0.2rem 0.5rem',
                                                                        cursor: 'pointer',
                                                                        font: 'inherit',
                                                                        display: 'inline-flex',
                                                                        alignItems: 'center',
                                                                        gap: '0.25rem',
                                                                        color: modalTransferSortBy === 'number' ? 'var(--color-warning)' : 'var(--color-text-muted)',
                                                                        transition: 'all 0.15s ease'
                                                                    }}
                                                                    title="คลิกเพื่อเรียงตามเลข (น้อยไปมาก / มากไปน้อย)"
                                                                >
                                                                    <span>เลข</span>
                                                                    <span style={{ fontSize: '0.78rem', fontWeight: 700 }}>
                                                                        {modalTransferSortBy === 'number' ? (modalTransferSortOrder === 'asc' ? '↑' : '↓') : <span style={{ opacity: 0.35 }}>↕</span>}
                                                                    </span>
                                                                </button>

                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleToggleModalTransferSort('amount')}
                                                                    style={{
                                                                        background: modalTransferSortBy === 'amount' ? 'rgba(245, 158, 11, 0.16)' : 'transparent',
                                                                        border: `1px solid ${modalTransferSortBy === 'amount' ? 'rgba(245, 158, 11, 0.4)' : 'transparent'}`,
                                                                        borderRadius: '4px',
                                                                        padding: '0.2rem 0.5rem',
                                                                        cursor: 'pointer',
                                                                        font: 'inherit',
                                                                        display: 'inline-flex',
                                                                        alignItems: 'center',
                                                                        gap: '0.25rem',
                                                                        color: modalTransferSortBy === 'amount' ? 'var(--color-warning)' : 'var(--color-text-muted)',
                                                                        transition: 'all 0.15s ease'
                                                                    }}
                                                                    title="คลิกเพื่อเรียงตามจำนวนที่ตีออก (มากไปน้อย / น้อยไปมาก)"
                                                                >
                                                                    <span>จำนวนที่ตีออก</span>
                                                                    <span style={{ fontSize: '0.78rem', fontWeight: 700 }}>
                                                                        {modalTransferSortBy === 'amount' ? (modalTransferSortOrder === 'asc' ? '↑' : '↓') : <span style={{ opacity: 0.35 }}>↕</span>}
                                                                    </span>
                                                                </button>
                                                            </div>

                                                            <div style={{ maxHeight: '160px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                                                                {sortedModalSelectedItems.length === 0 ? (
                                                                    <div style={{ textAlign: 'center', padding: '0.75rem', color: 'var(--color-text-muted)', fontSize: '0.78rem', fontStyle: 'italic' }}>
                                                                        ไม่มีรายการที่จะตีออก (ไม่มียอดที่เกินจำนวนเงินที่เก็บไว้)
                                                                    </div>
                                                                ) : (
                                                                    sortedModalSelectedItems.map((item, idx) => (
                                                                        <div
                                                                            key={idx}
                                                                            style={{
                                                                                display: 'flex',
                                                                                alignItems: 'center',
                                                                                justifyContent: 'space-between',
                                                                                padding: '0.35rem 0.55rem',
                                                                                background: 'rgba(255,255,255,0.03)',
                                                                                borderRadius: '4px',
                                                                                fontSize: '0.8rem'
                                                                            }}
                                                                        >
                                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                                                <span style={{ fontFamily: 'monospace', fontWeight: 600, color: '#fbbf24', minWidth: '45px' }}>
                                                                                    {item.displayNumbers || item.numbers}
                                                                                </span>
                                                                                <span style={{ color: 'var(--color-text-muted)', fontSize: '0.74rem' }}>
                                                                                    {item.display_bet_type || getRemainingBetTypeDisplay(item.bet_type, round?.lottery_type)}
                                                                                </span>
                                                                                {item.isConvertedFromTod && (
                                                                                    <span style={{ fontSize: '0.68rem', color: '#38bdf8', background: 'rgba(56, 189, 248, 0.12)', padding: '0.05rem 0.3rem', borderRadius: '3px' }}>
                                                                                        แตกโต๊ด
                                                                                    </span>
                                                                                )}
                                                                            </div>
                                                                            <div style={{ textAlign: 'right' }}>
                                                                                {(!graphTransferItems || item.isConvertedFromTod) && item.originalRemaining !== undefined && item.originalRemaining !== null && (
                                                                                    <span style={{ color: 'var(--color-text-muted)', fontSize: '0.72rem', marginRight: '0.4rem' }}>
                                                                                        (เดิม {round?.currency_symbol || '฿'}{(Number(item.originalRemaining) || 0).toLocaleString()})
                                                                                    </span>
                                                                                )}
                                                                                <span style={{ color: 'var(--color-warning)', fontWeight: 600 }}>
                                                                                    {item.isSetBased
                                                                                        ? `ตีออก ${(Number(item.excess) || 0).toLocaleString()} ชุด (${round?.currency_symbol || '฿'}${((Number(item.excess) || 0) * (item.setPrice || round?.set_prices?.['4_top'] || 120)).toLocaleString()})`
                                                                                        : `ตีออก ${round?.currency_symbol || '฿'}${(Number(item.excess) || 0).toLocaleString()}`
                                                                                    }
                                                                                </span>
                                                                            </div>
                                                                        </div>
                                                                    ))
                                                                )}
                                                            </div>
                                                        </div>
                                                    )}
                                                    
                                                    {/* Upstream Dealer Selection */}
                                                    {upstreamDealers.length > 0 && (
                                                        <div className="form-group">
                                                            <label className="form-label">เลือกเจ้ามือตีออก</label>
                                                            <div className="upstream-dealer-select">
                                                                <button
                                                                    type="button"
                                                                    className={`dealer-select-btn ${!selectedUpstreamDealer ? 'active' : ''}`}
                                                                    onClick={() => handleSelectUpstreamDealer(null)}
                                                                >
                                                                    <FiEdit2 /> กรอกเอง
                                                                </button>
                                                                {upstreamDealers.map(dealer => (
                                                                    <button
                                                                        key={dealer.id}
                                                                        type="button"
                                                                        className={`dealer-select-btn ${selectedUpstreamDealer?.id === dealer.id ? 'active' : ''} ${dealer.is_linked ? 'linked' : ''}`}
                                                                        onClick={() => handleSelectUpstreamDealer(dealer)}
                                                                    >
                                                                        {dealer.is_linked && <FiCheck style={{ color: 'var(--color-success)' }} />}
                                                                        {dealer.upstream_name}
                                                                    </button>
                                                                ))}
                                                            </div>
                                                            {selectedUpstreamDealer?.is_linked && (
                                                                <>
                                                                    {upstreamRoundStatus === 'checking' && (
                                                                        <p className="form-hint" style={{ color: 'var(--color-text-muted)' }}>
                                                                            <span className="spinner-small"></span> กำลังตรวจสอบงวดหวย...
                                                                        </p>
                                                                    )}
                                                                    {upstreamRoundStatus === 'available' && (
                                                                        <p className="form-hint success">
                                                                            <FiCheck /> เจ้ามือมีงวดหวยเปิดรับอยู่ - เลขจะถูกส่งไปโดยอัตโนมัติ
                                                                        </p>
                                                                    )}
                                                                    {upstreamRoundStatus === 'unavailable' && (
                                                                        <p className="form-hint" style={{ color: 'var(--color-danger)' }}>
                                                                            <FiAlertCircle /> เจ้ามือไม่มีงวดหวยประเภทนี้เปิดรับอยู่ - จะบันทึกเป็นยอดตีออกเท่านั้น
                                                                        </p>
                                                                    )}
                                                                </>
                                                            )}
                                                        </div>
                                                    )}
                                                    
                                                    <div className="form-group">
                                                        <label className="form-label">ชื่อเจ้ามือ *</label>
                                                        <input 
                                                            type="text" 
                                                            className="form-input" 
                                                            value={transferForm.target_dealer_name} 
                                                            onChange={e => setTransferForm({ ...transferForm, target_dealer_name: e.target.value })} 
                                                            placeholder="ชื่อเจ้ามือที่ต้องการตีออก"
                                                            disabled={selectedUpstreamDealer !== null}
                                                        />
                                                    </div>
                                                    <div className="form-group">
                                                        <label className="form-label">เบอร์ติดต่อ</label>
                                                        <input 
                                                            type="text" 
                                                            className="form-input" 
                                                            value={transferForm.target_dealer_contact} 
                                                            onChange={e => setTransferForm({ ...transferForm, target_dealer_contact: e.target.value })} 
                                                            placeholder="เบอร์โทรหรือ Line ID"
                                                            disabled={selectedUpstreamDealer !== null}
                                                        />
                                                    </div>
                                                    <div className="form-group">
                                                        <label className="form-label">หมายเหตุ</label>
                                                        <textarea className="form-input" rows="2" value={transferForm.notes} onChange={e => setTransferForm({ ...transferForm, notes: e.target.value })} placeholder="หมายเหตุเพิ่มเติม (ถ้ามี)"></textarea>
                                                    </div>
                                                </div>
                                                <div className="modal-footer">
                                                    <button className="btn btn-outline" onClick={() => { setShowTransferModal(false); setGraphTransferItems(null); }}>ยกเลิก</button>
                                                    <button 
                                                        className="btn btn-warning" 
                                                        onClick={handleSaveTransfer} 
                                                        disabled={savingTransfer || modalSelectedCount === 0 || (selectedUpstreamDealer?.is_linked && upstreamRoundStatus === 'unavailable') || upstreamRoundStatus === 'checking'}
                                                    >
                                                        {savingTransfer ? 'กำลังบันทึก...' : (selectedUpstreamDealer?.is_linked && upstreamRoundStatus === 'unavailable') ? 'ไม่มีงวดหวยตรงกัน' : `ยืนยันตีออก (${modalSelectedCount})`}
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                    )}

                                    {inlineTab === 'transferred' && (() => {
                                        const filteredTransfers = inlineTransfers.filter(t => {
                                            if (!isBetTypeMatched(t.bet_type, inlineSelectedBetTypes)) return false
                                            if (isSearchActive && !isSubmissionSearchMatched({
                                                numbers: t.numbers,
                                                note: t.buyer_note,
                                                searchTargets: activeSearchNumbers,
                                                isComposite: inlineIsCompositeSearch,
                                                searchMode: inlineSearchMode
                                            })) return false
                                            if (transferDealerFilter !== 'all' && t.target_dealer_name !== transferDealerFilter) return false
                                            return true
                                        })

                                        // Get unique dealer names for dropdown
                                        const dealerNames = [...new Set(inlineTransfers.map(t => t.target_dealer_name).filter(Boolean))]

                                        return (
                                            <div className="inline-tab-content">
                                                {/* Dealer filter dropdown */}
                                                {dealerNames.length > 0 && (
                                                    <div style={{ marginBottom: '0.75rem' }}>
                                                        <select
                                                            value={transferDealerFilter}
                                                            onChange={e => setTransferDealerFilter(e.target.value)}
                                                            className="form-input"
                                                            style={{ fontSize: '0.85rem', padding: '0.4rem 0.6rem' }}
                                                        >
                                                            <option value="all">เจ้ามือทั้งหมด ({dealerNames.length})</option>
                                                            {dealerNames.map(name => (
                                                                <option key={name} value={name}>{name}</option>
                                                            ))}
                                                        </select>
                                                    </div>
                                                )}

                                                {filteredTransfers.length === 0 ? (
                                                    <div className="empty-state" style={{ padding: '2rem', textAlign: 'center' }}>
                                                        <p style={{ color: 'var(--color-text-muted)' }}>{inlineTransfers.length === 0 ? 'ยังไม่มียอดตีออก' : 'ไม่พบรายการที่ค้นหา'}</p>
                                                    </div>
                                                ) : (() => {
                                                    const batches = {}
                                                    filteredTransfers.forEach(t => {
                                                        const batchId = t.transfer_batch_id || t.id
                                                        const itemStatus = t.status || 'active'
                                                        if (!batches[batchId]) batches[batchId] = { id: batchId, target_dealer_name: t.target_dealer_name, created_at: t.created_at, items: [], totalAmount: 0, is_linked: t.is_linked, status: itemStatus, returnedItems: [], activeItems: [] }
                                                        batches[batchId].items.push(t)
                                                        batches[batchId].totalAmount += t.amount || 0
                                                        // Track returned vs active items separately
                                                        if (itemStatus === 'returned') {
                                                            batches[batchId].returnedItems.push(t)
                                                            batches[batchId].status = 'returned'
                                                        } else {
                                                            batches[batchId].activeItems.push(t)
                                                        }
                                                    })
                                                    const batchList = Object.values(batches).sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
                                                    const grandTotal = filteredTransfers.reduce((sum, t) => sum + (t.amount || 0), 0)
                                                    
                                                    // Only non-linked batches can be reverted by sender
                                                    const revertableBatches = batchList.filter(b => !b.is_linked && b.status !== 'returned')
                                                    const revertableBatchIds = revertableBatches.map(b => b.id)
                                                    
                                                    // Batches with returned items
                                                    const batchesWithReturns = batchList.filter(b => (b.returnedItems?.length || 0) > 0)
                                                    const returnedItems = batchesWithReturns.flatMap(b => b.returnedItems || [])

                                                    // Calculate total commission (only for filtered/active transfers)
                                                    const totalCommission = filteredTransfers.reduce((sum, t) => {
                                                        if ((t.status || 'active') === 'returned') return sum
                                                        const key = t.upstream_dealer_id || `external_${t.target_dealer_name || 'ไม่ระบุ'}`
                                                        const dealerData = inlineTransferCommissions[key]
                                                        if (!dealerData || !dealerData.totalAmount) return sum
                                                        // Proportional commission for this transfer
                                                        return sum + (dealerData.totalCommission * ((t.amount || 0) / dealerData.totalAmount))
                                                    }, 0)
                                                    // Calculate net sent (sent - commission received back)
                                                    const activeTotal = filteredTransfers
                                                        .filter(t => (t.status || 'active') !== 'returned')
                                                        .reduce((sum, t) => sum + (t.amount || 0), 0)
                                                    const netSent = activeTotal - totalCommission
                                                    // Calculate total winning payout (money we receive from upstream dealer)
                                                    let totalWinPayout = 0
                                                    if (isAnnounced) {
                                                        filteredTransfers.forEach(t => {
                                                            if ((t.status || 'active') === 'returned') return
                                                            const wi = getTransferWinInfo(t)
                                                            if (wi) totalWinPayout += wi.payout
                                                        })
                                                    }
                                                    const transferProfit = totalWinPayout - netSent

                                                    const summaryCellStyle = {
                                                        display: 'flex',
                                                        flexDirection: 'column',
                                                        gap: '0.15rem',
                                                        minWidth: 0
                                                    }
                                                    const summaryLabelStyle = {
                                                        fontSize: '0.72rem',
                                                        color: 'var(--color-text-muted)',
                                                        whiteSpace: 'nowrap',
                                                        overflow: 'hidden',
                                                        textOverflow: 'ellipsis'
                                                    }
                                                    const summaryValueStyle = {
                                                        fontSize: '0.95rem',
                                                        fontWeight: 700,
                                                        whiteSpace: 'nowrap',
                                                        overflow: 'hidden',
                                                        textOverflow: 'ellipsis'
                                                    }

                                                    return (
                                                        <>
                                                            <div style={{
                                                                display: 'grid',
                                                                gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))',
                                                                gap: '0.5rem 0.75rem',
                                                                padding: '0.75rem 1rem',
                                                                background: 'var(--color-surface)',
                                                                border: '1px solid var(--color-border)',
                                                                borderRadius: 'var(--radius-md)',
                                                                marginBottom: '1rem'
                                                            }}>
                                                                <div style={summaryCellStyle}>
                                                                    <span style={summaryLabelStyle}>จำนวนครั้ง</span>
                                                                    <span style={{ ...summaryValueStyle, color: 'var(--color-text)' }}>{batchList.length} ครั้ง</span>
                                                                </div>
                                                                <div style={summaryCellStyle}>
                                                                    <span style={summaryLabelStyle}>ยอดส่ง</span>
                                                                    <span style={{ ...summaryValueStyle, color: 'var(--color-danger)' }}>-{round.currency_symbol}{Math.round(activeTotal).toLocaleString()}</span>
                                                                </div>
                                                                <div style={summaryCellStyle}>
                                                                    <span style={summaryLabelStyle}>ค่าคอม</span>
                                                                    <span style={{ ...summaryValueStyle, color: 'var(--color-success)' }}>+{round.currency_symbol}{Math.round(totalCommission).toLocaleString()}</span>
                                                                </div>
                                                                <div style={summaryCellStyle}>
                                                                    <span style={summaryLabelStyle}>เหลือส่ง</span>
                                                                    <span style={{ ...summaryValueStyle, color: 'var(--color-danger)' }}>-{round.currency_symbol}{Math.round(netSent).toLocaleString()}</span>
                                                                </div>
                                                                {(isAnnounced || isClosed) && (
                                                                    <>
                                                                        <div style={summaryCellStyle}>
                                                                            <span style={summaryLabelStyle}>รับ</span>
                                                                            <span style={{ ...summaryValueStyle, color: totalWinPayout > 0 ? 'var(--color-success)' : 'var(--color-text)' }}>{totalWinPayout > 0 ? '+' : ''}{round.currency_symbol}{Math.round(totalWinPayout).toLocaleString()}</span>
                                                                        </div>
                                                                        <div style={summaryCellStyle}>
                                                                            <span style={summaryLabelStyle}>กำไร</span>
                                                                            <span style={{ ...summaryValueStyle, color: transferProfit >= 0 ? 'var(--color-success)' : 'var(--color-danger)' }}>
                                                                                {transferProfit >= 0 ? '+' : '-'}{round.currency_symbol}{Math.round(Math.abs(transferProfit)).toLocaleString()}
                                                                            </span>
                                                                        </div>
                                                                    </>
                                                                )}
                                                            </div>

                                                            {revertableBatches.length > 0 && (
                                                                <div className="bulk-actions" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem', padding: '0.75rem', background: 'var(--color-surface)', borderRadius: '8px', flexWrap: 'wrap', gap: '0.5rem' }}>
                                                                    <label className="checkbox-container" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                                                                        <input type="checkbox" checked={revertableBatches.length > 0 && revertableBatches.every(b => selectedTransferBatches[b.id])} onChange={() => toggleSelectAllBatches(revertableBatchIds)} style={{ width: '18px', height: '18px', accentColor: 'var(--color-danger)' }} />
                                                                        <span>เลือกทั้งหมด ({revertableBatches.length})</span>
                                                                    </label>
                                                                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                                                                        <button className="btn btn-outline" onClick={(e) => { e.stopPropagation(); handleCopySelectedBatches(batchList); }} disabled={getSelectedBatchCount(batchList.map(b => b.id)) === 0} title="คัดลอกรายการที่เลือก">
                                                                            <FiCopy /> คัดลอก ({getSelectedBatchCount(batchList.map(b => b.id))})
                                                                        </button>
                                                                        {!isAuditLocked && (
                                                                            <button className="btn btn-danger" onClick={(e) => { e.stopPropagation(); handleRevertTransfers(revertableBatchIds); }} disabled={getSelectedBatchCount(revertableBatchIds) === 0 || revertingTransfer}>
                                                                                <FiRotateCcw /> {revertingTransfer ? 'กำลังเอาคืน...' : `เอาคืน (${getSelectedBatchCount(revertableBatchIds)})`}
                                                                            </button>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                            )}

                                                            {/* Returned transfers notification */}
                                                            {batchesWithReturns.length > 0 && (
                                                                <div style={{ marginBottom: '1rem', padding: '1rem', background: 'rgba(239, 68, 68, 0.1)', border: '1px solid var(--color-danger)', borderRadius: '8px' }}>
                                                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--color-danger)', fontWeight: 600 }}>
                                                                            <FiAlertCircle /> มีเลขถูกคืนจากเจ้ามือปลายทาง ({returnedItems.length} รายการ)
                                                                        </div>
                                                                        {!isAuditLocked && (
                                                                            <button 
                                                                                className="btn btn-success" 
                                                                                onClick={(e) => { e.stopPropagation(); handleReclaimReturnedTransfers(returnedItems); }}
                                                                                disabled={revertingTransfer}
                                                                                style={{ padding: '0.4rem 0.75rem', fontSize: '0.85rem' }}
                                                                            >
                                                                                <FiRotateCcw /> {revertingTransfer ? 'กำลังเอาคืน...' : 'เอาคืนทั้งหมด'}
                                                                            </button>
                                                                        )}
                                                                    </div>
                                                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                                                                        {returnedItems.map(item => (
                                                                            <div key={item.id} style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', padding: '0.25rem 0.5rem', background: 'var(--color-surface)', borderRadius: '4px', fontSize: '0.85rem' }}>
                                                                                <span style={{ fontWeight: 500, color: 'var(--color-primary)' }}>{item.numbers}</span>
                                                                                <span style={{ color: 'var(--color-text-muted)' }}>={round.currency_symbol}{item.amount?.toLocaleString()}</span>
                                                                            </div>
                                                                        ))}
                                                                    </div>
                                                                </div>
                                                            )}

                                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                                                {batchList.map(batch => {
                                                                    const isSelected = selectedTransferBatches[batch.id]
                                                                    const returnedCount = batch.returnedItems?.length || 0
                                                                    const activeCount = batch.activeItems?.length || 0
                                                                    const hasReturned = returnedCount > 0
                                                                    const allReturned = activeCount === 0 && hasReturned
                                                                    const partialReturned = hasReturned && activeCount > 0
                                                                    const canRevert = !batch.is_linked && !allReturned
                                                                    const isBatchExpanded = expandedTransferBatches.includes(batch.id)
                                                                    // Calculate per-batch commission from this batch's items
                                                                    const batchDealerKey = batch.items[0]?.upstream_dealer_id || `external_${batch.target_dealer_name || 'ไม่ระบุ'}`
                                                                    const dealerCommData = inlineTransferCommissions[batchDealerKey]
                                                                    let batchCommission = 0
                                                                    if (dealerCommData && dealerCommData.totalAmount > 0) {
                                                                        // Calculate batch commission proportionally from batch items
                                                                        const lotteryKey_c = getLotteryTypeKey(round.lottery_type)
                                                                        batch.items.forEach(item => {
                                                                            if (item.bet_type === '4_set') {
                                                                                const setPrice_c = round?.set_prices?.['4_top'] || 120
                                                                                const numSets_c = Math.floor((item.amount || 0) / setPrice_c)
                                                                                const commRate_c = DEFAULT_4_SET_SETTINGS.commission || 25
                                                                                batchCommission += numSets_c * commRate_c
                                                                            } else {
                                                                                const commRate_c = getFallbackCommission(item.bet_type, round.lottery_type)
                                                                                batchCommission += (item.amount || 0) * (commRate_c / 100)
                                                                            }
                                                                        })
                                                                        // Scale to match actual dealer commission (accounts for custom rates)
                                                                        const defaultDealerTotal = dealerCommData.totalAmount > 0 ? (() => {
                                                                            let defComm = 0
                                                                            inlineTransfers.filter(t => (t.upstream_dealer_id || `external_${t.target_dealer_name || 'ไม่ระบุ'}`) === batchDealerKey).forEach(t => {
                                                                                if (t.bet_type === '4_set') {
                                                                                    const sp = round?.set_prices?.['4_top'] || 120
                                                                                    defComm += Math.floor((t.amount || 0) / sp) * (DEFAULT_4_SET_SETTINGS.commission || 25)
                                                                                } else {
                                                                                    defComm += (t.amount || 0) * (getFallbackCommission(t.bet_type, round.lottery_type) / 100)
                                                                                }
                                                                            })
                                                                            return defComm
                                                                        })() : 0
                                                                        if (defaultDealerTotal > 0) {
                                                                            batchCommission = batchCommission * (dealerCommData.totalCommission / defaultDealerTotal)
                                                                        }
                                                                    }
                                                                    // Calculate batch winning total
                                                                    let batchWinPayout = 0
                                                                    if (isAnnounced) {
                                                                        batch.items.forEach(item => {
                                                                            if ((item.status || 'active') !== 'returned') {
                                                                                const wi = getTransferWinInfo(item)
                                                                                if (wi) batchWinPayout += wi.payout
                                                                            }
                                                                        })
                                                                    }
                                                                    const batchHasWin = batchWinPayout > 0
                                                                    // Header background color
                                                                    const headerBg = allReturned ? 'rgba(239, 68, 68, 0.15)' 
                                                                        : partialReturned ? 'rgba(255, 193, 7, 0.15)' 
                                                                        : isSelected ? 'rgba(239, 68, 68, 0.15)' 
                                                                        : batchHasWin ? (isBatchExpanded ? 'rgba(0, 210, 106, 0.2)' : 'rgba(0, 210, 106, 0.12)')
                                                                        : batch.is_linked ? 'rgba(16, 185, 129, 0.1)' 
                                                                        : 'rgba(255, 193, 7, 0.1)'
                                                                    return (
                                                                        <div key={batch.id} style={{ 
                                                                            background: allReturned ? 'rgba(239, 68, 68, 0.05)' : isSelected ? 'rgba(239, 68, 68, 0.1)' : 'var(--color-surface)', 
                                                                            border: batchHasWin ? '2px solid var(--color-success)' : allReturned ? '2px dashed var(--color-danger)' : partialReturned ? '2px solid var(--color-warning)' : isSelected ? '2px solid var(--color-danger)' : '1px solid var(--color-border)', 
                                                                            borderRadius: '8px', overflow: 'hidden', transition: 'all 0.2s ease', opacity: allReturned ? 0.7 : 1 
                                                                        }}>
                                                                            {/* Card header - clickable to expand/collapse */}
                                                                            <div 
                                                                                onClick={() => setExpandedTransferBatches(prev => prev.includes(batch.id) ? prev.filter(id => id !== batch.id) : [...prev, batch.id])}
                                                                                style={{ padding: '0.6rem 0.75rem', background: headerBg, cursor: 'pointer', transition: 'background 0.2s ease' }}
                                                                            >
                                                                                {/* Row 1: name + datetime + (count) + copy button */}
                                                                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.2rem' }}>
                                                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem', flex: 1, minWidth: 0 }}>
                                                                                        <span style={{ color: batchHasWin ? 'var(--color-success)' : 'var(--color-text-muted)', transition: 'transform 0.2s', transform: isBatchExpanded ? 'rotate(90deg)' : 'rotate(0deg)', flexShrink: 0 }}>
                                                                                            <FiChevronRight size={14} />
                                                                                        </span>
                                                                                        {canRevert && (
                                                                                            <input type="checkbox" checked={isSelected || false} onChange={(e) => { e.stopPropagation(); toggleTransferBatch(batch.id) }} style={{ width: '16px', height: '16px', accentColor: 'var(--color-danger)', flexShrink: 0 }} />
                                                                                        )}
                                                                                        <span style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                                                            {batch.target_dealer_name}
                                                                                        </span>
                                                                                        {allReturned && <span style={{ fontSize: '0.6rem', padding: '0.1rem 0.3rem', background: 'var(--color-danger)', color: 'white', borderRadius: '4px', flexShrink: 0 }}>คืนแล้ว</span>}
                                                                                        {partialReturned && <span style={{ fontSize: '0.6rem', padding: '0.1rem 0.3rem', background: 'var(--color-warning)', color: 'black', borderRadius: '4px', flexShrink: 0 }}>คืนบางส่วน</span>}
                                                                                        {batch.is_linked && !hasReturned && <span style={{ fontSize: '0.6rem', padding: '0.1rem 0.3rem', background: 'var(--color-success)', color: 'white', borderRadius: '4px', flexShrink: 0 }}>ในระบบ</span>}
                                                                                        <span style={{ color: 'var(--color-text-muted)', fontSize: '0.8rem', flexShrink: 0 }}>
                                                                                            {new Date(batch.created_at).toLocaleString('th-TH', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                                                                                        </span>
                                                                                        <span style={{ color: 'var(--color-text-muted)', fontSize: '0.8rem', flexShrink: 0 }}>({batch.items.length})</span>
                                                                                    </div>
                                                                                    <button className="btn btn-sm btn-outline" onClick={(e) => { e.stopPropagation(); handleCopySingleBatch(batch); }} title="คัดลอกรายการนี้" style={{ padding: '0.2rem 0.4rem', fontSize: '0.7rem', flexShrink: 0 }}><FiCopy /></button>
                                                                                </div>
                                                                                {/* Row 2: amount + commission + winning total */}
                                                                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingLeft: '1.4rem' }}>
                                                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                                                                        <span style={{ fontWeight: 600, fontSize: '0.95rem', color: allReturned ? 'var(--color-danger)' : 'var(--color-warning)' }}>
                                                                                            {round.currency_symbol}{batch.totalAmount.toLocaleString()}
                                                                                        </span>
                                                                                        {batchCommission > 0 && (
                                                                                            <span style={{ fontSize: '0.8rem', color: 'var(--color-success)' }}>
                                                                                                คอม {round.currency_symbol}{Math.round(batchCommission).toLocaleString()}
                                                                                            </span>
                                                                                        )}
                                                                                    </div>
                                                                                    {batchHasWin && (
                                                                                        <span style={{ fontWeight: 700, color: 'var(--color-success)', fontSize: '0.9rem' }}>
                                                                                            ถูก {round.currency_symbol}{batchWinPayout.toLocaleString()}
                                                                                        </span>
                                                                                    )}
                                                                                    {!isAuditLocked && hasReturned && !batchHasWin && (
                                                                                        <button 
                                                                                            className="btn btn-sm btn-success" 
                                                                                            onClick={(e) => { e.stopPropagation(); handleReclaimReturnedTransfers(batch.returnedItems || []); }} 
                                                                                            title="เอาคืนรายการที่ถูกคืน" 
                                                                                            style={{ padding: '0.2rem 0.4rem', fontSize: '0.7rem' }}
                                                                                            disabled={revertingTransfer}
                                                                                        >
                                                                                            <FiRotateCcw /> เอาคืน ({returnedCount})
                                                                                        </button>
                                                                                    )}
                                                                                </div>
                                                                            </div>

                                                                            {/* Collapsible items */}
                                                                            {isBatchExpanded && (
                                                                            <div style={{ borderTop: '1px solid var(--color-border)' }}>
                                                                                {/* Table Header */}
                                                                                <div style={{ 
                                                                                    display: 'flex', 
                                                                                    justifyContent: 'space-between', 
                                                                                    alignItems: 'center',
                                                                                    padding: '0.4rem 0.75rem',
                                                                                    background: 'var(--color-surface-light)',
                                                                                    borderBottom: '1px solid var(--color-border)',
                                                                                    fontSize: '0.7rem',
                                                                                    color: 'var(--color-text-muted)',
                                                                                    fontWeight: '600'
                                                                                }}>
                                                                                    <div style={{ display: 'flex', gap: '0.75rem' }}>
                                                                                        <span style={{ minWidth: '50px' }}>เลข</span>
                                                                                        <span>ประเภท</span>
                                                                                    </div>
                                                                                    <span>จำนวน</span>
                                                                                </div>
                                                                                {(() => {
                                                                                    const isSetBasedLottery = ['lao', 'hanoi'].includes(round.lottery_type)
                                                                                    const setPrice = round?.set_prices?.['4_top'] || 120

                                                                                    return batch.items.map((item, itemIdx) => {
                                                                                        const itemReturned = (item.status || 'active') === 'returned'
                                                                                        const isSet4Digit = item.bet_type === '4_set' || item.bet_type === '4_top'
                                                                                        const setCount = isSetBasedLottery && isSet4Digit ? Math.ceil(item.amount / setPrice) : 0
                                                                                        const itemWin = !itemReturned ? getTransferWinInfo(item) : null

                                                                                        return (
                                                                                            <div key={item.id} style={{ 
                                                                                                borderBottom: itemIdx < batch.items.length - 1 ? '1px solid var(--color-border)' : 'none', 
                                                                                                textDecoration: itemReturned ? 'line-through' : 'none', 
                                                                                                opacity: itemReturned ? 0.6 : 1, 
                                                                                                background: itemWin ? 'rgba(0, 210, 106, 0.08)' : itemReturned ? 'rgba(239, 68, 68, 0.05)' : 'transparent' 
                                                                                            }}>
                                                                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.5rem 0.75rem' }}>
                                                                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                                                                                        <span style={{ fontWeight: 600, minWidth: '50px', fontFamily: "'Monaco', 'Menlo', monospace", color: itemWin ? 'var(--color-success)' : itemReturned ? 'var(--color-danger)' : 'var(--color-primary)', letterSpacing: '0.05em' }}>{item.numbers}</span>
                                                                                                        <span style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)' }}>{BET_TYPES_BY_LOTTERY[round.lottery_type]?.[item.bet_type]?.label || BET_TYPES[item.bet_type] || item.bet_type}</span>
                                                                                                        {(() => {
                                                                                                            const meta = parseTodConversionNote(item.notes)
                                                                                                            if (!meta) return null
                                                                                                            return (
                                                                                                                <span style={{ fontSize: '0.68rem', padding: '0.1rem 0.35rem', background: 'rgba(56, 189, 248, 0.15)', color: '#38bdf8', border: '1px solid rgba(56, 189, 248, 0.3)', borderRadius: '4px' }}>
                                                                                                                    💫 แปลงจากโต๊ด {meta.originalTodNumbers}
                                                                                                                </span>
                                                                                                            )
                                                                                                        })()}
                                                                                                        {itemReturned && <span style={{ fontSize: '0.6rem', padding: '0.1rem 0.3rem', background: 'var(--color-danger)', color: 'white', borderRadius: '3px' }}>คืน</span>}
                                                                                                    </div>
                                                                                                    <div style={{ textAlign: 'right' }}>
                                                                                                        <span style={{ color: itemReturned ? 'var(--color-danger)' : 'inherit' }}>{round.currency_symbol}{item.amount?.toLocaleString()}</span>
                                                                                                        {isSetBasedLottery && isSet4Digit && setCount > 0 && (
                                                                                                            <div style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)' }}>({setCount} ชุด)</div>
                                                                                                        )}
                                                                                                    </div>
                                                                                                </div>
                                                                                                {itemWin && (
                                                                                                    <div style={{ padding: '0.15rem 0.75rem 0.4rem', fontSize: '0.8rem', fontWeight: 600, color: 'var(--color-success)' }}>
                                                                                                        {item.bet_type === '4_set' ? (
                                                                                                            <>ถูก {Math.max(1, Math.floor(itemWin.amount / setPrice))} ชุด → {round.currency_symbol}{itemWin.payout.toLocaleString()}</>
                                                                                                        ) : (
                                                                                                            <>ถูก {round.currency_symbol}{itemWin.amount.toLocaleString()} → {round.currency_symbol}{itemWin.payout.toLocaleString()}</>
                                                                                                        )}
                                                                                                    </div>
                                                                                                )}
                                                                                            </div>
                                                                                        )
                                                                                    })
                                                                                })()}
                                                                            </div>
                                                                            )}
                                                                        </div>
                                                                    )
                                                                })}
                                                            </div>
                                                        </>
                                                    )
                                                })()}
                                            </div>
                                        )
                                    })()}
                                </>
                            )}
                        </div>
                    )}

                    {/* ลบแบนเนอร์ "ยังไม่ได้ประกาศผลรางวัล" ตามที่ผู้ใช้ต้องการ */}
                </div>
            )}

            {/* Write Bet Modal - Uses DealerWriteSubmissionWrapper with numpad UI */}
            {showWriteBetModal && selectedMemberForBet && (
                <DealerWriteSubmissionWrapper
                    round={round}
                    targetUser={selectedMemberForBet}
                    dealerId={user.id}
                    allMembers={
                        selectedMemberForBet && !keyableMembers.some(m => m.id === selectedMemberForBet.id)
                            ? [selectedMemberForBet, ...keyableMembers]
                            : keyableMembers
                    }
                    onMemberChange={(member) => setSelectedMemberForBet(member)}
                    onClose={() => {
                        setShowWriteBetModal(false)
                        setSelectedMemberForBet(null)
                        setEditingBillData(null)
                    }}
                    onSuccess={() => {
                        fetchInlineSubmissions(true)
                        fetchHeaderSummary()
                        if (summaryData.submissions.length > 0) fetchSummaryData()
                        if (onCreditUpdate) onCreditUpdate()
                        if (onSyncRoundToHistory && (round.is_result_announced || round.status === 'announced')) {
                            onSyncRoundToHistory(round.id, true)
                        }
                    }}
                    editingData={editingBillData}
                />
            )}

            {/* Modal ยืนยันการลบหรือยกเลิกใบโพย */}
            {billActionModal && (
                <div className="modal-overlay" onClick={(e) => { e.stopPropagation(); setBillActionModal(null); }} style={{ zIndex: 9999 }}>
                    <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '420px', borderRadius: '12px' }}>
                        <div className="modal-header" style={{ borderBottom: '1px solid var(--color-border)', padding: '1rem 1.25rem' }}>
                            <h3 style={{ margin: 0, fontSize: '1.1rem', display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--color-text)' }}>
                                <FiTrash2 style={{ color: 'var(--color-danger)' }} /> จัดการใบโพย
                            </h3>
                            <button className="modal-close" onClick={() => setBillActionModal(null)}><FiX /></button>
                        </div>
                        <div className="modal-body" style={{ padding: '1.25rem' }}>
                            <p style={{ margin: '0 0 1rem 0', fontSize: '0.95rem', color: 'var(--color-text-secondary)' }}>
                                คุณต้องการ <strong style={{ color: 'var(--color-text)' }}>ลบ</strong> หรือ <strong style={{ color: 'var(--color-text)' }}>ยกเลิก</strong> ใบโพยนี้?
                            </p>
                            
                            {/* Bill Info Card */}
                            <div style={{ 
                                padding: '0.75rem 1rem', 
                                borderRadius: '8px', 
                                background: 'rgba(255,255,255,0.03)', 
                                border: '1px solid var(--color-border)', 
                                marginBottom: '1.25rem',
                                fontSize: '0.85rem'
                            }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.35rem' }}>
                                    <span style={{ color: 'var(--color-text-muted)' }}>ใบโพย:</span>
                                    <span style={{ fontWeight: 600, color: 'var(--color-text)' }}>
                                        {billActionModal.billNote || 'ไม่มีบันทึกช่วยจำ'} ({billActionModal.billDate} {billActionModal.billTime})
                                    </span>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                    <span style={{ color: 'var(--color-text-muted)' }}>จำนวนรายการ / ยอดรวม:</span>
                                    <span style={{ fontWeight: 600, color: 'var(--color-primary)' }}>
                                        {billActionModal.items.length} รายการ ({round.currency_symbol}{billActionModal.totalAmount.toLocaleString()})
                                    </span>
                                </div>
                            </div>

                            {/* Option 1: ยกเลิกใบโพย */}
                            <button
                                type="button"
                                onClick={() => handleCancelBillConfirm(billActionModal.items)}
                                disabled={deletingItems}
                                style={{
                                    width: '100%',
                                    display: 'flex',
                                    alignItems: 'flex-start',
                                    gap: '0.75rem',
                                    padding: '0.85rem 1rem',
                                    marginBottom: '0.75rem',
                                    background: 'rgba(239, 68, 68, 0.08)',
                                    border: '1.5px dashed #ef4444',
                                    borderRadius: '8px',
                                    cursor: 'pointer',
                                    textAlign: 'left',
                                    transition: 'all 0.2s ease',
                                    color: 'var(--color-text)'
                                }}
                                onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(239, 68, 68, 0.16)'}
                                onMouseLeave={(e) => e.currentTarget.style.background = 'rgba(239, 68, 68, 0.08)'}
                            >
                                <FiSlash style={{ color: '#ef4444', fontSize: '1.3rem', flexShrink: 0, marginTop: '2px' }} />
                                <div>
                                    <div style={{ fontWeight: 600, color: '#ef4444', fontSize: '0.95rem', marginBottom: '2px' }}>
                                        ยกเลิกใบโพย
                                    </div>
                                    <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)', lineHeight: '1.3' }}>
                                        แสดงเป็นกรอบเส้นประสีแดง ไม่นำยอดมาคำนวณเงิน/รางวัล (ยังคงบันทึกไว้ในประวัติ)
                                    </div>
                                </div>
                            </button>

                            {/* Option 2: ลบใบโพยถาวร */}
                            <button
                                type="button"
                                onClick={() => handlePermanentDeleteBillConfirm(billActionModal.items)}
                                disabled={deletingItems}
                                style={{
                                    width: '100%',
                                    display: 'flex',
                                    alignItems: 'flex-start',
                                    gap: '0.75rem',
                                    padding: '0.85rem 1rem',
                                    background: 'rgba(220, 38, 38, 0.15)',
                                    border: '1.5px solid var(--color-danger)',
                                    borderRadius: '8px',
                                    cursor: 'pointer',
                                    textAlign: 'left',
                                    transition: 'all 0.2s ease',
                                    color: 'var(--color-text)'
                                }}
                                onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(220, 38, 38, 0.25)'}
                                onMouseLeave={(e) => e.currentTarget.style.background = 'rgba(220, 38, 38, 0.15)'}
                            >
                                <FiTrash2 style={{ color: 'var(--color-danger)', fontSize: '1.3rem', flexShrink: 0, marginTop: '2px' }} />
                                <div>
                                    <div style={{ fontWeight: 600, color: 'var(--color-danger)', fontSize: '0.95rem', marginBottom: '2px' }}>
                                        ลบใบโพย (ลบถาวร)
                                    </div>
                                    <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)', lineHeight: '1.3' }}>
                                        ลบข้อมูลทั้งหมดออกจากฐานข้อมูลอย่างถาวร (ข้อมูลจะถูกลบจริง ไม่สามารถกู้คืนได้)
                                    </div>
                                </div>
                            </button>
                        </div>
                        <div className="modal-footer" style={{ borderTop: '1px solid var(--color-border)', padding: '0.75rem 1.25rem', justifyContent: 'flex-end' }}>
                            <button 
                                type="button" 
                                className="btn btn-outline" 
                                onClick={() => setBillActionModal(null)}
                                disabled={deletingItems}
                            >
                                ปิดหน้าต่าง
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* AI Analysis Modal */}
            <AIAnalysisModal
                show={showAIAnalysis}
                onClose={() => setShowAIAnalysis(false)}
                round={round}
                user={user}
                submissions={inlineSubmissions.filter(s => !s.is_deleted)}
                transfers={inlineTransfers}
                userSettingsMap={Object.keys(summaryData.userSettings || {}).length > 0 ? summaryData.userSettings : allMemberSettings}
                onApplyRecommendations={(recommendations) => {
                    const currentSetPrice = round?.set_prices?.['4_top'] || 120
                    const isSetBased = ['lao', 'hanoi'].includes(round.lottery_type)
                    // Convert AI recommendations to excess-item-compatible format
                    const aiItems = recommendations.map(rec => {
                        const isSet = isSetBased && (rec.bet_type === '4_set' || rec.bet_type === '4_top')
                        const transferAmt = rec.transfer_amount || 0
                        const numSets = isSet ? Math.ceil(transferAmt / currentSetPrice) : 0
                        const keepAmount = rec.keep_amount || 0
                        return {
                            bet_type: rec.bet_type,
                            numbers: rec.numbers,
                            displayNumbers: rec.numbers,
                            total: rec.current_amount || transferAmt,
                            setCount: isSet ? (rec.num_sets || numSets) : 0,
                            excess: isSet ? numSets : transferAmt,
                            isSetBased: isSet,
                            excessType: rec.bet_type,
                            limit: isSet ? 0 : keepAmount,
                            limitType: 'ai',
                            isNumberLimit: false,
                            payoutPercent: 100,
                            isAIRecommended: true,
                            reason: rec.reason || 'AI แนะนำ',
                            submissions: []
                        }
                    })
                    // Store AI items so they merge into excessItems
                    setAiRecommendedItems(aiItems)
                    // Select all AI-recommended items
                    const newSelected = {}
                    aiItems.forEach(item => {
                        newSelected[`${item.bet_type}|${item.numbers}`] = true
                    })
                    // Also select any existing excess items that match
                    const currentExcess = calculateExcessItems()
                    currentExcess.forEach(item => {
                        const key = `${item.bet_type}|${item.numbers}`
                        if (recommendations.some(rec => `${rec.bet_type}|${rec.numbers}` === key)) {
                            newSelected[key] = true
                        }
                    })
                    setSelectedExcessItems(newSelected)
                    setInlineTab('excess')
                    const selectedCount = Object.keys(newSelected).length
                    if (selectedCount > 0) {
                        toast.success(`AI เลือก ${selectedCount} รายการสำหรับตีออก`)
                        setShowTransferModal(true)
                    } else {
                        toast.info('ไม่พบรายการแนะนำตีออก')
                    }
                }}
            />

            <MemberTimeExtensionModal
                isOpen={timeExtensionModal.isOpen}
                onClose={() => setTimeExtensionModal({ isOpen: false, member: null })}
                round={round}
                member={timeExtensionModal.member}
                allMembers={allMembers}
                onSave={handleSaveTimeExtension}
                onRevoke={handleRevokeTimeExtension}
            />

            {showGraphLayoffModal && (
                <GraphLayoffModal
                    isOpen={showGraphLayoffModal}
                    onClose={() => setShowGraphLayoffModal(false)}
                    round={round}
                    sourceTab={graphLayoffSource}
                    items={graphLayoffSource === 'remaining' ? baseRemainingItems : activeExcessItems}
                    onProceedToTransfer={(stagedItems) => {
                        setShowGraphLayoffModal(false)
                        handleOpenTransferFromGraph(stagedItems, graphLayoffSource)
                    }}
                />
            )}
        </div>
    )
}
