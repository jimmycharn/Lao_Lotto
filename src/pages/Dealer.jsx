import { useState, useEffect, useMemo, useCallback, useRef, Fragment } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { useTheme, DASHBOARDS } from '../contexts/ThemeContext'
import { supabase, fetchAllRows, createIsolatedClient } from '../lib/supabase'
import { checkDealerCreditForBet, checkUpstreamDealerCredit, getDealerCreditSummary, updatePendingDeduction } from '../utils/creditCheck'
import QRCode from 'react-qr-code'
import { jsPDF } from 'jspdf'
import { addThaiFont } from '../utils/thaiFontLoader'
import {
    FiPlus,
    FiUsers,
    FiUser,
    FiGrid,
    FiFileText,
    FiSettings,
    FiCalendar,
    FiClock,
    FiDollarSign,
    FiEdit2,
    FiTrash2,
    FiCheck,
    FiX,
    FiShare2,
    FiCopy,
    FiAlertTriangle,
    FiEye,
    FiLock,
    FiSend,
    FiRotateCcw,
    FiChevronRight,
    FiChevronDown,
    FiChevronUp,
    FiSave,
    FiStar,
    FiPackage,
    FiAlertCircle,
    FiSearch,
    FiSlash,
    FiInfo,
    FiMessageSquare,
    FiLink,
    FiCreditCard,
    FiImage,
    FiRefreshCw,
    FiArrowLeft,
    FiSidebar
} from 'react-icons/fi'
import CopyButton from '../components/CopyButton'
import { buildUpdatedBankMap } from '../utils/bankAssignmentHelper'
import './Dealer.css'
import './SettingsTabs.css'

// Import constants from centralized file
import {
    LOTTERY_TYPES,
    BET_TYPES,
    BET_TYPES_BY_LOTTERY,
    DEFAULT_COMMISSIONS,
    DEFAULT_PAYOUTS,
    normalizeBetType,
    normalizeNumber,
    generateBatchId,
    getDefaultLimitsForType,
    getDefaultSetPricesForType,
    getLotteryTypeKey
} from '../constants/lotteryTypes'
import { isRateLimitDefault } from '../utils/numberLimits'
import { getAvailableClosedLotteryTypes, filterClosedRounds } from '../utils/closedRoundsFilterHelper'
import { fetchTestRoundConfig, DEFAULT_TEST_ROUND_CONFIG } from '../utils/testRoundHelper'

// Import separated modal components
import ResultsModal from '../components/dealer/ResultsModal'
import NumberLimitsModal from '../components/dealer/NumberLimitsModal'
import SummaryModal from '../components/dealer/SummaryModal'
import InactiveNoticeModal from '../components/dealer/InactiveNoticeModal'
import { DEFAULT_INACTIVE_ROUND_MESSAGE } from '../utils/roundInactiveNotice'
import RoundAccordionItem from '../components/dealer/RoundAccordionItem'
import RoundMasterSidebar from '../components/dealer/RoundMasterSidebar'
import ChangePasswordModal from '../components/ChangePasswordModal'
import DealerLineBotTab from '../components/dealer/DealerLineBotTab'
import DealerAutomationTab from '../components/dealer/DealerAutomationTab'
import DealerProfileTab from '../components/dealer/DealerProfileTab'
import ReferralAffiliateTab from '../components/referral/ReferralAffiliateTab'
import MemberAccordionItem from '../components/dealer/MemberAccordionItem'
import MemberSettlementInline from '../components/dealer/MemberSettlementInline'
import UpstreamSettlementInline from '../components/dealer/UpstreamSettlementInline'
import UpstreamDealersTab from '../components/dealer/UpstreamDealersTab'
import DealerBottomNav from '../components/dealer/DealerBottomNav'
import DealerSubTabsNav from '../components/dealer/DealerSubTabsNav'
import { getRoundCloseDate, normalizeLotteryType, isPaymentMatchingRound } from '../utils/crossRoundOffsetCalculator'
import {
    getNextKeyboardFocusTarget,
    getPrevKeyboardFocusTarget
} from '../utils/historyKeyboardNavigation'
import {
    calculateMemberInitialBalance,
    calculateMemberCurrentBalance,
    getMemberSettlementStatus,
    calculateMemberPrizePaid,
    calculateUpstreamInitialBalance,
    calculateUpstreamCurrentBalance,
    getUpstreamSettlementStatus,
    calculateUpstreamPrizeCollected,
    calculateTransferCommission,
    calculateTransferWinning,
    calculateRoundOutstandingDetails,
    isRoundFullySettled,
    synthesizeMissingRoundHistory,
    filterUpstreamPaymentsForTransfer
} from '../utils/memberSettlementCalculator'

// RoundAccordionItem is now imported from separate file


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

const renderHistoryWinningPills = (history) => {
    if (!history) return null
    let wn = history.winning_numbers
    if (typeof wn === 'string') {
        try {
            wn = JSON.parse(wn)
        } catch {
            wn = null
        }
    }
    if (!wn || typeof wn !== 'object') return null

    const lType = history.lottery_type
    const isLao = lType === 'lao'
    const isHanoi = lType === 'hanoi'
    const isThai = lType === 'thai'
    const isMalay = ['malay_magnum', 'malay_toto', 'malay_damacai'].includes(lType)

    if (isMalay) {
        const p1 = wn.prize_1 || ''
        const p2 = wn.prize_2 || ''
        const p3 = wn.prize_3 || ''
        const top3 = wn['3_top'] || (p1.length === 4 ? p1.slice(-3) : '')
        const top2 = wn['2_top'] || (p1.length === 4 ? p1.slice(-2) : '')
        const bot2 = wn['2_bottom'] || (p2.length === 4 ? p2.slice(-2) : '')

        const row1 = []
        if (p1) row1.push({ label: 'A (ที่ 1)', value: p1, isMain: true })
        if (p2) row1.push({ label: 'B (ที่ 2)', value: p2 })
        if (p3) row1.push({ label: 'C (ที่ 3)', value: p3 })

        const row2 = []
        if (top3) row2.push({ label: '3 ตัวตรง', value: top3 })
        if (top2) row2.push({ label: '2 ตัวบน', value: top2 })
        if (bot2) row2.push({ label: '2 ตัวล่าง', value: bot2 })

        if (row1.length === 0 && row2.length === 0) return null

        return (
            <div
                className="history-winning-table"
                style={{
                    display: 'inline-flex',
                    flexDirection: 'column',
                    gap: '0.3rem',
                    background: 'rgba(0, 0, 0, 0.35)',
                    border: '1px solid rgba(255, 255, 255, 0.08)',
                    padding: '0.3rem 0.6rem',
                    borderRadius: '6px',
                    marginTop: '0.3rem',
                    width: 'fit-content',
                    maxWidth: '100%',
                    overflowX: 'auto'
                }}
            >
                {row1.length > 0 && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                        {row1.map((p, idx) => (
                            <div
                                key={`m1-${idx}`}
                                style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', minWidth: '46px' }}
                            >
                                <span style={{ fontSize: '0.66rem', color: 'var(--color-text-muted)', lineHeight: 1.1, whiteSpace: 'nowrap' }}>
                                    {p.label}
                                </span>
                                <strong style={{ color: p.isMain ? '#facc15' : '#e5e7eb', fontWeight: 700, fontSize: '0.86rem', letterSpacing: '0.5px', marginTop: '0.12rem', lineHeight: 1.1, whiteSpace: 'nowrap', fontFamily: 'monospace' }}>
                                    {p.value}
                                </strong>
                            </div>
                        ))}
                    </div>
                )}
                {row2.length > 0 && (
                    <div style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.75rem',
                        borderTop: row1.length > 0 ? '1px solid rgba(255, 255, 255, 0.08)' : 'none',
                        paddingTop: row1.length > 0 ? '0.28rem' : 0
                    }}>
                        {row2.map((p, idx) => (
                            <div
                                key={`m2-${idx}`}
                                style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', minWidth: '46px' }}
                            >
                                <span style={{ fontSize: '0.66rem', color: 'var(--color-text-muted)', lineHeight: 1.1, whiteSpace: 'nowrap' }}>
                                    {p.label}
                                </span>
                                <strong style={{ color: '#facc15', fontWeight: 700, fontSize: '0.82rem', letterSpacing: '0.5px', marginTop: '0.12rem', lineHeight: 1.1, whiteSpace: 'nowrap', fontFamily: 'monospace' }}>
                                    {p.value}
                                </strong>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        )
    }

    const set4 = wn['4_set'] || ''
    const top6 = wn['6_top'] || ''

    const top3 = wn['3_top'] || (set4.length >= 3 ? set4.slice(-3) : (top6.length >= 3 ? top6.slice(-3) : ''))
    const top2 = wn['2_top'] || (set4.length >= 2 ? set4.slice(-2) : (top6.length >= 2 ? top6.slice(-2) : ''))
    const bot2 = wn['2_bottom'] || (isLao && set4.length >= 2 ? set4.slice(0, 2) : '')

    let bot3 = ''
    if (wn['3_bottom']) {
        if (Array.isArray(wn['3_bottom'])) {
            bot3 = wn['3_bottom'].filter(Boolean).join(', ')
        } else {
            bot3 = String(wn['3_bottom'])
        }
    }

    const pills = []
    if (isThai && top6) {
        pills.push({ label: 'ที่ 1', value: top6 })
    } else if ((isLao || isHanoi) && set4) {
        pills.push({ label: '4 ตัว', value: set4 })
    }

    if (top3) pills.push({ label: '3 ตัวบน', value: top3 })
    if (top2) pills.push({ label: '2 ตัวบน', value: top2 })
    if (bot2) pills.push({ label: '2 ตัวล่าง', value: bot2 })
    if (bot3) pills.push({ label: '3 ตัวล่าง', value: bot3 })

    if (pills.length === 0) return null

    return (
        <div
            className="history-winning-table"
            style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.65rem',
                background: 'rgba(0, 0, 0, 0.35)',
                border: '1px solid rgba(255, 255, 255, 0.08)',
                padding: '0.25rem 0.55rem',
                borderRadius: '6px',
                marginTop: '0.3rem',
                width: 'fit-content',
                maxWidth: '100%',
                overflowX: 'auto'
            }}
        >
            {pills.map((p, idx) => (
                <div
                    key={idx}
                    style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        textAlign: 'center',
                        minWidth: idx === 0 && (isThai || isLao || isHanoi) ? '46px' : '36px'
                    }}
                >
                    <span style={{ fontSize: '0.68rem', color: 'var(--color-text-muted)', lineHeight: 1.1, whiteSpace: 'nowrap' }}>
                        {p.label}
                    </span>
                    <strong style={{ color: '#facc15', fontWeight: 700, fontSize: '0.84rem', letterSpacing: '0.5px', marginTop: '0.12rem', lineHeight: 1.1, whiteSpace: 'nowrap' }}>
                        {p.value}
                    </strong>
                </div>
            ))}
        </div>
    )
}

const getSettingsKey = (betType, lotteryKey) => {
    const normalized = normalizeBetType(betType)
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

function getExpectedSubmissionPayout(sub, lotteryType, userSettings = {}, setPrice = 120) {
    if (!sub.is_winner) return 0
    if (sub.bet_type === '4_set') {
        const numSets = Math.max(1, Math.floor((sub.amount || 0) / setPrice))
        return (sub.prize_amount || 0) * numSets
    }
    if (sub.prize_amount !== undefined && sub.prize_amount !== null && Number(sub.prize_amount) > 0) {
        return Number(sub.prize_amount)
    }
    const lotteryKey = getLotteryTypeKey(lotteryType)
    const settingsKey = getSettingsKey(sub.bet_type, lotteryKey)
    const settings = userSettings[sub.user_id]?.lottery_settings?.[lotteryKey]?.[settingsKey]
    if (settings?.payout !== undefined) return (sub.amount || 0) * settings.payout
    return (sub.amount || 0) * getFallbackPayout(sub.bet_type, lotteryType)
}

// Helper function to calculate layoff transfer commission (4_set is fixed Baht per set, others are %)
// Helper to ensure member commission is non-zero
function getMemberCommission(amount, commission) {
    if (commission !== undefined && commission !== null && Number(commission) > 0) {
        return Number(commission)
    }
    const amt = Number(amount || 0)
    if (amt <= 0) return 0
    return Math.round(amt * 0.20)
}
// calculateTransferCommission is imported from memberSettlementCalculator

export default function Dealer() {
    const { user, profile, isDealer, isSuperAdmin, isAccountSuspended, skipAuthEventRef } = useAuth()
    const { toast } = useToast()
    const { setActiveDashboard, getTheme } = useTheme()
    const [searchParams] = useSearchParams()

    // Set active dashboard for theme on mount
    useEffect(() => {
        setActiveDashboard(DASHBOARDS.DEALER)
    }, [setActiveDashboard])
    const [activeTab, setActiveTab] = useState('rounds')
    const [lastMemberSubTab, setLastMemberSubTab] = useState('members')
    const [lastBotSubTab, setLastBotSubTab] = useState('lineBot')

    useEffect(() => {
        if (activeTab === 'members' || activeTab === 'upstreamDealers') {
            setLastMemberSubTab(activeTab)
        } else if (activeTab === 'lineBot' || activeTab === 'automation') {
            setLastBotSubTab(activeTab)
        }
    }, [activeTab])

    const currentNavGroup = useMemo(() => {
        if (activeTab === 'members' || activeTab === 'upstreamDealers') return 'members'
        if (activeTab === 'lineBot' || activeTab === 'automation') return 'lineBot'
        if (activeTab === 'referral') return 'referral'
        if (activeTab === 'profile') return 'profile'
        return 'rounds'
    }, [activeTab])

    const handleBottomNavSelect = useCallback((tabId) => {
        if (tabId === 'members') {
            setActiveTab(lastMemberSubTab || 'members')
        } else if (tabId === 'lineBot') {
            setActiveTab(lastBotSubTab || 'lineBot')
        } else {
            setActiveTab(tabId)
        }
    }, [lastMemberSubTab, lastBotSubTab])
    const [rounds, setRounds] = useState([])
    const [members, setMembers] = useState([])
    const [memberAssistants, setMemberAssistants] = useState([])
    const [pendingMembers, setPendingMembers] = useState([])
    const [blockedMembers, setBlockedMembers] = useState([])
    const [downstreamDealers, setDownstreamDealers] = useState([]) // Dealers who send bets TO us
    const [loading, setLoading] = useState(true)
    const [selectedRound, setSelectedRound] = useState(null)
    const [syncingRoundIds, setSyncingRoundIds] = useState({})

    // Modal states
    const [showCreateModal, setShowCreateModal] = useState(false)
    const [templates, setTemplates] = useState({})
    const [loadingTemplates, setLoadingTemplates] = useState(false)
    const [savingTemplate, setSavingTemplate] = useState(false)
    const [showEditModal, setShowEditModal] = useState(false)
    const [editingRound, setEditingRound] = useState(null)
    const [showLimitsModal, setShowLimitsModal] = useState(false)
    const [showSubmissionsModal, setShowSubmissionsModal] = useState(false)
    const [showResultsModal, setShowResultsModal] = useState(false)

    const [showNumberLimitsModal, setShowNumberLimitsModal] = useState(false)
    const [showSummaryModal, setShowSummaryModal] = useState(false)
    const [inactiveNoticeRound, setInactiveNoticeRound] = useState(null)
    const [saving, setSaving] = useState(false)
    const [expandedMemberId, setExpandedMemberId] = useState(null)
    const [expandedRoundId, setExpandedRoundId] = useState(null) // Only one round can be expanded at a time
    const [showMasterSidebar, setShowMasterSidebar] = useState(true) // Desktop Master-Detail sidebar toggle
    const [subscription, setSubscription] = useState(null)
    const [dealerBankAccounts, setDealerBankAccounts] = useState([])
    const [allowedLotteryTypes, setAllowedLotteryTypes] = useState(
        () => profile?.allowed_lottery_types || Object.keys(LOTTERY_TYPES)
    )

    // Sync allowedLotteryTypes when profile changes
    useEffect(() => {
        if (profile?.allowed_lottery_types && Array.isArray(profile.allowed_lottery_types)) {
            setAllowedLotteryTypes(profile.allowed_lottery_types)
        }
    }, [profile?.allowed_lottery_types])
    const [roundsTab, setRoundsTab] = useState('open') // 'open' | 'closed' | 'history'
    useEffect(() => {
        setSyncingRoundIds({})
    }, [roundsTab])
    const [roundHistory, setRoundHistory] = useState([])
    const [historyLoading, setHistoryLoading] = useState(false)
    const [historyMonthFilter, setHistoryMonthFilter] = useState('all')
    const [historyTypeFilter, setHistoryTypeFilter] = useState('all')
    const [closedLotteryTypeFilter, setClosedLotteryTypeFilter] = useState('all')
    const [historySettlementFilter, setHistorySettlementFilter] = useState('pending') // 'all' | 'settled' | 'pending' (default: 'pending')
    const [historySenderSearch, setHistorySenderSearch] = useState('')
    const [expandedHistoryId, setExpandedHistoryId] = useState(null)
    const [historyDetails, setHistoryDetails] = useState({})
    const [historyMemberSearchQuery, setHistoryMemberSearchQuery] = useState({})
    const [roundMemberSettlementFilter, setRoundMemberSettlementFilter] = useState({}) // { [roundId]: 'all' | 'settled' | 'pending' } (default: 'pending')
    const [deleteHistoryItem, setDeleteHistoryItem] = useState(null)
    const [deletingHistory, setDeletingHistory] = useState(false)
    const [expandedMemberSettlementId, setExpandedMemberSettlementId] = useState(null)
    const [expandedUpstreamSettlementId, setExpandedUpstreamSettlementId] = useState(null)
    const [keyboardNavTarget, setKeyboardNavTarget] = useState(null) // { cardIndex, section: 'header'|'member'|'upstream', rowIndex }
    const [settlementOverview, setSettlementOverview] = useState({
        userHistories: [],
        memberPayments: [],
        upstreamPayments: [],
        transfers: []
    })

    const combinedSettlementOverview = useMemo(() => {
        const memberPayments = [...(settlementOverview.memberPayments || [])]
        const upstreamPayments = [...(settlementOverview.upstreamPayments || [])]
        const seenMemberIds = new Set(memberPayments.map(p => p.id).filter(Boolean))
        const seenUpstreamIds = new Set(upstreamPayments.map(p => p.id).filter(Boolean))

        Object.values(historyDetails || {}).forEach(d => {
            const dPayments = d?.payments || []
            for (const p of dPayments) {
                if (p?.id && !seenMemberIds.has(p.id)) {
                    seenMemberIds.add(p.id)
                    memberPayments.push(p)
                }
            }
            const dUpstreamPayments = d?.upstreamPayments || []
            for (const p of dUpstreamPayments) {
                if (p?.id && !seenUpstreamIds.has(p.id)) {
                    seenUpstreamIds.add(p.id)
                    upstreamPayments.push(p)
                }
            }
        })

        return {
            ...settlementOverview,
            memberPayments,
            upstreamPayments
        }
    }, [settlementOverview, historyDetails])
    const [upstreamDealers, setUpstreamDealers] = useState([])
    const [linkedUpstreamSettingsByDealerId, setLinkedUpstreamSettingsByDealerId] = useState({})
    const [loadingUpstream, setLoadingUpstream] = useState(false)
    const roundHeaderSummaryCacheRef = useRef({})
    const roundUpstreamSummaryCacheRef = useRef({})
    const historyLastFetchedRef = useRef(0)

    const upstreamSettingsMap = useMemo(() => {
        const map = {}
        Object.entries(linkedUpstreamSettingsByDealerId || {}).forEach(([dealerKey, settings]) => {
            if (settings && typeof settings === 'object' && Object.keys(settings).length > 0) {
                map[dealerKey] = settings
            }
        })
        if (!upstreamDealers || upstreamDealers.length === 0) return map
        upstreamDealers.forEach(d => {
            if (!d) return
            const linkedOverride = d.upstream_dealer_id ? linkedUpstreamSettingsByDealerId?.[d.upstream_dealer_id] : null
            const rawSettings = (linkedOverride && Object.keys(linkedOverride).length > 0)
                ? linkedOverride
                : d.lottery_settings
            if (rawSettings && typeof rawSettings === 'object' && Object.keys(rawSettings).length > 0) {
                if (d.upstream_name) {
                    map[d.upstream_name.trim()] = rawSettings
                    map[d.upstream_name] = rawSettings
                }
                if (d.upstream_dealer_id) map[d.upstream_dealer_id] = rawSettings
                if (d.id) map[d.id] = rawSettings
                if (d.upstream_profile?.full_name) {
                    map[d.upstream_profile.full_name.trim()] = rawSettings
                    map[d.upstream_profile.full_name] = rawSettings
                }
            }
        })
        return map
    }, [upstreamDealers, linkedUpstreamSettingsByDealerId])

    // Fetch details for an expanded history round
    async function fetchHistoryDetails(historyItem, force = false) {
        if (!historyItem?.id) return
        const historyId = historyItem.id
        if (!force && historyDetails[historyId]?.loaded) return

        setHistoryDetails(prev => ({
            ...prev,
            [historyId]: { ...prev[historyId], loading: true }
        }))

        try {
            let userHistories = []

            // 1. First try querying user_round_history by round_id
            if (historyItem.round_id) {
                const { data: byRoundId, error: err1 } = await supabase
                    .from('user_round_history')
                    .select('*')
                    .eq('dealer_id', user.id)
                    .eq('round_id', historyItem.round_id)
                if (!err1 && byRoundId && byRoundId.length > 0) {
                    userHistories = byRoundId
                }
            }

            // 2. Fallback: try querying user_round_history by dealer_id, lottery_type, round_date
            if (userHistories.length === 0) {
                const { data: byDateType, error: err2 } = await supabase
                    .from('user_round_history')
                    .select('*')
                    .eq('dealer_id', user.id)
                    .eq('lottery_type', historyItem.lottery_type)
                    .eq('round_date', historyItem.round_date)
                if (!err2 && byDateType && byDateType.length > 0) {
                    userHistories = byDateType
                }
            }

            // 2.5 Fallback for active closed/announced rounds not yet archived into user_round_history
            if (userHistories.length === 0 && historyItem.round_id) {
                const { data: memberSettings } = await supabase
                    .from('user_settings')
                    .select('*')
                    .eq('dealer_id', user.id)

                const userSettingsMap = {}
                if (memberSettings) {
                    memberSettings.forEach(s => { userSettingsMap[s.user_id] = s })
                }

                const { data: subData } = await fetchAllRows(
                    (from, to) => supabase
                        .from('submissions')
                        .select('id, user_id, amount, commission_amount, prize_amount, is_winner, bet_type, is_deleted', { count: 'exact' })
                        .eq('round_id', historyItem.round_id)
                        .eq('is_deleted', false)
                        .range(from, to)
                )

                if (subData && subData.length > 0) {
                    const userSubmissions = {}
                    const setPrice = historyItem.set_prices?.['4_top'] || 120
                    subData.forEach(s => {
                        const uid = s.user_id
                        if (!userSubmissions[uid]) {
                            userSubmissions[uid] = {
                                id: s.id,
                                user_id: uid,
                                total_entries: 0,
                                total_amount: 0,
                                total_commission: 0,
                                total_winnings: 0
                            }
                        }
                        userSubmissions[uid].total_entries += 1
                        userSubmissions[uid].total_amount += (s.amount || 0)
                        userSubmissions[uid].total_commission += (s.commission_amount || 0)
                        const winAmt = getExpectedSubmissionPayout(s, historyItem.lottery_type, userSettingsMap, setPrice)
                        userSubmissions[uid].total_winnings += winAmt
                    })
                    userHistories = Object.values(userSubmissions)
                }
            }

            // 3. Populate profiles manually to ensure no PostgREST join relationship failure
            const userIds = Array.from(new Set(userHistories.map(uh => uh.user_id).filter(Boolean)))
            let profilesMap = {}
            if (userIds.length > 0) {
                const { data: profilesData, error: profErr } = await supabase
                    .from('profiles')
                    .select('id, full_name, email, phone, line_user_id')
                    .in('id', userIds)
                if (profErr) {
                    console.error('Error fetching profiles in history details:', profErr)
                }
                if (profilesData) {
                    profilesData.forEach(p => {
                        profilesMap[p.id] = p
                    })
                }
            }

            // 4. Query bet_transfers for this round to show outgoing layoff details
            let transfers = []
            if (historyItem.round_id) {
                const { data: transData } = await supabase
                    .from('bet_transfers')
                    .select('*, upstream_dealer:upstream_dealer_id(full_name, email, phone)')
                    .eq('round_id', historyItem.round_id)
                if (transData) {
                    let activeSettings = upstreamSettingsMap
                    if (Object.keys(activeSettings).length === 0) {
                        const [{ data: directUpstream }, { data: linkedUpstreamUserSettings }] = await Promise.all([
                            supabase
                                .from('dealer_upstream_connections')
                                .select('*, upstream_profile:upstream_dealer_id(id, full_name)')
                                .eq('dealer_id', user.id),
                            supabase
                                .from('user_settings')
                                .select('dealer_id, lottery_settings')
                                .eq('user_id', user.id)
                        ])
                        const fallbackMap = {}
                        const linkedByDealerId = {}
                        ;(linkedUpstreamUserSettings || []).forEach(s => {
                            if (s.dealer_id && s.lottery_settings) {
                                linkedByDealerId[s.dealer_id] = s.lottery_settings
                                fallbackMap[s.dealer_id] = s.lottery_settings
                            }
                        })
                        ;(directUpstream || []).forEach(d => {
                            const resolvedSettings = (d.is_linked && d.upstream_dealer_id && linkedByDealerId[d.upstream_dealer_id])
                                || d.lottery_settings
                            if (resolvedSettings) {
                                if (d.upstream_name) {
                                    fallbackMap[d.upstream_name.trim()] = resolvedSettings
                                    fallbackMap[d.upstream_name] = resolvedSettings
                                }
                                if (d.upstream_profile?.full_name) {
                                    fallbackMap[d.upstream_profile.full_name.trim()] = resolvedSettings
                                    fallbackMap[d.upstream_profile.full_name] = resolvedSettings
                                }
                                if (d.upstream_dealer_id) fallbackMap[d.upstream_dealer_id] = resolvedSettings
                                if (d.id) fallbackMap[d.id] = resolvedSettings
                            }
                        })
                        activeSettings = fallbackMap
                    }

                    transfers = transData.map(t => {
                        const lType = t.lottery_type || historyItem.lottery_type || 'thai'
                        const comm = calculateTransferCommission(t, 120, activeSettings, lType)
                        const win = Number(t.winnings || 0) || calculateTransferWinning(t, historyItem.winning_numbers, lType, 120, historyItem.set_prices, activeSettings)
                        return {
                            ...t,
                            commission_earned: comm,
                            winnings: win
                        }
                    })
                }
            }

            const userHistoriesWithProfiles = userHistories.map(uh => ({
                ...uh,
                total_commission: getMemberCommission(uh.total_amount, uh.total_commission),
                total_winnings: Number(uh.total_winnings || 0),
                profiles: profilesMap[uh.user_id] || (members || []).find(m => m.id === uh.user_id) || null,
                line_user_id: profilesMap[uh.user_id]?.line_user_id || (members || []).find(m => m.id === uh.user_id)?.line_user_id || null
            }))

            const roundIdsToQuery = [historyItem.round_id, historyItem.id].filter(Boolean)
            let roundPayments = []
            if (roundIdsToQuery.length > 0) {
                const { data: paymentsData, error: payErr } = await supabase
                    .from('member_round_payments')
                    .select('*')
                    .eq('dealer_id', user.id)
                    .in('round_id', roundIdsToQuery)
                    .order('created_at', { ascending: true })
                if (!payErr && paymentsData) {
                    roundPayments = paymentsData
                }
            }

            let upstreamRoundPayments = []
            if (roundIdsToQuery.length > 0) {
                const { data: upPaymentsData, error: upPayErr } = await supabase
                    .from('upstream_round_payments')
                    .select('*')
                    .eq('dealer_id', user.id)
                    .in('round_id', roundIdsToQuery)
                    .order('created_at', { ascending: true })
                if (!upPayErr && upPaymentsData) {
                    upstreamRoundPayments = upPaymentsData
                }
            }

            setHistoryDetails(prev => ({
                ...prev,
                [historyId]: {
                    id: historyId,
                    round_id: historyItem.round_id,
                    loading: false,
                    loaded: true,
                    userHistories: userHistoriesWithProfiles,
                    transfers: transfers,
                    payments: roundPayments,
                    upstreamPayments: upstreamRoundPayments
                }
            }))
        } catch (err) {
            console.error('Error fetching history details:', err)
            setHistoryDetails(prev => ({
                ...prev,
                [historyId]: { loading: false, loaded: true, userHistories: [] }
            }))
        }
    }


    async function confirmDeleteHistoryRecord() {
        if (!deleteHistoryItem) return
        const targetItem = deleteHistoryItem
        const historyId = targetItem.id
        const roundId = targetItem.round_id || targetItem.id
        const previousRoundHistory = roundHistory
        const previousSettlementOverview = settlementOverview

        // Optimistic UI update: Remove from history list immediately and close modal without lag
        setRoundHistory(prev => prev.filter(h => h.id !== historyId && h.round_id !== roundId))
        setSettlementOverview(prev => ({
            ...prev,
            userHistories: prev.userHistories?.filter(uh => uh.round_id !== roundId && uh.round_id !== historyId) || [],
            memberPayments: prev.memberPayments?.filter(mp => mp.round_id !== roundId && mp.round_id !== historyId) || [],
            upstreamPayments: prev.upstreamPayments?.filter(up => up.round_id !== roundId && up.round_id !== historyId) || [],
            transfers: prev.transfers?.filter(t => t.round_id !== roundId && t.round_id !== historyId) || []
        }))
        if (expandedHistoryId === historyId || expandedHistoryId === roundId) {
            setExpandedHistoryId(null)
        }
        setDeleteHistoryItem(null)

        setDeletingHistory(true)
        try {
            console.log('[confirmDeleteHistoryRecord] Calling delete_dealer_round_history:', { roundId, historyId, dealerId: user?.id })
            const { data: rpcResult, error: rpcErr } = await supabase.rpc('delete_dealer_round_history', {
                p_round_id: roundId,
                p_history_id: historyId,
                p_dealer_id: user?.id
            })

            if (rpcErr || !rpcResult?.success) {
                console.error('[confirmDeleteHistoryRecord] RPC failed:', rpcErr || rpcResult)
                setRoundHistory(previousRoundHistory)
                setSettlementOverview(previousSettlementOverview)
                toast.error('เกิดข้อผิดพลาดในการลบประวัติ: ' + (rpcErr?.message || rpcResult?.message || 'ไม่สามารถลบได้'))
                return
            }

            toast.success('ลบประวัติงวดหวยเรียบร้อยแล้ว')
        } catch (err) {
            console.error('Error deleting history record:', err)
            // Rollback on failure
            setRoundHistory(previousRoundHistory)
            setSettlementOverview(previousSettlementOverview)
            toast.error('เกิดข้อผิดพลาดในการลบประวัติ: ' + (err.message || ''))
        } finally {
            setDeletingHistory(false)
        }
    }

    async function handleSaveMemberPayment({ historyItem, member, paymentData }) {
        if (!paymentData.amount || Number(paymentData.amount) <= 0) {
            toast.error('กรุณาระบุจำนวนเงินที่ถูกต้อง')
            return
        }

        const roundId = historyItem.round_id || historyItem.id
        const payload = {
            dealer_id: user.id,
            user_id: member.user_id,
            round_id: roundId,
            lottery_type: historyItem.lottery_type,
            round_date: paymentData.round_date || (historyItem.close_time ? historyItem.close_time.split('T')[0] : historyItem.round_date) || null,
            payment_type: paymentData.payment_type,
            direction: paymentData.direction,
            amount: Number(paymentData.amount),
            paid_at: paymentData.paid_at || new Date().toISOString().split('T')[0],
            notes: paymentData.notes || null,
            created_by: user.id
        }

        const { data: newPayment, error } = await supabase
            .from('member_round_payments')
            .insert(payload)
            .select()
            .single()

        if (error) {
            console.error('Error recording member payment:', error)
            toast.error('บันทึกการชำระเงินไม่สำเร็จ: ' + error.message)
            return
        }

        toast.success('บันทึกการชำระเงินเรียบร้อยแล้ว')

        setHistoryDetails(prev => {
            const current = prev[historyItem.id]
            if (!current) return prev
            const existingPayments = current.payments || []
            return {
                ...prev,
                [historyItem.id]: {
                    ...current,
                    payments: [...existingPayments, newPayment]
                }
            }
        })

        setSettlementOverview(prev => ({
            ...prev,
            memberPayments: [...prev.memberPayments, newPayment]
        }))
    }

    async function handleDeleteMemberPayment({ historyItem, paymentId }) {
        if (!paymentId) {
            console.error('Cannot delete payment without valid paymentId')
            toast.error('ไม่พบรหัสรายการชำระเงิน (ID ไม่ถูกต้อง)')
            return
        }

        const { error } = await supabase
            .from('member_round_payments')
            .delete()
            .eq('id', paymentId)
            .eq('dealer_id', user.id)

        if (error) {
            console.error('Error deleting member payment:', error)
            toast.error('ลบรายการชำระเงินไม่สำเร็จ: ' + error.message)
            return
        }

        toast.success('ลบรายการชำระเงินเรียบร้อยแล้ว')

        setHistoryDetails(prev => {
            const current = prev[historyItem.id]
            if (!current) return prev
            const existingPayments = current.payments || []
            return {
                ...prev,
                [historyItem.id]: {
                    ...current,
                    payments: existingPayments.filter(p => p.id !== paymentId)
                }
            }
        })

        setSettlementOverview(prev => ({
            ...prev,
            memberPayments: prev.memberPayments.filter(p => p.id !== paymentId)
        }))
    }

    async function handleUpdateMemberPayment({ historyItem, paymentId, paymentData }) {
        if (!paymentData.amount || Number(paymentData.amount) <= 0) {
            toast.error('กรุณาระบุจำนวนเงินที่ถูกต้อง')
            return false
        }

        const payload = {
            payment_type: paymentData.payment_type,
            direction: paymentData.direction,
            amount: Number(paymentData.amount),
            paid_at: paymentData.paid_at || new Date().toISOString().split('T')[0],
            notes: paymentData.notes || null
        }

        const { data: updatedPayment, error } = await supabase
            .from('member_round_payments')
            .update(payload)
            .eq('id', paymentId)
            .eq('dealer_id', user.id)
            .select()
            .single()

        if (error) {
            console.error('Error updating member payment:', error)
            toast.error('แก้ไขรายการไม่สำเร็จ: ' + error.message)
            return false
        }

        toast.success('แก้ไขรายการชำระเงินเรียบร้อยแล้ว')

        setHistoryDetails(prev => {
            const current = prev[historyItem.id]
            if (!current) return prev
            const existingPayments = current.payments || []
            return {
                ...prev,
                [historyItem.id]: {
                    ...current,
                    payments: existingPayments.map(p => p.id === paymentId ? updatedPayment : p)
                }
            }
        })

        setSettlementOverview(prev => ({
            ...prev,
            memberPayments: prev.memberPayments ? prev.memberPayments.map(p => p.id === paymentId ? updatedPayment : p) : []
        }))

        return true
    }

    async function handleSaveUpstreamPayment({ historyItem, transfer, paymentData }) {
        if (!paymentData.amount || Number(paymentData.amount) <= 0) {
            toast.error('กรุณาระบุจำนวนเงินที่ถูกต้อง')
            return
        }

        const roundId = historyItem.round_id || historyItem.id
        const payload = {
            dealer_id: user.id,
            upstream_dealer_name: paymentData.upstream_dealer_name || transfer.dealerName || 'เจ้ามือรับตีออก',
            upstream_dealer_id: paymentData.upstream_dealer_id || transfer.upstream_dealer_id || null,
            round_id: roundId,
            lottery_type: historyItem.lottery_type,
            round_date: paymentData.round_date || (historyItem.close_time ? historyItem.close_time.split('T')[0] : historyItem.round_date) || null,
            payment_type: paymentData.payment_type,
            direction: paymentData.direction,
            amount: Number(paymentData.amount),
            paid_at: paymentData.paid_at || new Date().toISOString().split('T')[0],
            notes: paymentData.notes || null,
            created_by: user.id
        }

        const { data: newPayment, error } = await supabase
            .from('upstream_round_payments')
            .insert(payload)
            .select()
            .single()

        if (error) {
            console.error('Error recording upstream payment:', error)
            toast.error('บันทึกการชำระเงินไม่สำเร็จ: ' + error.message)
            return
        }

        toast.success('บันทึกการชำระเงินเรียบร้อยแล้ว')

        setHistoryDetails(prev => {
            const current = prev[historyItem.id]
            if (!current) return prev
            const existingPayments = current.upstreamPayments || []
            return {
                ...prev,
                [historyItem.id]: {
                    ...current,
                    upstreamPayments: [...existingPayments, newPayment]
                }
            }
        })

        setSettlementOverview(prev => ({
            ...prev,
            upstreamPayments: [...prev.upstreamPayments, newPayment]
        }))
    }

    async function handleDeleteUpstreamPayment({ historyItem, paymentId }) {
        if (!paymentId) {
            console.error('Cannot delete payment without valid paymentId')
            toast.error('ไม่พบรหัสรายการชำระเงิน (ID ไม่ถูกต้อง)')
            return
        }

        const { error } = await supabase
            .from('upstream_round_payments')
            .delete()
            .eq('id', paymentId)
            .eq('dealer_id', user.id)

        if (error) {
            console.error('Error deleting upstream payment:', error)
            toast.error('ลบรายการชำระเงินไม่สำเร็จ: ' + error.message)
            return
        }

        toast.success('ลบรายการชำระเงินเรียบร้อยแล้ว')

        setHistoryDetails(prev => {
            const current = prev[historyItem.id]
            if (!current) return prev
            const existingPayments = current.upstreamPayments || []
            return {
                ...prev,
                [historyItem.id]: {
                    ...current,
                    upstreamPayments: existingPayments.filter(p => p.id !== paymentId)
                }
            }
        })

        setSettlementOverview(prev => ({
            ...prev,
            upstreamPayments: prev.upstreamPayments.filter(p => p.id !== paymentId)
        }))
    }

    async function handleUpdateUpstreamPayment({ historyItem, paymentId, paymentData }) {
        if (!paymentData.amount || Number(paymentData.amount) <= 0) {
            toast.error('กรุณาระบุจำนวนเงินที่ถูกต้อง')
            return false
        }

        const payload = {
            payment_type: paymentData.payment_type,
            direction: paymentData.direction,
            amount: Number(paymentData.amount),
            paid_at: paymentData.paid_at || new Date().toISOString().split('T')[0],
            notes: paymentData.notes || null
        }

        const { data: updatedPayment, error } = await supabase
            .from('upstream_round_payments')
            .update(payload)
            .eq('id', paymentId)
            .eq('dealer_id', user.id)
            .select()
            .single()

        if (error) {
            console.error('Error updating upstream payment:', error)
            toast.error('แก้ไขรายการไม่สำเร็จ: ' + error.message)
            return false
        }

        toast.success('แก้ไขรายการชำระเงินเรียบร้อยแล้ว')

        setHistoryDetails(prev => {
            const current = prev[historyItem.id]
            if (!current) return prev
            const existingPayments = current.upstreamPayments || []
            return {
                ...prev,
                [historyItem.id]: {
                    ...current,
                    upstreamPayments: existingPayments.map(p => p.id === paymentId ? updatedPayment : p)
                }
            }
        })

        setSettlementOverview(prev => ({
            ...prev,
            upstreamPayments: prev.upstreamPayments ? prev.upstreamPayments.map(p => p.id === paymentId ? updatedPayment : p) : []
        }))

        return true
    }

    async function handleSaveMemberCrossRoundOffset(allocations) {
        if (!allocations) return
        const { currentRoundPayment, pastRoundPayments } = allocations
        const recordsToInsert = [
            currentRoundPayment,
            ...pastRoundPayments
        ].filter(r => r && Number(r.amount) > 0).map(r => ({
            ...r,
            dealer_id: user.id,
            created_by: user.id,
            user_id: r.user_id || allocations.memberUserId || null,
            round_date: (/^\d{4}-\d{2}-\d{2}$/.test(String(r.round_date)) ? r.round_date : null),
            paid_at: (/^\d{4}-\d{2}-\d{2}$/.test(String(r.paid_at)) ? r.paid_at : new Date().toISOString().split('T')[0])
        }))

        if (recordsToInsert.length === 0) return

        const { data: inserted, error } = await supabase
            .from('member_round_payments')
            .insert(recordsToInsert)
            .select()

        if (error) {
            console.error('Error in member cross-round offset:', error)
            toast.error('บันทึกหักล้างยอดไม่สำเร็จ: ' + error.message)
            throw error
        }

        toast.success(`บันทึกหักล้างยอดข้ามงวดสำเร็จ (${recordsToInsert.length} รายการ)`)

        setHistoryDetails(prev => {
            let updated = { ...prev }
            inserted.forEach(rec => {
                const matchingHistory = roundHistory.find(h =>
                    String(h.id) === String(rec.round_id) ||
                    (h.round_id && String(h.round_id) === String(rec.round_id))
                )
                const targetKey = matchingHistory ? matchingHistory.id : (
                    Object.keys(updated).find(k => k === rec.round_id || updated[k]?.round_id === rec.round_id || updated[k]?.id === rec.round_id) || rec.round_id
                )

                if (updated[targetKey]) {
                    const existing = updated[targetKey].payments || []
                    if (!existing.some(p => p.id === rec.id)) {
                        updated[targetKey] = {
                            ...updated[targetKey],
                            payments: [...existing, rec]
                        }
                    }
                }
            })
            return updated
        })

        setSettlementOverview(prev => ({
            ...prev,
            memberPayments: [...(prev.memberPayments || []), ...inserted]
        }))
    }

    async function handleSaveUpstreamCrossRoundOffset(allocations) {
        if (!allocations) return
        const { currentRoundPayment, pastRoundPayments } = allocations
        const recordsToInsert = [
            currentRoundPayment,
            ...pastRoundPayments
        ].filter(r => r && Number(r.amount) > 0).map(r => ({
            ...r,
            dealer_id: user.id,
            created_by: user.id,
            round_date: (/^\d{4}-\d{2}-\d{2}$/.test(String(r.round_date)) ? r.round_date : null),
            paid_at: (/^\d{4}-\d{2}-\d{2}$/.test(String(r.paid_at)) ? r.paid_at : new Date().toISOString().split('T')[0])
        }))

        if (recordsToInsert.length === 0) return

        const { data: inserted, error } = await supabase
            .from('upstream_round_payments')
            .insert(recordsToInsert)
            .select()

        if (error) {
            console.error('Error in upstream cross-round offset:', error)
            toast.error('บันทึกหักล้างยอดไม่สำเร็จ: ' + error.message)
            throw error
        }

        toast.success(`บันทึกหักล้างยอดข้ามงวดสำเร็จ (${recordsToInsert.length} รายการ)`)

        setHistoryDetails(prev => {
            let updated = { ...prev }
            inserted.forEach(rec => {
                const matchingHistory = roundHistory.find(h =>
                    String(h.id) === String(rec.round_id) ||
                    (h.round_id && String(h.round_id) === String(rec.round_id))
                )
                const targetKey = matchingHistory ? matchingHistory.id : (
                    Object.keys(updated).find(k => k === rec.round_id || updated[k]?.round_id === rec.round_id || updated[k]?.id === rec.round_id) || rec.round_id
                )

                if (updated[targetKey]) {
                    const existing = updated[targetKey].upstreamPayments || []
                    if (!existing.some(p => p.id === rec.id)) {
                        updated[targetKey] = {
                            ...updated[targetKey],
                            upstreamPayments: [...existing, rec]
                        }
                    }
                }
            })
            return updated
        })

        setSettlementOverview(prev => ({
            ...prev,
            upstreamPayments: [...(prev.upstreamPayments || []), ...inserted]
        }))
    }

    const toggleExpandHistory = (historyItem) => {
        if (expandedHistoryId === historyItem.id) {
            setExpandedHistoryId(null)
        } else {
            setExpandedHistoryId(historyItem.id)
            fetchHistoryDetails(historyItem)
        }
    }

    const availableHistoryMonths = useMemo(() => {
        const monthSet = new Set()
        roundHistory.forEach(h => {
            const closeDate = getRoundCloseDate(h) || h.round_date || ''
            if (closeDate && /^\d{4}-\d{2}/.test(closeDate)) {
                const key = closeDate.slice(0, 7)
                monthSet.add(key)
            } else {
                const dateStr = h.close_time || h.round_date || h.created_at || h.open_time
                if (dateStr) {
                    const d = new Date(dateStr)
                    if (!isNaN(d.getTime())) {
                        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
                        monthSet.add(key)
                    }
                }
            }
        })
        return Array.from(monthSet).sort().reverse()
    }, [roundHistory])

    const formatMonthLabel = (yearMonthStr) => {
        if (!yearMonthStr || yearMonthStr === 'all') return 'ทุกเดือน'
        const [year, month] = yearMonthStr.split('-')
        const d = new Date(parseInt(year), parseInt(month) - 1, 1)
        return d.toLocaleDateString('th-TH', { month: 'long', year: 'numeric' })
    }

    const availableHistoryTypes = useMemo(() => {
        const typeSet = new Set()
        roundHistory.forEach(h => {
            if (h.lottery_type) typeSet.add(h.lottery_type)
        })
        return Array.from(typeSet)
    }, [roundHistory])

    const roundCloseDateMap = useMemo(() => {
        const map = {}
        const all = [...(rounds || []), ...(roundHistory || [])]
        for (const r of all) {
            const cDate = getRoundCloseDate(r) || (r.close_time ? String(r.close_time).split('T')[0] : null) || (r.round_date ? String(r.round_date).split('T')[0] : null)
            if (cDate) {
                if (r.id) map[String(r.id)] = cDate
                if (r.round_id) map[String(r.round_id)] = cDate
            }
        }
        return map
    }, [rounds, roundHistory])

    const getRoundSettlementDetails = useCallback((history) => {
        if (!history) return {
            isSettled: false,
            netOutstanding: 0,
            memberOwesDealer: 0,
            dealerOwesMember: 0,
            dealerOwesUpstream: 0,
            upstreamOwesDealer: 0,
            hasActivity: false
        }
        const targetRoundId = history.round_id || history.id
        const histDate = getRoundCloseDate(history) ||
            (history.close_time ? String(history.close_time).split('T')[0] : null) ||
            (history.round_date ? String(history.round_date).split('T')[0] : null)
        const details = historyDetails[history.id]

        let uHist = []
        let mPay = []
        let trf = []
        let upPay = []

        if (details?.loaded) {
            uHist = details.userHistories || []
            mPay = details.payments || []
            trf = details.transfers || []
            upPay = details.upstreamPayments || []
        }

        // Fallback to settlementOverview if not loaded or empty
        if (uHist.length === 0) {
            if (targetRoundId || history.round_id || history.id) {
                uHist = (settlementOverview?.userHistories || []).filter(uh =>
                    (targetRoundId && String(uh.round_id) === String(targetRoundId)) ||
                    (history.round_id && String(uh.round_id) === String(history.round_id)) ||
                    (history.id && String(uh.round_id) === String(history.id))
                )
            }
            if (uHist.length === 0 && histDate) {
                uHist = (settlementOverview?.userHistories || []).filter(uh =>
                    uh.lottery_type === history.lottery_type &&
                    (getRoundCloseDate(uh) || (uh.round_date ? String(uh.round_date).split('T')[0] : null)) === histDate
                )
            }
        }

        if (mPay.length === 0) {
            mPay = (settlementOverview?.memberPayments || []).filter(p =>
                (targetRoundId && String(p.round_id) === String(targetRoundId)) ||
                (history.round_id && String(p.round_id) === String(history.round_id)) ||
                (history.id && String(p.round_id) === String(history.id))
            )
            if (mPay.length === 0) {
                mPay = (settlementOverview?.memberPayments || []).filter(p =>
                    isPaymentMatchingRound(p, history, { roundCloseDateMap })
                )
            }
        }

        if (trf.length === 0) {
            trf = (settlementOverview?.transfers || []).filter(t =>
                (targetRoundId && String(t.round_id) === String(targetRoundId)) ||
                (history.round_id && String(t.round_id) === String(history.round_id)) ||
                (history.id && String(t.round_id) === String(history.id))
            )
        }

        if (upPay.length === 0) {
            upPay = (settlementOverview?.upstreamPayments || []).filter(p =>
                (targetRoundId && String(p.round_id) === String(targetRoundId)) ||
                (history.round_id && String(p.round_id) === String(history.round_id)) ||
                (history.id && String(p.round_id) === String(history.id))
            )
            if (upPay.length === 0) {
                upPay = (settlementOverview?.upstreamPayments || []).filter(p =>
                    isPaymentMatchingRound(p, history, { roundCloseDateMap })
                )
            }
        }

        return calculateRoundOutstandingDetails({
            history,
            userHistories: uHist,
            memberPayments: mPay,
            transfers: trf,
            upstreamPayments: upPay,
            upstreamSettings: upstreamSettingsMap
        })
    }, [historyDetails, settlementOverview, upstreamSettingsMap, roundCloseDateMap])

    const getRoundSettlementStatus = useCallback((history) => getRoundSettlementDetails(history).isSettled, [getRoundSettlementDetails])

    const getRoundUserHistoriesAndPayments = useCallback((history) => {
        if (!history) return { userHistories: [], payments: [] }
        const targetRoundId = history.round_id || history.id
        const histDate = getRoundCloseDate(history) ||
            (history.close_time ? String(history.close_time).split('T')[0] : null) ||
            (history.round_date ? String(history.round_date).split('T')[0] : null)
        const details = historyDetails[history.id]

        let uHist = []
        if (details?.loaded && details.userHistories?.length > 0) {
            uHist = details.userHistories
        } else {
            if (targetRoundId || history.round_id || history.id) {
                uHist = (settlementOverview?.userHistories || []).filter(uh =>
                    (targetRoundId && String(uh.round_id) === String(targetRoundId)) ||
                    (history.round_id && String(uh.round_id) === String(history.round_id)) ||
                    (history.id && String(uh.round_id) === String(history.id))
                )
            }
            if (uHist.length === 0 && histDate) {
                uHist = (settlementOverview?.userHistories || []).filter(uh =>
                    uh.lottery_type === history.lottery_type &&
                    (getRoundCloseDate(uh) || (uh.round_date ? String(uh.round_date).split('T')[0] : null)) === histDate
                )
            }
        }

        const detailsPayments = details?.payments || []
        const detailsPaymentIds = new Set(detailsPayments.map(p => p.id).filter(Boolean))

        let extraPayments = (settlementOverview?.memberPayments || []).filter(p => {
            if (!p.id || detailsPaymentIds.has(p.id)) return false
            return (
                (targetRoundId && String(p.round_id) === String(targetRoundId)) ||
                (history.round_id && String(p.round_id) === String(history.round_id)) ||
                (history.id && String(p.round_id) === String(history.id))
            )
        })

        if (extraPayments.length === 0 && detailsPayments.length === 0 && histDate) {
            extraPayments = (settlementOverview?.memberPayments || []).filter(p => {
                if (!p.id || detailsPaymentIds.has(p.id)) return false
                return isPaymentMatchingRound(p, history, { roundCloseDateMap })
            })
        }

        const allRoundPayments = [...detailsPayments, ...extraPayments]
        return { userHistories: uHist, payments: allRoundPayments }
    }, [historyDetails, settlementOverview, roundCloseDateMap])

    const isUpstreamMatch = useCallback((t, query) => {
        if (!query) return true
        const q = (query || '').trim().toLowerCase()
        if (!q) return true

        const dName = (t.dealerName || '').toLowerCase()
        const targetName = (t.target_dealer_name || '').toLowerCase()
        const fullName = (t.upstream_dealer?.full_name || '').toLowerCase()
        const upstreamDealerName = (t.upstream_dealer_name || '').toLowerCase()

        if (dName.includes(q) || targetName.includes(q) || fullName.includes(q) || upstreamDealerName.includes(q)) {
            return true
        }

        if (t.upstream_dealer_id || t.connection_id) {
            const uDealer = upstreamDealers?.find(d =>
                (t.upstream_dealer_id && String(d.upstream_dealer_id) === String(t.upstream_dealer_id)) ||
                (t.connection_id && String(d.id) === String(t.connection_id))
            )
            if (uDealer) {
                const uName = (uDealer.upstream_name || '').toLowerCase()
                const uFullName = (uDealer.upstream_profile?.full_name || '').toLowerCase()
                if (uName.includes(q) || uFullName.includes(q)) {
                    return true
                }
            }
        }
        return false
    }, [upstreamDealers])

    const getRoundTransfersAndPayments = useCallback((history) => {
        if (!history) return { effectiveTransfers: [], allUpstreamPayments: [] }
        const details = historyDetails[history.id]
        const rawTransfers = (details?.transfers && details.transfers.length > 0)
            ? details.transfers
            : (settlementOverview?.transfers || []).filter(t =>
                (history.round_id && String(t.round_id) === String(history.round_id)) ||
                (history.id && String(t.round_id) === String(history.id))
            )

        const groupedMap = {}
        if (rawTransfers && rawTransfers.length > 0) {
            rawTransfers.forEach(t => {
                const dName = t.upstream_dealer?.full_name || t.target_dealer_name || "เจ้ามือ"
                if (!groupedMap[dName]) {
                    groupedMap[dName] = {
                        id: t.id || dName,
                        dealerName: dName,
                        target_dealer_name: t.target_dealer_name || dName,
                        connection_id: t.connection_id || null,
                        upstream_dealer_id: t.upstream_dealer_id || null,
                        entriesCount: 0,
                        amount: 0,
                        commission_earned: 0,
                        winnings: 0
                    }
                }
                if (!groupedMap[dName].connection_id && t.connection_id) {
                    groupedMap[dName].connection_id = t.connection_id
                }
                if (!groupedMap[dName].upstream_dealer_id && t.upstream_dealer_id) {
                    groupedMap[dName].upstream_dealer_id = t.upstream_dealer_id
                }
                const amt = Number(t.amount || 0)
                const comm = calculateTransferCommission(t, 120, upstreamSettingsMap, history.lottery_type)
                const win = Number(t.winnings || 0) || calculateTransferWinning(t, history.winning_numbers, history.lottery_type, 120, history.set_prices, upstreamSettingsMap)

                groupedMap[dName].entriesCount += 1
                groupedMap[dName].amount += amt
                groupedMap[dName].commission_earned += comm
                groupedMap[dName].winnings += win
            })
        }

        const outAmt = Number(history.transferred_amount || 0)
        const isThai = String(history.lottery_type || '').toLowerCase().includes('thai')
        const outComm = Number(history.upstream_commission || 0) > 0
            ? Number(history.upstream_commission)
            : Math.round(outAmt * (isThai ? 0.30 : (25 / 120)))
        const outWin = Number(history.upstream_winnings || 0)

        // Preserve outWin if individual transfer records didn't calculate winnings
        const totalGroupedWin = Object.values(groupedMap).reduce((s, g) => s + (g.winnings || 0), 0)
        if (totalGroupedWin === 0 && outWin > 0) {
            const groupKeys = Object.keys(groupedMap)
            if (groupKeys.length === 1) {
                groupedMap[groupKeys[0]].winnings = outWin
            } else if (groupKeys.length > 1) {
                const totalAmt = Object.values(groupedMap).reduce((s, g) => s + (g.amount || 0), 0)
                if (totalAmt > 0) {
                    let assigned = 0
                    groupKeys.forEach((k, idx) => {
                        if (idx === groupKeys.length - 1) {
                            groupedMap[k].winnings = outWin - assigned
                        } else {
                            const share = Math.round(outWin * (groupedMap[k].amount / totalAmt))
                            groupedMap[k].winnings = share
                            assigned += share
                        }
                    })
                }
            }
        }

        // Preserve outComm from round_history if recorded.
        // Weight by each dealer's actual calculated commission (not raw amount) when available,
        // because different upstream dealers can have different commission rates / bet-type mixes.
        if (outComm > 0) {
            const groupKeys = Object.keys(groupedMap)
            if (groupKeys.length === 1) {
                groupedMap[groupKeys[0]].commission_earned = outComm
            } else if (groupKeys.length > 1) {
                const totalGroupedComm = Object.values(groupedMap).reduce((s, g) => s + (g.commission_earned || 0), 0)
                const totalAmt = Object.values(groupedMap).reduce((s, g) => s + (g.amount || 0), 0)
                const useCommWeight = totalGroupedComm > 0
                const weightDenom = useCommWeight ? totalGroupedComm : totalAmt
                if (weightDenom > 0) {
                    let assigned = 0
                    groupKeys.forEach((k, idx) => {
                        if (idx === groupKeys.length - 1) {
                            groupedMap[k].commission_earned = outComm - assigned
                        } else {
                            const weight = useCommWeight ? (groupedMap[k].commission_earned || 0) : (groupedMap[k].amount || 0)
                            const share = Math.round(outComm * (weight / weightDenom))
                            groupedMap[k].commission_earned = share
                            assigned += share
                        }
                    })
                }
            }
        }

        const effectiveTransfers = Object.values(groupedMap).length > 0
            ? Object.values(groupedMap)
            : (outAmt > 0 ? [{
                id: "archived_transfer_" + history.id,
                dealerName: "เจ้ามือ (สรุปในประวัติ)",
                entriesCount: "-",
                amount: outAmt,
                commission_earned: outComm,
                winnings: outWin
            }] : [])

        const targetRoundId = history.round_id || history.id
        const histDate = getRoundCloseDate(history) ||
            (history.close_time ? String(history.close_time).split('T')[0] : null) ||
            (history.round_date ? String(history.round_date).split('T')[0] : null)
        const detailsUpstreamPayments = details?.upstreamPayments || []
        const detailsUpstreamIds = new Set(detailsUpstreamPayments.map(p => p.id).filter(Boolean))

        let extraUpstreamPayments = (settlementOverview?.upstreamPayments || []).filter(p => {
            if (!p.id || detailsUpstreamIds.has(p.id)) return false
            return (
                (targetRoundId && String(p.round_id) === String(targetRoundId)) ||
                (history.round_id && String(p.round_id) === String(history.round_id)) ||
                (history.id && String(p.round_id) === String(history.id))
            )
        })

        if (extraUpstreamPayments.length === 0 && detailsUpstreamPayments.length === 0 && histDate) {
            extraUpstreamPayments = (settlementOverview?.upstreamPayments || []).filter(p => {
                if (!p.id || detailsUpstreamIds.has(p.id)) return false
                return isPaymentMatchingRound(p, history, { roundCloseDateMap })
            })
        }

        const allUpstreamPayments = [...detailsUpstreamPayments, ...extraUpstreamPayments]
        return { effectiveTransfers, allUpstreamPayments }
    }, [historyDetails, settlementOverview, upstreamSettingsMap, roundCloseDateMap])

    const isUhSettled = useCallback((uh, allPayments) => {
        const mPayments = (allPayments || []).filter(p => p.user_id === uh.user_id)
        const comm = (uh.total_commission !== undefined && uh.total_commission !== null)
            ? Number(uh.total_commission)
            : (Number(uh.total_amount || 0) > 0 ? Math.round(Number(uh.total_amount) * 0.20) : 0)
        const initBal = calculateMemberInitialBalance({ ...uh, total_commission: comm })
        const currBal = calculateMemberCurrentBalance(initBal, mPayments)
        return Math.abs(currBal) <= 0.01
    }, [])

    const isTransferSettled = useCallback((t, allUpstreamPayments, totalTransfersCount) => {
        const upstreamName = t.dealerName || "เจ้ามือ"
        const upPayments = filterUpstreamPaymentsForTransfer(allUpstreamPayments || [], upstreamName, totalTransfersCount || 1)
        const initBal = calculateUpstreamInitialBalance(t)
        const currBal = calculateUpstreamCurrentBalance(initBal, upPayments)
        return Math.abs(currBal) <= 0.01
    }, [])

    const isMemberMatch = useCallback((uh, query) => {
        if (!query) return true
        const q = (query || '').trim().toLowerCase()
        if (!q) return true

        const memberMap = new Map()
        members.forEach(m => memberMap.set(m.id || m.user_id, m))
        downstreamDealers?.forEach(m => memberMap.set(m.id || m.user_id, m))
        pendingMembers?.forEach(m => memberMap.set(m.id || m.user_id, m))

        const memberInfo = memberMap.get(uh.user_id)
        const memberName = (uh.profiles?.full_name || uh.profiles?.line_display_name || uh.profiles?.email || '').toLowerCase()
        const lineName = (uh.profiles?.line_display_name || '').toLowerCase()
        const email = (uh.profiles?.email || '').toLowerCase()
        const extraName = (memberInfo?.full_name || memberInfo?.name || '').toLowerCase()
        const extraLine = (memberInfo?.line_display_name || '').toLowerCase()
        const memberCode = String(memberInfo?.member_code || uh.profiles?.member_code || '').toLowerCase()
        const phone = (memberInfo?.phone || memberInfo?.phone_number || uh.profiles?.phone || '').toLowerCase()

        return memberName.includes(q) ||
            lineName.includes(q) ||
            memberCode.includes(q) ||
            email.includes(q) ||
            extraName.includes(q) ||
            extraLine.includes(q) ||
            phone.includes(q)
    }, [members, downstreamDealers, pendingMembers])

    const filteredRoundHistory = useMemo(() => {
        const senderQuery = historySenderSearch.trim().toLowerCase()

        return roundHistory.filter(h => {
            if (historyMonthFilter !== 'all') {
                const closeDate = getRoundCloseDate(h) || h.round_date || ''
                let key = ''
                if (closeDate && /^\d{4}-\d{2}/.test(closeDate)) {
                    key = closeDate.slice(0, 7)
                } else {
                    const dateStr = h.close_time || h.round_date || h.created_at || h.open_time
                    if (dateStr) {
                        const d = new Date(dateStr)
                        if (!isNaN(d.getTime())) {
                            key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
                        }
                    }
                }
                if (key !== historyMonthFilter) return false
            }
            if (historyTypeFilter !== 'all') {
                if (h.lottery_type !== historyTypeFilter) return false
            }

            const { userHistories: uHist, payments: allPayments } = getRoundUserHistoriesAndPayments(h)
            const { effectiveTransfers, allUpstreamPayments } = getRoundTransfersAndPayments(h)

            if (senderQuery) {
                const matchingMembers = uHist.filter(uh => isMemberMatch(uh, senderQuery))
                const matchingTransfers = effectiveTransfers.filter(t => isUpstreamMatch(t, senderQuery))

                if (matchingMembers.length === 0 && matchingTransfers.length === 0) return false

                if (historySettlementFilter === 'settled') {
                    const hasSettled = matchingMembers.some(uh => isUhSettled(uh, allPayments)) ||
                        matchingTransfers.some(t => isTransferSettled(t, allUpstreamPayments, effectiveTransfers.length))
                    if (!hasSettled) return false
                } else if (historySettlementFilter === 'pending') {
                    const hasPending = matchingMembers.some(uh => !isUhSettled(uh, allPayments)) ||
                        matchingTransfers.some(t => !isTransferSettled(t, allUpstreamPayments, effectiveTransfers.length))
                    if (!hasPending) return false
                }
            } else {
                if (historySettlementFilter === 'settled') {
                    const sDetails = getRoundSettlementDetails(h)
                    if (!sDetails.isSettled) return false
                } else if (historySettlementFilter === 'pending') {
                    const sDetails = getRoundSettlementDetails(h)
                    const hasActivity = sDetails.hasActivity ||
                        (Number(h.total_entries || 0) > 0) ||
                        (Number(h.total_amount || 0) > 0) ||
                        (Number(h.transferred_amount || 0) > 0) ||
                        (effectiveTransfers.length > 0)
                    if (sDetails.isSettled || !hasActivity) return false
                }
            }
            return true
        })
    }, [roundHistory, historyMonthFilter, historyTypeFilter, historySenderSearch, historySettlementFilter, getRoundUserHistoriesAndPayments, getRoundTransfersAndPayments, isMemberMatch, isUpstreamMatch, isUhSettled, isTransferSettled, getRoundSettlementDetails])

    const historyTotals = useMemo(() => {
        const senderQuery = historySenderSearch.trim().toLowerCase()

        return filteredRoundHistory.reduce((acc, h) => {
            const { userHistories: uHist, payments: allPayments } = getRoundUserHistoriesAndPayments(h)
            const { effectiveTransfers, allUpstreamPayments } = getRoundTransfersAndPayments(h)

            let inAmt = 0
            let inComm = 0
            let inPay = 0
            let inProfit = 0

            let outAmt = 0
            let outComm = 0
            let outWin = 0
            let outProfit = 0

            if (senderQuery) {
                let matchingMembers = uHist.filter(uh => isMemberMatch(uh, senderQuery))
                if (historySettlementFilter === 'settled') {
                    matchingMembers = matchingMembers.filter(uh => isUhSettled(uh, allPayments))
                } else if (historySettlementFilter === 'pending') {
                    matchingMembers = matchingMembers.filter(uh => !isUhSettled(uh, allPayments))
                }

                matchingMembers.forEach(uh => {
                    const amt = Number(uh.total_amount || 0)
                    const comm = (uh.total_commission !== undefined && uh.total_commission !== null)
                        ? Number(uh.total_commission)
                        : (amt > 0 ? Math.round(amt * 0.20) : 0)
                    const win = Number(uh.total_winnings || 0)
                    inAmt += amt
                    inComm += comm
                    inPay += win
                    inProfit += (amt - comm - win)
                })

                let matchingTransfers = effectiveTransfers.filter(t => isUpstreamMatch(t, senderQuery))
                if (historySettlementFilter === 'settled') {
                    matchingTransfers = matchingTransfers.filter(t => isTransferSettled(t, allUpstreamPayments, effectiveTransfers.length))
                } else if (historySettlementFilter === 'pending') {
                    matchingTransfers = matchingTransfers.filter(t => !isTransferSettled(t, allUpstreamPayments, effectiveTransfers.length))
                }

                matchingTransfers.forEach(t => {
                    const amt = Number(t.amount || 0)
                    const comm = Number(t.commission_earned || 0)
                    const win = Number(t.winnings || 0)
                    outAmt += amt
                    outComm += comm
                    outWin += win
                    outProfit += (-amt + comm + win)
                })
            } else {
                inAmt = h.total_amount || 0
                inComm = h.total_commission || 0
                inPay = h.total_payout || 0

                if (uHist.length > 0) {
                    inComm = uHist.reduce((sum, u) => sum + (u.total_commission || 0), 0)
                    inPay = uHist.reduce((sum, u) => sum + (u.total_winnings || 0), 0)
                } else if (!inComm && inAmt > 0) {
                    inComm = Math.round(inAmt * 0.20)
                }
                inProfit = inAmt - inComm - inPay

                if (effectiveTransfers.length > 0) {
                    outAmt = effectiveTransfers.reduce((sum, t) => sum + (t.amount || 0), 0)
                    outComm = effectiveTransfers.reduce((sum, t) => sum + (t.commission_earned || 0), 0)
                    outWin = effectiveTransfers.reduce((sum, t) => sum + (t.winnings || 0), 0)
                } else {
                    outAmt = h.transferred_amount || 0
                    const isThaiH = String(h.lottery_type || '').toLowerCase().includes('thai')
                    outComm = Number(h.upstream_commission || 0) > 0
                        ? Number(h.upstream_commission)
                        : (outAmt > 0 ? Math.round(outAmt * (isThaiH ? 0.30 : (25 / 120))) : 0)
                    outWin = h.upstream_winnings || 0
                }
                outProfit = -outAmt + outComm + outWin
            }

            acc.total_amount += inAmt
            acc.total_commission += inComm
            acc.total_payout += inPay
            acc.incoming_profit += inProfit

            acc.transferred_amount += outAmt
            acc.upstream_commission += outComm
            acc.upstream_winnings += outWin
            acc.outgoing_profit += outProfit

            acc.profit = acc.incoming_profit + acc.outgoing_profit
            return acc
        }, {
            total_amount: 0,
            total_commission: 0,
            total_payout: 0,
            incoming_profit: 0,
            transferred_amount: 0,
            upstream_commission: 0,
            upstream_winnings: 0,
            outgoing_profit: 0,
            profit: 0
        })
    }, [filteredRoundHistory, historySenderSearch, historySettlementFilter, getRoundUserHistoriesAndPayments, getRoundTransfersAndPayments, isMemberMatch, isUpstreamMatch, isUhSettled, isTransferSettled])

    const getFilteredHistoryUsers = useCallback((history) => {
        if (!history) return []
        const { userHistories, payments } = getRoundUserHistoriesAndPayments(history)

        const specificQuery = (historyMemberSearchQuery[history.id] || '').trim().toLowerCase()
        const roundSearchQuery = specificQuery || (historySenderSearch || '').trim().toLowerCase()

        let filtered = userHistories
        if (roundSearchQuery) {
            filtered = filtered.filter(uh => isMemberMatch(uh, roundSearchQuery))
        }

        const memberSettlementFilter = roundMemberSettlementFilter[history.id] || historySettlementFilter || 'pending'

        if (memberSettlementFilter !== 'all') {
            filtered = filtered.filter(uh => {
                const isSettled = isUhSettled(uh, payments)
                if (memberSettlementFilter === 'settled') {
                    return isSettled
                } else if (memberSettlementFilter === 'pending') {
                    return !isSettled
                }
                return true
            })
        }

        return filtered
    }, [getRoundUserHistoriesAndPayments, historyMemberSearchQuery, historySenderSearch, isMemberMatch, isUhSettled, roundMemberSettlementFilter, historySettlementFilter])

    const getFilteredEffectiveTransfers = useCallback((history) => {
        if (!history) return []
        const { effectiveTransfers, allUpstreamPayments } = getRoundTransfersAndPayments(history)

        const specificQuery = (historyMemberSearchQuery[history.id] || '').trim().toLowerCase()
        const roundSearchQuery = specificQuery || (historySenderSearch || '').trim().toLowerCase()

        let filtered = effectiveTransfers
        if (roundSearchQuery) {
            filtered = filtered.filter(t => isUpstreamMatch(t, roundSearchQuery))
        }

        const roundFilter = roundMemberSettlementFilter[history.id] || historySettlementFilter || 'pending'
        if (filtered.length === 0 || roundFilter === 'all') {
            return filtered
        }

        return filtered.filter(t => {
            const isSettled = isTransferSettled(t, allUpstreamPayments, effectiveTransfers.length)
            if (roundFilter === 'settled') return isSettled
            if (roundFilter === 'pending') return !isSettled
            return true
        })
    }, [getRoundTransfersAndPayments, historyMemberSearchQuery, historySenderSearch, isUpstreamMatch, isTransferSettled, roundMemberSettlementFilter, historySettlementFilter])

    const getHistoryCardContent = useCallback((cardIndex) => {
        const history = filteredRoundHistory[cardIndex]
        if (!history) return { isExpanded: false, memberCount: 0, upstreamCount: 0 }
        const isExpanded = expandedHistoryId === history.id
        if (!isExpanded) return { isExpanded: false, memberCount: 0, upstreamCount: 0 }

        const filteredUsers = getFilteredHistoryUsers(history)
        const filteredTransfers = getFilteredEffectiveTransfers(history)

        return {
            isExpanded: true,
            memberCount: filteredUsers ? filteredUsers.length : 0,
            upstreamCount: filteredTransfers ? filteredTransfers.length : 0
        }
    }, [filteredRoundHistory, expandedHistoryId, getFilteredHistoryUsers, getFilteredEffectiveTransfers])

    // Smooth scroll focused keyboard target into view
    useEffect(() => {
        if (!keyboardNavTarget || roundsTab !== 'history') return
        const { cardIndex, section, rowIndex } = keyboardNavTarget
        let selector = ''
        if (section === 'header') {
            selector = `[data-keyboard-target="card-${cardIndex}-header"]`
        } else if (section === 'member') {
            selector = `[data-keyboard-target="card-${cardIndex}-member-${rowIndex}"]`
        } else if (section === 'upstream') {
            selector = `[data-keyboard-target="card-${cardIndex}-upstream-${rowIndex}"]`
        }
        if (selector) {
            requestAnimationFrame(() => {
                const el = document.querySelector(selector)
                if (el) {
                    el.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
                }
            })
        }
    }, [keyboardNavTarget, roundsTab])

    // Global keyboard navigation for Dealer History Tab
    useEffect(() => {
        if (roundsTab !== 'history') return

        const handleKeyDown = (e) => {
            // Guard: active text editing element
            const activeEl = document.activeElement
            const tag = activeEl?.tagName?.toLowerCase()
            const isTextEditing = (
                tag === 'input' ||
                tag === 'textarea' ||
                tag === 'select' ||
                activeEl?.isContentEditable
            )
            if (isTextEditing) {
                return
            }

            // Guard: modal open
            if (document.querySelector('.modal-overlay') || deleteHistoryItem) {
                return
            }

            if (e.key === 'ArrowDown') {
                if (tag === 'button' || activeEl?.closest('button')) {
                    activeEl.blur()
                }
                e.preventDefault()
                setKeyboardNavTarget(prev => {
                    return getNextKeyboardFocusTarget({
                        currentTarget: prev,
                        totalCards: filteredRoundHistory.length,
                        getCardContent: getHistoryCardContent
                    })
                })
            } else if (e.key === 'ArrowUp') {
                if (tag === 'button' || activeEl?.closest('button')) {
                    activeEl.blur()
                }
                e.preventDefault()
                setKeyboardNavTarget(prev => {
                    return getPrevKeyboardFocusTarget({
                        currentTarget: prev,
                        totalCards: filteredRoundHistory.length,
                        getCardContent: getHistoryCardContent
                    })
                })
            } else if (e.key === 'Enter') {
                if (tag === 'button' || activeEl?.closest('button')) {
                    return
                }
                if (!keyboardNavTarget) return
                const { cardIndex, section, rowIndex } = keyboardNavTarget
                const history = filteredRoundHistory[cardIndex]
                if (!history) return

                if (section === 'header') {
                    e.preventDefault()
                    toggleExpandHistory(history)
                } else if (section === 'member') {
                    e.preventDefault()
                    const filteredUsers = getFilteredHistoryUsers(history)
                    const uh = filteredUsers[rowIndex]
                    if (uh) {
                        const settlementKey = `${history.id}_${uh.user_id}`
                        if (expandedMemberSettlementId === settlementKey) {
                            const rowEl = document.querySelector(`[data-keyboard-target="card-${cardIndex}-member-${rowIndex}"]`)
                            const inlineRow = rowEl?.nextElementSibling
                            const paymentBtn = inlineRow?.querySelector('.btn-cross-offset-action') || document.querySelector('.member-settlement-inline .btn-cross-offset-action')
                            if (paymentBtn) {
                                paymentBtn.click()
                                return
                            }
                        } else {
                            setExpandedMemberSettlementId(settlementKey)
                        }
                    }
                } else if (section === 'upstream') {
                    e.preventDefault()
                    const filteredTransfers = getFilteredEffectiveTransfers(history)
                    const t = filteredTransfers[rowIndex]
                    const upstreamName = t?.dealerName
                    if (upstreamName) {
                        const settlementRowKey = `${history.id}_${upstreamName}`
                        if (expandedUpstreamSettlementId === settlementRowKey) {
                            const rowEl = document.querySelector(`[data-keyboard-target="card-${cardIndex}-upstream-${rowIndex}"]`)
                            const inlineRow = rowEl?.nextElementSibling
                            const paymentBtn = inlineRow?.querySelector('.btn-cross-offset-action') || document.querySelector('.upstream-settlement-inline .btn-cross-offset-action')
                            if (paymentBtn) {
                                paymentBtn.click()
                                return
                            }
                        }
                        setExpandedUpstreamSettlementId(settlementRowKey)
                    }
                }
            } else if (e.key === 'Escape') {
                if (expandedMemberSettlementId || expandedUpstreamSettlementId) {
                    e.preventDefault()
                    setExpandedMemberSettlementId(null)
                    setExpandedUpstreamSettlementId(null)
                }
            }
        }

        window.addEventListener('keydown', handleKeyDown)
        return () => window.removeEventListener('keydown', handleKeyDown)
    }, [roundsTab, filteredRoundHistory, getHistoryCardContent, getFilteredHistoryUsers, getFilteredEffectiveTransfers, keyboardNavTarget, historyDetails, settlementOverview, deleteHistoryItem, expandedMemberSettlementId, expandedUpstreamSettlementId])

    const [memberTypeFilter, setMemberTypeFilter] = useState('all') // 'all' | 'member' | 'dealer'
    const [memberSearchQuery, setMemberSearchQuery] = useState('')

    // Add member modal states
    const [showAddMemberModal, setShowAddMemberModal] = useState(false)
    const [addMemberForm, setAddMemberForm] = useState({ email: '', full_name: '', phone: '' })
    const [addingMember, setAddingMember] = useState(false)
    const [newMemberCredentials, setNewMemberCredentials] = useState(null) // { email, password, url }

    // Credit system states
    const [dealerCredit, setDealerCredit] = useState(null)
    const [creditLoading, setCreditLoading] = useState(false)
    const [creditSummary, setCreditSummary] = useState(null)

    // Topup Modal states
    const [showTopupModal, setShowTopupModal] = useState(false)
    const [assignedBankAccount, setAssignedBankAccount] = useState(null)
    const [topupForm, setTopupForm] = useState({ amount: '', slip_file: null })
    const [topupLoading, setTopupLoading] = useState(false)
    const [slipPreview, setSlipPreview] = useState(null)
    const [topupHistory, setTopupHistory] = useState([])
    const [slipVerifying, setSlipVerifying] = useState(false)
    const [verificationStatus, setVerificationStatus] = useState(null) // 'verifying' | 'manual_required' | 'already_used' | 'success'
    const [verificationError, setVerificationError] = useState(null)
    const [topupSuccessData, setTopupSuccessData] = useState(null)

    // Read tab from URL params
    useEffect(() => {
        const tabParam = searchParams.get('tab')
        if (tabParam === 'profile') {
            setActiveTab('profile')
        } else if (tabParam === 'upstreamDealers') {
            setActiveTab('upstreamDealers')
        }
    }, [searchParams])

    // Helper to check if a round is still open (between open_time and close_time)
    const isRoundOpen = (round) => {
        if (round?.audit_locked_at) return false
        // If status is announced or closed, or result is announced, it's definitely closed
        if (round.status === 'announced' || round.status === 'closed' || round.is_result_announced === true) return false
        // Check time-based open status
        const now = new Date()
        const openTime = new Date(round.open_time)
        const closeTime = new Date(round.close_time)
        return now >= openTime && now <= closeTime
    }

    const [testRoundConfig, setTestRoundConfig] = useState(DEFAULT_TEST_ROUND_CONFIG)
    const [testRoundsUsedCount, setTestRoundsUsedCount] = useState(0)

    // Form state for creating round
    const [roundForm, setRoundForm] = useState({
        lottery_type: 'thai',
        lottery_name: '',
        is_test_round: false,
        open_date: new Date().toISOString().split('T')[0],
        open_time: '06:00',
        close_date: new Date().toISOString().split('T')[0],
        close_time: '14:05',
        delete_before_minutes: 30,
        delete_after_submit_minutes: 120,
        currency_symbol: '฿',
        currency_name: 'บาท',
        notify_close_to_groups: false,
        type_limits: getDefaultLimitsForType('thai'),
        set_prices: getDefaultSetPricesForType('thai'),
        type_close_times: {},
        type_close_time_behaviors: {}
    })

    // Open create round modal and populate with template or defaults
    const handleOpenCreateModal = async () => {
        let currentAllowed = allowedLotteryTypes
        if (user?.id) {
            try {
                const [{ data: profData }, trConfig] = await Promise.all([
                    supabase
                        .from('profiles')
                        .select('allowed_lottery_types, test_rounds_created_count')
                        .eq('id', user.id)
                        .single(),
                    fetchTestRoundConfig()
                ])
                setTestRoundConfig(trConfig)
                if (profData) {
                    setTestRoundsUsedCount(Number(profData.test_rounds_created_count) || 0)
                }
                if (profData?.allowed_lottery_types && Array.isArray(profData.allowed_lottery_types)) {
                    currentAllowed = profData.allowed_lottery_types
                    setAllowedLotteryTypes(profData.allowed_lottery_types)
                }
            } catch (err) {
                console.warn('Error fetching allowed_lottery_types:', err)
            }
        }

        const allowedList = (currentAllowed && currentAllowed.length > 0)
            ? currentAllowed
            : (profile?.allowed_lottery_types && profile.allowed_lottery_types.length > 0 ? profile.allowed_lottery_types : Object.keys(LOTTERY_TYPES))

        const defaultType = allowedList.includes('thai') ? 'thai' : (allowedList[0] || 'thai')
        let open_time = '06:00'
        let close_time = defaultType === 'thai' ? '14:05' : (defaultType === 'lao' ? '20:15' : '20:00')
        let delete_after_submit_minutes = 120
        let delete_before_minutes = 30
        let notify_close_to_groups = defaultType === 'lao'
        let currency_symbol = '฿'
        let currency_name = 'บาท'
        let type_limits = getDefaultLimitsForType(defaultType)
        let set_prices = getDefaultSetPricesForType(defaultType)
        let type_close_times = {}
        let type_close_time_behaviors = {}

        const template = templates[defaultType]
        if (template) {
            open_time = template.open_time || open_time
            close_time = template.close_time || close_time
            delete_before_minutes = template.delete_before_minutes !== undefined ? template.delete_before_minutes : delete_before_minutes
            delete_after_submit_minutes = template.delete_after_submit_minutes !== undefined ? template.delete_after_submit_minutes : delete_after_submit_minutes
            currency_symbol = template.currency_symbol || currency_symbol
            currency_name = template.currency_name || currency_name
            notify_close_to_groups = template.notify_close_to_groups !== undefined ? template.notify_close_to_groups : notify_close_to_groups
            if (template.type_limits) {
                type_limits = { ...type_limits, ...template.type_limits }
            }
            if (template.set_prices) {
                set_prices = { ...set_prices, ...template.set_prices }
            }
            if (template.type_close_times) {
                type_close_times = { ...template.type_close_times }
            }
            if (template.type_close_time_behaviors) {
                type_close_time_behaviors = { ...template.type_close_time_behaviors }
            }
        }

        setRoundForm({
            lottery_type: defaultType,
            lottery_name: '',
            is_test_round: false,
            open_date: new Date().toISOString().split('T')[0],
            open_time,
            close_date: new Date().toISOString().split('T')[0],
            close_time,
            delete_before_minutes,
            delete_after_submit_minutes,
            currency_symbol,
            currency_name,
            notify_close_to_groups,
            type_limits,
            set_prices,
            type_close_times,
            type_close_time_behaviors
        })
        setShowCreateModal(true)
    }

    // Save current form settings as template/default in DB
    const handleSaveTemplate = async () => {
        if (!user?.id) return
        try {
            setSavingTemplate(true)
            const { error } = await supabase
                .from('dealer_lottery_templates')
                .upsert({
                    dealer_id: user.id,
                    lottery_type: roundForm.lottery_type,
                    open_time: roundForm.open_time,
                    close_time: roundForm.close_time,
                    delete_before_minutes: roundForm.delete_before_minutes,
                    delete_after_submit_minutes: roundForm.delete_after_submit_minutes,
                    currency_symbol: roundForm.currency_symbol,
                    currency_name: roundForm.currency_name,
                    notify_close_to_groups: roundForm.notify_close_to_groups,
                    type_limits: roundForm.type_limits,
                    set_prices: roundForm.set_prices,
                    type_close_times: roundForm.type_close_times,
                    type_close_time_behaviors: roundForm.type_close_time_behaviors
                }, { onConflict: 'dealer_id,lottery_type' })

            if (error) throw error
            setTemplates(prev => ({
                ...prev,
                [roundForm.lottery_type]: {
                    dealer_id: user.id,
                    lottery_type: roundForm.lottery_type,
                    open_time: roundForm.open_time,
                    close_time: roundForm.close_time,
                    delete_before_minutes: roundForm.delete_before_minutes,
                    delete_after_submit_minutes: roundForm.delete_after_submit_minutes,
                    currency_symbol: roundForm.currency_symbol,
                    currency_name: roundForm.currency_name,
                    notify_close_to_groups: roundForm.notify_close_to_groups,
                    type_limits: roundForm.type_limits,
                    set_prices: roundForm.set_prices,
                    type_close_times: roundForm.type_close_times,
                    type_close_time_behaviors: roundForm.type_close_time_behaviors
                }
            }))
            toast.success(`บันทึกการตั้งค่าเริ่มต้นสำหรับ${LOTTERY_TYPES[roundForm.lottery_type]}เรียบร้อย!`)
        } catch (error) {
            console.error('Error saving template:', error)
            toast.error('เกิดข้อผิดพลาดในการบันทึกแม่แบบ: ' + error.message)
        } finally {
            setSavingTemplate(false)
        }
    }

    // Reset current form to system defaults (factory reset)
    const handleResetToSystemDefaults = () => {
        const type = roundForm.lottery_type
        let open_time = '06:00'
        let close_time = '20:15'
        let delete_after_submit_minutes = 120
        let delete_before_minutes = 30
        let notify_close_to_groups = true

        if (type === 'thai') {
            open_time = '06:00'
            close_time = '14:05'
            delete_after_submit_minutes = 120
            delete_before_minutes = 30
            notify_close_to_groups = false
        } else if (type === 'lao') {
            open_time = '06:00'
            close_time = '20:15'
            delete_after_submit_minutes = 120
            delete_before_minutes = 30
            notify_close_to_groups = true
        } else {
            open_time = '08:00'
            close_time = '20:00'
            delete_after_submit_minutes = 0
            delete_before_minutes = 1
            notify_close_to_groups = false
        }

        setRoundForm(prev => ({
            ...prev,
            open_time,
            close_time,
            delete_after_submit_minutes,
            delete_before_minutes,
            notify_close_to_groups,
            currency_symbol: '฿',
            currency_name: 'บาท',
            type_limits: getDefaultLimitsForType(type),
            set_prices: getDefaultSetPricesForType(type),
            type_close_times: {},
            type_close_time_behaviors: {}
        }))
        toast.info('คืนค่าเริ่มต้นโรงงานของระบบเรียบร้อย (ชั่วคราว - กดบันทึกหากต้องการให้บันทึกถาวร)')
    }

    // Update limits when lottery type changes
    const handleLotteryTypeChange = (newType) => {
        setRoundForm(prev => {
            let open_time = '06:00'
            let close_time = '20:15'
            let delete_after_submit_minutes = 120
            let delete_before_minutes = 30
            let notify_close_to_groups = true
            let currency_symbol = '฿'
            let currency_name = 'บาท'
            let type_limits = getDefaultLimitsForType(newType)
            let set_prices = getDefaultSetPricesForType(newType)
            let type_close_times = {}
            let type_close_time_behaviors = {}

            // Check if we have a template for this lottery type
            const template = templates[newType]
            if (template) {
                open_time = template.open_time || open_time
                close_time = template.close_time || close_time
                delete_before_minutes = template.delete_before_minutes
                delete_after_submit_minutes = template.delete_after_submit_minutes
                currency_symbol = template.currency_symbol || currency_symbol
                currency_name = template.currency_name || currency_name
                notify_close_to_groups = template.notify_close_to_groups

                if (template.type_limits) {
                    type_limits = { ...type_limits, ...template.type_limits }
                }
                if (template.set_prices) {
                    set_prices = { ...set_prices, ...template.set_prices }
                }
                if (template.type_close_times) {
                    type_close_times = { ...template.type_close_times }
                }
                if (template.type_close_time_behaviors) {
                    type_close_time_behaviors = { ...template.type_close_time_behaviors }
                }
            } else {
                if (newType === 'thai') {
                    open_time = '06:00'
                    close_time = '14:05'
                    delete_after_submit_minutes = 120
                    delete_before_minutes = 30
                    notify_close_to_groups = false
                } else if (newType === 'lao') {
                    open_time = '06:00'
                    close_time = '20:15'
                    delete_after_submit_minutes = 120
                    delete_before_minutes = 30
                    notify_close_to_groups = true
                } else {
                    open_time = '08:00'
                    close_time = '20:00'
                    delete_after_submit_minutes = 0
                    delete_before_minutes = 1
                    notify_close_to_groups = false
                }
            }

            return {
                ...prev,
                lottery_type: newType,
                open_time,
                close_time,
                delete_after_submit_minutes,
                delete_before_minutes,
                notify_close_to_groups,
                currency_symbol,
                currency_name,
                type_limits,
                set_prices,
                type_close_times,
                type_close_time_behaviors
            }
        })
    }

    const lastColPointerRef = useRef({ target: null, time: 0 })
    const lastColBlurRef = useRef({ el: null, time: 0 })
    const lastDesktopTabRef = useRef(0)
    const isRedirectingColFocusRef = useRef(false)

    const selectInputText = (el) => {
        if (!el || el.tagName !== 'INPUT') return
        if (el.type === 'date' || el.type === 'time' || el.type === 'checkbox' || el.type === 'radio') return
        try {
            el.select()
        } catch {
            // ignore
        }
        requestAnimationFrame(() => {
            if (document.activeElement === el) {
                try {
                    el.select()
                } catch {
                    // ignore
                }
            }
        })
    }

    const handleColPointerDown = (e) => {
        lastColPointerRef.current = { target: e.currentTarget, time: Date.now() }
    }

    const handleColBlur = (e) => {
        if (e.currentTarget?.dataset?.enterCol) {
            lastColBlurRef.current = { el: e.currentTarget, time: Date.now() }
        }
    }

    // Auto-select input content on focus + keep mobile keyboard "Next" inside the same column
    const handleInputFocus = (e) => {
        const el = e.target
        const currentCol = el.dataset?.enterCol

        if (currentCol && !isRedirectingColFocusRef.current) {
            const now = Date.now()
            const wasTappedOrClicked =
                lastColPointerRef.current.target === el &&
                now - lastColPointerRef.current.time < 600
            const wasDesktopTab = now - lastDesktopTabRef.current < 150

            if (!wasTappedOrClicked && !wasDesktopTab) {
                const prevEl =
                    e.relatedTarget?.dataset?.enterCol
                        ? e.relatedTarget
                        : (now - lastColBlurRef.current.time < 200 ? lastColBlurRef.current.el : null)

                const prevCol = prevEl?.dataset?.enterCol
                if (prevEl && prevCol && prevCol !== currentCol) {
                    const form = el.closest('.modal-body')
                    if (form) {
                        const colInputs = Array.from(form.querySelectorAll(`[data-enter-col="${prevCol}"]:not([disabled])`))
                        const prevIndex = colInputs.indexOf(prevEl)
                        if (prevIndex !== -1) {
                            isRedirectingColFocusRef.current = true
                            try {
                                if (prevIndex + 1 < colInputs.length) {
                                    const nextInput = colInputs[prevIndex + 1]
                                    nextInput.focus()
                                    nextInput.scrollIntoView({ block: 'nearest' })
                                    selectInputText(nextInput)
                                } else {
                                    el.blur()
                                }
                            } finally {
                                isRedirectingColFocusRef.current = false
                            }
                            return
                        }
                    }
                }
            }
        }

        selectInputText(el)
    }

    // Move to next input on Enter key (stays in the same column when data-enter-col is set)
    const handleInputKeyDown = (e) => {
        if (e.key === 'Tab') {
            const isDesktopFinePointer = typeof window !== 'undefined' && window.matchMedia?.('(pointer: fine)')?.matches
            if (isDesktopFinePointer) {
                lastDesktopTabRef.current = Date.now()
                return
            }
        }

        const isEnterLike = e.key === 'Enter' || e.keyCode === 13 || e.which === 13
        const isMobileNextTab = e.key === 'Tab' && !e.shiftKey && e.target.dataset?.enterCol

        if (isEnterLike || isMobileNextTab) {
            e.preventDefault()
            const form = e.target.closest('.modal-body')
            if (!form) return

            const col = e.target.dataset?.enterCol
            const selector = col
                ? `[data-enter-col="${col}"]:not([disabled])`
                : 'input:not([disabled]), select:not([disabled])'

            const inputs = Array.from(form.querySelectorAll(selector))
            const currentIndex = inputs.indexOf(e.target)
            const nextIndex = currentIndex + (e.shiftKey ? -1 : 1)

            if (currentIndex !== -1 && nextIndex >= 0 && nextIndex < inputs.length) {
                const nextInput = inputs[nextIndex]
                isRedirectingColFocusRef.current = true
                try {
                    nextInput.focus()
                    nextInput.scrollIntoView({ block: 'nearest' })
                    selectInputText(nextInput)
                } finally {
                    isRedirectingColFocusRef.current = false
                }
            }
        }
    }

    // Fetch data on mount only (not on every profile change)
    useEffect(() => {
        // Wait for profile to be loaded before deciding
        if (!profile?.id) return

        if (user?.id && (isDealer || isSuperAdmin)) {
            fetchTemplates()
            fetchData()
        } else {
            // User is logged in but not a dealer - stop loading
            setLoading(false)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user?.id, profile?.id, isDealer, isSuperAdmin])

    // Silent background refresh for lottery_rounds only (no full-page loading spinner)
    async function refreshRoundsOnly() {
        if (!user?.id) return
        try {
            const [{ data: roundsData, error: roundsError }, { data: allRoundsData }] = await Promise.all([
                supabase
                    .from('lottery_rounds')
                    .select(`
                        *,
                        type_limits (*),
                        submissions!inner (id)
                    `)
                    .eq('dealer_id', user.id)
                    .is('dealer_deleted_at', null)
                    .eq('submissions.is_deleted', false)
                    .order('round_date', { ascending: false })
                    .limit(20),
                supabase
                    .from('lottery_rounds')
                    .select(`
                        *,
                        type_limits (*)
                    `)
                    .eq('dealer_id', user.id)
                    .is('dealer_deleted_at', null)
                    .order('round_date', { ascending: false })
                    .limit(20)
            ])

            if (roundsError || !allRoundsData) return

            const mergedRounds = allRoundsData.map(round => {
                const roundWithSubs = roundsData?.find(r => r.id === round.id)
                return {
                    ...round,
                    submissions: roundWithSubs?.submissions || []
                }
            })

            setRounds(mergedRounds)
            setSelectedRound(prev => {
                if (!prev) return mergedRounds[0] || null
                const updated = mergedRounds.find(r => r.id === prev.id)
                return updated || prev
            })
        } catch (err) {
            console.error('Error refreshing rounds in background:', err)
        }
    }

    // Realtime subscription for lottery_rounds (so cron-job auto-created rounds appear immediately without refresh)
    useEffect(() => {
        if (!user?.id || !(isDealer || isSuperAdmin)) return

        let debounceTimer = null
        let lastRefreshAt = 0

        const scheduleRefresh = (immediate = false) => {
            if (debounceTimer) clearTimeout(debounceTimer)
            const delay = immediate ? 0 : 300
            debounceTimer = setTimeout(() => {
                lastRefreshAt = Date.now()
                refreshRoundsOnly()
            }, delay)
        }

        const channel = supabase
            .channel(`dealer-lottery-rounds-${user.id}`)
            .on(
                'postgres_changes',
                {
                    event: '*',
                    schema: 'public',
                    table: 'lottery_rounds',
                    filter: `dealer_id=eq.${user.id}`
                },
                (payload) => {
                    scheduleRefresh(false)
                    if (payload?.eventType === 'INSERT' && payload?.new?.lottery_name) {
                        toast?.info?.(`เปิดงวดใหม่อัตโนมัติ: ${payload.new.lottery_name}`)
                    }
                }
            )
            .subscribe()

        // Also silently sync when returning to the tab/window after background sleep (throttled to 15s)
        const handleResume = () => {
            if (document.visibilityState === 'visible' && Date.now() - lastRefreshAt > 15000) {
                scheduleRefresh(true)
            }
        }
        document.addEventListener('visibilitychange', handleResume)
        window.addEventListener('focus', handleResume)

        return () => {
            if (debounceTimer) clearTimeout(debounceTimer)
            document.removeEventListener('visibilitychange', handleResume)
            window.removeEventListener('focus', handleResume)
            supabase.removeChannel(channel)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user?.id, isDealer, isSuperAdmin])

    async function fetchTemplates() {
        if (!user?.id) return
        try {
            setLoadingTemplates(true)
            const [templatesRes, profileRes] = await Promise.all([
                supabase.from('dealer_lottery_templates').select('*').eq('dealer_id', user.id),
                supabase.from('profiles').select('allowed_lottery_types').eq('id', user.id).single()
            ])

            if (profileRes.data?.allowed_lottery_types && Array.isArray(profileRes.data.allowed_lottery_types)) {
                setAllowedLotteryTypes(profileRes.data.allowed_lottery_types)
            }

            if (templatesRes.error) throw templatesRes.error

            const templateMap = {}
            if (templatesRes.data) {
                templatesRes.data.forEach(t => {
                    templateMap[t.lottery_type] = t
                })
            }
            setTemplates(templateMap)
        } catch (e) {
            console.error('Error fetching templates:', e)
        } finally {
            setLoadingTemplates(false)
        }
    }

    async function fetchData() {
        setLoading(true)

        // Set a timeout to prevent infinite loading
        const timeoutId = setTimeout(() => {
            console.warn('Fetch data timeout - forcing loading to false')
            setLoading(false)
        }, 15000)

        try {
            // Fetch rounds
            const { data: roundsData, error: roundsError } = await supabase
                .from('lottery_rounds')
                .select(`
                    *,
                    type_limits (*),
                    submissions!inner (id)
                `)
                .eq('dealer_id', user.id)
                .is('dealer_deleted_at', null)
                .eq('submissions.is_deleted', false)
                .order('round_date', { ascending: false })
                .limit(20)

            // For rounds without any submissions, fetch separately
            const { data: allRoundsData } = await supabase
                .from('lottery_rounds')
                .select(`
                    *,
                    type_limits (*)
                `)
                .eq('dealer_id', user.id)
                .is('dealer_deleted_at', null)
                .order('round_date', { ascending: false })
                .limit(20)


            // Merge the submission counts - this ensures rounds with 0 submissions are included
            const mergedRounds = (allRoundsData || []).map(round => {
                const roundWithSubs = roundsData?.find(r => r.id === round.id)
                return {
                    ...round,
                    submissions: roundWithSubs?.submissions || []
                }
            })

            if (!roundsError) {
                setRounds(mergedRounds)
                if (!selectedRound && mergedRounds.length > 0) {
                    setSelectedRound(mergedRounds[0])
                }
            }

            // Fetch members from memberships table
            const { data: membershipsData, error: membershipsError } = await supabase
                .from('user_dealer_memberships')
                .select(`
                    *,
                    profiles:user_id (
                        id,
                        email,
                        full_name,
                        phone,
                        created_at,
                        role,
                        password_changed,
                        line_user_id,
                        bank_name,
                        bank_account,
                        bank_account_name,
                        member_code
                    )
                `)
                .eq('dealer_id', user.id)
                .neq('user_id', user.id) // Exclude self-membership
                .order('created_at', { ascending: false })

            if (membershipsError) {
                console.error('Error fetching memberships:', membershipsError)
            }

            // Batch fetch member bank accounts for payout display
            const memberUserIds = (membershipsData || []).map(m => m.user_id).filter(Boolean)
            let userBanksMap = {}
            if (memberUserIds.length > 0) {
                try {
                    const { data: memberBanks } = await supabase
                        .from('user_bank_accounts')
                        .select('*')
                        .in('user_id', memberUserIds)
                        .order('is_default', { ascending: false })
                        .order('created_at', { ascending: true })
                    if (memberBanks) {
                        memberBanks.forEach(b => {
                            if (!userBanksMap[b.user_id]) userBanksMap[b.user_id] = []
                            userBanksMap[b.user_id].push(b)
                        })
                    }
                } catch (bankErr) {
                    console.error('Error fetching member bank accounts:', bankErr)
                }
            }

            // Transform and categorize memberships
            const allMemberships = (membershipsData || []).map(m => {
                const userBanks = userBanksMap[m.user_id] || []
                let memberBank = null

                if (m.member_bank_account_id) {
                    const assignedBank = userBanks.find(b => b.id === m.member_bank_account_id)
                    if (assignedBank) {
                        memberBank = { ...assignedBank, is_assigned: true }
                    }
                }

                if (!memberBank && userBanks.length > 0) {
                    const defaultBank = userBanks.find(b => b.is_default) || userBanks[0]
                    if (defaultBank) {
                        memberBank = { ...defaultBank, is_assigned: false, is_default: defaultBank.is_default }
                    }
                }

                if (!memberBank && m.profiles?.bank_name) {
                    memberBank = {
                        bank_name: m.profiles.bank_name,
                        bank_account: m.profiles.bank_account,
                        account_name: m.profiles.bank_account_name,
                        is_assigned: false,
                        is_default: false
                    }
                }

                return {
                    ...m.profiles,
                    membership_id: m.id,
                    membership_status: m.status,
                    membership_created_at: m.created_at,
                    approved_at: m.approved_at,
                    blocked_at: m.blocked_at,
                    assigned_bank_account_id: m.assigned_bank_account_id,
                    assigned_bank_accounts_by_type: m.assigned_bank_accounts_by_type || {},
                    member_bank_account_id: m.member_bank_account_id,
                    member_bank_accounts_by_type: m.member_bank_accounts_by_type || {},
                    member_bank_accounts: userBanks,
                    member_bank: memberBank,
                    is_dealer: m.profiles?.role === 'dealer', // Mark if member is also a dealer
                    password_changed: m.profiles?.password_changed || false, // Track if user has changed password
                    line_user_id: m.profiles?.line_user_id || ''
                }
            })

            // Separate regular members from dealer members (เจ้ามือตีเข้า)
            const regularMembers = allMemberships.filter(m => !m.is_dealer)
            const dealerMembers = allMemberships.filter(m => m.is_dealer)

            setMembers(regularMembers.filter(m => m.membership_status === 'active'))
            setPendingMembers(regularMembers.filter(m => m.membership_status === 'pending'))
            setBlockedMembers(regularMembers.filter(m => m.membership_status === 'blocked'))

            // Fetch member key-in assistants for this dealer
            try {
                const { data: asstData, error: asstErr } = await fetchAllRows((from, to) =>
                    supabase
                        .from('member_line_assistants')
                        .select('*')
                        .eq('dealer_id', user.id)
                        .eq('is_active', true)
                        .order('created_at', { ascending: true })
                        .range(from, to)
                )
                if (!asstErr && asstData) {
                    setMemberAssistants(asstData)
                }
            } catch (asstCatchErr) {
                console.warn('Could not fetch member_line_assistants:', asstCatchErr)
            }

            // Add dealer members to downstreamDealers (will be merged with connections later)
            const dealerMembersTransformed = dealerMembers.map(m => ({
                id: m.id,
                email: m.email,
                full_name: m.full_name,
                phone: m.phone,
                member_code: m.member_code,
                created_at: m.created_at,
                membership_id: m.membership_id,
                membership_status: m.membership_status,
                membership_created_at: m.membership_created_at,
                is_dealer: true,
                is_from_membership: true, // Mark as from membership table
                connection_id: m.membership_id
            }))

            // Fetch subscription (if table exists)
            try {
                const { data: subData, error: subError } = await supabase
                    .from('dealer_subscriptions')
                    .select(`
                        *,
                        subscription_packages (*)
                    `)
                    .eq('dealer_id', user.id)
                    .order('created_at', { ascending: false })
                    .limit(1)
                    .maybeSingle()

                if (!subError) {
                    setSubscription(subData)
                }
            } catch (subError) {
                // Table might not exist yet
                console.log('Subscription table not available')
                setSubscription(null)
            }

            // Fetch dealer bank accounts for member assignment
            const { data: bankAccountsData } = await supabase
                .from('dealer_bank_accounts')
                .select('*')
                .eq('dealer_id', user.id)
                .order('is_default', { ascending: false })

            setDealerBankAccounts(bankAccountsData || [])

            // Fetch downstream dealers (dealers who send bets TO us via dealer_upstream_connections)
            try {
                const { data: downstreamData, error: downstreamError } = await supabase
                    .from('dealer_upstream_connections')
                    .select(`
                        *,
                        dealer_profile:dealer_id (
                            id, full_name, email, phone, created_at, member_code
                        )
                    `)
                    .eq('upstream_dealer_id', user.id)
                    .order('created_at', { ascending: false })

                let allDownstreamDealers = []

                if (!downstreamError && downstreamData) {
                    console.log('Raw downstream data:', downstreamData)
                    // Transform to match member structure
                    const transformedDownstream = downstreamData.map(d => {
                        console.log('Connection:', d.id, 'Status:', d.status, 'Dealer:', d.dealer_profile?.full_name)
                        return {
                            id: d.dealer_profile?.id,
                            email: d.dealer_profile?.email,
                            full_name: d.dealer_profile?.full_name || d.upstream_name,
                            phone: d.dealer_profile?.phone,
                            member_code: d.dealer_profile?.member_code,
                            created_at: d.dealer_profile?.created_at,
                            membership_id: d.id,
                            membership_status: d.status || (d.is_blocked ? 'blocked' : 'active'),
                            membership_created_at: d.created_at,
                            is_dealer: true,
                            is_linked: d.is_linked,
                            lottery_settings: d.lottery_settings,
                            connection_id: d.id
                        }
                    })
                    allDownstreamDealers = [...transformedDownstream]
                }

                // Merge with dealer members from memberships (users who became dealers)
                // Avoid duplicates by checking if already exists in connections
                const existingIds = allDownstreamDealers.map(d => d.id).filter(Boolean)
                const newDealerMembers = dealerMembersTransformed.filter(d => !existingIds.includes(d.id))
                allDownstreamDealers = [...allDownstreamDealers, ...newDealerMembers]

                setDownstreamDealers(allDownstreamDealers)
            } catch (downstreamErr) {
                console.log('Downstream dealers fetch error:', downstreamErr)
                // Still set dealer members even if connections fetch fails
                setDownstreamDealers(dealerMembersTransformed)
            }

        } catch (error) {
            console.error('Error:', error)
        } finally {
            clearTimeout(timeoutId)
            setLoading(false)
        }

        // Fetch dealer credit and bank account
        fetchDealerCredit()
        fetchAssignedBankAccount()
        fetchTopupHistory()
        fetchUpstreamDealers()
    }

    // Fetch upstream dealers (เจ้ามือตีออก)
    async function fetchUpstreamDealers() {
        if (!user?.id) return
        setLoadingUpstream(true)

        const timeoutId = setTimeout(() => {
            console.warn('Fetch upstream dealers timeout')
            setLoadingUpstream(false)
        }, 10000)

        try {
            // Fetch manual upstream connections
            const { data: manualData, error: manualError } = await supabase
                .from('dealer_upstream_connections')
                .select(`
                    *,
                    upstream_profile:upstream_dealer_id (
                        id, full_name, email, phone
                    )
                `)
                .eq('dealer_id', user.id)
                .order('created_at', { ascending: false })

            // Fetch dealers that user was a member of (excluding self)
            const { data: membershipData, error: membershipError } = await supabase
                .from('user_dealer_memberships')
                .select(`
                    dealer_id,
                    status,
                    created_at,
                    profiles:dealer_id (
                        id, full_name, email, phone, role
                    )
                `)
                .eq('user_id', user.id)
                .eq('status', 'active')
                .neq('dealer_id', user.id)

            clearTimeout(timeoutId)

            let allDealers = []

            if (!manualError && manualData) {
                allDealers = [...manualData]
            }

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
                        is_from_membership: true,
                        created_at: m.created_at
                    }))

                const existingIds = allDealers.map(d => d.upstream_dealer_id).filter(Boolean)
                const newDealers = membershipDealers.filter(d => !existingIds.includes(d.upstream_dealer_id))
                allDealers = [...allDealers, ...newDealers]
            }

            // Merge commission/payout settings from user_settings for linked in-system upstream dealers
            // (upstream dealers set our rates in user_settings where user_id = us, dealer_id = upstream_dealer_id)
            const { data: linkedSettingsData } = await supabase
                .from('user_settings')
                .select('dealer_id, lottery_settings')
                .eq('user_id', user.id)
            const linkedSettingsByDealer = {}
            if (linkedSettingsData && linkedSettingsData.length > 0) {
                linkedSettingsData.forEach(s => {
                    if (s.dealer_id && s.lottery_settings && Object.keys(s.lottery_settings).length > 0) {
                        linkedSettingsByDealer[s.dealer_id] = s.lottery_settings
                    }
                })
                allDealers = allDealers.map(d => {
                    if (d.upstream_dealer_id && linkedSettingsByDealer[d.upstream_dealer_id]) {
                        return { ...d, lottery_settings: linkedSettingsByDealer[d.upstream_dealer_id] }
                    }
                    return d
                })
            }
            setLinkedUpstreamSettingsByDealerId(linkedSettingsByDealer)

            setUpstreamDealers(allDealers)
        } catch (error) {
            clearTimeout(timeoutId)
            console.error('Error fetching upstream dealers:', error)
            setUpstreamDealers([])
        } finally {
            setLoadingUpstream(false)
        }
    }

    // Fetch round history for dealer (both archived round_history and active closed/announced rounds)
    async function fetchRoundHistory(isBackground = false) {
        if (!user?.id) return
        const showSpinner = !isBackground && roundHistory.length === 0
        if (showSpinner) setHistoryLoading(true)
        try {
            // 1. Fetch all round history and settlement overview data in parallel with parallel pagination
            const needFallbackUpstreamSettings = Object.keys(upstreamSettingsMap).length === 0
            const [
                { data: dbHistoryList, error: rhErr },
                { data: activeClosedRounds, error: acErr },
                { data: dealerUserSettings, error: usErr },
                { data: allUserHistories, error: uhErr },
                { data: allMemberPayments, error: mpErr },
                { data: allUpstreamPayments, error: upErr },
                directUpstreamRes,
                linkedUpstreamUserSettingsRes
            ] = await Promise.all([
                fetchAllRows((from, to) =>
                    supabase
                        .from('round_history')
                        .select('*', { count: 'exact' })
                        .eq('dealer_id', user.id)
                        .order('created_at', { ascending: false })
                        .order('id', { ascending: false })
                        .range(from, to)
                ),
                supabase
                    .from('lottery_rounds')
                    .select('*')
                    .eq('dealer_id', user.id)
                    .is('dealer_deleted_at', null)
                    .or('status.eq.announced,is_result_announced.eq.true')
                    .order('close_time', { ascending: false }),
                supabase
                    .from('user_settings')
                    .select('*')
                    .eq('dealer_id', user.id),
                fetchAllRows((from, to) =>
                    supabase
                        .from('user_round_history')
                        .select('id, round_id, user_id, total_amount, total_commission, total_winnings, lottery_type, round_date, total_entries, open_time, close_time, lottery_name, winning_numbers', { count: 'exact' })
                        .eq('dealer_id', user.id)
                        .order('created_at', { ascending: false })
                        .order('id', { ascending: false })
                        .range(from, to)
                ),
                fetchAllRows((from, to) =>
                    supabase
                        .from('member_round_payments')
                        .select('id, round_id, user_id, amount, direction, payment_type, paid_at, notes, lottery_type, round_date', { count: 'exact' })
                        .eq('dealer_id', user.id)
                        .order('created_at', { ascending: false })
                        .order('id', { ascending: false })
                        .range(from, to)
                ),
                fetchAllRows((from, to) =>
                    supabase
                        .from('upstream_round_payments')
                        .select('id, round_id, upstream_dealer_name, amount, direction, payment_type, paid_at, notes, lottery_type, round_date', { count: 'exact' })
                        .eq('dealer_id', user.id)
                        .order('created_at', { ascending: false })
                        .order('id', { ascending: false })
                        .range(from, to)
                ),
                needFallbackUpstreamSettings
                    ? supabase
                        .from('dealer_upstream_connections')
                        .select('*, upstream_profile:upstream_dealer_id(id, full_name)')
                        .eq('dealer_id', user.id)
                    : Promise.resolve({ data: null }),
                supabase
                    .from('user_settings')
                    .select('dealer_id, lottery_settings')
                    .eq('user_id', user.id)
            ])

            if (rhErr) console.error('Error fetching round_history:', rhErr)
            if (acErr) console.error('Error fetching active lottery_rounds:', acErr)
            if (usErr) console.error('Error fetching user_settings:', usErr)
            if (uhErr) console.error('Error fetching user_round_history overview:', uhErr)
            if (mpErr) console.error('Error fetching member_round_payments overview:', mpErr)
            if (upErr) console.error('Error fetching upstream_round_payments overview:', upErr)

            const archivedRounds = dbHistoryList || []
            const existingRoundIds = new Set()
            archivedRounds.forEach(h => {
                if (h.round_id) existingRoundIds.add(h.round_id)
                if (h.id) existingRoundIds.add(h.id)
            })
            const existingUrhRoundIds = new Set((allUserHistories || []).map(uh => uh.round_id).filter(Boolean))

            const userSettingsMap = {}
            if (dealerUserSettings) {
                dealerUserSettings.forEach(s => { userSettingsMap[s.user_id] = s })
            }

            let activeUpstreamSettings = { ...upstreamSettingsMap }
            const linkedByDealerId = {}
            ;(linkedUpstreamUserSettingsRes?.data || []).forEach(s => {
                if (s.dealer_id && s.lottery_settings) {
                    linkedByDealerId[s.dealer_id] = s.lottery_settings
                    activeUpstreamSettings[s.dealer_id] = s.lottery_settings
                }
            })
            if (needFallbackUpstreamSettings && directUpstreamRes?.data?.length > 0) {
                directUpstreamRes.data.forEach(d => {
                    const resolvedSettings = (d.is_linked && d.upstream_dealer_id && linkedByDealerId[d.upstream_dealer_id])
                        || d.lottery_settings
                    if (resolvedSettings) {
                        if (d.upstream_name) {
                            activeUpstreamSettings[d.upstream_name.trim()] = resolvedSettings
                            activeUpstreamSettings[d.upstream_name] = resolvedSettings
                        }
                        if (d.upstream_profile?.full_name) {
                            activeUpstreamSettings[d.upstream_profile.full_name.trim()] = resolvedSettings
                            activeUpstreamSettings[d.upstream_profile.full_name] = resolvedSettings
                        }
                        if (d.upstream_dealer_id) activeUpstreamSettings[d.upstream_dealer_id] = resolvedSettings
                        if (d.id) activeUpstreamSettings[d.id] = resolvedSettings
                    }
                })
            }

            const activeHistoryItems = []
            const activeRoundUserHistories = []
            const activeRoundTransfers = []

            const pendingActiveRounds = (activeClosedRounds || []).filter(round => {
                // Critical domain rule: unannounced rounds cannot be displayed in history tab
                if (!round.is_result_announced && round.status !== 'announced') return false
                if (existingRoundIds.has(round.id) || existingUrhRoundIds.has(round.id)) return false
                return true
            })

            if (pendingActiveRounds.length > 0) {
                const activeRoundResults = await Promise.all(
                    pendingActiveRounds.map(async (round) => {
                        const [{ data: submissions }, { data: transfers }] = await Promise.all([
                            fetchAllRows(
                                (from, to) => supabase
                                    .from('submissions')
                                    .select('amount, commission_amount, prize_amount, is_winner, bet_type, numbers, is_deleted, user_id', { count: 'exact' })
                                    .eq('round_id', round.id)
                                    .eq('is_deleted', false)
                                    .order('created_at', { ascending: false })
                                    .range(from, to)
                            ),
                            supabase
                                .from('bet_transfers')
                                .select('*, upstream_dealer:upstream_dealer_id(full_name)')
                                .eq('round_id', round.id)
                        ])
                        return { round, submissions, transfers }
                    })
                )

                for (const { round, submissions, transfers } of activeRoundResults) {

                    if (transfers && transfers.length > 0) {
                        activeRoundTransfers.push(...transfers.map(t => {
                            const lType = t.lottery_type || round.lottery_type || 'thai'
                            const comm = calculateTransferCommission(t, 120, activeUpstreamSettings, lType)
                            const win = Number(t.winnings || 0) || calculateTransferWinning(t, round.winning_numbers, lType, 120, round.set_prices, activeUpstreamSettings)
                            return {
                                ...t,
                                commission_earned: comm,
                                winnings: win
                            }
                        }))
                    }

                    const totalEntries = submissions?.length || 0
                    const totalAmount = submissions?.reduce((sum, s) => sum + (s.amount || 0), 0) || 0
                    const totalCommission = submissions?.reduce((sum, s) => sum + (s.commission_amount || 0), 0) || 0
                    const setPrice = round?.set_prices?.['4_top'] || 120
                    const totalPayout = submissions?.reduce((sum, s) => {
                        return sum + getExpectedSubmissionPayout(s, round.lottery_type, userSettingsMap, setPrice)
                    }, 0) || 0

                    if (submissions && submissions.length > 0) {
                        const userSubmissions = {}
                        submissions.forEach(s => {
                            const uid = s.user_id
                            if (!userSubmissions[uid]) {
                                userSubmissions[uid] = {
                                    id: `${round.id}_${uid}`,
                                    round_id: round.id,
                                    user_id: uid,
                                    lottery_type: round.lottery_type,
                                    round_date: round.close_time?.split('T')[0] || round.round_date || round.open_time?.split('T')[0],
                                    total_entries: 0,
                                    total_amount: 0,
                                    total_commission: 0,
                                    total_winnings: 0
                                }
                            }
                            userSubmissions[uid].total_entries += 1
                            userSubmissions[uid].total_amount += (s.amount || 0)
                            userSubmissions[uid].total_commission += (s.commission_amount || 0)
                            const winAmt = getExpectedSubmissionPayout(s, round.lottery_type, userSettingsMap, setPrice)
                            userSubmissions[uid].total_winnings += winAmt
                        })
                        activeRoundUserHistories.push(...Object.values(userSubmissions))
                    }

                    const transferredAmount = transfers?.reduce((sum, t) => sum + (t.amount || 0), 0) || 0
                    const upstreamCommission = transfers?.reduce((sum, t) => sum + calculateTransferCommission(t, 120, activeUpstreamSettings, round.lottery_type), 0) || 0
                    const upstreamWinnings = transfers?.reduce((sum, t) => sum + (t.winnings || 0), 0) || 0

                    const memberProfit = totalAmount - totalCommission - totalPayout
                    const upstreamProfit = -transferredAmount + upstreamCommission + upstreamWinnings
                    const profit = memberProfit + upstreamProfit

                    activeHistoryItems.push({
                        id: round.id,
                        round_id: round.id,
                        dealer_id: user.id,
                        lottery_type: round.lottery_type,
                        lottery_name: round.lottery_name || round.lottery_type,
                        winning_numbers: round.winning_numbers,
                        round_date: round.close_time?.split('T')[0] || round.round_date || round.open_time?.split('T')[0],
                        open_time: round.open_time,
                        close_time: round.close_time,
                        set_prices: round.set_prices,
                        total_entries: totalEntries,
                        total_amount: totalAmount,
                        total_commission: totalCommission,
                        total_payout: totalPayout,
                        transferred_amount: transferredAmount,
                        upstream_commission: upstreamCommission,
                        upstream_winnings: upstreamWinnings,
                        profit: profit,
                        is_active_closed: true
                    })
                }
            }

            // Create a lookup map of winning numbers from activeClosedRounds
            const roundWinningNumbersMap = {}
            if (activeClosedRounds && activeClosedRounds.length > 0) {
                activeClosedRounds.forEach(r => {
                    if (r.id && r.winning_numbers) {
                        roundWinningNumbersMap[r.id] = r.winning_numbers
                    }
                })
            }

            const enrichedArchivedRounds = archivedRounds.map(h => {
                if (!h.winning_numbers && h.round_id && roundWinningNumbersMap[h.round_id]) {
                    return { ...h, winning_numbers: roundWinningNumbersMap[h.round_id] }
                }
                return h
            })

            // 3. Process normalized user histories and synthesize any orphan rounds

            // Enrich user_round_history with getMemberCommission to ensure commission is never 0 for past rounds
            const normalizedUserHistories = (allUserHistories || []).map(uh => ({
                ...uh,
                total_commission: getMemberCommission(uh.total_amount, uh.total_commission),
                total_winnings: Number(uh.total_winnings || 0)
            }))

            // Synthesize any rounds present in user_round_history but missing from round_history / activeClosedRounds
            const synthesizedOrphanRounds = synthesizeMissingRoundHistory(
                normalizedUserHistories,
                existingRoundIds,
                user.id,
                LOTTERY_TYPES
            )

            // Self-repair: backfill missing round_history records in database if any found
            if (synthesizedOrphanRounds.length > 0) {
                const toInsert = synthesizedOrphanRounds.map(s => ({
                    dealer_id: s.dealer_id,
                    round_id: s.round_id,
                    lottery_type: s.lottery_type,
                    lottery_name: s.lottery_name,
                    round_date: s.round_date,
                    open_time: s.open_time,
                    close_time: s.close_time,
                    total_entries: s.total_entries,
                    total_amount: s.total_amount,
                    total_commission: s.total_commission,
                    total_payout: s.total_payout,
                    transferred_amount: 0,
                    upstream_commission: 0,
                    upstream_winnings: 0,
                    profit: s.profit,
                    winning_numbers: s.winning_numbers
                }))
                supabase.from('round_history').insert(toInsert).then(({ error: autoRepairErr }) => {
                    if (autoRepairErr) console.warn('Auto-repair round_history note:', autoRepairErr)
                })
            }

            const combinedHistory = [...activeHistoryItems, ...enrichedArchivedRounds, ...synthesizedOrphanRounds].sort((a, b) => {
                const dateA = new Date(getRoundCloseDate(a) || a.close_time || a.round_date || a.created_at || a.open_time).getTime()
                const dateB = new Date(getRoundCloseDate(b) || b.close_time || b.round_date || b.created_at || b.open_time).getTime()
                return dateB - dateA
            })

            setRoundHistory(combinedHistory)

            const allRoundIds = Array.from(new Set(combinedHistory.flatMap(h => [h.round_id, h.id]).filter(Boolean)))

            let fetchedTransfers = []
            if (allRoundIds.length > 0) {
                const chunkSize = 50
                const chunks = []
                for (let i = 0; i < allRoundIds.length; i += chunkSize) {
                    chunks.push(allRoundIds.slice(i, i + chunkSize))
                }
                const chunkResults = await Promise.all(
                    chunks.map(chunk =>
                        supabase
                            .from('bet_transfers')
                            .select('*, upstream_dealer:upstream_dealer_id(full_name)')
                            .in('round_id', chunk)
                    )
                )
                for (const { data: chunkTransfers, error: transErr } of chunkResults) {
                    if (transErr) {
                        console.error('Error fetching bet_transfers for history overview:', transErr)
                    } else if (chunkTransfers) {
                        fetchedTransfers.push(...chunkTransfers)
                    }
                }
            }

            // Combine fetched transfers with activeRoundTransfers (deduplicating by transfer id or key)
            const roundLotteryTypeMap = {}
            combinedHistory.forEach(h => {
                if (h.round_id) roundLotteryTypeMap[h.round_id] = h.lottery_type
                if (h.id) roundLotteryTypeMap[h.id] = h.lottery_type
            })

            const seenTransferKeys = new Set()
            const allTransfersCombined = []
            for (const t of [...activeRoundTransfers, ...fetchedTransfers]) {
                const key = t.id || `${t.round_id}_${t.amount}_${t.bet_type}_${t.target_dealer_name || ''}`
                if (!seenTransferKeys.has(key)) {
                    seenTransferKeys.add(key)
                    const lType = t.lottery_type || roundLotteryTypeMap[t.round_id] || 'thai'
                    const rWn = roundWinningNumbersMap[t.round_id] || null
                    const win = Number(t.winnings || 0) || (rWn ? calculateTransferWinning(t, rWn, lType, 120, null, activeUpstreamSettings) : 0)
                    const resolvedDealerName = t.target_dealer_name || t.upstream_dealer_name || t.upstream_dealer?.full_name || t.dealerName || ''
                    allTransfersCombined.push({
                        ...t,
                        lottery_type: lType,
                        target_dealer_name: resolvedDealerName,
                        dealerName: resolvedDealerName,
                        commission_earned: calculateTransferCommission(t, 120, activeUpstreamSettings, lType),
                        winnings: win
                    })
                }
            }

            // Include transfers from archived rounds in combinedHistory if not already present in bet_transfers
            const roundsWithTransfers = new Set(allTransfersCombined.map(t => String(t.round_id || t.id)))
            for (const h of combinedHistory) {
                const rId = String(h.round_id || h.id || '')
                if (!rId || roundsWithTransfers.has(rId)) continue
                const outAmt = Number(h.transferred_amount || 0)
                if (outAmt > 0) {
                    const lType = h.lottery_type || roundLotteryTypeMap[rId] || 'thai'
                    const matchingPayment = (allUpstreamPayments || []).find(p => String(p.round_id || p.roundId) === rId && p.upstream_dealer_name)
                    const fallbackName = matchingPayment?.upstream_dealer_name || 'เจ้ามือรับตีออก'
                    const fallbackId = matchingPayment?.upstream_dealer_id || null
                    const isLTypeThai = String(lType).toLowerCase().includes('thai')
                    allTransfersCombined.push({
                        id: `archived_transfer_${rId}`,
                        round_id: h.round_id || h.id,
                        amount: outAmt,
                        commission_earned: Number(h.upstream_commission || 0) || Math.round(outAmt * (isLTypeThai ? 0.30 : (25 / 120))),
                        winnings: Number(h.upstream_winnings || 0),
                        lottery_type: lType,
                        target_dealer_name: fallbackName,
                        dealerName: fallbackName,
                        upstream_dealer_id: fallbackId,
                        is_archived_summary: true
                    })
                }
            }

            // For rounds in combinedHistory with authoritative upstream_commission or upstream_winnings, reconcile in allTransfersCombined
            for (const h of combinedHistory) {
                const rId = String(h.round_id || h.id || '')
                if (!rId) continue
                const outAmt = Number(h.transferred_amount || 0)
                const isThaiH = String(h.lottery_type || '').toLowerCase().includes('thai')
                const histComm = Number(h.upstream_commission || 0) > 0
                    ? Number(h.upstream_commission)
                    : (outAmt > 0 ? Math.round(outAmt * (isThaiH ? 0.30 : (25 / 120))) : 0)
                const histWin = Number(h.upstream_winnings || 0)
                if (histComm > 0 || histWin > 0) {
                    const roundTransfers = allTransfersCombined.filter(t =>
                        String(t.round_id) === rId || String(t.id) === rId ||
                        (h.round_id && String(t.round_id) === String(h.round_id)) ||
                        (h.id && String(t.round_id) === String(h.id))
                    )
                    if (roundTransfers.length === 1) {
                        if (histComm > 0) roundTransfers[0].commission_earned = histComm
                        if (histWin > 0 && (!roundTransfers[0].winnings || Number(roundTransfers[0].winnings) === 0)) {
                            roundTransfers[0].winnings = histWin
                        }
                    } else if (roundTransfers.length > 1) {
                        const totalAmt = roundTransfers.reduce((s, t) => s + (t.amount || 0), 0)
                        const totalCalcComm = roundTransfers.reduce((s, t) => s + (t.commission_earned || 0), 0)
                        if (totalAmt > 0) {
                            if (histComm > 0) {
                                const useCommWeight = totalCalcComm > 0
                                const weightDenom = useCommWeight ? totalCalcComm : totalAmt
                                let assignedComm = 0
                                roundTransfers.forEach((t, idx) => {
                                    if (idx === roundTransfers.length - 1) {
                                        t.commission_earned = histComm - assignedComm
                                    } else {
                                        const weight = useCommWeight ? (t.commission_earned || 0) : (t.amount || 0)
                                        const share = Math.round(histComm * (weight / weightDenom))
                                        t.commission_earned = share
                                        assignedComm += share
                                    }
                                })
                            }
                            if (histWin > 0) {
                                const totalWin = roundTransfers.reduce((s, t) => s + (t.winnings || 0), 0)
                                if (totalWin === 0) {
                                    let assignedWin = 0
                                    roundTransfers.forEach((t, idx) => {
                                        if (idx === roundTransfers.length - 1) {
                                            t.winnings = histWin - assignedWin
                                        } else {
                                            const share = Math.round(histWin * ((t.amount || 0) / totalAmt))
                                            t.winnings = share
                                            assignedWin += share
                                        }
                                    })
                                }
                            }
                        }
                    }
                }
            }

            setSettlementOverview({
                userHistories: [...normalizedUserHistories, ...activeRoundUserHistories],
                memberPayments: allMemberPayments || [],
                upstreamPayments: allUpstreamPayments || [],
                transfers: allTransfersCombined
            })
            return combinedHistory;
            historyLastFetchedRef.current = Date.now()
        } catch (error) {
            console.error('Error fetching round history:', error)
        } finally {
            if (showSpinner) setHistoryLoading(false)
        }
    }

    // Fetch dealer credit balance
    async function fetchDealerCredit() {
        if (!user?.id) return
        setCreditLoading(true)
        try {
            // First, recalculate pending_deduction to ensure it's up-to-date
            console.log('fetchDealerCredit: Recalculating pending_deduction...')
            await updatePendingDeduction(user.id)

            // Then fetch the updated credit data
            const { data: creditData, error: creditError } = await supabase
                .from('dealer_credits')
                .select('*')
                .eq('dealer_id', user.id)
                .maybeSingle()

            console.log('fetchDealerCredit - data:', creditData, 'error:', creditError)

            if (creditData) {
                const pendingDeduction = creditData.pending_deduction || 0
                const outstandingDebt = Number(creditData.outstanding_debt || 0)
                const availableCredit = creditData.balance - pendingDeduction
                let latestDebtDescription = ''
                if (outstandingDebt > 0 || creditData.is_blocked) {
                    try {
                        const { data: latestTx } = await supabase
                            .from('credit_transactions')
                            .select('description, created_at')
                            .eq('dealer_id', user.id)
                            .lt('amount', 0)
                            .order('created_at', { ascending: false })
                            .limit(1)
                            .maybeSingle()
                        latestDebtDescription = latestTx?.description || ''
                    } catch {
                        // Ignore optional lookup
                    }
                }
                console.log('=== Dealer Credit Display ===')
                console.log('balance:', creditData.balance)
                console.log('pending_deduction:', pendingDeduction)
                console.log('availableCredit:', availableCredit)
                setDealerCredit({
                    balance: creditData.balance,
                    pendingDeduction: pendingDeduction,
                    outstanding_debt: outstandingDebt,
                    latestDebtDescription,
                    availableCredit: availableCredit,
                    is_blocked: creditData.is_blocked,
                    blocked_reason: creditData.blocked_reason,
                    warning_threshold: creditData.warning_threshold,
                    has_sufficient_credit: availableCredit > 0 && !creditData.is_blocked && outstandingDebt <= 0,
                    is_low_credit: availableCredit <= creditData.warning_threshold
                })
            }

            // Also fetch credit summary with subscription info
            const summary = await getDealerCreditSummary(user.id)
            setCreditSummary(summary)
        } catch (err) {
            console.log('Credit system not available yet:', err)
        } finally {
            setCreditLoading(false)
        }
    }

    // Fetch assigned bank account for topup
    async function fetchAssignedBankAccount() {
        if (!user?.id) return
        try {
            const { data, error } = await supabase
                .from('dealer_bank_assignments')
                .select(`
                    *,
                    bank_account:bank_account_id (
                        id, bank_code, bank_name, account_number, account_name, is_active
                    )
                `)
                .eq('dealer_id', user.id)
                .eq('is_active', true)
                .maybeSingle()

            if (!error && data?.bank_account) {
                setAssignedBankAccount(data.bank_account)
            } else {
                // Fallback to active admin bank account
                const { data: defaultBank } = await supabase
                    .from('admin_bank_accounts')
                    .select('id, bank_code, bank_name, account_number, account_name, is_active')
                    .eq('is_active', true)
                    .order('is_default', { ascending: false })
                    .limit(1)
                    .maybeSingle()

                if (defaultBank) {
                    setAssignedBankAccount(defaultBank)
                }
            }
        } catch (err) {
            console.log('Bank assignment not available yet:', err)
        }
    }

    // Fetch topup history
    async function fetchTopupHistory() {
        if (!user?.id) return
        try {
            const { data, error } = await supabase
                .from('credit_topup_requests')
                .select('*')
                .eq('dealer_id', user.id)
                .order('created_at', { ascending: false })
                .limit(10)

            if (!error && data) {
                setTopupHistory(data)
            }
        } catch (err) {
            console.log('Topup history not available yet:', err)
        }
    }

    // Reset and close topup modal
    const handleCloseTopupModal = () => {
        setShowTopupModal(false)
        setSlipPreview(null)
        setTopupForm({ amount: '', slip_file: null })
        setSlipVerifying(false)
        setVerificationStatus(null)
        setVerificationError(null)
        setTopupSuccessData(null)
        setTopupLoading(false)
    }

    // Auto-verify slip via SlipOK Edge Function in the background and complete topup immediately if valid
    const handleAutoVerifySlip = async (file) => {
        if (!file || !assignedBankAccount) return

        setSlipVerifying(true)
        setVerificationStatus('verifying')
        setVerificationError(null)
        setTopupSuccessData(null)

        try {
            // Call Edge Function to verify slip via SlipOK
            const formData = new FormData()
            formData.append('files', file)

            const edgeFunctionUrl = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/verify-slip`
            const { data: { session } } = await supabase.auth.getSession()

            const response = await fetch(edgeFunctionUrl, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${session?.access_token}`,
                },
                body: formData,
            })

            let slipData = null
            try {
                slipData = await response.json()
            } catch (e) {
                console.error('Error parsing SlipOK JSON response:', e)
            }
            console.log('SlipOK response:', slipData)

            if (slipData?.success && slipData?.data && (slipData.data.amount !== undefined && slipData.data.amount !== null)) {
                const verifiedAmount = parseFloat(slipData.data.amount)
                const transRef = slipData.data.transRef

                if (isNaN(verifiedAmount) || verifiedAmount <= 0) {
                    throw new Error('จำนวนเงินในสลิปไม่ถูกต้อง')
                }

                // Check if slip was already used
                if (transRef) {
                    const { data: existingSlip } = await supabase
                        .from('used_slips')
                        .select('id')
                        .eq('trans_ref', transRef)
                        .maybeSingle()

                    if (existingSlip) {
                        setVerificationStatus('already_used')
                        setVerificationError('สลิปนี้ถูกใช้งานไปแล้ว ไม่สามารถใช้ซ้ำได้')
                        toast.error('สลิปนี้ถูกใช้งานไปแล้ว ไม่สามารถใช้ซ้ำได้')
                        setSlipVerifying(false)
                        return
                    }
                }

                // Upload slip image to Supabase Storage
                const fileExt = file.name?.split('.').pop() || 'jpg'
                const fileName = `${user.id}/${Date.now()}_${Math.random().toString(36).substring(2, 7)}.${fileExt}`

                const { data: uploadData, error: uploadError } = await supabase.storage
                    .from('slips')
                    .upload(fileName, file)

                let slipImageUrl = null
                if (!uploadError && uploadData) {
                    const { data: urlData } = supabase.storage
                        .from('slips')
                        .getPublicUrl(fileName)
                    slipImageUrl = urlData?.publicUrl
                }

                // Create approved topup request
                const { data: topupRequest, error: topupError } = await supabase
                    .from('credit_topup_requests')
                    .insert({
                        dealer_id: user.id,
                        bank_account_id: assignedBankAccount.id,
                        amount: verifiedAmount,
                        slip_image_url: slipImageUrl,
                        slip_data: slipData.data,
                        trans_ref: transRef || null,
                        trans_date: slipData.data?.transDate || null,
                        trans_time: slipData.data?.transTime || null,
                        sender_name: slipData.data?.sender?.displayName || slipData.data?.sender?.name || null,
                        sender_account: slipData.data?.sender?.account?.value || null,
                        receiver_name: slipData.data?.receiver?.displayName || slipData.data?.receiver?.name || null,
                        receiver_account: slipData.data?.receiver?.account?.value || null,
                        status: 'approved',
                        verified_at: new Date().toISOString()
                    })
                    .select()
                    .single()

                if (topupError) throw topupError

                // Record used slip
                if (transRef && topupRequest?.id) {
                    await supabase.from('used_slips').insert({
                        trans_ref: transRef,
                        topup_request_id: topupRequest.id,
                        dealer_id: user.id,
                        amount: verifiedAmount
                    })
                }

                // Update dealer credit (with auto debt recovery if outstanding)
                const { data: creditData } = await supabase
                    .from('dealer_credits')
                    .select('*')
                    .eq('dealer_id', user.id)
                    .maybeSingle()

                let debtRecovered = 0
                let finalBalance = verifiedAmount

                if (creditData) {
                    const currentBalance = creditData.balance || 0
                    const outstandingDebt = creditData.outstanding_debt || 0
                    let newBalance = currentBalance + verifiedAmount
                    let newDebt = outstandingDebt

                    if (outstandingDebt > 0 && newBalance > 0) {
                        debtRecovered = Math.min(outstandingDebt, newBalance)
                        newBalance -= debtRecovered
                        newDebt = outstandingDebt - debtRecovered
                    }

                    const shouldUnblock = newDebt <= 0 && newBalance >= 0

                    finalBalance = newBalance

                    await supabase
                        .from('dealer_credits')
                        .update({
                            balance: newBalance,
                            outstanding_debt: newDebt,
                            is_blocked: shouldUnblock ? false : Boolean(creditData.is_blocked),
                            ...(shouldUnblock ? { blocked_reason: null, blocked_at: null } : {}),
                            updated_at: new Date().toISOString()
                        })
                        .eq('dealer_id', user.id)
                } else {
                    await supabase
                        .from('dealer_credits')
                        .insert({
                            dealer_id: user.id,
                            balance: verifiedAmount,
                            outstanding_debt: 0,
                            is_blocked: false
                        })
                }

                // Record transaction
                await supabase.from('credit_transactions').insert({
                    dealer_id: user.id,
                    transaction_type: 'topup',
                    amount: verifiedAmount,
                    balance_after: finalBalance,
                    description: debtRecovered > 0
                        ? `เติมเครดิตจากสลิป (อัตโนมัติ SlipOK) - หักยอดค้าง ฿${debtRecovered.toLocaleString('th-TH', { minimumFractionDigits: 2 })}`
                        : 'เติมเครดิตจากสลิป (อัตโนมัติ SlipOK)'
                })

                if (debtRecovered > 0) {
                    await supabase.from('credit_transactions').insert({
                        dealer_id: user.id,
                        transaction_type: 'debt_recovery',
                        amount: -debtRecovered,
                        balance_after: finalBalance,
                        description: `หักยอดค้างชำระ ฿${debtRecovered.toLocaleString('th-TH', { minimumFractionDigits: 2 })} จากการเติมเครดิต`
                    })
                }

                // Success feedback and popup alert
                const formattedAmount = verifiedAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                const debtMsg = debtRecovered > 0 ? ` (หักยอดค้าง ฿${debtRecovered.toLocaleString('th-TH', { minimumFractionDigits: 2 })})` : ''

                toast.success(`เติมเครดิตจำนวน ฿${formattedAmount} เรียบร้อยแล้ว!${debtMsg}`, 4000)

                setTopupSuccessData({
                    amount: verifiedAmount,
                    formattedAmount,
                    debtRecovered,
                    newBalance: finalBalance
                })
                setVerificationStatus('success')

                fetchDealerCredit()
                fetchTopupHistory()
            } else {
                // SlipOK could not read (blurry, angled/tilted, no QR, or failed verification)
                setVerificationStatus('manual_required')
                setVerificationError(slipData?.message || 'สลิปอาจจะเอียงหรือถ่ายไม่ชัด ระบบจึงไม่สามารถตรวจสอบอัตโนมัติได้ กรุณากรอกจำนวนเงินที่เติม เพื่อส่งให้ SuperAdmin ตรวจสอบและอนุมัติสลิปแทน')
            }
        } catch (err) {
            console.error('Auto slip verification error:', err)
            setVerificationStatus('manual_required')
            setVerificationError('สลิปอาจจะเอียงหรือถ่ายไม่ชัด ระบบจึงไม่สามารถตรวจสอบอัตโนมัติได้ กรุณากรอกจำนวนเงินที่เติม เพื่อส่งให้ SuperAdmin ตรวจสอบและอนุมัติสลิปแทน')
        } finally {
            setSlipVerifying(false)
        }
    }

    // Process selected or dropped slip file
    const handleProcessSlipFile = (file) => {
        if (!file) return

        const validTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp']
        if (!validTypes.includes(file.type)) {
            toast.error('รองรับเฉพาะไฟล์ JPG, PNG, WEBP เท่านั้น')
            return
        }
        if (file.size > 5 * 1024 * 1024) {
            toast.error('ไฟล์ต้องมีขนาดไม่เกิน 5MB')
            return
        }

        if (!assignedBankAccount) {
            toast.error('ยังไม่มีข้อมูลบัญชีธนาคารสำหรับโอนเงิน กรุณาติดต่อ Admin')
            return
        }

        setTopupForm(prev => ({ ...prev, slip_file: file }))
        setTopupSuccessData(null)
        setVerificationStatus(null)
        setVerificationError(null)

        // Create image preview
        const reader = new FileReader()
        reader.onloadend = () => {
            setSlipPreview(reader.result)
        }
        reader.readAsDataURL(file)

        // Trigger auto verification in background
        handleAutoVerifySlip(file)
    }

    // Handle slip file input change
    const handleSlipFileChange = (e) => {
        const file = e.target.files?.[0]
        if (file) {
            handleProcessSlipFile(file)
        }
        e.target.value = ''
    }

    // Handle manual topup submit (fallback to SuperAdmin approval)
    const handleManualTopupSubmit = async () => {
        if (!topupForm.amount || !topupForm.slip_file) {
            toast.error('กรุณาระบุจำนวนเงินที่โอนและแนบสลิป')
            return
        }

        const amount = parseFloat(topupForm.amount)
        if (isNaN(amount) || amount <= 0) {
            toast.error('กรุณาระบุจำนวนเงินที่ถูกต้อง')
            return
        }

        if (!assignedBankAccount?.id) {
            toast.error('ยังไม่มีข้อมูลบัญชีธนาคาร กรุณาติดต่อ Admin')
            return
        }

        setTopupLoading(true)
        try {
            // Upload slip image to Supabase Storage
            const fileExt = topupForm.slip_file.name?.split('.').pop() || 'jpg'
            const fileName = `${user.id}/${Date.now()}_${Math.random().toString(36).substring(2, 7)}.${fileExt}`

            const { data: uploadData, error: uploadError } = await supabase.storage
                .from('slips')
                .upload(fileName, topupForm.slip_file)

            let slipImageUrl = null
            if (!uploadError && uploadData) {
                const { data: urlData } = supabase.storage
                    .from('slips')
                    .getPublicUrl(fileName)
                slipImageUrl = urlData?.publicUrl
            }

            // Create pending request for SuperAdmin to review
            const { error: topupError } = await supabase
                .from('credit_topup_requests')
                .insert({
                    dealer_id: user.id,
                    bank_account_id: assignedBankAccount.id,
                    amount: amount,
                    slip_image_url: slipImageUrl,
                    status: 'pending'
                })

            if (topupError) throw topupError

            toast.success('ส่งคำขอเติมเครดิตสำเร็จ รอ SuperAdmin ตรวจสอบและอนุมัติ', 4000)
            handleCloseTopupModal()
            fetchTopupHistory()
        } catch (err) {
            console.error('Manual topup error:', err)
            toast.error('เกิดข้อผิดพลาดในการส่งคำขอ: ' + (err.message || ''))
        } finally {
            setTopupLoading(false)
        }
    }

    // Membership Management Functions
    async function handleApproveMember(member) {
        try {
            const { error } = await supabase
                .from('user_dealer_memberships')
                .update({ status: 'active' })
                .eq('id', member.membership_id)

            if (error) throw error
            fetchData()
        } catch (error) {
            console.error('Error approving member:', error)
            toast.error('เกิดข้อผิดพลาดในการอนุมัติสมาชิก')
        }
    }

    async function handleRejectMember(member) {
        if (!confirm(`ต้องการปฏิเสธ "${member.full_name || member.email}" หรือไม่?`)) return

        try {
            const { error } = await supabase
                .from('user_dealer_memberships')
                .update({ status: 'rejected' })
                .eq('id', member.membership_id)

            if (error) throw error
            fetchData()
        } catch (error) {
            console.error('Error rejecting member:', error)
            toast.error('เกิดข้อผิดพลาดในการปฏิเสธสมาชิก')
        }
    }

    async function handleBlockMember(member) {
        if (!confirm(`ต้องการบล็อค "${member.full_name || member.email}" หรือไม่?\nสมาชิกจะไม่สามารถส่งเลขให้คุณได้`)) return

        try {
            const { error } = await supabase
                .from('user_dealer_memberships')
                .update({ status: 'blocked' })
                .eq('id', member.membership_id)

            if (error) throw error

            toast.success('บล็อคสมาชิกสำเร็จ')
            setMembers(prev => prev.map(m => m.id === member.id ? { ...m, membership_status: 'blocked' } : m))
        } catch (error) {
            console.error('Error blocking member:', error)
            toast.error('เกิดข้อผิดพลาดในการบล็อคสมาชิก')
        }
    }

    // Add new member function - creates user with default password
    async function handleAddMember() {
        if (!addMemberForm.email) {
            toast.error('กรุณากรอกอีเมล')
            return
        }

        setAddingMember(true)
        if (skipAuthEventRef) skipAuthEventRef.current = true

        try {
            const defaultPassword = '123456'
            const loginUrl = window.location.origin + '/login'
            const cleanEmail = addMemberForm.email.trim().toLowerCase()

            // 1. Use isolated client so signUp does NOT touch localStorage or global auth listener
            const authClient = createIsolatedClient()
            if (!authClient) throw new Error('Supabase is not configured')

            let newUserId = null
            let isExistingUser = false

            // Create new user with signUp on isolated client
            const { data: authData, error: authError } = await authClient.auth.signUp({
                email: cleanEmail,
                password: defaultPassword,
                options: {
                    data: {
                        full_name: addMemberForm.full_name || '',
                        phone: addMemberForm.phone || '',
                        role: 'user'
                    }
                }
            })

            if (authError) {
                if (authError.message?.includes('already registered')) {
                    // Find existing profile
                    const { data: existingProfile } = await supabase
                        .from('profiles')
                        .select('id, full_name, email')
                        .eq('email', cleanEmail)
                        .maybeSingle()

                    if (existingProfile) {
                        newUserId = existingProfile.id
                        isExistingUser = true
                    } else {
                        throw authError
                    }
                } else {
                    throw authError
                }
            } else {
                newUserId = authData?.user?.id
            }

            if (newUserId) {
                // Check if already a member with this dealer
                const { data: existingMembership } = await supabase
                    .from('user_dealer_memberships')
                    .select('id, status')
                    .eq('dealer_id', user.id)
                    .eq('user_id', newUserId)
                    .maybeSingle()

                if (existingMembership) {
                    if (existingMembership.status === 'active') {
                        toast.error('ผู้ใช้นี้เป็นสมาชิกของคุณอยู่แล้ว')
                        return
                    } else if (existingMembership.status === 'blocked') {
                        toast.error('ผู้ใช้นี้ถูกบล็อคอยู่ในระบบสมาชิกของคุณ')
                        return
                    } else {
                        // Activate pending membership
                        const { error: updateErr } = await supabase
                            .from('user_dealer_memberships')
                            .update({ status: 'active' })
                            .eq('id', existingMembership.id)
                        if (updateErr) throw updateErr
                    }
                } else {
                    // Create membership as dealer (RLS policy: dealer_id = auth.uid())
                    const { error: membershipError } = await supabase
                        .from('user_dealer_memberships')
                        .insert({
                            user_id: newUserId,
                            dealer_id: user.id,
                            status: 'active' // Auto-approve since dealer created them
                        })

                    if (membershipError) {
                        console.error('Membership error:', membershipError)
                        toast.error('สร้าง user สำเร็จ แต่ไม่สามารถเพิ่มเป็นสมาชิกได้: ' + membershipError.message)
                        return
                    }
                }

                // Store credentials to show to dealer
                setNewMemberCredentials({
                    email: cleanEmail,
                    password: isExistingUser ? '(รหัสผ่านเดิมของผู้ใช้)' : defaultPassword,
                    url: loginUrl,
                    full_name: addMemberForm.full_name
                })

                toast.success(isExistingUser ? 'เพิ่มสมาชิกสำเร็จ (ผู้ใช้เดิมในระบบ)!' : 'สร้างสมาชิกใหม่สำเร็จ!')
                setAddMemberForm({ email: '', full_name: '', phone: '' })
                setActiveTab('members')
                fetchData()
            }
        } catch (error) {
            console.error('Error adding member:', error)
            if (error.message?.includes('already registered')) {
                toast.error('อีเมลนี้ถูกใช้งานแล้ว')
            } else {
                toast.error('เกิดข้อผิดพลาด: ' + error.message)
            }
        } finally {
            if (skipAuthEventRef) skipAuthEventRef.current = false
            setAddingMember(false)
        }
    }

    // Copy member credentials to clipboard
    function copyMemberCredentials(member) {
        const loginUrl = window.location.origin + '/login'
        const text = `🎰 ข้อมูลเข้าสู่ระบบ\n\n📧 อีเมล: ${member.email}\n🔑 รหัสผ่าน: 123456\n🔗 ลิงก์: ${loginUrl}\n\n⚠️ กรุณาเปลี่ยนรหัสผ่านหลังเข้าสู่ระบบ`

        // Try modern clipboard API first, fallback to execCommand
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(() => {
                toast.success('คัดลอกข้อมูลแล้ว!')
            }).catch(() => {
                fallbackCopyToClipboard(text)
            })
        } else {
            fallbackCopyToClipboard(text)
        }
    }

    // Fallback copy function for older browsers or non-HTTPS
    function fallbackCopyToClipboard(text) {
        const textArea = document.createElement('textarea')
        textArea.value = text
        textArea.style.position = 'fixed'
        textArea.style.left = '-9999px'
        textArea.style.top = '-9999px'
        document.body.appendChild(textArea)
        textArea.focus()
        textArea.select()
        try {
            document.execCommand('copy')
            toast.success('คัดลอกข้อมูลแล้ว!')
        } catch (err) {
            toast.error('ไม่สามารถคัดลอกได้')
        }
        document.body.removeChild(textArea)
    }

    async function handleUnblockMember(member) {
        try {
            const { error } = await supabase
                .from('user_dealer_memberships')
                .update({ status: 'active' })
                .eq('id', member.membership_id)

            if (error) throw error
            fetchData()
        } catch (error) {
            console.error('Error unblocking member:', error)
            toast.error('เกิดข้อผิดพลาดในการปลดบล็อคสมาชิก')
        }
    }

    async function handleDeleteMember(member) {
        console.log('handleDeleteMember called:', member)
        console.log('membership_id:', member.membership_id)

        if (!member.membership_id) {
            toast.error('ไม่พบ membership_id')
            return
        }

        if (!confirm(`ต้องการลบ "${member.full_name || member.email}" ออกจากรายชื่อสมาชิกหรือไม่?\n\nการลบจะยกเลิกการเป็นสมาชิกของเจ้ามือนี้`)) return

        try {
            const { data, error, count } = await supabase
                .from('user_dealer_memberships')
                .delete()
                .eq('id', member.membership_id)
                .select()

            console.log('Delete response:', { data, error, count })

            if (error) throw error

            if (!data || data.length === 0) {
                toast.error('ไม่สามารถลบได้ - อาจไม่มีสิทธิ์หรือไม่พบข้อมูล')
                return
            }

            toast.success('ลบสมาชิกสำเร็จ')
            fetchData()
        } catch (error) {
            console.error('Error deleting member:', error)
            toast.error('เกิดข้อผิดพลาดในการลบสมาชิก')
        }
    }

    // Update Line User ID for member
    async function handleUpdateMemberLineUserId(memberId, lineUserId) {
        try {
            const cleanLineUserId = (lineUserId || '').trim() || null
            const { error } = await supabase
                .from('profiles')
                .update({ line_user_id: cleanLineUserId })
                .eq('id', memberId)

            if (error) {
                if (error.code === '23505' || error.message?.includes('duplicate key') || error.message?.includes('unique constraint')) {
                    throw new Error('Line UID นี้ถูกใช้ผูกกับสมาชิกคนอื่นในระบบแล้ว กรุณาตรวจสอบหรือล้างค่าจากสมาชิกเดิมก่อน')
                }
                throw error
            }

            toast.success('อัปเดต Line User ID สำเร็จ')
            setMembers(prev => prev.map(m => m.id === memberId ? { ...m, line_user_id: cleanLineUserId } : m))
        } catch (err) {
            console.error('Error updating member line_user_id:', err)
            toast.error('เกิดข้อผิดพลาดในการอัปเดต Line User ID: ' + err.message)
        }
    }

    // Add LINE Key-in Assistant for a member via atomic RPC
    async function handleAddMemberAssistant(profileId, lineUserId, assistantName) {
        try {
            const cleanUid = (lineUserId || '').trim()
            if (!cleanUid) {
                toast.error('กรุณาระบุ Line UID ของผู้ช่วยคีย์')
                return false
            }

            const { data, error } = await supabase.rpc('bind_member_line_assistant', {
                p_dealer_id: user.id,
                p_profile_id: profileId,
                p_line_user_id: cleanUid,
                p_assistant_name: (assistantName || '').trim() || null
            })

            if (error) throw error
            if (!data?.success) {
                toast.error(data?.message || 'ไม่สามารถเพิ่มผู้ช่วยคีย์ได้')
                return false
            }

            const newAsst = data.assistant
            if (newAsst) {
                setMemberAssistants(prev => {
                    const filtered = prev.filter(a => a.id !== newAsst.id && a.line_user_id !== newAsst.line_user_id)
                    return [...filtered, newAsst]
                })
            }

            if (data.cleaned_up) {
                toast.success(`เพิ่มผู้ช่วยคีย์สำเร็จ (และล้างบัญชีว่างอัตโนมัติ ${data.cleaned_up_name || ''} ออกให้แล้ว)`)
                fetchData()
            } else {
                toast.success('เพิ่มผู้ช่วยคีย์สำเร็จ (สิทธิ์เริ่มต้น: คีย์อย่างเดียว)')
            }
            return true
        } catch (err) {
            console.error('Error adding member assistant:', err)
            toast.error('เกิดข้อผิดพลาดในการเพิ่มผู้ช่วยคีย์: ' + (err.message || ''))
            return false
        }
    }

    // Toggle can_view_summary permission for a key-in assistant
    async function handleToggleAssistantSummary(assistantId, canViewSummary) {
        try {
            const { error } = await supabase
                .from('member_line_assistants')
                .update({
                    can_view_summary: !!canViewSummary,
                    updated_at: new Date().toISOString()
                })
                .eq('id', assistantId)
                .eq('dealer_id', user.id)

            if (error) throw error

            setMemberAssistants(prev =>
                prev.map(a => a.id === assistantId ? { ...a, can_view_summary: !!canViewSummary } : a)
            )
            toast.success(canViewSummary ? 'เปิดสิทธิ์ดูสรุป/โพยถูกสำหรับผู้ช่วยแล้ว' : 'ปิดสิทธิ์ดูสรุปแล้ว (คีย์ได้อย่างเดียว)')
        } catch (err) {
            console.error('Error toggling assistant summary permission:', err)
            toast.error('เกิดข้อผิดพลาดในการปรับสิทธิ์ผู้ช่วย: ' + (err.message || ''))
        }
    }

    // Delete a key-in assistant
    async function handleDeleteMemberAssistant(assistantId) {
        try {
            const { error } = await supabase
                .from('member_line_assistants')
                .delete()
                .eq('id', assistantId)
                .eq('dealer_id', user.id)

            if (error) throw error

            setMemberAssistants(prev => prev.filter(a => a.id !== assistantId))
            toast.success('ถอดสิทธิ์ผู้ช่วยคีย์เรียบร้อยแล้ว')
        } catch (err) {
            console.error('Error deleting member assistant:', err)
            toast.error('เกิดข้อผิดพลาดในการลบผู้ช่วยคีย์: ' + (err.message || ''))
        }
    }

    // Update assigned dealer bank account for member (per lottery type)
    async function handleUpdateMemberBankByType(member, lotteryType, bankAccountId) {
        try {
            if (!member.membership_id && !member.id) {
                toast.error('ไม่พบข้อมูลสมาชิก')
                return false
            }

            const nextMap = buildUpdatedBankMap(member.assigned_bank_accounts_by_type, lotteryType, bankAccountId)
            const query = supabase
                .from('user_dealer_memberships')
                .update({ assigned_bank_accounts_by_type: nextMap })

            const { error } = member.membership_id
                ? await query.eq('id', member.membership_id)
                : await query.eq('dealer_id', user.id).eq('user_id', member.id)

            if (error) throw error

            toast.success('อัปเดตบัญชีธนาคารของร้านสำหรับประเภทหวยนี้สำเร็จ')
            setMembers(prev => prev.map(m => m.id === member.id ? { ...m, assigned_bank_accounts_by_type: nextMap } : m))
            setDownstreamDealers(prev => prev.map(m => m.id === member.id ? { ...m, assigned_bank_accounts_by_type: nextMap } : m))
            return true
        } catch (err) {
            console.error('Error updating assigned bank account by type:', err)
            toast.error('เกิดข้อผิดพลาดในการอัปเดตบัญชีธนาคาร: ' + err.message)
            return false
        }
    }

    // Update member payout bank account (per lottery type) - dealer can also help select for member
    async function handleUpdateMemberPayoutBankByType(member, lotteryType, bankAccountId) {
        try {
            if (!member.membership_id && !member.id) {
                toast.error('ไม่พบข้อมูลสมาชิก')
                return false
            }

            const nextMap = buildUpdatedBankMap(member.member_bank_accounts_by_type, lotteryType, bankAccountId)
            const query = supabase
                .from('user_dealer_memberships')
                .update({ member_bank_accounts_by_type: nextMap })

            const { error } = member.membership_id
                ? await query.eq('id', member.membership_id)
                : await query.eq('dealer_id', user.id).eq('user_id', member.id)

            if (error) throw error

            toast.success('อัปเดตบัญชีรับเงินรางวัลของสมาชิกสำหรับประเภทหวยนี้สำเร็จ')
            setMembers(prev => prev.map(m => m.id === member.id ? { ...m, member_bank_accounts_by_type: nextMap } : m))
            setDownstreamDealers(prev => prev.map(m => m.id === member.id ? { ...m, member_bank_accounts_by_type: nextMap } : m))
            return true
        } catch (err) {
            console.error('Error updating member payout bank account by type:', err)
            toast.error('เกิดข้อผิดพลาดในการอัปเดตบัญชีรับเงินของสมาชิก: ' + err.message)
            return false
        }
    }

    // Update assigned bank account for member
    async function handleUpdateMemberBank(member, bankAccountId) {
        try {
            if (!member.membership_id) {
                toast.error('ไม่พบข้อมูลสมาชิก')
                return
            }

            const { error } = await supabase
                .from('user_dealer_memberships')
                .update({ assigned_bank_account_id: bankAccountId || null })
                .eq('id', member.membership_id)

            if (error) throw error

            toast.success('อัปเดตบัญชีธนาคารสำหรับสมาชิกสำเร็จ')
            setMembers(prev => prev.map(m => m.id === member.id ? { ...m, assigned_bank_account_id: bankAccountId } : m))
        } catch (err) {
            console.error('Error updating assigned bank account:', err)
            toast.error('เกิดข้อผิดพลาดในการอัปเดตบัญชีธนาคาร: ' + err.message)
        }
    }

    // Approve downstream dealer connection request
    async function handleApproveDownstreamDealer(dealer) {
        try {
            console.log('Approving dealer:', dealer)
            console.log('Connection ID:', dealer.connection_id)
            console.log('Is from membership:', dealer.is_from_membership)

            let data, error

            if (dealer.is_from_membership) {
                // Update in user_dealer_memberships table
                const result = await supabase
                    .from('user_dealer_memberships')
                    .update({
                        status: 'active',
                        approved_at: new Date().toISOString()
                    })
                    .eq('id', dealer.connection_id)
                    .select()

                data = result.data
                error = result.error
                console.log('Membership update result:', { data, error })
            } else {
                // Update in dealer_upstream_connections table
                const result = await supabase
                    .from('dealer_upstream_connections')
                    .update({
                        status: 'active',
                        updated_at: new Date().toISOString()
                    })
                    .eq('id', dealer.connection_id)
                    .select()

                data = result.data
                error = result.error
                console.log('Connection update result:', { data, error })
            }

            if (error) throw error

            if (!data || data.length === 0) {
                console.error('No rows updated - RLS policy may be blocking update')
                toast.error('ไม่สามารถอัพเดทได้ - อาจมีปัญหา RLS policy')
                return
            }

            // Update local state
            setDownstreamDealers(prev => prev.map(d =>
                d.connection_id === dealer.connection_id
                    ? { ...d, membership_status: 'active' }
                    : d
            ))

            toast.success(`ยืนยัน "${dealer.full_name || dealer.email}" เป็นเจ้ามือตีเข้าสำเร็จ`)
        } catch (error) {
            console.error('Error approving downstream dealer:', error)
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        }
    }

    // Reject downstream dealer connection request
    async function handleRejectDownstreamDealer(dealer) {
        if (!confirm(`ต้องการปฏิเสธคำขอจาก "${dealer.full_name || dealer.email}" หรือไม่?`)) return

        try {
            console.log('Rejecting dealer:', dealer)
            console.log('Connection ID:', dealer.connection_id)
            console.log('Is from membership:', dealer.is_from_membership)

            let data, error

            if (dealer.is_from_membership) {
                // Update in user_dealer_memberships table
                const result = await supabase
                    .from('user_dealer_memberships')
                    .update({
                        status: 'rejected'
                    })
                    .eq('id', dealer.connection_id)
                    .select()

                data = result.data
                error = result.error
                console.log('Membership reject result:', { data, error })
            } else {
                // Update in dealer_upstream_connections table
                const result = await supabase
                    .from('dealer_upstream_connections')
                    .update({
                        status: 'rejected',
                        updated_at: new Date().toISOString()
                    })
                    .eq('id', dealer.connection_id)
                    .select()

                data = result.data
                error = result.error
                console.log('Connection reject result:', { data, error })
            }

            if (error) throw error

            if (!data || data.length === 0) {
                console.error('No rows updated - RLS policy may be blocking update')
                toast.error('ไม่สามารถอัพเดทได้ - อาจมีปัญหา RLS policy')
                return
            }

            // Update local state
            setDownstreamDealers(prev => prev.map(d =>
                d.connection_id === dealer.connection_id
                    ? { ...d, membership_status: 'rejected' }
                    : d
            ))

            toast.success('ปฏิเสธคำขอสำเร็จ')
        } catch (error) {
            console.error('Error rejecting downstream dealer:', error)
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        }
    }

    // Block/Unblock downstream dealer (dealer who sends bets to us)
    async function handleBlockDownstreamDealer(dealer) {
        const newBlockedState = dealer.membership_status !== 'blocked'
        if (newBlockedState && !confirm(`ต้องการบล็อค "${dealer.full_name || dealer.email}" หรือไม่?\nเจ้ามือนี้จะไม่สามารถตีเลขมาให้คุณได้`)) return

        try {
            const { error } = await supabase
                .from('dealer_upstream_connections')
                .update({
                    status: newBlockedState ? 'blocked' : 'active',
                    is_blocked: newBlockedState,
                    updated_at: new Date().toISOString()
                })
                .eq('id', dealer.connection_id)

            if (error) throw error

            // Update local state
            setDownstreamDealers(prev => prev.map(d =>
                d.connection_id === dealer.connection_id
                    ? { ...d, membership_status: newBlockedState ? 'blocked' : 'active' }
                    : d
            ))

            toast.success(newBlockedState ? 'บล็อคเจ้ามือสำเร็จ' : 'ปลดบล็อคเจ้ามือสำเร็จ')
        } catch (error) {
            console.error('Error blocking downstream dealer:', error)
            toast.error('เกิดข้อผิดพลาด')
        }
    }

    // Disconnect dealer connection
    async function handleDisconnectDealer(dealer) {
        if (!confirm(`ยกเลิกการเชื่อมต่อกับ "${dealer.full_name || dealer.email}"?\n\nรายชื่อจะหายไปทั้ง 2 ฝ่าย`)) return

        try {
            const { error } = await supabase
                .from('dealer_upstream_connections')
                .delete()
                .eq('id', dealer.connection_id)

            if (error) throw error

            setDownstreamDealers(prev => prev.filter(d => d.connection_id !== dealer.connection_id))
            toast.success('ยกเลิกการเชื่อมต่อสำเร็จ')
        } catch (error) {
            console.error('Error disconnecting dealer:', error)
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        }
    }
    async function handleCreateRound() {
        try {
            if (dealerCredit?.is_blocked) {
                const debtAmount = Number(dealerCredit?.outstanding_debt || 0)
                toast.error(
                    debtAmount > 0
                        ? `บัญชีถูกระงับชั่วคราวเนื่องจากมียอดค่าธรรมเนียมค้างชำระ ฿${debtAmount.toLocaleString('th-TH', { minimumFractionDigits: 2 })} กรุณาเติมเครดิตเพื่อใช้งานต่อ`
                        : 'บัญชีถูกระงับการสร้างงวดเนื่องจากเครดิตไม่เพียงพอ กรุณาเติมเครดิต'
                )
                return
            }
            const allowedList = (allowedLotteryTypes && allowedLotteryTypes.length > 0)
                ? allowedLotteryTypes
                : (profile?.allowed_lottery_types && profile.allowed_lottery_types.length > 0 ? profile.allowed_lottery_types : Object.keys(LOTTERY_TYPES))
            if (!allowedList.includes(roundForm.lottery_type)) {
                toast.error(`ประเภทหวย ${LOTTERY_TYPES[roundForm.lottery_type] || roundForm.lottery_type} ยังไม่ได้รับอนุญาตให้สร้าง`)
                return
            }

            const isTestRound = Boolean(roundForm.is_test_round)
            if (isTestRound) {
                const latestConfig = await fetchTestRoundConfig()
                setTestRoundConfig(latestConfig)
                if (!latestConfig.enabled) {
                    toast.error('ระบบงวดทดลองถูกปิดใช้งานโดยผู้ดูแลระบบ')
                    return
                }
                if (latestConfig.maxRounds > 0) {
                    const { data: profCount } = await supabase
                        .from('profiles')
                        .select('test_rounds_created_count')
                        .eq('id', user.id)
                        .single()
                    const used = Number(profCount?.test_rounds_created_count) || 0
                    setTestRoundsUsedCount(used)
                    if (used >= latestConfig.maxRounds) {
                        toast.error(`คุณใช้สิทธิ์สร้างงวดทดลองครบโควตาแล้ว (${used}/${latestConfig.maxRounds} งวด)`)
                        return
                    }
                }
            }

            // Combine date and time - store as ISO string with timezone
            const openDateTime = new Date(`${roundForm.open_date}T${roundForm.open_time}:00`)
            const closeDateTime = new Date(`${roundForm.close_date}T${roundForm.close_time}:00`)

            // Format as ISO string preserving local time intent
            const formatLocalDateTime = (date) => {
                const year = date.getFullYear()
                const month = String(date.getMonth() + 1).padStart(2, '0')
                const day = String(date.getDate()).padStart(2, '0')
                const hours = String(date.getHours()).padStart(2, '0')
                const minutes = String(date.getMinutes()).padStart(2, '0')
                const seconds = String(date.getSeconds()).padStart(2, '0')
                // Get timezone offset in hours and minutes
                const tzOffset = -date.getTimezoneOffset()
                const tzHours = String(Math.floor(Math.abs(tzOffset) / 60)).padStart(2, '0')
                const tzMinutes = String(Math.abs(tzOffset) % 60).padStart(2, '0')
                const tzSign = tzOffset >= 0 ? '+' : '-'
                return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}${tzSign}${tzHours}:${tzMinutes}`
            }

            // Create round
            const { data: round, error: roundError } = await supabase
                .from('lottery_rounds')
                .insert({
                    dealer_id: user.id,
                    lottery_type: roundForm.lottery_type,
                    lottery_name: roundForm.lottery_name || LOTTERY_TYPES[roundForm.lottery_type],
                    round_date: roundForm.close_date,
                    open_time: formatLocalDateTime(openDateTime),
                    close_time: formatLocalDateTime(closeDateTime),
                    delete_before_minutes: roundForm.delete_before_minutes,
                    delete_after_submit_minutes: roundForm.delete_after_submit_minutes,
                    currency_symbol: roundForm.currency_symbol,
                    currency_name: roundForm.currency_name,
                    set_prices: roundForm.set_prices,
                    notify_close_to_groups: roundForm.notify_close_to_groups,
                    is_active: false,
                    is_test_round: isTestRound,
                    inactive_message: DEFAULT_INACTIVE_ROUND_MESSAGE
                })
                .select()
                .single()

            if (roundError) throw roundError

            // Create type limits
            const typeLimitsData = Object.entries(roundForm.type_limits)
                .filter(([, maxAmount]) => maxAmount !== undefined && maxAmount !== null && maxAmount !== '')
                .map(([betType, maxAmount]) => {
                    const specificTime = roundForm.type_close_times?.[betType]
                    let typeCloseTime = null
                    if (specificTime) {
                        const specificDateTime = new Date(`${roundForm.close_date}T${specificTime}:00`)
                        typeCloseTime = formatLocalDateTime(specificDateTime)
                    }
                    return {
                        round_id: round.id,
                        bet_type: betType,
                        max_per_number: maxAmount,
                        payout_rate: 0,
                        close_time: typeCloseTime,
                        close_time_behavior: roundForm.type_close_time_behaviors?.[betType] || 'close_immediately'
                    }
                })

            if (typeLimitsData.length > 0) {
                const { error: limitsError } = await supabase
                    .from('type_limits')
                    .insert(typeLimitsData)

                if (limitsError) throw limitsError
            }

            setShowCreateModal(false)
            fetchData()
            toast.success(isTestRound
                ? 'สร้างงวดทดลองสำเร็จ! (ไม่หักเครดิต • ปิดใช้งานไว้จนกว่าจะกดเปิด)'
                : 'สร้างงวดสำเร็จ! (ปิดใช้งานไว้จนกว่าจะกดเปิด)')

        } catch (error) {
            console.error('Error creating round:', error)
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        }
    }

    // Toggle round active status (show/hide for users)
    async function handleToggleRoundActive(round) {
        if (round?.audit_locked_at) {
            toast.error('งวดนี้ถูกล็อกเพื่อตรวจสอบ (อ่านอย่างเดียว) ไม่สามารถแก้ไขสถานะได้')
            return
        }
        try {
            const currentActive = round.is_active === true
            const newActive = !currentActive
            const { error } = await supabase
                .from('lottery_rounds')
                .update({ is_active: newActive })
                .eq('id', round.id)

            if (error) throw error

            toast.success(newActive ? 'เปิดใช้งานงวดสำเร็จ (แสดงให้สมาชิกเห็น)' : 'ปิดใช้งานงวดสำเร็จ (ซ่อนจากสมาชิก)')
            setRounds(prev => prev.map(r => r.id === round.id ? { ...r, is_active: newActive } : r))
        } catch (err) {
            console.error('Error toggling round active status:', err)
            toast.error('เกิดข้อผิดพลาดในการเปลี่ยนสถานะงวด: ' + err.message)
        }
    }

    // Close round - Instant Optimistic UI Update
    async function handleCloseRound(roundId) {
        const targetRound = rounds.find(r => r.id === roundId)
        if (targetRound?.audit_locked_at) {
            toast.error('งวดนี้ถูกล็อกเพื่อตรวจสอบ (อ่านอย่างเดียว) ไม่สามารถปิดหรือแก้ไขได้')
            return
        }
        if (targetRound?.status === 'announced' || targetRound?.is_result_announced === true) {
            toast.error('งวดนี้ประกาศผลรางวัลแล้ว ไม่สามารถปิดงวดซ้ำได้')
            return
        }

        if (!confirm('ต้องการปิดงวดนี้?')) return

        const previousRounds = rounds
        const previousSelectedRound = selectedRound

        // Optimistic UI update: Update state immediately (0ms delay, no screen freeze)
        setRounds(prev => prev.map(r => r.id === roundId ? { ...r, status: 'closed' } : r))
        setSelectedRound(prev => prev?.id === roundId ? { ...prev, status: 'closed' } : prev)
        toast.success('ปิดงวดสำเร็จ')

        try {
            const { error } = await supabase
                .from('lottery_rounds')
                .update({ status: 'closed' })
                .eq('id', roundId)

            if (error) {
                // Rollback if DB update fails
                setRounds(previousRounds)
                setSelectedRound(previousSelectedRound)
                toast.error('เกิดข้อผิดพลาดในการปิดงวด: ' + error.message)
                return
            }

            // Finalize credit deduction and refresh credit in background without blocking UI
            (async () => {
                try {
                    const { data: immediateBillingResult, error: immediateBillingError } = await supabase
                        .rpc('create_immediate_billing_record', {
                            p_round_id: roundId,
                            p_dealer_id: user.id
                        })

                    if (!immediateBillingError && immediateBillingResult?.success && immediateBillingResult?.amount_deducted > 0) {
                        console.log('Immediate billing success:', immediateBillingResult)
                        toast.info(`ตัดเครดิต ฿${immediateBillingResult.amount_deducted.toLocaleString()} สำเร็จ`)
                    } else {
                        const { data: result, error: creditError } = await supabase
                            .rpc('finalize_round_credit', { p_round_id: roundId })

                        if (!creditError && result?.total_deducted > 0) {
                            console.log('Regular finalization success:', result)
                            toast.info(`ตัดเครดิต ฿${result.total_deducted.toLocaleString()} สำเร็จ`)
                        }
                    }
                } catch (billingErr) {
                    console.log('Credit system not configured:', billingErr)
                }
                fetchDealerCredit()
            })()
        } catch (error) {
            console.error('Error:', error)
            setRounds(previousRounds)
            setSelectedRound(previousSelectedRound)
            toast.error('เกิดข้อผิดพลาดในการปิดงวด')
        }
    }

    // Delete round - Instant Optimistic UI Update with secure RPC and background archiving
    async function handleDeleteRound(roundId, roundStatus) {
        const targetRound = rounds.find(r => r.id === roundId)
        if (targetRound?.audit_locked_at) {
            toast.error('งวดนี้ถูกล็อกเพื่อตรวจสอบ (อ่านอย่างเดียว) ไม่สามารถลบได้')
            return
        }
        if (!confirm('ต้องการลบงวดนี้?')) return

        const previousRounds = [...rounds]
        const previousSelectedRound = selectedRound
        const previousExpandedRoundId = expandedRoundId

        // Optimistic UI update: Remove round immediately from screen (0ms delay, no screen freeze)
        setRounds(prev => prev.filter(r => r.id !== roundId))
        setSelectedRound(prev => prev?.id === roundId ? null : prev)
        setExpandedRoundId(prev => prev === roundId ? null : prev)
        try {
            if (roundStatus === 'open') {
                try {
                    const { data: immediateBillingResult, error: immediateBillingError } = await supabase
                        .rpc('create_immediate_billing_record', {
                            p_round_id: roundId,
                            p_dealer_id: user?.id
                        })

                    if (!immediateBillingError && immediateBillingResult?.success && immediateBillingResult?.amount_deducted > 0) {
                        toast.info(`หักค่าธรรมเนียม ฿${immediateBillingResult.amount_deducted.toLocaleString()} ก่อนลบงวด`)
                    } else {
                        const { data: creditResult, error: creditError } = await supabase
                            .rpc('finalize_round_credit', { p_round_id: roundId })

                        if (!creditError && creditResult?.total_deducted > 0) {
                            toast.info(`หักค่าธรรมเนียม ฿${creditResult.total_deducted.toLocaleString()} ก่อนลบงวด`)
                        }
                    }
                } catch (billingErr) {
                    console.log('Billing before delete not configured:', billingErr)
                }
            }

            // Call secure atomic RPC to delete round and cascade child records
            console.log('[handleDeleteRound] Calling dealer_delete_round:', { roundId, dealerId: user?.id })
            const { data: deleteResult, error: deleteError } = await supabase
                .rpc('dealer_delete_round', {
                    p_round_id: roundId,
                    p_dealer_id: user?.id || null
                })

            if (deleteError || !deleteResult?.success) {
                console.error('[handleDeleteRound] Delete round error:', deleteError || deleteResult)
                setRounds(previousRounds)
                setSelectedRound(previousSelectedRound)
                setExpandedRoundId(previousExpandedRoundId)
                toast.error('เกิดข้อผิดพลาดในการลบงวด: ' + (deleteError?.message || deleteResult?.message || 'ไม่สามารถลบงวดได้'))
                return
            }

            console.log('[handleDeleteRound] Delete round success:', deleteResult)
            toast.success('ลบงวดสำเร็จ')
            // Refresh dealer credit & round history in background
            fetchDealerCredit()
            fetchRoundHistory()
        } catch (error) {
            console.error('[handleDeleteRound] Unexpected error:', error)
            setRounds(previousRounds)
            setSelectedRound(previousSelectedRound)
            setExpandedRoundId(previousExpandedRoundId)
            toast.error('เกิดข้อผิดพลาดในการลบงวด: ' + (error.message || ''))
        }
    }

    // Synchronize round data to history tables (round_history and user_round_history)
    async function handleSyncRoundToHistory(roundId, isSilent = false, historyId = null) {
        if (!user?.id || !roundId) return
        const targetRoundObj = rounds.find(r => r.id === roundId)
        if (targetRoundObj?.is_test_round) {
            if (!isSilent) toast.info('งวดทดลองจะไม่ถูกบันทึกเข้าประวัติการเงินจริง')
            return
        }
        setSyncingRoundIds(prev => ({
            ...prev,
            [roundId]: true,
            ...(historyId ? { [historyId]: true } : {})
        }))

        let loadingToastId = null
        if (!isSilent && toast?.loading) {
            try {
                loadingToastId = toast.loading('กำลังซิงค์ยอดเข้าประวัติ...')
            } catch (e) {
                console.warn('Toast loading error:', e)
            }
        }

        // Safety fallback timer: guarantee spinner stops even if unexpected async hiccups occur
        const safetyTimeout = setTimeout(() => {
            setSyncingRoundIds(prev => {
                if (!prev[roundId] && (!historyId || !prev[historyId])) return prev
                const next = { ...prev }
                delete next[roundId]
                if (historyId) delete next[historyId]
                return next
            })
        }, 5000)

        try {
            const rpcCall = supabase.rpc('sync_round_to_history', {
                p_round_id: roundId,
                p_dealer_id: user?.id || null
            })
            const networkTimeout = new Promise((_, reject) =>
                setTimeout(() => reject(new Error('การเชื่อมต่อหมดเวลา กรุณาลองใหม่')), 10000)
            )
            const minSpinTime = new Promise(resolve => setTimeout(resolve, 800))

            const [rpcRes] = await Promise.all([
                Promise.race([rpcCall, networkTimeout]),
                minSpinTime
            ])

            const { data, error } = rpcRes || {}
            if (loadingToastId && toast?.dismiss) {
                try { toast.dismiss(loadingToastId) } catch (e) { }
            }

            if (error || !data?.success) {
                if (!isSilent) toast.error('ซิงค์ยอดไม่สำเร็จ: ' + (error?.message || data?.message || 'เกิดข้อผิดพลาด'))
                return
            }

            // Thoroughly clear cached history details for this round and historyItem id
            setHistoryDetails(prev => {
                const next = { ...prev }
                delete next[roundId]
                if (historyId) delete next[historyId]
                Object.keys(next).forEach(k => {
                    if (k === roundId || k === historyId || next[k]?.round_id === roundId || next[k]?.id === historyId) {
                        delete next[k]
                    }
                })
                return next
            })

            // Await round history refresh so overview and roundHistory list update
            const updatedHistoryList = await fetchRoundHistory(true).catch(err => {
                console.error(err)
                return null
            })
            fetchDealerCredit().catch(console.error)

            // If an expanded round card is currently open, refresh its details immediately
            const activeTargetId = historyId || expandedHistoryId
            const list = Array.isArray(updatedHistoryList) && updatedHistoryList.length > 0 ? updatedHistoryList : roundHistory
            const targetHist = list.find(h =>
                (activeTargetId && (h.id === activeTargetId || h.round_id === activeTargetId)) ||
                (roundId && (h.round_id === roundId || h.id === roundId))
            )
            if (targetHist) {
                await fetchHistoryDetails(targetHist, true).catch(console.error)
            }

            if (!isSilent) toast.success('ซิงค์ยอดเข้าแท็บประวัติเรียบร้อยแล้ว')
        } catch (err) {
            if (loadingToastId && toast?.dismiss) {
                try { toast.dismiss(loadingToastId) } catch (e) { }
            }
            if (!isSilent) toast.error('เกิดข้อผิดพลาด: ' + (err.message || ''))
        } finally {
            clearTimeout(safetyTimeout)
            // Guarantee spinning stops immediately after sync RPC completes
            setSyncingRoundIds(prev => {
                const next = { ...prev }
                delete next[roundId]
                if (historyId) delete next[historyId]
                return next
            })
        }
    }

    // Open edit modal with round data
    async function handleOpenEditModal(round) {
        if (round?.audit_locked_at) {
            toast.error('งวดนี้ถูกล็อกเพื่อตรวจสอบ (อ่านอย่างเดียว) ไม่สามารถแก้ไขได้')
            return
        }
        const { data: typeLimits } = await supabase
            .from('type_limits')
            .select('*')
            .eq('round_id', round.id)

        const limitsObj = {}
        const typeCloseTimesObj = {}
        const typeCloseTimeBehaviorsObj = {}
        const setPricesObj = round.set_prices || {}
        if (typeLimits) {
            typeLimits.forEach(limit => {
                limitsObj[limit.bet_type] = limit.max_per_number || 0
                typeCloseTimeBehaviorsObj[limit.bet_type] = limit.close_time_behavior || 'close_immediately'
                if (limit.close_time) {
                    const dt = new Date(limit.close_time)
                    typeCloseTimesObj[limit.bet_type] = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`
                } else {
                    typeCloseTimesObj[limit.bet_type] = ''
                }
            })
        }

        const openTime = new Date(round.open_time)
        const closeTime = new Date(round.close_time)
        const formatTimeForInput = (date) => {
            return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
        }
        const formatDateForInput = (date) => {
            const year = date.getFullYear()
            const month = String(date.getMonth() + 1).padStart(2, '0')
            const day = String(date.getDate()).padStart(2, '0')
            return `${year}-${month}-${day}`
        }

        setRoundForm({
            lottery_type: round.lottery_type,
            lottery_name: round.lottery_name || '',
            open_date: formatDateForInput(openTime),
            open_time: formatTimeForInput(openTime),
            close_date: formatDateForInput(closeTime),
            close_time: formatTimeForInput(closeTime),
            delete_before_minutes: round.delete_before_minutes || 1,
            delete_after_submit_minutes: round.delete_after_submit_minutes || 0,
            currency_symbol: round.currency_symbol || '฿',
            currency_name: round.currency_name || 'บาท',
            type_limits: { ...getDefaultLimitsForType(round.lottery_type), ...limitsObj },
            set_prices: { ...getDefaultSetPricesForType(round.lottery_type), ...setPricesObj },
            type_close_times: typeCloseTimesObj,
            type_close_time_behaviors: typeCloseTimeBehaviorsObj,
            notify_close_to_groups: round.notify_close_to_groups ?? true
        })

        setEditingRound(round)
        setShowEditModal(true)
    }

    // Update existing round
    async function handleUpdateRound() {
        if (!editingRound) return

        setSaving(true)
        try {
            const openDateTime = new Date(`${roundForm.open_date}T${roundForm.open_time}:00`)
            const closeDateTime = new Date(`${roundForm.close_date}T${roundForm.close_time}:00`)

            const formatLocalDateTime = (date) => {
                const year = date.getFullYear()
                const month = String(date.getMonth() + 1).padStart(2, '0')
                const day = String(date.getDate()).padStart(2, '0')
                const hours = String(date.getHours()).padStart(2, '0')
                const minutes = String(date.getMinutes()).padStart(2, '0')
                const seconds = String(date.getSeconds()).padStart(2, '0')
                const tzOffset = -date.getTimezoneOffset()
                const tzHours = String(Math.floor(Math.abs(tzOffset) / 60)).padStart(2, '0')
                const tzMinutes = String(Math.abs(tzOffset) % 60).padStart(2, '0')
                const tzSign = tzOffset >= 0 ? '+' : '-'
                return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}${tzSign}${tzHours}:${tzMinutes}`
            }

            const { error: roundError } = await supabase
                .from('lottery_rounds')
                .update({
                    lottery_type: roundForm.lottery_type,
                    lottery_name: roundForm.lottery_name || LOTTERY_TYPES[roundForm.lottery_type],
                    round_date: roundForm.close_date,
                    open_time: formatLocalDateTime(openDateTime),
                    close_time: formatLocalDateTime(closeDateTime),
                    delete_before_minutes: roundForm.delete_before_minutes,
                    delete_after_submit_minutes: roundForm.delete_after_submit_minutes,
                    currency_symbol: roundForm.currency_symbol,
                    currency_name: roundForm.currency_name,
                    set_prices: roundForm.set_prices,
                    notify_close_to_groups: roundForm.notify_close_to_groups
                })
                .eq('id', editingRound.id)

            if (roundError) throw roundError

            const { error: deleteError } = await supabase
                .from('type_limits')
                .delete()
                .eq('round_id', editingRound.id)

            if (deleteError) {
                console.error('Error deleting old limits:', deleteError)
            }

            const validBetTypes = Object.keys(BET_TYPES_BY_LOTTERY[roundForm.lottery_type] || {})
            const typeLimitsData = Object.entries(roundForm.type_limits)
                .filter(([betType, maxAmount]) => validBetTypes.includes(betType))
                .map(([betType, maxAmount]) => {
                    const specificTime = roundForm.type_close_times?.[betType]
                    let typeCloseTime = null
                    if (specificTime) {
                        const specificDateTime = new Date(`${roundForm.close_date}T${specificTime}:00`)
                        typeCloseTime = formatLocalDateTime(specificDateTime)
                    }
                    return {
                        round_id: editingRound.id,
                        bet_type: betType,
                        max_per_number: maxAmount,
                        payout_rate: 0,
                        close_time: typeCloseTime,
                        close_time_behavior: roundForm.type_close_time_behaviors?.[betType] || 'close_immediately'
                    }
                })

            if (typeLimitsData.length > 0) {
                const { error: limitsError } = await supabase
                    .from('type_limits')
                    .insert(typeLimitsData)

                if (limitsError) {
                    console.error('Error inserting limits:', limitsError, 'Data:', typeLimitsData)
                    throw limitsError
                }
            }

            setShowEditModal(false)
            setEditingRound(null)
            fetchData()
            toast.success('อัปเดตงวดสำเร็จ!')

        } catch (error) {
            console.error('Error updating round:', error)
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        } finally {
            setSaving(false)
        }
    }

    // Reopen a closed round by extending close_time
    const handleReopenRound = async (round, e) => {
        e.stopPropagation()
        if (round?.audit_locked_at) {
            toast.error('งวดนี้ถูกล็อกเพื่อตรวจสอบ (อ่านอย่างเดียว) ไม่สามารถเปิดรับใหม่ได้')
            return
        }
        if (round?.status === 'announced' || round?.is_result_announced === true) {
            toast.error('งวดนี้ประกาศผลรางวัลแล้ว ไม่สามารถเปิดรับใหม่ได้')
            return
        }
        try {
            // Extend close_time to end of today (23:59)
            const now = new Date()
            const newCloseTime = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59)

            // Format as ISO string with timezone
            const formatLocalDateTime = (date) => {
                const year = date.getFullYear()
                const month = String(date.getMonth() + 1).padStart(2, '0')
                const day = String(date.getDate()).padStart(2, '0')
                const hours = String(date.getHours()).padStart(2, '0')
                const minutes = String(date.getMinutes()).padStart(2, '0')
                const seconds = String(date.getSeconds()).padStart(2, '0')
                const tzOffset = -date.getTimezoneOffset()
                const tzHours = String(Math.floor(Math.abs(tzOffset) / 60)).padStart(2, '0')
                const tzMinutes = String(Math.abs(tzOffset) % 60).padStart(2, '0')
                const tzSign = tzOffset >= 0 ? '+' : '-'
                return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}${tzSign}${tzHours}:${tzMinutes}`
            }

            const { error } = await supabase
                .from('lottery_rounds')
                .update({
                    close_time: formatLocalDateTime(newCloseTime),
                    status: 'open'
                })
                .eq('id', round.id)

            if (error) throw error

            // Update local state smoothly without full page reload
            const updatedCloseTime = formatLocalDateTime(newCloseTime)
            setRounds(prev => prev.map(r => r.id === round.id ? { ...r, close_time: updatedCloseTime, status: 'open' } : r))
            setSelectedRound(prev => prev?.id === round.id ? { ...prev, close_time: updatedCloseTime, status: 'open' } : prev)
            toast.success('เปิดรับงวดหวยใหม่แล้ว (ถึง 23:59 วันนี้)')
        } catch (error) {
            console.error('Error reopening round:', error)
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        }
    }

    // Get status badge (based on time AND status field)
    const getStatusBadge = (round, showReopenButton = false) => {
        const now = new Date()
        const openTime = new Date(round.open_time)
        const closeTime = new Date(round.close_time)

        const isAnnounced = round.status === 'announced' || round.is_result_announced === true
        const isAuditLocked = Boolean(round.audit_locked_at)

        if (isAuditLocked) {
            return (
                <span
                    className="status-badge"
                    style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.35rem',
                        background: 'rgba(14, 165, 233, 0.18)',
                        color: '#38bdf8',
                        border: '1px solid rgba(56, 189, 248, 0.45)'
                    }}
                >
                    <FiLock /> ตรวจสอบ (อ่านอย่างเดียว)
                </span>
            )
        }

        if (isAnnounced) {
            return <span className="status-badge announced"><FiCheck /> ประกาศผลแล้ว</span>
        }
        // Check if round is closed by dealer (status = 'closed') OR by time
        if (round.status === 'closed' || now > closeTime) {
            return (
                <span className="status-badge closed" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
                    <FiLock /> ปิดรับแล้ว
                    {showReopenButton && !isAnnounced && !isAuditLocked && (
                        <button
                            className="btn-reopen"
                            onClick={(e) => handleReopenRound(round, e)}
                            title="เปิดรับใหม่"
                            style={{
                                background: 'rgba(0, 210, 106, 0.2)',
                                border: 'none',
                                borderRadius: '4px',
                                padding: '2px 6px',
                                cursor: 'pointer',
                                fontSize: '0.7rem',
                                color: 'var(--color-success)',
                                marginLeft: '4px'
                            }}
                        >
                            เปิดใหม่
                        </button>
                    )}
                </span>
            )
        }
        if (now < openTime) {
            return <span className="status-badge pending"><FiClock /> รอเปิดรับ</span>
        }
        return <span className="status-badge open"><FiClock /> เปิดรับอยู่</span>
    }

    // Format time
    const formatTime = (isoString) => {
        return new Date(isoString).toLocaleTimeString('th-TH', {
            hour: '2-digit',
            minute: '2-digit'
        })
    }

    const formatDate = (dateStr) => {
        return new Date(dateStr).toLocaleDateString('th-TH', {
            day: 'numeric',
            month: 'short',
            year: 'numeric'
        })
    }

    return (
        <div className="dealer-page">
            <div className="container">
                <div className="page-header" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
                        <div>
                            <h1><FiFileText /> แดชบอร์ดเจ้ามือ</h1>
                            <p>จัดการงวดหวยและดูรายการที่ส่งเข้ามา</p>
                        </div>
                    </div>

                    {/* Credit Display - Full width, clickable to open topup modal */}
                    {(() => {
                        // Calculate credit level for color coding
                        const availableCredit = dealerCredit?.availableCredit || dealerCredit?.balance || 0
                        const warningThreshold = dealerCredit?.warning_threshold || 1000
                        const isBlocked = dealerCredit?.is_blocked
                        const isCritical = availableCredit <= 0 || isBlocked
                        const isLow = availableCredit > 0 && availableCredit <= warningThreshold
                        const isMedium = availableCredit > warningThreshold && availableCredit <= warningThreshold * 3

                        const bgColor = isCritical ? 'rgba(239, 68, 68, 0.15)' :
                            isLow ? 'rgba(245, 158, 11, 0.15)' :
                                isMedium ? 'rgba(251, 191, 36, 0.1)' :
                                    'rgba(16, 185, 129, 0.15)'
                        const borderColor = isCritical ? 'var(--color-danger)' :
                            isLow ? 'var(--color-warning)' :
                                isMedium ? '#f59e0b' :
                                    'var(--color-success)'
                        const textColor = isCritical ? 'var(--color-danger)' :
                            isLow ? 'var(--color-warning)' :
                                isMedium ? '#f59e0b' :
                                    'var(--color-success)'

                        return (
                            <div
                                className="credit-display card"
                                onClick={() => setShowTopupModal(true)}
                                style={{
                                    padding: '0.75rem 1rem',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    gap: '0.5rem',
                                    width: '100%',
                                    background: bgColor,
                                    border: `1px solid ${borderColor}`,
                                    borderRadius: '8px',
                                    cursor: 'pointer',
                                    transition: 'transform 0.2s, box-shadow 0.2s'
                                }}
                                onMouseEnter={(e) => {
                                    e.currentTarget.style.transform = 'scale(1.01)'
                                    e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.15)'
                                }}
                                onMouseLeave={(e) => {
                                    e.currentTarget.style.transform = 'scale(1)'
                                    e.currentTarget.style.boxShadow = 'none'
                                }}
                            >
                                <div style={{ flex: 1 }}>
                                    <div style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)', marginBottom: '0.15rem' }}>
                                        เครดิตคงเหลือ
                                    </div>
                                    <div style={{
                                        fontSize: '1.35rem',
                                        fontWeight: 'bold',
                                        color: textColor
                                    }}>
                                        ฿{availableCredit.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                                    </div>
                                    {dealerCredit?.pendingDeduction > 0 && (
                                        <div style={{ fontSize: '0.65rem', color: 'var(--color-text-muted)', marginTop: '0.1rem' }}>
                                            รอตัด: ฿{dealerCredit.pendingDeduction.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                                        </div>
                                    )}
                                </div>
                                {isBlocked && (
                                    <div style={{
                                        background: 'var(--color-danger)',
                                        color: 'white',
                                        padding: '0.25rem 0.5rem',
                                        borderRadius: '4px',
                                        fontSize: '0.65rem',
                                        fontWeight: 'bold'
                                    }}>
                                        <FiAlertTriangle style={{ marginRight: '0.25rem' }} />
                                        บล็อค
                                    </div>
                                )}
                                <div style={{
                                    background: 'var(--gradient-gold)',
                                    color: 'var(--text-on-gold)',
                                    border: '1px solid rgba(255, 240, 184, 0.45)',
                                    boxShadow: 'var(--shadow-gold)',
                                    padding: '0.4rem 0.75rem',
                                    borderRadius: '6px',
                                    fontSize: '0.75rem',
                                    fontWeight: 'bold',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '0.25rem',
                                    whiteSpace: 'nowrap'
                                }}>
                                    <FiDollarSign /> เติมเครดิต
                                </div>
                            </div>
                        )
                    })()}
                </div>

                {/* Credit Blocked / Outstanding Debt Warning */}
                {(dealerCredit?.is_blocked || (dealerCredit?.outstanding_debt || 0) > 0) && (
                    <div className="alert alert-danger" style={{
                        marginBottom: '1rem',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                        gap: '0.75rem',
                        padding: '1rem',
                        background: 'rgba(239, 68, 68, 0.15)',
                        border: '1px solid var(--color-danger)',
                        borderRadius: '8px'
                    }}>
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', flex: '1 1 260px' }}>
                            <FiAlertTriangle style={{ fontSize: '1.5rem', color: 'var(--color-danger)', flexShrink: 0, marginTop: '2px' }} />
                            <div>
                                <strong style={{ color: 'var(--color-danger)', display: 'block', marginBottom: '0.2rem' }}>
                                    {(dealerCredit?.outstanding_debt || 0) > 0
                                        ? `มียอดค่าธรรมเนียมระบบค้างชำระ ฿${Number(dealerCredit.outstanding_debt).toLocaleString('th-TH', { minimumFractionDigits: 2 })}`
                                        : 'เครดิตไม่เพียงพอ!'}
                                    {dealerCredit?.is_blocked ? ' — ระงับการรับแทงชั่วคราว' : ''}
                                </strong>
                                <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--color-text-muted)', lineHeight: 1.45 }}>
                                    {(dealerCredit?.outstanding_debt || 0) > 0
                                        ? 'ระบบจะนำเงินที่เติมในครั้งถัดไปหักชำระยอดค้างนี้อัตโนมัติ และจะปลดล็อกให้ใช้งานทันทีเมื่อเติมเครดิตครอบคลุมยอดค้าง'
                                        : 'ระบบถูกบล็อกเนื่องจากเครดิตหมด กรุณาเติมเครดิตเพื่อใช้งานต่อ'}
                                </p>
                                {dealerCredit?.latestDebtDescription && (
                                    <p style={{ margin: '0.35rem 0 0', fontSize: '0.8rem', color: '#fca5a5' }}>
                                        รายละเอียดล่าสุด: {dealerCredit.latestDebtDescription}
                                    </p>
                                )}
                            </div>
                        </div>
                        <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => setShowTopupModal(true)}
                            style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
                        >
                            <FiDollarSign /> เติมเครดิตชำระยอดค้าง
                        </button>
                    </div>
                )}

                {/* Tabs (5 Main Sections) */}
                <div className="dealer-tabs">
                    {/* 1. งวดหวย */}
                    <button
                        className={`tab-btn ${activeTab === 'rounds' ? 'active' : ''}`}
                        onClick={() => setActiveTab('rounds')}
                    >
                        <FiCalendar /> งวดหวย
                    </button>

                    {/* 2. บุคลากร (สมาชิก + เจ้ามือตีออก) */}
                    <button
                        className={`tab-btn ${currentNavGroup === 'members' ? 'active' : ''}`}
                        onClick={() => handleBottomNavSelect('members')}
                    >
                        <FiUsers /> บุคลากร ({members.length + downstreamDealers.filter(d => d.membership_status === 'active').length + upstreamDealers.length})
                    </button>

                    {/* 3. ตั้งค่า (LINE Bot + ออโตเมชัน) */}
                    <button
                        className={`tab-btn ${currentNavGroup === 'lineBot' ? 'active' : ''}`}
                        onClick={() => handleBottomNavSelect('lineBot')}
                    >
                        <FiSettings /> ตั้งค่า
                    </button>

                    {/* 4. แนะนำ */}
                    <button
                        className={`tab-btn ${activeTab === 'referral' ? 'active' : ''}`}
                        onClick={() => setActiveTab('referral')}
                    >
                        <FiShare2 /> แนะนำ
                    </button>

                    {/* 5. โปรไฟล์ */}
                    <button
                        className={`tab-btn ${activeTab === 'profile' ? 'active' : ''}`}
                        onClick={() => setActiveTab('profile')}
                    >
                        <FiUser /> โปรไฟล์
                    </button>
                </div>

                {/* Tab Content */}
                <div className="dealer-content">
                    {/* In-page Sub-Tabs for Members and LINE Bot groups */}
                    <DealerSubTabsNav
                        currentGroup={currentNavGroup}
                        activeTab={activeTab}
                        onSelectSubTab={(subTab) => setActiveTab(subTab)}
                        membersCount={members.length + downstreamDealers.filter(d => d.membership_status === 'active').length}
                        upstreamCount={upstreamDealers.length}
                    />
                    {activeTab === 'rounds' && (() => {
                        // Filter rounds based on selected tab
                        const openRounds = rounds.filter(r => isRoundOpen(r))
                        const closedRounds = rounds.filter(r => !isRoundOpen(r))
                        const availableClosedLotteryTypes = getAvailableClosedLotteryTypes(closedRounds)
                        const filteredClosedRounds = filterClosedRounds(closedRounds, closedLotteryTypeFilter)
                        const displayedRounds = roundsTab === 'open' ? openRounds : filteredClosedRounds
                        const focusedRound = (roundsTab !== 'history' && expandedRoundId)
                            ? (displayedRounds.find(r => r.id === expandedRoundId) || null)
                            : null
                        const roundsToRender = focusedRound ? [focusedRound] : displayedRounds

                        return (
                            <div className={`rounds-section ${focusedRound ? 'dealer-focus-workspace' : ''}`}>
                                {focusedRound ? (
                                    <div className="dealer-workspace-bar">
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                                            {!showMasterSidebar && (
                                                <button
                                                    type="button"
                                                    className="btn btn-outline btn-sm dealer-workspace-sidebar-toggle"
                                                    onClick={() => setShowMasterSidebar(true)}
                                                    title="แสดงแถบรายชื่องวดด้านซ้าย"
                                                >
                                                    <FiSidebar /> แถบงวด
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                className="btn btn-outline btn-sm dealer-workspace-back-btn"
                                                onClick={() => setExpandedRoundId(null)}
                                            >
                                                <FiArrowLeft /> กลับหน้างวดทั้งหมด
                                            </button>
                                        </div>

                                        <div className="dealer-workspace-bar-right">
                                            {displayedRounds.length > 1 && (
                                                <div className="dealer-workspace-switcher">
                                                    <span className="dealer-workspace-switcher-label">สลับงวด:</span>
                                                    <select
                                                        value={focusedRound.id}
                                                        onChange={(e) => setExpandedRoundId(e.target.value)}
                                                        aria-label="สลับงวดหวย"
                                                    >
                                                        {displayedRounds.map(r => (
                                                            <option key={r.id} value={r.id}>
                                                                {r.lottery_name || (typeof LOTTERY_TYPES[r.lottery_type] === 'string' ? LOTTERY_TYPES[r.lottery_type] : LOTTERY_TYPES[r.lottery_type]?.name) || r.lottery_type} ({formatDate(r.close_time || r.round_date)})
                                                            </option>
                                                        ))}
                                                    </select>
                                                </div>
                                            )}
                                            <span className={`dealer-workspace-scope-pill ${roundsTab === 'open' ? 'open' : 'closed'}`}>
                                                {roundsTab === 'open' ? `เปิดอยู่ (${openRounds.length})` : `ปิดแล้ว (${filteredClosedRounds.length})`}
                                            </span>
                                        </div>
                                    </div>
                                ) : (
                                    <>
                                        {/* Compact Header: Title + Create Button in one row */}
                                        <div className="section-header dealer-rounds-compact-header">
                                            <h2>งวดหวยทั้งหมด</h2>
                                            <button
                                                type="button"
                                                className="btn btn-primary btn-sm"
                                                onClick={handleOpenCreateModal}
                                            >
                                                <FiPlus /> สร้างงวดใหม่
                                            </button>
                                        </div>

                                        {/* Sub-tabs for Open/Closed/History Rounds */}
                                        <div className="rounds-sub-tabs">
                                            <button
                                                className={`sub-tab-btn ${roundsTab === 'open' ? 'active' : ''}`}
                                                onClick={() => setRoundsTab('open')}
                                            >
                                                งวดที่เปิดอยู่ ({openRounds.length})
                                            </button>
                                            <button
                                                className={`sub-tab-btn ${roundsTab === 'closed' ? 'active' : ''}`}
                                                onClick={() => setRoundsTab('closed')}
                                            >
                                                งวดที่ปิดแล้ว ({filteredClosedRounds.length})
                                            </button>
                                            <button
                                                className={`sub-tab-btn ${roundsTab === 'history' ? 'active' : ''}`}
                                                onClick={() => {
                                                    setRoundsTab('history')
                                                    const hasCachedHistory = roundHistory.length > 0
                                                    if (!hasCachedHistory || (Date.now() - historyLastFetchedRef.current > 15000)) {
                                                        fetchRoundHistory(hasCachedHistory)
                                                    }
                                                }}
                                            >
                                                ประวัติ
                                            </button>
                                        </div>

                                        {/* Filter bar for closed rounds */}
                                        {roundsTab === 'closed' && closedRounds.length > 0 && (
                                            <div className="history-filters-bar closed-rounds-filter-bar">
                                                <div className="history-filter-item closed-rounds-filter-item">
                                                    <label>🎯 ประเภทหวย:</label>
                                                    <select
                                                        className="form-control"
                                                        value={closedLotteryTypeFilter}
                                                        onChange={e => setClosedLotteryTypeFilter(e.target.value)}
                                                    >
                                                        <option value="all">หวยทุกประเภท</option>
                                                        {availableClosedLotteryTypes.map(type => (
                                                            <option key={type} value={type}>
                                                                {LOTTERY_TYPES[type] || type}
                                                            </option>
                                                        ))}
                                                    </select>
                                                </div>
                                            </div>
                                        )}
                                    </>
                                )}

                                {/* Rounds List or History */}
                                {roundsTab === 'history' ? (
                                    // History Tab Content
                                    historyLoading ? (
                                        <div className="loading-state">
                                            <div className="spinner"></div>
                                        </div>
                                    ) : roundHistory.length === 0 ? (
                                        <div className="empty-state card">
                                            <FiCalendar className="empty-icon" />
                                            <h3>ไม่มีประวัติงวดหวย</h3>
                                            <p>ประวัติจะแสดงเมื่อคุณลบงวดหวยที่ปิดแล้ว</p>
                                        </div>
                                    ) : (
                                        <div className="history-tab-container">
                                            {/* Filters Bar: Month, Lottery Type, Settlement Status & Sender Search */}
                                            <div className="history-filters-bar">
                                                <div className="history-filter-item">
                                                    <label>📅 เลือกเดือน:</label>
                                                    <select
                                                        className="form-control"
                                                        value={historyMonthFilter}
                                                        onChange={e => setHistoryMonthFilter(e.target.value)}
                                                    >
                                                        <option value="all">ทุกเดือน</option>
                                                        {availableHistoryMonths.map(ym => (
                                                            <option key={ym} value={ym}>{formatMonthLabel(ym)}</option>
                                                        ))}
                                                    </select>
                                                </div>
                                                <div className="history-filter-item">
                                                    <label>🎯 ประเภทหวย:</label>
                                                    <select
                                                        className="form-control"
                                                        value={historyTypeFilter}
                                                        onChange={e => setHistoryTypeFilter(e.target.value)}
                                                    >
                                                        <option value="all">ทุกประเภทหวย</option>
                                                        {availableHistoryTypes.map(type => (
                                                            <option key={type} value={type}>{LOTTERY_TYPES[type] || type}</option>
                                                        ))}
                                                    </select>
                                                </div>
                                                <div className="history-filter-item">
                                                    <label>💳 สถานะชำระ:</label>
                                                    <select
                                                        className="form-control"
                                                        value={historySettlementFilter}
                                                        onChange={e => setHistorySettlementFilter(e.target.value)}
                                                    >
                                                        <option value="all">ทั้งหมด</option>
                                                        <option value="settled">ชำระครบแล้ว</option>
                                                        <option value="pending">ยังค้างชำระ</option>
                                                    </select>
                                                </div>
                                                <div className="history-filter-item search-item">
                                                    <label>👤 ผู้ส่งเลข:</label>
                                                    <div className="history-search-wrapper">
                                                        <FiSearch className="history-search-icon" />
                                                        <input
                                                            type="text"
                                                            className="form-control history-search-input"
                                                            placeholder="ค้นชื่อ, ชื่อไลน์, รหัส 5 ตัว..."
                                                            value={historySenderSearch}
                                                            onChange={e => setHistorySenderSearch(e.target.value)}
                                                        />
                                                        {historySenderSearch && (
                                                            <button
                                                                type="button"
                                                                className="history-search-clear-btn"
                                                                onClick={() => setHistorySenderSearch('')}
                                                                title="ล้างคำค้นหา"
                                                            >
                                                                ✕
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>

                                            {/* Aggregated Profit / Stats Summary Box */}
                                            <div className="history-summary-stats-container" style={{ display: "flex", flexDirection: "column", gap: "0.75rem", marginBottom: "1rem" }}>
                                                {/* Header Bar: Selected Count & Net Profit */}
                                                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", background: "rgba(255, 193, 7, 0.08)", padding: "0.75rem 1.25rem", borderRadius: "10px", border: "1px solid rgba(255, 193, 7, 0.2)", flexWrap: "wrap", gap: "0.5rem" }}>
                                                    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                                                        <span style={{ fontSize: "0.85rem", color: "var(--color-text-muted)" }}>จำนวนงวดที่เลือก:</span>
                                                        <span style={{ fontSize: "1.05rem", fontWeight: 700, color: "var(--color-warning)" }}>{filteredRoundHistory.length} งวด</span>
                                                        {historySettlementFilter !== 'all' && (
                                                            <span style={{
                                                                fontSize: "0.75rem",
                                                                background: historySettlementFilter === 'settled' ? "rgba(16, 185, 129, 0.15)" : "rgba(245, 158, 11, 0.15)",
                                                                color: historySettlementFilter === 'settled' ? "var(--color-success, #10b981)" : "var(--color-warning, #f59e0b)",
                                                                border: `1px solid ${historySettlementFilter === 'settled' ? "rgba(16, 185, 129, 0.3)" : "rgba(245, 158, 11, 0.3)"}`,
                                                                padding: "0.15rem 0.5rem",
                                                                borderRadius: "12px",
                                                                marginLeft: "0.25rem",
                                                                display: "inline-flex",
                                                                alignItems: "center",
                                                                gap: "0.25rem"
                                                            }}>
                                                                สถานะ: {historySettlementFilter === 'settled' ? 'ชำระครบแล้ว' : 'ยังค้างชำระ'}
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setHistorySettlementFilter('all')}
                                                                    style={{
                                                                        background: 'none',
                                                                        border: 'none',
                                                                        color: 'inherit',
                                                                        cursor: 'pointer',
                                                                        padding: 0,
                                                                        marginLeft: '2px',
                                                                        fontSize: '0.75rem',
                                                                        lineHeight: 1
                                                                    }}
                                                                    title="ล้างตัวกรองสถานะ"
                                                                >
                                                                    ✕
                                                                </button>
                                                            </span>
                                                        )}
                                                        {historySenderSearch && (
                                                            <span style={{ fontSize: "0.75rem", background: "rgba(255, 193, 7, 0.15)", color: "var(--color-warning)", padding: "0.15rem 0.5rem", borderRadius: "12px", marginLeft: "0.25rem" }}>
                                                                กรองผู้ส่ง: {historySenderSearch}
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
                                                        <span style={{ fontSize: "0.9rem", fontWeight: 600 }}>💵 กำไรสุทธิ:</span>
                                                        <span style={{ fontSize: "1.2rem", fontWeight: 800, color: historyTotals.profit > 0 ? "var(--color-success)" : (historyTotals.profit < 0 ? "var(--color-danger)" : "var(--color-text-muted)") }}>
                                                            {historyTotals.profit > 0 ? "+฿" : (historyTotals.profit < 0 ? "-฿" : "฿")}{Math.abs(Math.round(historyTotals.profit)).toLocaleString()}
                                                        </span>
                                                    </div>
                                                </div>

                                                {/* Two Breakdown Cards: Incoming (ยอดรับ) & Outgoing (ยอดส่ง/ตีออก) */}
                                                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "0.75rem" }}>
                                                    {/* Incoming Card (ยอดรับจากสมาชิก) */}
                                                    <div style={{ background: "rgba(16, 185, 129, 0.08)", padding: "0.85rem 1rem", borderRadius: "10px", border: "1px solid rgba(16, 185, 129, 0.2)" }}>
                                                        <div style={{ fontSize: "0.85rem", fontWeight: 700, color: "var(--color-success)", marginBottom: "0.6rem", display: "flex", justifyContent: "space-between" }}>
                                                            <span>🟢 ยอดรับ (จากสมาชิก)</span>
                                                            <span style={{ color: historyTotals.incoming_profit > 0 ? "var(--color-success)" : (historyTotals.incoming_profit < 0 ? "var(--color-danger)" : "var(--color-text-muted)") }}>
                                                                กำไร: {historyTotals.incoming_profit > 0 ? "+฿" : (historyTotals.incoming_profit < 0 ? "-฿" : "฿")}{Math.abs(Math.round(historyTotals.incoming_profit)).toLocaleString()}
                                                            </span>
                                                        </div>
                                                        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: "0.35rem", textAlign: "center", fontSize: "0.75rem" }}>
                                                            <div>
                                                                <div style={{ color: "var(--color-text-muted)", fontSize: "0.7rem", whiteSpace: "nowrap" }}>ยอดรวมส่ง</div>
                                                                <div style={{ fontWeight: 700, fontSize: "0.84rem", whiteSpace: "nowrap" }}>฿{historyTotals.total_amount.toLocaleString()}</div>
                                                            </div>
                                                            <div>
                                                                <div style={{ color: "var(--color-text-muted)", fontSize: "0.7rem", whiteSpace: "nowrap" }}>ค่าคอมรวม</div>
                                                                <div style={{ fontWeight: 700, fontSize: "0.84rem", color: "var(--color-warning)", whiteSpace: "nowrap" }}>฿{Math.round(historyTotals.total_commission).toLocaleString()}</div>
                                                            </div>
                                                            {(() => {
                                                                const inNet = Math.round(historyTotals.total_amount - historyTotals.total_commission)
                                                                return (
                                                                    <div>
                                                                        <div style={{ color: "var(--color-text-muted)", fontSize: "0.7rem", whiteSpace: "nowrap" }}>เหลือสุทธิ</div>
                                                                        <div style={{ fontWeight: 700, fontSize: "0.84rem", color: inNet >= 0 ? "var(--color-success)" : "var(--color-danger)", whiteSpace: "nowrap" }}>
                                                                            {inNet > 0 ? "+฿" : (inNet < 0 ? "-฿" : "฿")}{Math.abs(inNet).toLocaleString()}
                                                                        </div>
                                                                    </div>
                                                                )
                                                            })()}
                                                            <div>
                                                                <div style={{ color: "var(--color-text-muted)", fontSize: "0.7rem", whiteSpace: "nowrap" }}>จ่ายรวม</div>
                                                                <div style={{ fontWeight: 700, fontSize: "0.84rem", color: "var(--color-danger)", whiteSpace: "nowrap" }}>฿{historyTotals.total_payout.toLocaleString()}</div>
                                                            </div>
                                                        </div>
                                                    </div>

                                                    {/* Outgoing Card (ยอดส่งตีออกให้เจ้ามือ) */}
                                                    <div style={{ background: "rgba(239, 68, 68, 0.08)", padding: "0.85rem 1rem", borderRadius: "10px", border: "1px solid rgba(239, 68, 68, 0.2)" }}>
                                                        <div style={{ fontSize: "0.85rem", fontWeight: 700, color: "#ef4444", marginBottom: "0.6rem", display: "flex", justifyContent: "space-between" }}>
                                                            <span>🔴 ยอดส่ง (ตีออกให้เจ้ามือ)</span>
                                                            <span style={{ color: historyTotals.outgoing_profit > 0 ? "var(--color-success)" : (historyTotals.outgoing_profit < 0 ? "#ef4444" : "var(--color-text-muted)") }}>
                                                                กำไร: {historyTotals.outgoing_profit > 0 ? "+฿" : (historyTotals.outgoing_profit < 0 ? "-฿" : "฿")}{Math.abs(Math.round(historyTotals.outgoing_profit)).toLocaleString()}
                                                            </span>
                                                        </div>
                                                        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: "0.35rem", textAlign: "center", fontSize: "0.75rem" }}>
                                                            <div>
                                                                <div style={{ color: "var(--color-text-muted)", fontSize: "0.7rem", whiteSpace: "nowrap" }}>ยอดตีออก</div>
                                                                <div style={{ fontWeight: 700, fontSize: "0.84rem", color: historyTotals.transferred_amount > 0 ? "#ef4444" : "inherit", whiteSpace: "nowrap" }}>
                                                                    {historyTotals.transferred_amount > 0 ? '-฿' : '฿'}{historyTotals.transferred_amount.toLocaleString()}
                                                                </div>
                                                            </div>
                                                            <div>
                                                                <div style={{ color: "var(--color-text-muted)", fontSize: "0.7rem", whiteSpace: "nowrap" }}>ค่าคอมได้รับ</div>
                                                                <div style={{ fontWeight: 700, fontSize: "0.84rem", color: historyTotals.upstream_commission > 0 ? "var(--color-success)" : "inherit", whiteSpace: "nowrap" }}>
                                                                    {historyTotals.upstream_commission > 0 ? '+฿' : '฿'}{Math.round(historyTotals.upstream_commission).toLocaleString()}
                                                                </div>
                                                            </div>
                                                            {(() => {
                                                                const outNet = Math.round(historyTotals.upstream_commission - historyTotals.transferred_amount)
                                                                return (
                                                                    <div>
                                                                        <div style={{ color: "var(--color-text-muted)", fontSize: "0.7rem", whiteSpace: "nowrap" }}>เหลือสุทธิ</div>
                                                                        <div style={{ fontWeight: 700, fontSize: "0.84rem", color: outNet > 0 ? "var(--color-success)" : (outNet < 0 ? "#ef4444" : "inherit"), whiteSpace: "nowrap" }}>
                                                                            {outNet > 0 ? '+฿' : (outNet < 0 ? '-฿' : '฿')}{Math.abs(outNet).toLocaleString()}
                                                                        </div>
                                                                    </div>
                                                                )
                                                            })()}
                                                            <div>
                                                                <div style={{ color: "var(--color-text-muted)", fontSize: "0.7rem", whiteSpace: "nowrap" }}>รับคืนรางวัล</div>
                                                                <div style={{ fontWeight: 700, fontSize: "0.84rem", color: historyTotals.upstream_winnings > 0 ? "var(--color-success)" : "inherit", whiteSpace: "nowrap" }}>
                                                                    {historyTotals.upstream_winnings > 0 ? '+฿' : '฿'}{historyTotals.upstream_winnings.toLocaleString()}
                                                                </div>
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                            {/* History Cards List */}
                                            {filteredRoundHistory.length === 0 ? (
                                                <div className="empty-state card" style={{ padding: '2rem', textAlign: 'center' }}>
                                                    <p style={{ color: 'var(--color-text-muted)', marginBottom: historySenderSearch ? '0.75rem' : 0 }}>
                                                        {historySenderSearch
                                                            ? `ไม่พบประวัติงวดหวยที่ "${historySenderSearch}" ส่งเลข`
                                                            : 'ไม่พบประวัติหวยที่ตรงกับเงื่อนไขการค้นหา'}
                                                    </p>
                                                    {historySenderSearch && (
                                                        <button
                                                            className="btn btn-secondary"
                                                            style={{ fontSize: '0.8rem', padding: '0.35rem 0.85rem' }}
                                                            onClick={() => setHistorySenderSearch('')}
                                                        >
                                                            ล้างคำค้นหาผู้ส่งเลข
                                                        </button>
                                                    )}
                                                </div>
                                            ) : (
                                                <div className="history-list" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                                                    {filteredRoundHistory.map((history, cardIdx) => {
                                                        const isExpanded = expandedHistoryId === history.id
                                                        const isHeaderFocused = keyboardNavTarget?.cardIndex === cardIdx && keyboardNavTarget?.section === 'header'
                                                        const details = historyDetails[history.id]
                                                        const { userHistories: uHist, payments: allPayments } = getRoundUserHistoriesAndPayments(history)
                                                        const { effectiveTransfers, allUpstreamPayments } = getRoundTransfersAndPayments(history)
                                                        const senderQuery = historySenderSearch.trim().toLowerCase()

                                                        let hInAmt = 0
                                                        let hInComm = 0
                                                        let hInPay = 0
                                                        let hInProfit = 0
                                                        let hOutAmt = 0
                                                        let hOutComm = 0
                                                        let hOutWin = 0
                                                        let hOutProfit = 0
                                                        let cardProfit = 0
                                                        let isSettled = false
                                                        let hasActivity = false
                                                        let settlementDetails = null

                                                        if (senderQuery) {
                                                            let matchingMembers = uHist.filter(uh => isMemberMatch(uh, senderQuery))
                                                            let matchingTransfers = effectiveTransfers.filter(t => isUpstreamMatch(t, senderQuery))

                                                            if (historySettlementFilter === 'settled') {
                                                                matchingMembers = matchingMembers.filter(uh => isUhSettled(uh, allPayments))
                                                                matchingTransfers = matchingTransfers.filter(t => isTransferSettled(t, allUpstreamPayments, effectiveTransfers.length))
                                                            } else if (historySettlementFilter === 'pending') {
                                                                matchingMembers = matchingMembers.filter(uh => !isUhSettled(uh, allPayments))
                                                                matchingTransfers = matchingTransfers.filter(t => !isTransferSettled(t, allUpstreamPayments, effectiveTransfers.length))
                                                            }

                                                            matchingMembers.forEach(uh => {
                                                                const amt = Number(uh.total_amount || 0)
                                                                const comm = (uh.total_commission !== undefined && uh.total_commission !== null)
                                                                    ? Number(uh.total_commission)
                                                                    : (amt > 0 ? Math.round(amt * 0.20) : 0)
                                                                const win = Number(uh.total_winnings || 0)
                                                                hInAmt += amt
                                                                hInComm += comm
                                                                hInPay += win
                                                            })
                                                            hInProfit = hInAmt - hInComm - hInPay

                                                            matchingTransfers.forEach(t => {
                                                                const amt = Number(t.amount || 0)
                                                                const comm = Number(t.commission_earned || 0)
                                                                const win = Number(t.winnings || 0)
                                                                hOutAmt += amt
                                                                hOutComm += comm
                                                                hOutWin += win
                                                            })
                                                            hOutProfit = -hOutAmt + hOutComm + hOutWin
                                                            cardProfit = hInProfit + hOutProfit

                                                            let cardMemberOwes = 0
                                                            let cardDealerOwes = 0
                                                            let allMembersSettled = true
                                                            matchingMembers.forEach(uh => {
                                                                const mPayments = (allPayments || []).filter(p => p.user_id === uh.user_id)
                                                                const comm = (uh.total_commission !== undefined && uh.total_commission !== null)
                                                                    ? Number(uh.total_commission)
                                                                    : (Number(uh.total_amount || 0) > 0 ? Math.round(Number(uh.total_amount) * 0.20) : 0)
                                                                const initBal = calculateMemberInitialBalance({ ...uh, total_commission: comm })
                                                                const currBal = calculateMemberCurrentBalance(initBal, mPayments)
                                                                if (currBal > 0.01) {
                                                                    cardMemberOwes += currBal
                                                                    allMembersSettled = false
                                                                } else if (currBal < -0.01) {
                                                                    cardDealerOwes += Math.abs(currBal)
                                                                    allMembersSettled = false
                                                                }
                                                            })

                                                            let cardDealerOwesUpstream = 0
                                                            let cardUpstreamOwesDealer = 0
                                                            let allTransfersSettled = true
                                                            matchingTransfers.forEach(t => {
                                                                const upstreamName = t.dealerName || "เจ้ามือ"
                                                                const upPayments = filterUpstreamPaymentsForTransfer(allUpstreamPayments || [], upstreamName, effectiveTransfers.length || 1)
                                                                const initBal = calculateUpstreamInitialBalance(t)
                                                                const currBal = calculateUpstreamCurrentBalance(initBal, upPayments)
                                                                if (currBal > 0.01) {
                                                                    cardDealerOwesUpstream += currBal
                                                                    allTransfersSettled = false
                                                                } else if (currBal < -0.01) {
                                                                    cardUpstreamOwesDealer += Math.abs(currBal)
                                                                    allTransfersSettled = false
                                                                }
                                                            })

                                                            const netOutstanding = (cardMemberOwes - cardDealerOwes) + (cardUpstreamOwesDealer - cardDealerOwesUpstream)
                                                            hasActivity = (matchingMembers.length > 0 || matchingTransfers.length > 0 || hInAmt > 0 || hOutAmt > 0)
                                                            isSettled = hasActivity && allMembersSettled && allTransfersSettled

                                                            settlementDetails = {
                                                                isSettled,
                                                                hasActivity,
                                                                netOutstanding,
                                                                memberOwesDealer: cardMemberOwes,
                                                                dealerOwesMember: cardDealerOwes,
                                                                dealerOwesUpstream: cardDealerOwesUpstream,
                                                                upstreamOwesDealer: cardUpstreamOwesDealer
                                                            }
                                                        } else {
                                                            hInAmt = history.total_amount || 0
                                                            hInComm = history.total_commission || 0
                                                            hInPay = history.total_payout || 0

                                                            if (uHist.length > 0) {
                                                                hInComm = uHist.reduce((sum, u) => sum + (u.total_commission || 0), 0)
                                                                hInPay = uHist.reduce((sum, u) => sum + (u.total_winnings || 0), 0)
                                                            } else if (!hInComm && hInAmt > 0) {
                                                                hInComm = Math.round(hInAmt * 0.20)
                                                            }

                                                            hInProfit = hInAmt - hInComm - hInPay

                                                            if (effectiveTransfers.length > 0) {
                                                                hOutAmt = effectiveTransfers.reduce((sum, t) => sum + (t.amount || 0), 0)
                                                                hOutComm = effectiveTransfers.reduce((sum, t) => sum + (t.commission_earned || 0), 0)
                                                                hOutWin = effectiveTransfers.reduce((sum, t) => sum + (t.winnings || 0), 0)
                                                            } else {
                                                                hOutAmt = history.transferred_amount || 0
                                                                const isThaiHistory = String(history.lottery_type || '').toLowerCase().includes('thai')
                                                                const outCommFallback = Number(history.upstream_commission || 0) > 0
                                                                    ? Number(history.upstream_commission)
                                                                    : (hOutAmt > 0 ? Math.round(hOutAmt * (isThaiHistory ? 0.30 : (25 / 120))) : 0)
                                                                hOutComm = outCommFallback
                                                                hOutWin = history.upstream_winnings || 0
                                                            }

                                                            hOutProfit = -hOutAmt + hOutComm + hOutWin
                                                            cardProfit = hInProfit + hOutProfit
                                                            settlementDetails = getRoundSettlementDetails(history)
                                                            isSettled = settlementDetails.isSettled
                                                            hasActivity = settlementDetails.hasActivity || (Number(history.total_entries || 0) > 0) || (Number(history.total_amount || 0) > 0) || (Number(history.transferred_amount || 0) > 0) || (effectiveTransfers.length > 0)
                                                        }
                                                        return (
                                                            <div
                                                                key={history.id}
                                                                className={`round-accordion-item ${history.lottery_type} ${isSettled ? 'settled-round' : ''} ${isHeaderFocused ? 'keyboard-focused' : ''}`}
                                                                style={{
                                                                    borderRadius: '10px',
                                                                    overflow: 'hidden',
                                                                    border: isHeaderFocused
                                                                        ? '1px solid #facc15'
                                                                        : (isSettled ? '1px solid rgba(16, 185, 129, 0.45)' : '1px solid var(--color-border)'),
                                                                    borderLeft: isSettled
                                                                        ? '4px solid #10b981'
                                                                        : (isHeaderFocused ? '1px solid #facc15' : undefined),
                                                                    background: isSettled ? 'rgba(6, 78, 59, 0.12)' : 'var(--color-surface)',
                                                                    boxShadow: isHeaderFocused
                                                                        ? '0 0 0 1.5px rgba(250, 204, 21, 0.75), 0 2px 14px rgba(250, 204, 21, 0.22)'
                                                                        : (isSettled ? '0 4px 18px -4px rgba(16, 185, 129, 0.18)' : undefined),
                                                                    transition: 'all 0.25s ease'
                                                                }}
                                                            >
                                                                {/* Accordion Header - Clickable */}
                                                                <div
                                                                    className={`round-accordion-header ${isSettled ? 'settled-header' : ''} ${isHeaderFocused ? 'keyboard-focused' : ''}`}
                                                                    data-keyboard-target={`card-${cardIdx}-header`}
                                                                    onClick={() => {
                                                                        setKeyboardNavTarget({ cardIndex: cardIdx, section: 'header', rowIndex: null })
                                                                        toggleExpandHistory(history)
                                                                    }}
                                                                    style={{
                                                                        cursor: 'pointer',
                                                                        display: 'flex',
                                                                        alignItems: 'center',
                                                                        justifyContent: 'space-between',
                                                                        flexWrap: 'wrap',
                                                                        gap: '0.75rem',
                                                                        background: isSettled
                                                                            ? 'linear-gradient(135deg, rgba(16, 185, 129, 0.15) 0%, rgba(6, 78, 59, 0.22) 100%)'
                                                                            : undefined,
                                                                        borderBottom: isSettled && isExpanded ? '1px solid rgba(16, 185, 129, 0.25)' : undefined
                                                                    }}
                                                                >
                                                                    <div className="round-info" style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                                                        <span style={{ color: 'var(--color-text-muted)', transition: 'transform 0.2s', transform: isExpanded ? 'rotate(90deg)' : 'rotate(0deg)', display: 'inline-flex' }}>
                                                                            <FiChevronRight size={18} />
                                                                        </span>
                                                                        <div className="round-details" style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                                                                            <div style={{ display: 'flex', alignItems: 'center' }}>
                                                                                <span className="round-name" style={{ fontWeight: 600 }}>
                                                                                    {LOTTERY_TYPES[history.lottery_type] || history.lottery_name || history.lottery_type}
                                                                                </span>
                                                                                <button
                                                                                    title="ลบประวัติงวดนี้"
                                                                                    onClick={(e) => {
                                                                                        e.stopPropagation();
                                                                                        setDeleteHistoryItem(history);
                                                                                    }}
                                                                                    style={{
                                                                                        background: 'none',
                                                                                        border: 'none',
                                                                                        color: '#ef4444',
                                                                                        cursor: 'pointer',
                                                                                        padding: '0.15rem 0.35rem',
                                                                                        borderRadius: '4px',
                                                                                        display: 'inline-flex',
                                                                                        alignItems: 'center',
                                                                                        justifyContent: 'center',
                                                                                        marginLeft: '0.25rem',
                                                                                        marginRight: '0.15rem',
                                                                                        transition: 'background 0.2s'
                                                                                    }}
                                                                                    onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(239, 68, 68, 0.15)'}
                                                                                    onMouseLeave={(e) => e.currentTarget.style.background = 'none'}
                                                                                >
                                                                                    <FiTrash2 size={16} />
                                                                                </button>
                                                                                {(() => {
                                                                                    const targetRound = rounds.find(r =>
                                                                                        r.id === history.round_id ||
                                                                                        r.id === history.id ||
                                                                                        (r.lottery_type === history.lottery_type && (getRoundCloseDate(r) === getRoundCloseDate(history) || r.round_date === history.round_date))
                                                                                    );
                                                                                    if (!targetRound) return null;
                                                                                    const syncTargetId = targetRound.id;
                                                                                    const isSyncing = Boolean(syncingRoundIds[syncTargetId] || (history.id && syncingRoundIds[history.id]) || (history.round_id && syncingRoundIds[history.round_id]));
                                                                                    return (
                                                                                        <button
                                                                                            key={`sync-btn-${history.id || targetRound.id}`}
                                                                                            title={isSyncing ? "กำลังซิงค์ยอดเข้าประวัติ..." : "ซิงค์ยอดจากงวดจริงเข้าประวัติ"}
                                                                                            disabled={isSyncing}
                                                                                            onClick={(e) => {
                                                                                                e.stopPropagation();
                                                                                                handleSyncRoundToHistory(syncTargetId, false, history.id);
                                                                                            }}
                                                                                            style={{
                                                                                                background: isSyncing ? 'rgba(59, 130, 246, 0.25)' : 'none',
                                                                                                border: 'none',
                                                                                                color: isSyncing ? '#60a5fa' : '#3b82f6',
                                                                                                cursor: isSyncing ? 'not-allowed' : 'pointer',
                                                                                                padding: '0.15rem 0.35rem',
                                                                                                borderRadius: '4px',
                                                                                                display: 'inline-flex',
                                                                                                alignItems: 'center',
                                                                                                justifyContent: 'center',
                                                                                                marginLeft: '0.15rem',
                                                                                                marginRight: '0.15rem',
                                                                                                transition: 'background 0.2s',
                                                                                                opacity: isSyncing ? 0.8 : 1
                                                                                            }}
                                                                                            onMouseEnter={(e) => { if (!isSyncing) e.currentTarget.style.background = 'rgba(59, 130, 246, 0.15)' }}
                                                                                            onMouseLeave={(e) => { if (!isSyncing) e.currentTarget.style.background = 'none' }}
                                                                                        >
                                                                                            <FiRefreshCw
                                                                                                size={15}
                                                                                                className={isSyncing ? 'spin' : ''}
                                                                                                style={{ animation: isSyncing ? 'spin 1s linear infinite' : 'none' }}
                                                                                            />
                                                                                        </button>
                                                                                    );
                                                                                })()}
                                                                                {isSettled ? (
                                                                                    <span
                                                                                        className="settled-status-badge settled"
                                                                                        title="งวดนี้ยอดคงค้างเป็น 0 ทุกรายการแล้ว (เคลียร์ครบเรียบร้อย)"
                                                                                    >
                                                                                        <FiCheck size={12} />
                                                                                        <span>เคลียร์ครบแล้ว</span>
                                                                                    </span>
                                                                                ) : hasActivity ? (
                                                                                    <span
                                                                                        className="settled-status-badge pending"
                                                                                        title="งวดนี้ยังมีรายการค้างชำระ"
                                                                                    >
                                                                                        <span>มียอดค้าง</span>
                                                                                    </span>
                                                                                ) : null}
                                                                            </div>
                                                                            <div className="round-date" style={{ color: 'var(--color-text-muted)', fontSize: '0.8rem', display: 'flex', alignItems: 'center', gap: '0.35rem', margin: 0 }}>
                                                                                <FiCalendar size={13} /> {formatDate(getRoundCloseDate(history) || history.close_time || history.round_date)}
                                                                            </div>
                                                                            {renderHistoryWinningPills(history)}
                                                                        </div>
                                                                    </div>
                                                                    <div className="history-stats-column">
                                                                        {/* Row 1: Incoming (ยอดรับจากสมาชิก) */}
                                                                        <div className="history-stats incoming-stats">
                                                                            <div className="history-stat-box">
                                                                                <div className="stat-label">ยอดรับ</div>
                                                                                <div className="stat-value">฿{(hInAmt || 0).toLocaleString()}</div>
                                                                            </div>
                                                                            <div className="history-stat-box">
                                                                                <div className="stat-label">ค่าคอม</div>
                                                                                <div className="stat-value">฿{Math.round(hInComm || 0).toLocaleString()}</div>
                                                                            </div>
                                                                            {(() => {
                                                                                const hInNet = Math.round((hInAmt || 0) - (hInComm || 0))
                                                                                return (
                                                                                    <div className="history-stat-box">
                                                                                        <div className="stat-label">เหลือสุทธิ</div>
                                                                                        <div className={`stat-value ${hInNet > 0 ? 'positive' : (hInNet < 0 ? 'pay' : '')}`}>
                                                                                            {hInNet > 0 ? '+' : (hInNet < 0 ? '-' : '')}฿{Math.abs(hInNet).toLocaleString()}
                                                                                        </div>
                                                                                    </div>
                                                                                )
                                                                            })()}
                                                                            <div className="history-stat-box">
                                                                                <div className="stat-label">จ่ายรางวัล</div>
                                                                                <div className="stat-value pay">฿{Math.round(hInPay || 0).toLocaleString()}</div>
                                                                            </div>
                                                                            <div className="history-stat-box">
                                                                                <div className="stat-label">กำไร</div>
                                                                                <div className={`stat-value profit ${hInProfit > 0 ? 'positive' : (hInProfit < 0 ? 'negative' : '')}`}>
                                                                                    {hInProfit > 0 ? '+' : ''}฿{Math.round(hInProfit).toLocaleString()}
                                                                                </div>
                                                                            </div>
                                                                        </div>

                                                                        {/* Row 2: Outgoing (ยอดส่งตีออกให้เจ้ามือ) */}
                                                                        <div className="history-stats outgoing-stats">
                                                                            <div className="history-stat-box">
                                                                                <div className="stat-label">ยอดส่ง</div>
                                                                                <div className={`stat-value ${hOutAmt > 0 ? 'pay' : ''}`}>
                                                                                    {hOutAmt > 0 ? '-' : ''}฿{Math.round(hOutAmt || 0).toLocaleString()}
                                                                                </div>
                                                                            </div>
                                                                            <div className="history-stat-box">
                                                                                <div className="stat-label">ค่าคอม</div>
                                                                                <div className={`stat-value ${hOutComm > 0 ? 'positive' : ''}`}>
                                                                                    {hOutComm > 0 ? '+' : ''}฿{Math.round(hOutComm || 0).toLocaleString()}
                                                                                </div>
                                                                            </div>
                                                                            {(() => {
                                                                                const hOutNet = Math.round((hOutComm || 0) - (hOutAmt || 0))
                                                                                return (
                                                                                    <div className="history-stat-box">
                                                                                        <div className="stat-label">เหลือสุทธิ</div>
                                                                                        <div className={`stat-value ${hOutNet > 0 ? 'positive' : (hOutNet < 0 ? 'pay' : '')}`}>
                                                                                            {hOutNet > 0 ? '+' : (hOutNet < 0 ? '-' : '')}฿{Math.abs(hOutNet).toLocaleString()}
                                                                                        </div>
                                                                                    </div>
                                                                                )
                                                                            })()}
                                                                            <div className="history-stat-box">
                                                                                <div className="stat-label">รับรางวัล</div>
                                                                                <div className={`stat-value ${hOutWin > 0 ? 'positive' : ''}`}>
                                                                                    {hOutWin > 0 ? '+' : ''}฿{Math.round(hOutWin || 0).toLocaleString()}
                                                                                </div>
                                                                            </div>
                                                                            <div className="history-stat-box">
                                                                                <div className="stat-label">กำไร</div>
                                                                                <div className={`stat-value profit ${hOutProfit > 0 ? 'positive' : (hOutProfit < 0 ? 'negative' : '')}`}>
                                                                                    {hOutProfit > 0 ? '+' : ''}฿{Math.round(hOutProfit).toLocaleString()}
                                                                                </div>
                                                                            </div>
                                                                        </div>

                                                                        {/* Row 3: Bottom Row with Net Profit Badge (Left) & Outstanding Badge (Right) */}
                                                                        <div className="history-stats-bottom-row">
                                                                            <div
                                                                                className={`history-total-profit-badge ${cardProfit > 0 ? 'positive' : (cardProfit < 0 ? 'negative' : '')}`}
                                                                                title={`กำไรสุทธิรวมงวดนี้:\n• กำไรยอดรับ: ${hInProfit > 0 ? '+' : ''}฿${Math.round(hInProfit).toLocaleString()}\n• กำไรยอดตีออก: ${hOutProfit > 0 ? '+' : ''}฿${Math.round(hOutProfit).toLocaleString()}`}
                                                                                style={{
                                                                                    background: cardProfit > 0 ? 'rgba(16, 185, 129, 0.12)' : (cardProfit < 0 ? 'rgba(239, 68, 68, 0.12)' : 'rgba(255, 255, 255, 0.05)'),
                                                                                    color: cardProfit > 0 ? 'var(--color-success, #10b981)' : (cardProfit < 0 ? 'var(--color-danger, #ef4444)' : 'var(--color-text-muted)'),
                                                                                    border: `1px solid ${cardProfit > 0 ? 'rgba(16, 185, 129, 0.25)' : (cardProfit < 0 ? 'rgba(239, 68, 68, 0.25)' : 'rgba(255, 255, 255, 0.1)')}`
                                                                                }}
                                                                            >
                                                                                <span className="badge-label">กำไร :</span>
                                                                                <span className="badge-value">
                                                                                    {cardProfit > 0 ? '+฿' : (cardProfit < 0 ? '-฿' : '฿')}{Math.abs(Math.round(cardProfit)).toLocaleString()}
                                                                                </span>
                                                                            </div>
                                                                            {hasActivity && (
                                                                                <div
                                                                                    className="history-outstanding-badge"
                                                                                    title={`ยอดคงค้างสุทธิ:\n• คนส่งค้างเจ้ามือ: +฿${settlementDetails.memberOwesDealer.toLocaleString()}\n• เจ้ามือค้างคนส่ง: -฿${settlementDetails.dealerOwesMember.toLocaleString()}\n• เราค้างเจ้ามือรับตีออก: -฿${settlementDetails.dealerOwesUpstream.toLocaleString()}\n• เจ้ามือรับตีออกค้างเรา: +฿${settlementDetails.upstreamOwesDealer.toLocaleString()}`}
                                                                                    style={{
                                                                                        background: isSettled
                                                                                            ? 'rgba(16, 185, 129, 0.12)'
                                                                                            : (settlementDetails.netOutstanding < 0 ? 'rgba(239, 68, 68, 0.12)' : 'rgba(245, 158, 11, 0.12)'),
                                                                                        color: isSettled
                                                                                            ? 'var(--color-success, #10b981)'
                                                                                            : (settlementDetails.netOutstanding < 0 ? 'var(--color-danger, #ef4444)' : 'var(--color-warning, #f59e0b)'),
                                                                                        border: `1px solid ${isSettled
                                                                                            ? 'rgba(16, 185, 129, 0.25)'
                                                                                            : (settlementDetails.netOutstanding < 0 ? 'rgba(239, 68, 68, 0.25)' : 'rgba(245, 158, 11, 0.25)')}`
                                                                                    }}
                                                                                >
                                                                                    <span className="badge-label">คงค้าง :</span>
                                                                                    <span className="badge-value">
                                                                                        {isSettled
                                                                                            ? '฿0'
                                                                                            : `${settlementDetails.netOutstanding > 0 ? '+' : (settlementDetails.netOutstanding < 0 ? '-' : '')}฿${Math.abs(settlementDetails.netOutstanding).toLocaleString()}`}
                                                                                    </span>
                                                                                </div>
                                                                            )}
                                                                        </div>
                                                                    </div>
                                                                </div>

                                                                {/* Accordion Content - Member Submissions Breakdown */}
                                                                {isExpanded && (
                                                                    <div className="history-accordion-content" style={{ padding: '1rem', borderTop: '1px solid var(--color-border)', background: 'rgba(0,0,0,0.15)' }}>
                                                                        {details?.loading ? (
                                                                            <div style={{ padding: '1rem', textAlign: 'center' }}>
                                                                                <div className="spinner" style={{ width: '20px', height: '20px', display: 'inline-block' }}></div>
                                                                                <span style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)', marginLeft: '0.5rem' }}>กำลังโหลดรายละเอียด...</span>
                                                                            </div>
                                                                        ) : (
                                                                            (() => {
                                                                                const { userHistories, payments: allPayments } = getRoundUserHistoriesAndPayments(history)
                                                                                const { effectiveTransfers, allUpstreamPayments } = getRoundTransfersAndPayments(history)

                                                                                const roundSearchQuery = (historyMemberSearchQuery[history.id] || '').trim().toLowerCase()
                                                                                const currentMemberFilter = roundMemberSettlementFilter[history.id] || historySettlementFilter || 'pending'
                                                                                const filteredUserHistories = getFilteredHistoryUsers(history)
                                                                                const filteredEffectiveTransfers = getFilteredEffectiveTransfers(history)

                                                                                return (
                                                                                    <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
                                                                                        {/* Member Submissions Table */}
                                                                                        <div>
                                                                                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.75rem" }}>
                                                                                                <h4 style={{ fontSize: "0.85rem", fontWeight: 600, margin: 0, color: "var(--color-warning)" }}>
                                                                                                    📊 รายละเอียดการส่งเลขของสมาชิกในงวดนี้
                                                                                                </h4>
                                                                                                {userHistories.length > 0 && (
                                                                                                    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                                                                                                        {/* Member Settlement Filter Dropdown */}
                                                                                                        <div style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }} onClick={e => e.stopPropagation()}>
                                                                                                            <label style={{ fontSize: "0.8rem", color: "var(--color-text-muted)", whiteSpace: "nowrap" }}>
                                                                                                                สถานะชำระ:
                                                                                                            </label>
                                                                                                            <select
                                                                                                                className="form-control history-member-settlement-select"
                                                                                                                value={currentMemberFilter}
                                                                                                                onChange={e => {
                                                                                                                    const val = e.target.value
                                                                                                                    setRoundMemberSettlementFilter(prev => ({ ...prev, [history.id]: val }))
                                                                                                                }}
                                                                                                            >
                                                                                                                <option value="all">ทั้งหมด</option>
                                                                                                                <option value="settled">ชำระครบแล้ว</option>
                                                                                                                <option value="pending">ยังค้างชำระ</option>
                                                                                                            </select>
                                                                                                        </div>

                                                                                                        {/* Search Input */}
                                                                                                        <div style={{ position: "relative", display: "inline-flex", alignItems: "center" }} onClick={e => e.stopPropagation()}>
                                                                                                            <FiSearch style={{
                                                                                                                position: "absolute",
                                                                                                                left: "0.6rem",
                                                                                                                top: "50%",
                                                                                                                transform: "translateY(-50%)",
                                                                                                                color: "var(--color-text-muted)",
                                                                                                                fontSize: "0.85rem",
                                                                                                                pointerEvents: "none"
                                                                                                            }} />
                                                                                                            <input
                                                                                                                type="text"
                                                                                                                placeholder={historySenderSearch && !historyMemberSearchQuery[history.id] ? `กรองตาม: ${historySenderSearch}` : "ค้นชื่อในงวดนี้..."}
                                                                                                                value={historyMemberSearchQuery[history.id] || ""}
                                                                                                                onChange={e => {
                                                                                                                    const val = e.target.value
                                                                                                                    setHistoryMemberSearchQuery(prev => ({ ...prev, [history.id]: val }))
                                                                                                                }}
                                                                                                                onKeyDown={e => {
                                                                                                                    if (e.key === 'Enter') {
                                                                                                                        e.preventDefault()
                                                                                                                        e.currentTarget.blur()
                                                                                                                        if (filteredUserHistories.length > 0) {
                                                                                                                            const firstUh = filteredUserHistories[0]
                                                                                                                            const targetKey = `${history.id}_${firstUh.user_id}`
                                                                                                                            setKeyboardNavTarget({ cardIndex: cardIdx, section: 'member', rowIndex: 0 })
                                                                                                                            if (expandedMemberSettlementId === targetKey) {
                                                                                                                                const rowEl = document.querySelector(`[data-keyboard-target="card-${cardIdx}-member-0"]`)
                                                                                                                                const inlineRow = rowEl?.nextElementSibling
                                                                                                                                const paymentBtn = inlineRow?.querySelector('.btn-cross-offset-action') || document.querySelector('.member-settlement-inline .btn-cross-offset-action')
                                                                                                                                if (paymentBtn) {
                                                                                                                                    paymentBtn.click()
                                                                                                                                    return
                                                                                                                                }
                                                                                                                            } else {
                                                                                                                                setExpandedMemberSettlementId(targetKey)
                                                                                                                            }
                                                                                                                        }
                                                                                                                    } else if (e.key === 'ArrowDown') {
                                                                                                                        e.preventDefault()
                                                                                                                        e.currentTarget.blur()
                                                                                                                        if (filteredUserHistories.length > 0) {
                                                                                                                            setKeyboardNavTarget({ cardIndex: cardIdx, section: 'member', rowIndex: 0 })
                                                                                                                        }
                                                                                                                    } else if (e.key === 'Escape') {
                                                                                                                        e.preventDefault()
                                                                                                                        setHistoryMemberSearchQuery(prev => ({ ...prev, [history.id]: '' }))
                                                                                                                    }
                                                                                                                }}
                                                                                                                style={{
                                                                                                                    paddingLeft: "1.85rem",
                                                                                                                    paddingRight: (historyMemberSearchQuery[history.id] || "") ? "1.8rem" : "0.65rem",
                                                                                                                    paddingTop: "0.25rem",
                                                                                                                    paddingBottom: "0.25rem",
                                                                                                                    fontSize: "0.8rem",
                                                                                                                    borderRadius: "6px",
                                                                                                                    background: "rgba(0, 0, 0, 0.35)",
                                                                                                                    border: "1px solid rgba(255, 255, 255, 0.15)",
                                                                                                                    color: "#f8fafc",
                                                                                                                    width: "180px",
                                                                                                                    maxWidth: "100%",
                                                                                                                    outline: "none"
                                                                                                                }}
                                                                                                            />
                                                                                                            {(historyMemberSearchQuery[history.id] || "") && (
                                                                                                                <button
                                                                                                                    type="button"
                                                                                                                    onClick={() => setHistoryMemberSearchQuery(prev => ({ ...prev, [history.id]: "" }))}
                                                                                                                    style={{
                                                                                                                        position: "absolute",
                                                                                                                        right: "0.35rem",
                                                                                                                        top: "50%",
                                                                                                                        transform: "translateY(-50%)",
                                                                                                                        background: "transparent",
                                                                                                                        border: "none",
                                                                                                                        color: "var(--color-text-muted)",
                                                                                                                        cursor: "pointer",
                                                                                                                        padding: "0.15rem",
                                                                                                                        display: "inline-flex",
                                                                                                                        alignItems: "center",
                                                                                                                        justifyContent: "center"
                                                                                                                    }}
                                                                                                                    title="ล้างคำค้นหา"
                                                                                                                >
                                                                                                                    <FiX size={13} />
                                                                                                                </button>
                                                                                                            )}
                                                                                                        </div>
                                                                                                    </div>
                                                                                                )}
                                                                                            </div>
                                                                                            {userHistories.length === 0 ? (
                                                                                                <div style={{ fontSize: "0.85rem", color: "var(--color-text-muted)", padding: "0.5rem" }}>ไม่มีรายละเอียดสมาชิกบันทึกไว้สำหรับงวดนี้</div>
                                                                                            ) : (
                                                                                                <div className="history-members-breakdown" style={{ overflowX: "auto" }}>
                                                                                                    <table className="history-breakdown-table" style={{ width: "100%", fontSize: "0.85rem", borderCollapse: "collapse" }}>
                                                                                                        <thead>
                                                                                                            <tr style={{ borderBottom: "1px solid var(--color-border)", color: "var(--color-text-muted)", textAlign: "left" }}>
                                                                                                                <th className="col-member" style={{ padding: "0.55rem 0.65rem", whiteSpace: "nowrap" }}>สมาชิก</th>
                                                                                                                <th className="col-entries" style={{ padding: "0.55rem 0.4rem", textAlign: "center", whiteSpace: "nowrap", width: "1%" }}>รายการ</th>
                                                                                                                <th className="col-amount" style={{ padding: "0.55rem 0.65rem", textAlign: "right", whiteSpace: "nowrap", width: "1%" }}>ยอดส่ง</th>
                                                                                                                <th className="col-comm" style={{ padding: "0.55rem 0.65rem", textAlign: "right", whiteSpace: "nowrap", width: "1%" }}>ค่าคอม</th>
                                                                                                                <th className="col-win" style={{ padding: "0.55rem 0.65rem", textAlign: "right", whiteSpace: "nowrap", width: "1%" }}>ถูกรางวัล</th>
                                                                                                                <th className="col-profit" style={{ padding: "0.55rem 0.65rem", textAlign: "right", whiteSpace: "nowrap", width: "1%" }}>กำไร</th>
                                                                                                                <th className="col-settle" style={{ padding: "0.55rem 0.65rem", textAlign: "center", whiteSpace: "nowrap", width: "1%" }}>คงค้าง</th>
                                                                                                            </tr>
                                                                                                        </thead>
                                                                                                        <tbody>
                                                                                                            {filteredUserHistories.length === 0 ? (
                                                                                                                <tr>
                                                                                                                    <td colSpan={7} style={{ textAlign: "center", padding: "1.25rem", color: "var(--color-text-muted)", fontSize: "0.85rem" }}>
                                                                                                                        {(roundSearchQuery || (historySenderSearch || '').trim())
                                                                                                                            ? `ไม่พบรายชื่อสมาชิกที่ตรงกับคำค้นหา "${(historyMemberSearchQuery[history.id] || historySenderSearch || '').trim()}"`
                                                                                                                            : (currentMemberFilter === 'settled' ? 'ไม่มีสมาชิกที่ชำระครบแล้วในงวดนี้' : (currentMemberFilter === 'pending' ? 'ไม่มีสมาชิกที่ค้างชำระในงวดนี้' : 'ไม่มีข้อมูลสมาชิกในงวดนี้'))
                                                                                                                        }
                                                                                                                    </td>
                                                                                                                </tr>
                                                                                                            ) : (
                                                                                                                filteredUserHistories.map((uh, memberIdx) => {
                                                                                                                    const memberName = uh.profiles?.full_name || uh.profiles?.line_display_name || uh.profiles?.email || "ไม่ระบุ"
                                                                                                                    const dealerProfit = Math.round(uh.total_amount || 0) - Math.round(uh.total_commission || 0) - Math.round(uh.total_winnings || 0)
                                                                                                                    const memberPayments = (allPayments || []).filter(p => p.user_id === uh.user_id)
                                                                                                                    const memberWinnings = Math.round(uh.total_winnings || 0)
                                                                                                                    const prizePaid = calculateMemberPrizePaid(memberPayments)
                                                                                                                    const initBal = calculateMemberInitialBalance(uh)
                                                                                                                    const currBal = calculateMemberCurrentBalance(initBal, memberPayments)
                                                                                                                    const settlementStatus = getMemberSettlementStatus(currBal)
                                                                                                                    const settlementKey = `${history.id}_${uh.user_id}`
                                                                                                                    const isExpanded = expandedMemberSettlementId === settlementKey
                                                                                                                    const isSettled = Boolean(settlementStatus.isSettled)
                                                                                                                    const isPrizeFullyPaid = memberWinnings > 0 && (prizePaid >= memberWinnings || isSettled)
                                                                                                                    const isPrizePartiallyPaid = memberWinnings > 0 && !isSettled && prizePaid > 0 && prizePaid < memberWinnings
                                                                                                                    const isRowFocused = keyboardNavTarget?.cardIndex === cardIdx && keyboardNavTarget?.section === 'member' && keyboardNavTarget?.rowIndex === memberIdx

                                                                                                                    return (
                                                                                                                        <Fragment key={uh.id || uh.user_id}>
                                                                                                                            <tr
                                                                                                                                className={`history-row ${isSettled ? "row-settled" : ""} ${isExpanded ? "is-expanded" : ""} ${isRowFocused ? "keyboard-focused" : ""}`}
                                                                                                                                data-keyboard-target={`card-${cardIdx}-member-${memberIdx}`}
                                                                                                                                tabIndex={-1}
                                                                                                                                style={{
                                                                                                                                    cursor: "pointer",
                                                                                                                                    transition: "background 0.2s ease"
                                                                                                                                }}
                                                                                                                                onClick={(e) => {
                                                                                                                                    if (e.target.closest('button')) return
                                                                                                                                    e.currentTarget.focus?.()
                                                                                                                                    setKeyboardNavTarget({ cardIndex: cardIdx, section: 'member', rowIndex: memberIdx })
                                                                                                                                    setExpandedMemberSettlementId(isExpanded ? null : settlementKey)
                                                                                                                                }}
                                                                                                                            >
                                                                                                                                <td className="col-member" style={{ padding: "0.55rem 0.65rem", fontWeight: 600, whiteSpace: "nowrap" }}>
                                                                                                                                    <span style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem" }}>
                                                                                                                                        <span style={{ fontSize: "0.75rem", color: isSettled ? "var(--color-success, #10b981)" : "var(--color-primary)", opacity: 0.8 }}>
                                                                                                                                            {isExpanded ? "▼" : "▶"}
                                                                                                                                        </span>
                                                                                                                                        {memberName}
                                                                                                                                        {isSettled && (
                                                                                                                                            <span
                                                                                                                                                title="เคลียร์ยอดครบแล้ว (ยอดค้าง = 0)"
                                                                                                                                                style={{
                                                                                                                                                    display: "inline-flex",
                                                                                                                                                    alignItems: "center",
                                                                                                                                                    justifyContent: "center",
                                                                                                                                                    width: "15px",
                                                                                                                                                    height: "15px",
                                                                                                                                                    borderRadius: "50%",
                                                                                                                                                    background: "rgba(16, 185, 129, 0.18)",
                                                                                                                                                    color: "var(--color-success, #10b981)",
                                                                                                                                                    fontSize: "0.65rem",
                                                                                                                                                    fontWeight: "bold",
                                                                                                                                                    flexShrink: 0
                                                                                                                                                }}
                                                                                                                                            >
                                                                                                                                                ✓
                                                                                                                                            </span>
                                                                                                                                        )}
                                                                                                                                    </span>
                                                                                                                                </td>
                                                                                                                                <td className="col-entries" style={{ padding: "0.55rem 0.4rem", textAlign: "center", whiteSpace: "nowrap" }}>{uh.total_entries}</td>
                                                                                                                                <td className="col-amount" style={{ padding: "0.55rem 0.65rem", textAlign: "right", fontWeight: 600, whiteSpace: "nowrap" }}>฿{(uh.total_amount || 0).toLocaleString()}</td>
                                                                                                                                <td className="col-comm" style={{ padding: "0.55rem 0.65rem", textAlign: "right", color: "var(--color-warning)", whiteSpace: "nowrap" }}>฿{Math.round(uh.total_commission || 0).toLocaleString()}</td>
                                                                                                                                <td className="col-win" style={{ padding: "0.55rem 0.65rem", textAlign: "right", color: "var(--color-danger)", whiteSpace: "nowrap" }}>
                                                                                                                                    {(() => {
                                                                                                                                        if (memberWinnings <= 0) {
                                                                                                                                            return <span style={{ color: "var(--color-text-muted)" }}>฿0</span>
                                                                                                                                        }
                                                                                                                                        if (isPrizeFullyPaid) {
                                                                                                                                            return (
                                                                                                                                                <span
                                                                                                                                                    style={{
                                                                                                                                                        textDecoration: "line-through",
                                                                                                                                                        textDecorationThickness: "1.5px",
                                                                                                                                                        color: "var(--color-danger)",
                                                                                                                                                        opacity: 0.65
                                                                                                                                                    }}
                                                                                                                                                    title={isSettled ? `เคลียร์ยอดครบแล้ว (รวมเงินรางวัล ฿${memberWinnings.toLocaleString()})` : `ชำระเงินรางวัลครบแล้ว (฿${prizePaid.toLocaleString()})`}
                                                                                                                                                >
                                                                                                                                                    ฿{memberWinnings.toLocaleString()}
                                                                                                                                                </span>
                                                                                                                                            )
                                                                                                                                        }
                                                                                                                                        if (isPrizePartiallyPaid) {
                                                                                                                                            return (
                                                                                                                                                <div style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-end", lineHeight: 1.25 }}>
                                                                                                                                                    <span style={{ color: "var(--color-danger)", fontWeight: 600 }}>
                                                                                                                                                        ฿{memberWinnings.toLocaleString()}
                                                                                                                                                    </span>
                                                                                                                                                    <span
                                                                                                                                                        style={{
                                                                                                                                                            fontSize: "0.65rem",
                                                                                                                                                            color: "var(--color-warning, #f59e0b)",
                                                                                                                                                            fontWeight: "normal",
                                                                                                                                                            whiteSpace: "nowrap"
                                                                                                                                                        }}
                                                                                                                                                        title={`ชำระแล้ว ฿${prizePaid.toLocaleString()} / ค้างจ่ายอีก ฿${(memberWinnings - prizePaid).toLocaleString()}`}
                                                                                                                                                    >
                                                                                                                                                        (จ่ายแล้ว ฿{prizePaid.toLocaleString()})
                                                                                                                                                    </span>
                                                                                                                                                </div>
                                                                                                                                            )
                                                                                                                                        }
                                                                                                                                        return <span style={{ color: "var(--color-danger)" }}>฿{memberWinnings.toLocaleString()}</span>
                                                                                                                                    })()}
                                                                                                                                </td>
                                                                                                                                <td className="col-profit" style={{ padding: "0.55rem 0.65rem", textAlign: "right", fontWeight: 600, color: dealerProfit >= 0 ? "var(--color-success)" : "var(--color-danger)", whiteSpace: "nowrap" }}>
                                                                                                                                    {dealerProfit >= 0 ? "+฿" : "-฿"}{Math.abs(Math.round(dealerProfit)).toLocaleString()}
                                                                                                                                </td>
                                                                                                                                <td className="col-settle" style={{ padding: "0.55rem 0.65rem", textAlign: "center", whiteSpace: "nowrap" }} onClick={e => e.stopPropagation()}>
                                                                                                                                    <button
                                                                                                                                        type="button"
                                                                                                                                        onClick={(e) => {
                                                                                                                                            e.stopPropagation()
                                                                                                                                            e.currentTarget.blur()
                                                                                                                                            setKeyboardNavTarget({ cardIndex: cardIdx, section: 'member', rowIndex: memberIdx })
                                                                                                                                            setExpandedMemberSettlementId(isExpanded ? null : settlementKey)
                                                                                                                                        }}
                                                                                                                                        style={{
                                                                                                                                            display: "inline-flex",
                                                                                                                                            alignItems: "center",
                                                                                                                                            gap: "0.35rem",
                                                                                                                                            padding: "0.25rem 0.65rem",
                                                                                                                                            borderRadius: "9999px",
                                                                                                                                            fontSize: "0.78rem",
                                                                                                                                            fontWeight: 600,
                                                                                                                                            cursor: "pointer",
                                                                                                                                            border: `1px solid ${settlementStatus.badgeBorder}`,
                                                                                                                                            background: settlementStatus.badgeBg,
                                                                                                                                            color: settlementStatus.color,
                                                                                                                                            transition: "all 0.15s ease"
                                                                                                                                        }}
                                                                                                                                        title="คลิกเพื่อบันทึกหรือดูรายการชำระเงิน"
                                                                                                                                    >
                                                                                                                                        <span>{settlementStatus.formattedText}</span>
                                                                                                                                        <span style={{ fontSize: "0.7rem", opacity: 0.8 }}>
                                                                                                                                            {isExpanded ? "▲" : "▼"}
                                                                                                                                        </span>
                                                                                                                                    </button>
                                                                                                                                </td>
                                                                                                                            </tr>
                                                                                                                            {isExpanded && (
                                                                                                                                <tr
                                                                                                                                    className={`expanded-row ${isSettled ? "expanded-row-settled" : ""}`}
                                                                                                                                    style={{ background: "rgba(0, 0, 0, 0.25)" }}
                                                                                                                                >
                                                                                                                                    <td colSpan={7} className="expanded-content-cell">
                                                                                                                                        {(() => {
                                                                                                                                            const memberInfo = members.find(m => (m.id || m.user_id) === uh.user_id)
                                                                                                                                                || downstreamDealers?.find(m => (m.id || m.user_id) === uh.user_id)
                                                                                                                                                || pendingMembers?.find(m => (m.id || m.user_id) === uh.user_id)
                                                                                                                                            const enrichedMember = { ...(memberInfo || {}), ...uh, name: memberName }
                                                                                                                                            return (
                                                                                                                                                <MemberSettlementInline
                                                                                                                                                    member={enrichedMember}
                                                                                                                                                    round={history}
                                                                                                                                                    payments={memberPayments}
                                                                                                                                                    settlementOverview={combinedSettlementOverview}
                                                                                                                                                    roundHistory={roundHistory}
                                                                                                                                                    dealerId={user?.id}
                                                                                                                                                    dealerBankAccounts={dealerBankAccounts}
                                                                                                                                                    lotteryTypeFilter={historyTypeFilter}
                                                                                                                                                    onSavePayment={(paymentData) => handleSaveMemberPayment({
                                                                                                                                                        historyItem: history,
                                                                                                                                                        member: enrichedMember,
                                                                                                                                                        paymentData
                                                                                                                                                    })}
                                                                                                                                                    onUpdatePayment={(paymentId, paymentData) => handleUpdateMemberPayment({
                                                                                                                                                        historyItem: history,
                                                                                                                                                        paymentId,
                                                                                                                                                        paymentData
                                                                                                                                                    })}
                                                                                                                                                    onDeletePayment={(paymentId) => handleDeleteMemberPayment({
                                                                                                                                                        historyItem: history,
                                                                                                                                                        paymentId
                                                                                                                                                    })}
                                                                                                                                                    onCrossRoundOffset={handleSaveMemberCrossRoundOffset}
                                                                                                                                                    onClose={() => setExpandedMemberSettlementId(null)}
                                                                                                                                                />
                                                                                                                                            )
                                                                                                                                        })()}
                                                                                                                                    </td>
                                                                                                                                </tr>
                                                                                                                            )}
                                                                                                                        </Fragment>
                                                                                                                    )
                                                                                                                }))}
                                                                                                        </tbody>
                                                                                                    </table>
                                                                                                </div>
                                                                                            )}
                                                                                        </div>

                                                                                        {/* Outgoing Layoff Bet Transfers Table */}
                                                                                        {effectiveTransfers.length > 0 && (
                                                                                            <div>
                                                                                                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.75rem" }}>
                                                                                                    <h4 style={{ fontSize: "0.85rem", fontWeight: 600, margin: 0, color: "#ef4444" }}>
                                                                                                        🚀 รายละเอียดการตีออกให้เจ้ามือในงวดนี้
                                                                                                    </h4>
                                                                                                    <div style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }} onClick={e => e.stopPropagation()}>
                                                                                                        <label style={{ fontSize: "0.8rem", color: "var(--color-text-muted)", whiteSpace: "nowrap" }}>
                                                                                                            สถานะชำระ:
                                                                                                        </label>
                                                                                                        <select
                                                                                                            className="form-control history-member-settlement-select"
                                                                                                            value={currentMemberFilter}
                                                                                                            onChange={e => {
                                                                                                                const val = e.target.value
                                                                                                                setRoundMemberSettlementFilter(prev => ({ ...prev, [history.id]: val }))
                                                                                                            }}
                                                                                                        >
                                                                                                            <option value="all">ทั้งหมด</option>
                                                                                                            <option value="settled">ชำระครบแล้ว</option>
                                                                                                            <option value="pending">ยังค้างชำระ</option>
                                                                                                        </select>
                                                                                                    </div>
                                                                                                </div>
                                                                                                <div className="history-transfers-breakdown" style={{ overflowX: "auto" }}>
                                                                                                    <table className="history-breakdown-table" style={{ width: "100%", fontSize: "0.85rem", borderCollapse: "collapse" }}>
                                                                                                        <thead>
                                                                                                            <tr style={{ borderBottom: "1px solid var(--color-border)", color: "var(--color-text-muted)", textAlign: "left" }}>
                                                                                                                <th className="col-member" style={{ padding: "0.55rem 0.65rem", whiteSpace: "nowrap" }}>เจ้ามือรับตีออก</th>
                                                                                                                <th className="col-entries" style={{ padding: "0.55rem 0.4rem", textAlign: "center", whiteSpace: "nowrap", width: "1%" }}>รายการ</th>
                                                                                                                <th className="col-amount" style={{ padding: "0.55rem 0.65rem", textAlign: "right", whiteSpace: "nowrap", width: "1%" }}>ตีออก</th>
                                                                                                                <th className="col-comm" style={{ padding: "0.55rem 0.65rem", textAlign: "right", whiteSpace: "nowrap", width: "1%" }}>ค่าคอม</th>
                                                                                                                <th className="col-win" style={{ padding: "0.55rem 0.65rem", textAlign: "right", whiteSpace: "nowrap", width: "1%" }}>ถูกรางวัล</th>
                                                                                                                <th className="col-profit" style={{ padding: "0.55rem 0.65rem", textAlign: "right", whiteSpace: "nowrap", width: "1%" }}>กำไร</th>
                                                                                                                <th className="col-settle" style={{ padding: "0.55rem 0.65rem", textAlign: "center", whiteSpace: "nowrap", width: "1%" }}>คงค้าง</th>
                                                                                                            </tr>
                                                                                                        </thead>
                                                                                                        <tbody>
                                                                                                            {filteredEffectiveTransfers.length === 0 ? (
                                                                                                                <tr>
                                                                                                                    <td colSpan={7} style={{ textAlign: "center", padding: "1.25rem", color: "var(--color-text-muted)", fontSize: "0.85rem" }}>
                                                                                                                        {(roundSearchQuery || (historySenderSearch || '').trim())
                                                                                                                            ? `ไม่พบรายการเจ้ามือรับตีออกที่ตรงกับคำค้นหา "${(historyMemberSearchQuery[history.id] || historySenderSearch || '').trim()}"`
                                                                                                                            : (currentMemberFilter === 'settled'
                                                                                                                                ? 'ไม่มีรายการเจ้ามือรับตีออกที่ชำระครบแล้วในงวดนี้'
                                                                                                                                : (currentMemberFilter === 'pending'
                                                                                                                                    ? 'ไม่มีรายการเจ้ามือรับตีออกที่ค้างชำระในงวดนี้'
                                                                                                                                    : 'ไม่มีรายการตีออกในงวดนี้'))
                                                                                                                        }
                                                                                                                    </td>
                                                                                                                </tr>
                                                                                                            ) : (
                                                                                                                filteredEffectiveTransfers.map((t, upIdx) => {
                                                                                                                    const upstreamName = t.dealerName || "เจ้ามือ"
                                                                                                                    const entriesCount = t.entriesCount !== undefined ? t.entriesCount : "-"
                                                                                                                    const tProfit = -(t.amount || 0) + (t.commission_earned || 0) + (t.winnings || 0)
                                                                                                                    const upstreamPayments = filterUpstreamPaymentsForTransfer(allUpstreamPayments || [], upstreamName, effectiveTransfers.length)
                                                                                                                    const initBal = calculateUpstreamInitialBalance(t)
                                                                                                                    const currBal = calculateUpstreamCurrentBalance(initBal, upstreamPayments)
                                                                                                                    const settlementStatus = getUpstreamSettlementStatus(currBal)
                                                                                                                    const settlementRowKey = `${history.id}_${upstreamName}`
                                                                                                                    const isExpanded = expandedUpstreamSettlementId === settlementRowKey
                                                                                                                    const isSettled = Boolean(settlementStatus.isSettled)
                                                                                                                    const upstreamWinnings = Math.round(t.winnings || 0)
                                                                                                                    const prizeCollected = calculateUpstreamPrizeCollected(upstreamPayments)
                                                                                                                    const isPrizeFullyPaid = upstreamWinnings > 0 && (prizeCollected >= upstreamWinnings || isSettled)
                                                                                                                    const isPrizePartiallyPaid = upstreamWinnings > 0 && !isSettled && prizeCollected > 0 && prizeCollected < upstreamWinnings
                                                                                                                    const isRowFocused = keyboardNavTarget?.cardIndex === cardIdx && keyboardNavTarget?.section === 'upstream' && keyboardNavTarget?.rowIndex === upIdx

                                                                                                                    return (
                                                                                                                        <Fragment key={t.id || upstreamName}>
                                                                                                                            <tr
                                                                                                                                className={`history-row ${isSettled ? "row-settled" : ""} ${isExpanded ? "is-expanded" : ""} ${isRowFocused ? "keyboard-focused" : ""}`}
                                                                                                                                data-keyboard-target={`card-${cardIdx}-upstream-${upIdx}`}
                                                                                                                                style={{
                                                                                                                                    cursor: "pointer",
                                                                                                                                    transition: "background 0.2s ease"
                                                                                                                                }}
                                                                                                                                onClick={() => {
                                                                                                                                    setKeyboardNavTarget({ cardIndex: cardIdx, section: 'upstream', rowIndex: upIdx })
                                                                                                                                    setExpandedUpstreamSettlementId(isExpanded ? null : settlementRowKey)
                                                                                                                                }}
                                                                                                                            >
                                                                                                                                <td className="col-member" style={{ padding: "0.55rem 0.65rem", fontWeight: 600, whiteSpace: "nowrap" }}>
                                                                                                                                    <span style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem" }}>
                                                                                                                                        <span style={{ fontSize: "0.75rem", color: isSettled ? "var(--color-success, #10b981)" : "#ef4444", opacity: 0.8 }}>
                                                                                                                                            {isExpanded ? "▼" : "▶"}
                                                                                                                                        </span>
                                                                                                                                        {upstreamName}
                                                                                                                                        {isSettled && (
                                                                                                                                            <span
                                                                                                                                                title="เคลียร์ยอดครบแล้ว (ยอดค้าง = 0)"
                                                                                                                                                style={{
                                                                                                                                                    display: "inline-flex",
                                                                                                                                                    alignItems: "center",
                                                                                                                                                    justifyContent: "center",
                                                                                                                                                    width: "15px",
                                                                                                                                                    height: "15px",
                                                                                                                                                    borderRadius: "50%",
                                                                                                                                                    background: "rgba(16, 185, 129, 0.18)",
                                                                                                                                                    color: "var(--color-success, #10b981)",
                                                                                                                                                    fontSize: "0.65rem",
                                                                                                                                                    fontWeight: "bold",
                                                                                                                                                    flexShrink: 0
                                                                                                                                                }}
                                                                                                                                            >
                                                                                                                                                ✓
                                                                                                                                            </span>
                                                                                                                                        )}
                                                                                                                                    </span>
                                                                                                                                </td>
                                                                                                                                <td className="col-entries" style={{ padding: "0.55rem 0.4rem", textAlign: "center", whiteSpace: "nowrap" }}>{entriesCount}</td>
                                                                                                                                <td className="col-amount" style={{ padding: "0.55rem 0.65rem", textAlign: "right", fontWeight: 600, color: "#ef4444", whiteSpace: "nowrap" }}>-฿{(t.amount || 0).toLocaleString()}</td>
                                                                                                                                <td className="col-comm" style={{ padding: "0.55rem 0.65rem", textAlign: "right", color: "var(--color-success)", whiteSpace: "nowrap" }}>+฿{Math.round(t.commission_earned || 0).toLocaleString()}</td>
                                                                                                                                <td className="col-win" style={{ padding: "0.55rem 0.65rem", textAlign: "right", color: "var(--color-success)", whiteSpace: "nowrap" }}>
                                                                                                                                    {(() => {
                                                                                                                                        if (upstreamWinnings <= 0) {
                                                                                                                                            return <span style={{ color: "var(--color-text-muted)" }}>+฿0</span>
                                                                                                                                        }
                                                                                                                                        if (isPrizeFullyPaid) {
                                                                                                                                            return (
                                                                                                                                                <span
                                                                                                                                                    style={{
                                                                                                                                                        textDecoration: "line-through",
                                                                                                                                                        textDecorationThickness: "1.5px",
                                                                                                                                                        color: "var(--color-success)",
                                                                                                                                                        opacity: 0.65
                                                                                                                                                    }}
                                                                                                                                                    title={isSettled ? `เคลียร์ยอดครบแล้ว (รวมเงินรางวัล ฿${upstreamWinnings.toLocaleString()})` : `รับคืนเงินรางวัลครบแล้ว (฿${prizeCollected.toLocaleString()})`}
                                                                                                                                                >
                                                                                                                                                    +฿{upstreamWinnings.toLocaleString()}
                                                                                                                                                </span>
                                                                                                                                            )
                                                                                                                                        }
                                                                                                                                        if (isPrizePartiallyPaid) {
                                                                                                                                            return (
                                                                                                                                                <div style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-end", lineHeight: 1.25 }}>
                                                                                                                                                    <span style={{ color: "var(--color-success)", fontWeight: 600 }}>
                                                                                                                                                        +฿{upstreamWinnings.toLocaleString()}
                                                                                                                                                    </span>
                                                                                                                                                    <span
                                                                                                                                                        style={{
                                                                                                                                                            fontSize: "0.65rem",
                                                                                                                                                            color: "var(--color-warning, #f59e0b)",
                                                                                                                                                            fontWeight: "normal",
                                                                                                                                                            whiteSpace: "nowrap"
                                                                                                                                                        }}
                                                                                                                                                        title={`รับแล้ว ฿${prizeCollected.toLocaleString()} / ค้างรับอีก ฿${(upstreamWinnings - prizeCollected).toLocaleString()}`}
                                                                                                                                                    >
                                                                                                                                                        (รับแล้ว ฿{prizeCollected.toLocaleString()})
                                                                                                                                                    </span>
                                                                                                                                                </div>
                                                                                                                                            )
                                                                                                                                        }
                                                                                                                                        return <span style={{ color: "var(--color-success)" }}>+฿{upstreamWinnings.toLocaleString()}</span>
                                                                                                                                    })()}
                                                                                                                                </td>
                                                                                                                                <td className="col-profit" style={{ padding: "0.55rem 0.65rem", textAlign: "right", fontWeight: 600, color: tProfit >= 0 ? "var(--color-success)" : "#ef4444", whiteSpace: "nowrap" }}>
                                                                                                                                    {tProfit >= 0 ? "+฿" : "-฿"}{Math.abs(Math.round(tProfit)).toLocaleString()}
                                                                                                                                </td>
                                                                                                                                <td className="col-settle" style={{ padding: "0.55rem 0.65rem", textAlign: "center", whiteSpace: "nowrap" }} onClick={e => e.stopPropagation()}>
                                                                                                                                    <button
                                                                                                                                        type="button"
                                                                                                                                        onClick={() => setExpandedUpstreamSettlementId(isExpanded ? null : settlementRowKey)}
                                                                                                                                        style={{
                                                                                                                                            display: "inline-flex",
                                                                                                                                            alignItems: "center",
                                                                                                                                            gap: "0.35rem",
                                                                                                                                            padding: "0.25rem 0.65rem",
                                                                                                                                            borderRadius: "9999px",
                                                                                                                                            fontSize: "0.78rem",
                                                                                                                                            fontWeight: 600,
                                                                                                                                            cursor: "pointer",
                                                                                                                                            border: `1px solid ${settlementStatus.badgeBorder}`,
                                                                                                                                            background: settlementStatus.badgeBg,
                                                                                                                                            color: settlementStatus.color,
                                                                                                                                            transition: "all 0.15s ease"
                                                                                                                                        }}
                                                                                                                                        title="คลิกเพื่อบันทึกหรือดูรายการชำระเงินกับเจ้ามือ"
                                                                                                                                    >
                                                                                                                                        <span>{settlementStatus.formattedText}</span>
                                                                                                                                        <span style={{ fontSize: "0.7rem", opacity: 0.8 }}>
                                                                                                                                            {isExpanded ? "▲" : "▼"}
                                                                                                                                        </span>
                                                                                                                                    </button>
                                                                                                                                </td>
                                                                                                                            </tr>
                                                                                                                            {isExpanded && (
                                                                                                                                <tr
                                                                                                                                    className={`expanded-row ${isSettled ? "expanded-row-settled" : ""}`}
                                                                                                                                    style={{ background: "rgba(0, 0, 0, 0.25)" }}
                                                                                                                                >
                                                                                                                                    <td colSpan={7} className="expanded-content-cell">
                                                                                                                                        <UpstreamSettlementInline
                                                                                                                                            transfer={t}
                                                                                                                                            round={history}
                                                                                                                                            payments={upstreamPayments}
                                                                                                                                            settlementOverview={combinedSettlementOverview}
                                                                                                                                            roundHistory={roundHistory}
                                                                                                                                            dealerId={user?.id}
                                                                                                                                            lotteryTypeFilter={historyTypeFilter}
                                                                                                                                            onSavePayment={(paymentData) => handleSaveUpstreamPayment({
                                                                                                                                                historyItem: history,
                                                                                                                                                transfer: t,
                                                                                                                                                paymentData
                                                                                                                                            })}
                                                                                                                                            onUpdatePayment={(paymentId, paymentData) => handleUpdateUpstreamPayment({
                                                                                                                                                historyItem: history,
                                                                                                                                                paymentId,
                                                                                                                                                paymentData
                                                                                                                                            })}
                                                                                                                                            onDeletePayment={(paymentId) => handleDeleteUpstreamPayment({
                                                                                                                                                historyItem: history,
                                                                                                                                                paymentId
                                                                                                                                            })}
                                                                                                                                            onCrossRoundOffset={handleSaveUpstreamCrossRoundOffset}
                                                                                                                                            onClose={() => setExpandedUpstreamSettlementId(null)}
                                                                                                                                        />
                                                                                                                                    </td>
                                                                                                                                </tr>
                                                                                                                            )}
                                                                                                                        </Fragment>
                                                                                                                    )
                                                                                                                }))}
                                                                                                        </tbody>
                                                                                                    </table>
                                                                                                </div>
                                                                                            </div>
                                                                                        )}
                                                                                    </div>
                                                                                )
                                                                            })()
                                                                        )}
                                                                    </div>
                                                                )}
                                                            </div>
                                                        )
                                                    })}
                                                </div>
                                            )}
                                        </div>
                                    )
                                ) : (
                                    // Open/Closed Rounds Content
                                    loading ? (
                                        <div className="loading-state">
                                            <div className="spinner"></div>
                                        </div>
                                    ) : displayedRounds.length === 0 ? (
                                        <div className="empty-state card">
                                            <FiCalendar className="empty-icon" />
                                            <h3>
                                                {roundsTab === 'open'
                                                    ? 'ไม่มีงวดที่เปิดอยู่'
                                                    : closedRounds.length > 0
                                                        ? 'ไม่พบงวดที่ปิดแล้วสำหรับประเภทที่เลือก'
                                                        : 'ไม่มีงวดที่ปิดแล้ว'}
                                            </h3>
                                            <p>
                                                {roundsTab === 'open'
                                                    ? 'กดปุ่ม "สร้างงวดใหม่" เพื่อเริ่มต้น'
                                                    : closedRounds.length > 0
                                                        ? 'ลองเลือกประเภทหวยอื่น หรือกดดูหวยทุกประเภท'
                                                        : 'สลับไปที่แท็บ "งวดที่เปิดอยู่" เพื่อดูงวดที่ยังเปิดรับ'}
                                            </p>
                                            {roundsTab === 'closed' && closedRounds.length > 0 && closedLotteryTypeFilter !== 'all' && (
                                                <button
                                                    type="button"
                                                    className="btn btn-secondary"
                                                    style={{ marginTop: '0.75rem' }}
                                                    onClick={() => setClosedLotteryTypeFilter('all')}
                                                >
                                                    แสดงหวยทุกประเภท
                                                </button>
                                            )}
                                        </div>
                                    ) : (
                                        <div className={focusedRound ? `dealer-master-detail-shell ${showMasterSidebar ? 'has-sidebar' : ''}` : ''}>
                                            {focusedRound && showMasterSidebar && (
                                                <RoundMasterSidebar
                                                    openRounds={openRounds}
                                                    closedRounds={filteredClosedRounds}
                                                    roundsTab={roundsTab}
                                                    onRoundsTabChange={(nextTab) => {
                                                        setRoundsTab(nextTab)
                                                        const targetList = nextTab === 'open' ? openRounds : filteredClosedRounds
                                                        if (targetList.length > 0) {
                                                            setExpandedRoundId(targetList[0].id)
                                                        } else {
                                                            setExpandedRoundId(null)
                                                        }
                                                    }}
                                                    activeRoundId={focusedRound.id}
                                                    onSelectRound={(id) => setExpandedRoundId(id)}
                                                    onCreateRound={handleOpenCreateModal}
                                                    onCollapseSidebar={() => setShowMasterSidebar(false)}
                                                    headerSummaryCache={roundHeaderSummaryCacheRef.current}
                                                    formatDate={formatDate}
                                                    formatTime={formatTime}
                                                />
                                            )}
                                            <div className={`rounds-list ${focusedRound ? 'dealer-workspace-list' : ''}`}>
                                                {roundsToRender.map(round => (
                                                <RoundAccordionItem
                                                    key={round.id}
                                                    round={round}
                                                    isSelected={selectedRound?.id === round.id}
                                                    onSelect={setSelectedRound}
                                                    onShowSubmissions={() => { setSelectedRound(round); setShowSubmissionsModal(true); }}
                                                    onCloseRound={() => handleCloseRound(round.id)}
                                                    onEditRound={() => handleOpenEditModal(round)}
                                                    onShowNumberLimits={() => {
                                                        if (round.audit_locked_at) {
                                                            toast.error('งวดนี้ถูกล็อกเพื่อตรวจสอบ (อ่านอย่างเดียว) ไม่สามารถตั้งค่าเลขอั้นได้')
                                                            return
                                                        }
                                                        setSelectedRound(round)
                                                        setShowNumberLimitsModal(true)
                                                    }}
                                                    onDeleteRound={() => handleDeleteRound(round.id, round.status)}
                                                    onSyncRoundToHistory={handleSyncRoundToHistory}
                                                    isSyncingHistory={!!syncingRoundIds[round.id]}
                                                    onShowResults={() => {
                                                        if (round.audit_locked_at) {
                                                            toast.error('งวดนี้ถูกล็อกเพื่อตรวจสอบ (อ่านอย่างเดียว) ไม่สามารถแก้ไขผลรางวัลได้')
                                                            return
                                                        }
                                                        setSelectedRound(round)
                                                        setShowResultsModal(true)
                                                    }}
                                                    onToggleActive={() => handleToggleRoundActive(round)}
                                                    onEditInactiveMessage={(r) => setInactiveNoticeRound(r)}
                                                    getStatusBadge={(r) => getStatusBadge(r, true)}
                                                    formatDate={formatDate}
                                                    formatTime={formatTime}
                                                    user={user}
                                                    allMembers={members}
                                                    onCreditUpdate={fetchDealerCredit}
                                                    isExpanded={expandedRoundId === round.id}
                                                    onToggle={() => setExpandedRoundId(expandedRoundId === round.id ? null : round.id)}
                                                    onRoundUpdate={(updatedRound) => {
                                                        setRounds(prev => prev.map(r => r.id === updatedRound.id ? updatedRound : r))
                                                        setSelectedRound(prev => prev?.id === updatedRound.id ? updatedRound : prev)
                                                    }}
                                                    upstreamDealersProp={upstreamDealers}
                                                    cachedHeaderSummary={roundHeaderSummaryCacheRef.current[round.id]}
                                                    onHeaderSummaryLoaded={(id, stats) => {
                                                        roundHeaderSummaryCacheRef.current[id] = stats
                                                    }}
                                                    cachedUpstreamSummary={roundUpstreamSummaryCacheRef.current[round.id]}
                                                    onUpstreamSummaryLoaded={(id, data) => {
                                                        roundUpstreamSummaryCacheRef.current[id] = data
                                                    }}
                                                    onNavigateToUpstreamDealers={() => setActiveTab('upstreamDealers')}
                                                />
                                            ))}
                                            </div>
                                        </div>
                                    )
                                )}
                            </div>
                        )
                    })()}

                    {activeTab === 'members' && (
                        <div className="members-section">
                            {/* Section Title */}
                            <h2 style={{
                                fontSize: '1.25rem',
                                fontWeight: '600',
                                marginBottom: '1rem',
                                color: 'var(--color-text)'
                            }}>
                                <FiUsers style={{ marginRight: '0.5rem', verticalAlign: 'text-bottom' }} />
                                สมาชิก
                            </h2>

                            {/* Add Member Button - Full width on mobile */}
                            <button
                                className="btn btn-primary"
                                onClick={() => setShowAddMemberModal(true)}
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: '0.5rem',
                                    width: '100%',
                                    marginBottom: '1.5rem',
                                    padding: '0.75rem 1rem'
                                }}
                            >
                                <FiPlus /> เพิ่มสมาชิก
                            </button>

                            {/* Referral Section - Moved to top */}
                            <div className="referral-card card" style={{ marginBottom: '1.5rem' }}>
                                <div className="referral-header">
                                    <h3><FiShare2 /> ลิงก์รับสมัครสมาชิก</h3>
                                    <p>ส่งลิงก์หรือ QR Code นี้ให้สมาชิกเพื่อเข้ากลุ่มของคุณ</p>
                                </div>
                                <div className="referral-content">
                                    <div className="qr-wrapper">
                                        <div className="qr-code-bg">
                                            <QRCode
                                                value={`${window.location.origin}/register?ref=${user?.id}`}
                                                size={120}
                                                style={{ height: "auto", maxWidth: "100%", width: "100%" }}
                                            />
                                        </div>
                                    </div>
                                    <div className="link-wrapper">
                                        <div className="referral-link">
                                            {`${window.location.origin}/register?ref=${user?.id}`}
                                        </div>
                                        <button
                                            className="btn btn-outline btn-sm"
                                            onClick={() => {
                                                navigator.clipboard.writeText(`${window.location.origin}/register?ref=${user?.id}`)
                                                toast.success('คัดลอกลิงก์แล้ว!')
                                            }}
                                        >
                                            <FiCopy /> คัดลอก
                                        </button>
                                    </div>
                                </div>
                            </div>

                            {/* Pending Members Section */}
                            {pendingMembers.length > 0 && (
                                <div className="pending-members-section" style={{ marginBottom: '1.5rem' }}>
                                    <div className="section-header" style={{ marginBottom: '0.75rem' }}>
                                        <h3 style={{ fontSize: '1rem', color: 'var(--color-warning)' }}>
                                            <FiClock /> รอการอนุมัติ
                                        </h3>
                                        <span className="badge" style={{ background: 'var(--color-warning)', color: '#000' }}>
                                            {pendingMembers.length} คน
                                        </span>
                                    </div>
                                    <div className="pending-list" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                        {pendingMembers.map(member => (
                                            <div key={member.id} className="pending-member-item card" style={{
                                                padding: '0.75rem 1rem',
                                                display: 'flex',
                                                justifyContent: 'space-between',
                                                alignItems: 'center',
                                                flexWrap: 'wrap',
                                                gap: '0.5rem'
                                            }}>
                                                <div className="member-info">
                                                    <div style={{ fontWeight: 500, display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                                                        <span>{member.full_name || 'ไม่มีชื่อ'}</span>
                                                        {(member.member_code || (member.id ? String(member.id).slice(0, 5) : '')) && (
                                                            <span style={{
                                                                fontSize: '0.75rem',
                                                                color: 'var(--color-primary, #eab308)',
                                                                background: 'rgba(234, 179, 8, 0.12)',
                                                                border: '1px solid rgba(234, 179, 8, 0.25)',
                                                                padding: '0.05rem 0.4rem',
                                                                borderRadius: '4px',
                                                                fontWeight: '600'
                                                            }}>
                                                                ID: {member.member_code || String(member.id).slice(0, 5)}
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div style={{ fontSize: '0.8rem', opacity: 0.7 }}>{member.email}</div>
                                                </div>
                                                <div className="member-actions" style={{ display: 'flex', gap: '0.5rem' }}>
                                                    <button
                                                        className="btn btn-success btn-sm"
                                                        onClick={() => handleApproveMember(member)}
                                                        style={{ padding: '0.35rem 0.75rem' }}
                                                    >
                                                        <FiCheck /> อนุมัติ
                                                    </button>
                                                    <button
                                                        className="btn btn-danger btn-sm"
                                                        onClick={() => handleRejectMember(member)}
                                                        style={{ padding: '0.35rem 0.75rem' }}
                                                    >
                                                        <FiX /> ปฏิเสธ
                                                    </button>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {/* Member Type Filter */}
                            <div className="member-type-filter" style={{
                                marginBottom: '1rem',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '0.5rem'
                            }}>
                                {/* First row: ทั้งหมด - full width */}
                                <button
                                    className={`btn btn-sm ${memberTypeFilter === 'all' ? 'btn-primary' : 'btn-outline'}`}
                                    onClick={() => setMemberTypeFilter('all')}
                                    style={{ width: '100%' }}
                                >
                                    ทั้งหมด ({members.length + downstreamDealers.filter(d => d.membership_status === 'active').length})
                                </button>
                                {/* Second row: สมาชิก + เจ้ามือ - 50% each */}
                                <div style={{ display: 'flex', gap: '0.5rem' }}>
                                    <button
                                        className={`btn btn-sm ${memberTypeFilter === 'member' ? 'btn-primary' : 'btn-outline'}`}
                                        onClick={() => setMemberTypeFilter('member')}
                                        style={{ flex: 1 }}
                                    >
                                        <FiUser /> สมาชิกทั่วไป ({members.length})
                                    </button>
                                    <button
                                        className={`btn btn-sm ${memberTypeFilter === 'dealer' ? 'btn-primary' : 'btn-outline'}`}
                                        onClick={() => setMemberTypeFilter('dealer')}
                                        style={{ flex: 1 }}
                                    >
                                        <FiSend /> เจ้ามือตีเข้า ({downstreamDealers.filter(d => d.membership_status === 'active').length})
                                    </button>
                                </div>
                            </div>

                            {/* Members List Header with Search Box */}
                            <div className="section-header" style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                flexWrap: 'wrap',
                                gap: '1rem',
                                marginBottom: '1rem',
                                marginTop: '1rem'
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                    <h2 style={{ margin: 0 }}>
                                        {memberTypeFilter === 'all' ? 'สมาชิกทั้งหมด' :
                                            memberTypeFilter === 'member' ? 'สมาชิกทั่วไป' : 'เจ้ามือที่ตีเลขเข้ามา'}
                                    </h2>
                                    <span className="badge">
                                        {(() => {
                                            const activeDownstreamDealers = downstreamDealers.filter(d => d.membership_status === 'active')
                                            let list = memberTypeFilter === 'all'
                                                ? [...members.map(m => ({ ...m, is_dealer: false })), ...activeDownstreamDealers]
                                                : memberTypeFilter === 'member'
                                                    ? members.map(m => ({ ...m, is_dealer: false }))
                                                    : activeDownstreamDealers
                                            if (memberSearchQuery.trim()) {
                                                const q = memberSearchQuery.trim().toLowerCase()
                                                list = list.filter(m =>
                                                    (m.full_name || '').toLowerCase().includes(q) ||
                                                    (m.email || '').toLowerCase().includes(q) ||
                                                    (m.phone || '').toLowerCase().includes(q) ||
                                                    (m.line_user_id || '').toLowerCase().includes(q) ||
                                                    (m.bank_account || '').toLowerCase().includes(q)
                                                )
                                            }
                                            return list.length
                                        })()} คน
                                    </span>
                                </div>

                                {/* Search Box Input */}
                                <div className="member-search-wrapper" style={{ position: 'relative' }}>
                                    <FiSearch style={{
                                        position: 'absolute',
                                        left: '0.85rem',
                                        top: '50%',
                                        transform: 'translateY(-50%)',
                                        color: 'var(--color-text-muted)',
                                        fontSize: '1rem',
                                        pointerEvents: 'none'
                                    }} />
                                    <input
                                        type="text"
                                        className="form-input"
                                        placeholder="ค้นหาชื่อ, รหัส ID, เบอร์โทร, อีเมล, LINE User ID..."
                                        value={memberSearchQuery}
                                        onChange={(e) => setMemberSearchQuery(e.target.value)}
                                        style={{
                                            paddingLeft: '2.4rem',
                                            paddingRight: memberSearchQuery ? '2.2rem' : '0.85rem',
                                            width: '100%',
                                            borderRadius: 'var(--radius-md)',
                                            fontSize: '0.9rem',
                                            background: 'var(--color-surface)',
                                            border: '1px solid var(--color-border)'
                                        }}
                                    />
                                    {memberSearchQuery && (
                                        <button
                                            onClick={() => setMemberSearchQuery('')}
                                            style={{
                                                position: 'absolute',
                                                right: '0.5rem',
                                                top: '50%',
                                                transform: 'translateY(-50%)',
                                                background: 'none',
                                                border: 'none',
                                                color: 'var(--color-text-muted)',
                                                cursor: 'pointer',
                                                padding: '0.25rem',
                                                display: 'flex',
                                                alignItems: 'center'
                                            }}
                                        >
                                            <FiX size={16} />
                                        </button>
                                    )}
                                </div>
                            </div>

                            {/* Pending Downstream Dealers Section */}
                            {(() => {
                                const pendingDownstreamDealers = downstreamDealers.filter(d => d.membership_status === 'pending')
                                if (pendingDownstreamDealers.length === 0) return null

                                return (
                                    <div className="pending-dealers-section" style={{ marginBottom: '1.5rem' }}>
                                        <div className="section-header" style={{ marginBottom: '0.75rem' }}>
                                            <h3 style={{ fontSize: '1rem', color: 'var(--color-warning)' }}>
                                                <FiSend /> คำขอเชื่อมต่อจากเจ้ามือ
                                            </h3>
                                            <span className="badge" style={{ background: 'var(--color-warning)', color: 'black' }}>
                                                {pendingDownstreamDealers.length} รายการ
                                            </span>
                                        </div>
                                        <div className="pending-list" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                            {pendingDownstreamDealers.map(dealer => (
                                                <div key={`pending-dealer-${dealer.id}`} className="pending-dealer-item card" style={{
                                                    padding: '1rem',
                                                    border: '1px solid var(--color-warning)',
                                                    background: 'rgba(245, 158, 11, 0.1)'
                                                }}>
                                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
                                                        <div>
                                                            <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                                                                <FiSend style={{ color: 'var(--color-info)' }} />
                                                                <span>{dealer.full_name || 'ไม่มีชื่อ'}</span>
                                                                {(dealer.member_code || (dealer.id ? String(dealer.id).slice(0, 5) : '')) && (
                                                                    <span style={{
                                                                        fontSize: '0.75rem',
                                                                        color: 'var(--color-primary, #eab308)',
                                                                        background: 'rgba(234, 179, 8, 0.12)',
                                                                        border: '1px solid rgba(234, 179, 8, 0.25)',
                                                                        padding: '0.05rem 0.4rem',
                                                                        borderRadius: '4px',
                                                                        fontWeight: '600'
                                                                    }}>
                                                                        ID: {dealer.member_code || String(dealer.id).slice(0, 5)}
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <div style={{ fontSize: '0.8rem', opacity: 0.7 }}>{dealer.email}</div>
                                                            <div style={{ fontSize: '0.75rem', opacity: 0.5, marginTop: '0.25rem' }}>
                                                                ขอเชื่อมต่อเพื่อตีออกยอดมาให้คุณ
                                                            </div>
                                                        </div>
                                                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                                                            <button
                                                                className="btn btn-success btn-sm"
                                                                onClick={() => handleApproveDownstreamDealer(dealer)}
                                                                style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}
                                                            >
                                                                <FiCheck /> ยืนยัน
                                                            </button>
                                                            <button
                                                                className="btn btn-danger btn-sm"
                                                                onClick={() => handleRejectDownstreamDealer(dealer)}
                                                                style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}
                                                            >
                                                                <FiX /> ปฏิเสธ
                                                            </button>
                                                        </div>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )
                            })()}

                            {(() => {
                                const activeDownstreamDealers = downstreamDealers.filter(d => d.membership_status === 'active')
                                let allActive = memberTypeFilter === 'all'
                                    ? [...members.map(m => ({ ...m, is_dealer: false })), ...activeDownstreamDealers]
                                    : memberTypeFilter === 'member'
                                        ? members.map(m => ({ ...m, is_dealer: false }))
                                        : activeDownstreamDealers

                                if (memberSearchQuery.trim()) {
                                    const q = memberSearchQuery.trim().toLowerCase()
                                    allActive = allActive.filter(m => {
                                        const mAssistants = memberAssistants.filter(a => a.profile_id === m.id)
                                        const matchesAssistant = mAssistants.some(a =>
                                            (a.assistant_name || '').toLowerCase().includes(q) ||
                                            (a.line_user_id || '').toLowerCase().includes(q)
                                        )
                                        return (
                                            (m.full_name || '').toLowerCase().includes(q) ||
                                            (m.email || '').toLowerCase().includes(q) ||
                                            (m.phone || '').toLowerCase().includes(q) ||
                                            (m.line_user_id || '').toLowerCase().includes(q) ||
                                            (m.bank_account || '').toLowerCase().includes(q) ||
                                            (m.member_code || '').toLowerCase().includes(q) ||
                                            String(m.id || '').toLowerCase().includes(q) ||
                                            matchesAssistant
                                        )
                                    })
                                }

                                const filteredMembers = allActive
                                const pendingDownstreamDealers = downstreamDealers.filter(d => d.membership_status === 'pending')

                                if (filteredMembers.length === 0 && pendingMembers.length === 0 && pendingDownstreamDealers.length === 0) {
                                    return (
                                        <div className="empty-state card">
                                            <FiUsers className="empty-icon" />
                                            <h3>ยังไม่มีสมาชิก</h3>
                                            <p>ส่งลิงก์ด้านบนให้คนที่ต้องการเข้าร่วม</p>
                                        </div>
                                    )
                                }

                                if (filteredMembers.length === 0) {
                                    return (
                                        <div className="empty-state card" style={{ padding: '1.5rem' }}>
                                            <p style={{ opacity: 0.7 }}>
                                                {memberSearchQuery ? `ไม่พบข้อมูลสมาชิกที่ค้นหา "${memberSearchQuery}"` : (memberTypeFilter === 'dealer' ? 'ยังไม่มีเจ้ามือที่ตีเลขเข้ามา' : 'ยังไม่มีสมาชิกที่อนุมัติแล้ว')}
                                            </p>
                                        </div>
                                    )
                                }

                                return (
                                    <div className="members-accordion-list">
                                        {filteredMembers.map(member => (
                                            <MemberAccordionItem
                                                key={member.is_dealer ? `dealer-${member.id}` : member.id}
                                                member={member}
                                                formatDate={formatDate}
                                                isExpanded={expandedMemberId === (member.is_dealer ? `dealer-${member.id}` : member.id)}
                                                onToggle={() => setExpandedMemberId(
                                                    expandedMemberId === (member.is_dealer ? `dealer-${member.id}` : member.id)
                                                        ? null
                                                        : (member.is_dealer ? `dealer-${member.id}` : member.id)
                                                )}
                                                onBlock={() => member.is_dealer ? handleBlockDownstreamDealer(member) : handleBlockMember(member)}
                                                onDelete={() => member.is_dealer ? null : handleDeleteMember(member)}
                                                onDisconnect={member.is_dealer ? () => handleDisconnectDealer(member) : null}
                                                dealerBankAccounts={dealerBankAccounts}
                                                allowedLotteryTypes={allowedLotteryTypes}
                                                onUpdateBank={(bankAccountId) => handleUpdateMemberBank(member, bankAccountId)}
                                                onUpdateBankByType={(lotteryType, bankAccountId) => handleUpdateMemberBankByType(member, lotteryType, bankAccountId)}
                                                onUpdateMemberPayoutBankByType={(lotteryType, bankAccountId) => handleUpdateMemberPayoutBankByType(member, lotteryType, bankAccountId)}
                                                isDealer={member.is_dealer}
                                                onCopyCredentials={copyMemberCredentials}
                                                isPerUserYearly={false}
                                                onUpdateLineUserId={(lineId) => handleUpdateMemberLineUserId(member.id, lineId)}
                                                assistants={member.is_dealer ? [] : memberAssistants.filter(a => a.profile_id === member.id)}
                                                onAddAssistant={(lineUid, name) => handleAddMemberAssistant(member.id, lineUid, name)}
                                                onToggleAssistantSummary={handleToggleAssistantSummary}
                                                onDeleteAssistant={handleDeleteMemberAssistant}
                                            />
                                        ))}
                                    </div>
                                )
                            })()}

                            {/* Blocked Members Section */}
                            {(() => {
                                const blockedDownstreamDealers = downstreamDealers.filter(d => d.membership_status === 'blocked')
                                const allBlocked = [
                                    ...blockedMembers.map(m => ({ ...m, is_dealer: false })),
                                    ...blockedDownstreamDealers
                                ]

                                if (allBlocked.length === 0) return null

                                return (
                                    <div className="blocked-members-section" style={{ marginTop: '1.5rem' }}>
                                        <div className="section-header" style={{ marginBottom: '0.75rem' }}>
                                            <h3 style={{ fontSize: '1rem', color: 'var(--color-error)' }}>
                                                <FiLock /> บล็อคแล้ว
                                            </h3>
                                            <span className="badge" style={{ background: 'var(--color-error)' }}>
                                                {allBlocked.length} คน
                                            </span>
                                        </div>
                                        <div className="blocked-list" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                            {allBlocked.map(member => (
                                                <div key={member.is_dealer ? `dealer-${member.id}` : member.id} className="blocked-member-item card" style={{
                                                    padding: '0.75rem 1rem',
                                                    display: 'flex',
                                                    justifyContent: 'space-between',
                                                    alignItems: 'center',
                                                    opacity: 0.7,
                                                    border: member.is_dealer ? '1px solid var(--color-info)' : undefined
                                                }}>
                                                    <div className="member-info" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                        <div>
                                                            <div style={{ fontWeight: 500, display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                                                                <span>{member.full_name || 'ไม่มีชื่อ'}</span>
                                                                {(member.member_code || (member.id ? String(member.id).slice(0, 5) : '')) && (
                                                                    <span style={{
                                                                        fontSize: '0.75rem',
                                                                        color: 'var(--color-primary, #eab308)',
                                                                        background: 'rgba(234, 179, 8, 0.12)',
                                                                        border: '1px solid rgba(234, 179, 8, 0.25)',
                                                                        padding: '0.05rem 0.4rem',
                                                                        borderRadius: '4px',
                                                                        fontWeight: '600'
                                                                    }}>
                                                                        ID: {member.member_code || String(member.id).slice(0, 5)}
                                                                    </span>
                                                                )}
                                                                {member.is_dealer && (
                                                                    <span style={{
                                                                        background: 'var(--color-info)',
                                                                        color: '#fff',
                                                                        padding: '0.1rem 0.4rem',
                                                                        borderRadius: '4px',
                                                                        fontSize: '0.65rem',
                                                                        fontWeight: '600'
                                                                    }}>
                                                                        เจ้ามือ
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <div style={{ fontSize: '0.8rem', opacity: 0.7 }}>{member.email}</div>
                                                        </div>
                                                    </div>
                                                    <button
                                                        className="btn btn-outline btn-sm"
                                                        onClick={() => member.is_dealer ? handleBlockDownstreamDealer(member) : handleUnblockMember(member)}
                                                        style={{ padding: '0.35rem 0.75rem' }}
                                                    >
                                                        ปลดบล็อค
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )
                            })()}
                        </div>
                    )}

                    {activeTab === 'upstreamDealers' && (
                        <UpstreamDealersTab
                            user={user}
                            upstreamDealers={upstreamDealers}
                            setUpstreamDealers={setUpstreamDealers}
                            loadingUpstream={loadingUpstream}
                            setLoadingUpstream={setLoadingUpstream}
                            fetchUpstreamDealers={fetchUpstreamDealers}
                        />
                    )}

                    {activeTab === 'lineBot' && (
                        <DealerLineBotTab user={user} profile={profile} />
                    )}

                    {activeTab === 'automation' && (
                        <DealerAutomationTab user={user} profile={profile} />
                    )}

                    {activeTab === 'profile' && (
                        <DealerProfileTab
                        user={user}
                        profile={profile}
                        subscription={subscription}
                        formatDate={formatDate}
                        onBankAccountsChange={async () => {
                            const { data } = await supabase
                                .from('dealer_bank_accounts')
                                .select('*')
                                .eq('dealer_id', user.id)
                                .order('is_default', { ascending: false })
                                .order('created_at', { ascending: true })
                            setDealerBankAccounts(data || [])
                        }}
                    />
                    )}

                    {activeTab === 'referral' && (
                        <ReferralAffiliateTab user={user} profile={profile} isDealer={true} />
                    )}
                </div>
            </div>

            {/* Mobile Floating Bottom Navigation Bar */}
            <DealerBottomNav
                activeTab={activeTab}
                onSelectTab={handleBottomNavSelect}
                membersCount={members.length + downstreamDealers.filter(d => d.membership_status === 'active').length}
                upstreamCount={upstreamDealers.length}
            />

            {/* Delete History Item Modal */}
            {deleteHistoryItem && (
                <div className="modal-overlay" onClick={() => setDeleteHistoryItem(null)}>
                    <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '420px', textAlign: 'center' }}>
                        <div style={{ color: '#ef4444', marginBottom: '1rem', display: 'flex', justifyContent: 'center' }}>
                            <div style={{ background: 'rgba(239, 68, 68, 0.15)', padding: '1rem', borderRadius: '50%', display: 'inline-flex' }}>
                                <FiTrash2 size={36} />
                            </div>
                        </div>
                        <h3 style={{ fontSize: '1.2rem', fontWeight: 700, marginBottom: '0.5rem' }}>
                            ยืนยันลบประวัติงวดหวย?
                        </h3>
                        <p style={{ color: 'var(--color-text-muted)', fontSize: '0.9rem', marginBottom: '1.5rem' }}>
                            คุณต้องการลบประวัติงวด <strong style={{ color: 'var(--color-text-main)' }}>{LOTTERY_TYPES[deleteHistoryItem.lottery_type] || deleteHistoryItem.lottery_type}</strong> ({formatDate(getRoundCloseDate(deleteHistoryItem) || deleteHistoryItem.close_time || deleteHistoryItem.round_date)}) หรือไม่?
                            <br />
                            <span style={{ fontSize: '0.8rem', color: '#ef4444', marginTop: '0.5rem', display: 'block' }}>*รายการประวัติและสรุปงวดนี้จะถูกลบออกจากระบบโดยสมบูรณ์</span>
                        </p>
                        <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center' }}>
                            <button
                                className="btn btn-secondary"
                                onClick={() => setDeleteHistoryItem(null)}
                                disabled={deletingHistory}
                                style={{ flex: 1 }}
                            >
                                ยกเลิก
                            </button>
                            <button
                                className="btn"
                                onClick={confirmDeleteHistoryRecord}
                                disabled={deletingHistory}
                                style={{ flex: 1, background: '#ef4444', color: '#fff', border: 'none' }}
                            >
                                {deletingHistory ? 'กำลังลบ...' : 'ยืนยันลบ'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Create Round Modal */}
            {showCreateModal && (
                <div className="modal-overlay round-form-modal-overlay" onClick={() => setShowCreateModal(false)}>
                    <div className="modal modal-lg round-form-modal" onClick={e => e.stopPropagation()}>
                        <div className="modal-header">
                            <h3><FiPlus /> สร้างงวดหวยใหม่</h3>
                            <button className="modal-close" onClick={() => setShowCreateModal(false)}>
                                <FiX />
                            </button>
                        </div>

                        <div className="modal-body">
                            {/* Round Mode: Real vs Test Round */}
                            {(() => {
                                const quotaExceeded = testRoundConfig.maxRounds > 0 && testRoundsUsedCount >= testRoundConfig.maxRounds
                                const canChooseTest = testRoundConfig.enabled && !quotaExceeded
                                return (
                                    <div className="form-group" style={{ marginBottom: '1rem' }}>
                                        <label className="form-label">รูปแบบงวดหวย</label>
                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.55rem' }}>
                                            <button
                                                type="button"
                                                onClick={() => setRoundForm(prev => ({ ...prev, is_test_round: false }))}
                                                style={{
                                                    padding: '0.65rem 0.75rem',
                                                    borderRadius: '10px',
                                                    border: `1.5px solid ${!roundForm.is_test_round ? 'var(--color-primary, #f59e0b)' : 'var(--color-border)'}`,
                                                    background: !roundForm.is_test_round ? 'rgba(245, 158, 11, 0.14)' : 'rgba(255, 255, 255, 0.03)',
                                                    color: !roundForm.is_test_round ? '#fbbf24' : 'var(--color-text-muted)',
                                                    cursor: 'pointer',
                                                    textAlign: 'left',
                                                    display: 'flex',
                                                    flexDirection: 'column',
                                                    gap: '0.15rem'
                                                }}
                                            >
                                                <span style={{ fontWeight: 700, fontSize: '0.88rem' }}>🎯 งวดจริง</span>
                                                <span style={{ fontSize: '0.72rem', opacity: 0.85 }}>ใช้งานจริง คิดค่าบริการตามแพ็คเกจ</span>
                                            </button>
                                            <button
                                                type="button"
                                                disabled={!canChooseTest}
                                                onClick={() => canChooseTest && setRoundForm(prev => ({ ...prev, is_test_round: true }))}
                                                style={{
                                                    padding: '0.65rem 0.75rem',
                                                    borderRadius: '10px',
                                                    border: `1.5px solid ${roundForm.is_test_round ? '#22d3ee' : 'var(--color-border)'}`,
                                                    background: roundForm.is_test_round ? 'rgba(6, 182, 212, 0.15)' : 'rgba(255, 255, 255, 0.03)',
                                                    color: roundForm.is_test_round ? '#67e8f9' : 'var(--color-text-muted)',
                                                    cursor: canChooseTest ? 'pointer' : 'not-allowed',
                                                    opacity: canChooseTest ? 1 : 0.5,
                                                    textAlign: 'left',
                                                    display: 'flex',
                                                    flexDirection: 'column',
                                                    gap: '0.15rem'
                                                }}
                                            >
                                                <span style={{ fontWeight: 700, fontSize: '0.88rem' }}>🧪 งวดทดลอง (ฟรี)</span>
                                                <span style={{ fontSize: '0.72rem', opacity: 0.85 }}>
                                                    {!testRoundConfig.enabled
                                                        ? 'ปิดใช้งานโดยผู้ดูแลระบบ'
                                                        : quotaExceeded
                                                            ? `ใช้ครบโควตาแล้ว (${testRoundsUsedCount}/${testRoundConfig.maxRounds} งวด)`
                                                            : (testRoundConfig.maxRounds > 0
                                                                ? `ไม่หักเครดิต • เหลือ ${testRoundConfig.maxRounds - testRoundsUsedCount}/${testRoundConfig.maxRounds} งวด`
                                                                : 'ไม่หักเครดิต • ไม่จำกัดจำนวนงวด')}
                                                </span>
                                            </button>
                                        </div>
                                        {roundForm.is_test_round && (
                                            <div style={{
                                                marginTop: '0.5rem',
                                                padding: '0.55rem 0.75rem',
                                                borderRadius: '8px',
                                                background: 'rgba(6, 182, 212, 0.1)',
                                                border: '1px solid rgba(6, 182, 212, 0.35)',
                                                color: '#67e8f9',
                                                fontSize: '0.76rem',
                                                lineHeight: 1.45
                                            }}>
                                                🧪 <strong>โหมดทดลอง:</strong> ไม่หักเครดิต และไม่บันทึกเข้าประวัติการเงินจริง
                                                {(testRoundConfig.maxItems > 0 || testRoundConfig.maxAmount > 0) && (
                                                    <span>
                                                        {' '}(จำกัด
                                                        {testRoundConfig.maxItems > 0 ? ` สูงสุด ${testRoundConfig.maxItems.toLocaleString()} รายการ` : ''}
                                                        {testRoundConfig.maxItems > 0 && testRoundConfig.maxAmount > 0 ? ' /' : ''}
                                                        {testRoundConfig.maxAmount > 0 ? ` ยอดรวมไม่เกิน ฿${testRoundConfig.maxAmount.toLocaleString()}` : ''})
                                                    </span>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                )
                            })()}

                            {/* Lottery Type */}
                            <div className="form-group">
                                <label className="form-label">ประเภทหวย</label>
                                <div className="lottery-type-grid">
                                    {Object.entries(LOTTERY_TYPES)
                                        .filter(([key]) => {
                                            const allowedList = (allowedLotteryTypes && allowedLotteryTypes.length > 0)
                                                ? allowedLotteryTypes
                                                : (profile?.allowed_lottery_types && profile.allowed_lottery_types.length > 0 ? profile.allowed_lottery_types : Object.keys(LOTTERY_TYPES))
                                            return allowedList.includes(key)
                                        })
                                        .map(([key, label]) => (
                                            <button
                                                key={key}
                                                type="button"
                                                className={`type-option ${roundForm.lottery_type === key ? 'active' : ''}`}
                                                onClick={() => handleLotteryTypeChange(key)}
                                            >
                                                {label}
                                            </button>
                                        ))}
                                </div>
                            </div>

                            {/* Custom Name */}
                            <div className="form-group">
                                <label className="form-label">ชื่องวด (ไม่บังคับ)</label>
                                <input
                                    type="text"
                                    className="form-input"
                                    placeholder={LOTTERY_TYPES[roundForm.lottery_type]}
                                    value={roundForm.lottery_name}
                                    onChange={e => setRoundForm({ ...roundForm, lottery_name: e.target.value })}
                                    onFocus={handleInputFocus}
                                    onKeyDown={handleInputKeyDown}
                                />
                            </div>

                            {/* Open Date & Time */}
                            <div className="form-row">
                                <div className="form-group">
                                    <label className="form-label">วันที่เปิด</label>
                                    <input
                                        type="date"
                                        className="form-input"
                                        value={roundForm.open_date}
                                        onChange={e => setRoundForm({ ...roundForm, open_date: e.target.value })}
                                        onKeyDown={handleInputKeyDown}
                                    />
                                </div>
                                <div className="form-group">
                                    <label className="form-label">เวลาเปิด</label>
                                    <input
                                        type="time"
                                        className="form-input"
                                        value={roundForm.open_time}
                                        onChange={e => setRoundForm({ ...roundForm, open_time: e.target.value })}
                                        onKeyDown={handleInputKeyDown}
                                    />
                                </div>
                            </div>

                            {/* Close Date & Time */}
                            <div className="form-row">
                                <div className="form-group">
                                    <label className="form-label">วันที่ปิด</label>
                                    <input
                                        type="date"
                                        className="form-input"
                                        value={roundForm.close_date}
                                        onChange={e => setRoundForm({ ...roundForm, close_date: e.target.value })}
                                        onKeyDown={handleInputKeyDown}
                                    />
                                </div>
                                <div className="form-group">
                                    <label className="form-label">เวลาปิด</label>
                                    <input
                                        type="time"
                                        className="form-input"
                                        value={roundForm.close_time}
                                        onChange={e => setRoundForm({ ...roundForm, close_time: e.target.value })}
                                        onKeyDown={handleInputKeyDown}
                                    />
                                </div>
                            </div>

                            {/* Notify close to groups */}
                            <div className="form-group">
                                <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                                    <input
                                        type="checkbox"
                                        checked={roundForm.notify_close_to_groups ?? true}
                                        onChange={e => setRoundForm({ ...roundForm, notify_close_to_groups: e.target.checked })}
                                        style={{ width: '1.1rem', height: '1.1rem', cursor: 'pointer' }}
                                    />
                                    <span>ส่งการแจ้งปิดไปยังกลุ่ม</span>
                                </label>
                                <p className="form-hint" style={{ marginTop: '0.25rem', fontSize: '0.75rem', opacity: 0.7 }}>
                                    เมื่อถึงเวลาปิด ระบบจะส่งข้อความแจ้งปิดรับไปยังกลุ่ม LINE ที่ผูกไว้โดยอัตโนมัติ
                                </p>
                            </div>

                            {/* Delete After Submit */}
                            <div className="form-row">
                                <div className="form-group" style={{ flex: 1 }}>
                                    <label className="form-label">ยกเลิกหลังป้อนภายใน (นาที)</label>
                                    <input
                                        type="number"
                                        className="form-input"
                                        value={roundForm.delete_after_submit_minutes ?? 120}
                                        onChange={e => setRoundForm({ ...roundForm, delete_after_submit_minutes: parseInt(e.target.value) || 0 })}
                                        onFocus={handleInputFocus}
                                        onKeyDown={handleInputKeyDown}
                                        min="0"
                                        placeholder="0 = ไม่จำกัด"
                                    />
                                    <p className="form-hint" style={{ marginTop: '0.25rem', fontSize: '0.75rem', opacity: 0.7 }}>
                                        0 = ยกเลิกได้จนกว่าจะถึงเวลาก่อนปิดรับ
                                    </p>
                                </div>
                            </div>

                            {/* Delete Before */}
                            <div className="form-row">
                                <div className="form-group">
                                    <label className="form-label">ยกเลิกก่อนปิดรับ (นาที)</label>
                                    <input
                                        type="number"
                                        className="form-input"
                                        value={roundForm.delete_before_minutes}
                                        onChange={e => setRoundForm({ ...roundForm, delete_before_minutes: parseInt(e.target.value) || 0 })}
                                        onFocus={handleInputFocus}
                                        onKeyDown={handleInputKeyDown}
                                    />
                                </div>
                                <div className="form-group">
                                    <label className="form-label">สัญลักษณ์สกุลเงิน</label>
                                    <select
                                        className="form-input"
                                        value={roundForm.currency_symbol}
                                        onChange={e => {
                                            const symbol = e.target.value
                                            const name = symbol === '฿' ? 'บาท' : 'กีบ'
                                            setRoundForm({ ...roundForm, currency_symbol: symbol, currency_name: name })
                                        }}
                                    >
                                        <option value="฿">฿ บาท</option>
                                        <option value="₭">₭ กีบ</option>
                                    </select>
                                </div>
                            </div>

                            {/* Limits by Bet Type - Based on selected lottery type */}
                            <div className="form-section">
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.25rem', flexWrap: 'wrap', gap: '0.25rem' }}>
                                    <h4 style={{ margin: 0 }}>ค่าอั้นตามประเภทเลข ({LOTTERY_TYPES[roundForm.lottery_type]})</h4>
                                    <span style={{ fontSize: '0.75rem', color: 'var(--color-primary)', opacity: 0.9 }}>
                                        (เลื่อนซ้าย-ขวาเพื่อตั้งค่า)
                                    </span>
                                </div>
                                <p className="form-hint" style={{ marginBottom: '0.75rem', opacity: 0.7, fontSize: '0.85rem' }}>
                                    อัตราจ่ายจะใช้ตามที่ตั้งค่าให้แต่ละลูกค้า
                                </p>

                                <div className="round-limits-scroll-container">
                                    <div className="round-limits-table-wrapper">
                                        <div style={{
                                            display: 'grid',
                                            gridTemplateColumns: 'repeat(auto-fill, minmax(450px, 1fr))',
                                            gap: '0.5rem'
                                        }}>
                                            {Object.entries(BET_TYPES_BY_LOTTERY[roundForm.lottery_type] || {}).map(([key, config]) => (
                                                <div key={key} style={{
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'space-between',
                                                    padding: '0.6rem 0.8rem',
                                                    background: 'rgba(212, 175, 55, 0.08)',
                                                    borderRadius: 'var(--radius-sm)',
                                                    border: '1px solid rgba(212, 175, 55, 0.2)',
                                                    whiteSpace: 'nowrap'
                                                }}>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexShrink: 0, marginRight: '0.5rem' }}>
                                                        <span style={{ fontWeight: 500, color: 'var(--color-primary)', fontSize: '0.9rem', minWidth: '65px' }}>
                                                            {config.label}
                                                        </span>
                                                        {config.isSet && <span className="set-badge" style={{ fontSize: '0.65rem', padding: '0.1rem 0.25rem' }}>ชุด</span>}
                                                    </div>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'nowrap', flexShrink: 0 }}>
                                                        <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>อั้น</span>
                                                        <input
                                                            type="number"
                                                            className="form-input small"
                                                            style={{ width: '80px', textAlign: 'center', padding: '0.35rem 0.5rem', fontSize: '0.9rem' }}
                                                            value={roundForm.type_limits[key] || 0}
                                                            onChange={e => setRoundForm({
                                                                ...roundForm,
                                                                type_limits: {
                                                                    ...roundForm.type_limits,
                                                                    [key]: parseInt(e.target.value) || 0
                                                                }
                                                            })}
                                                            data-enter-col="type-limit"
                                                            enterKeyHint="enter"
                                                            onPointerDown={handleColPointerDown}
                                                            onTouchStart={handleColPointerDown}
                                                            onFocus={handleInputFocus}
                                                            onBlur={handleColBlur}
                                                            onKeyDown={handleInputKeyDown}
                                                        />
                                                        <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)', minWidth: '25px' }}>{config.isSet ? 'ชุด' : roundForm.currency_name}</span>
                                                        <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)', marginLeft: '0.25rem' }}>ปิด</span>
                                                        <input
                                                            type="time"
                                                            className="form-input small"
                                                            style={{ width: '85px', padding: '0.35rem 0.3rem', fontSize: '0.85rem' }}
                                                            value={roundForm.type_close_times?.[key] || ''}
                                                            onChange={e => setRoundForm({
                                                                ...roundForm,
                                                                type_close_times: {
                                                                    ...roundForm.type_close_times,
                                                                    [key]: e.target.value
                                                                }
                                                            })}
                                                            data-enter-col="type-close-time"
                                                            enterKeyHint="enter"
                                                            onPointerDown={handleColPointerDown}
                                                            onTouchStart={handleColPointerDown}
                                                            onFocus={handleInputFocus}
                                                            onBlur={handleColBlur}
                                                            onKeyDown={handleInputKeyDown}
                                                        />
                                                        <select
                                                            className="form-input small"
                                                            style={{ width: '100px', padding: '0.35rem 0.3rem', fontSize: '0.85rem', marginLeft: '0.25rem' }}
                                                            value={roundForm.type_close_time_behaviors?.[key] || 'close_immediately'}
                                                            onChange={e => setRoundForm({
                                                                ...roundForm,
                                                                type_close_time_behaviors: {
                                                                    ...roundForm.type_close_time_behaviors,
                                                                    [key]: e.target.value
                                                                }
                                                            })}
                                                            data-enter-col="type-close-behavior"
                                                            onPointerDown={handleColPointerDown}
                                                            onTouchStart={handleColPointerDown}
                                                            onFocus={handleInputFocus}
                                                            onBlur={handleColBlur}
                                                            onKeyDown={handleInputKeyDown}
                                                        >
                                                            <option value="close_immediately">ปิดรับทันที</option>
                                                            <option value="return_excess">คืนเลขเกิน</option>
                                                        </select>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="modal-footer round-modal-footer">
                            <div className="round-footer-grid">
                                <button
                                    type="button"
                                    className="btn btn-secondary round-footer-btn"
                                    onClick={handleResetToSystemDefaults}
                                    title="คืนค่าข้อมูลเป็นค่าที่ระบบกำหนดจากโรงงาน"
                                >
                                    <FiRotateCcw /> ใช้ค่าเริ่มต้นระบบ
                                </button>
                                <button
                                    type="button"
                                    className="btn round-footer-btn round-save-template-btn"
                                    onClick={handleSaveTemplate}
                                    disabled={savingTemplate}
                                >
                                    {savingTemplate ? 'กำลังบันทึก...' : (
                                        <>
                                            <FiSave /> บันทึกเป็นค่าเริ่มต้น
                                        </>
                                    )}
                                </button>
                                <button
                                    type="button"
                                    className="btn btn-secondary round-footer-btn round-footer-btn-cancel"
                                    onClick={() => setShowCreateModal(false)}
                                >
                                    ยกเลิก
                                </button>
                                <button
                                    type="button"
                                    className="btn btn-primary round-footer-btn"
                                    onClick={handleCreateRound}
                                >
                                    <FiCheck /> สร้างงวด
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Edit Round Modal */}
            {showEditModal && editingRound && (
                <div className="modal-overlay round-form-modal-overlay" onClick={() => { setShowEditModal(false); setEditingRound(null); }}>
                    <div className="modal modal-lg round-form-modal" onClick={e => e.stopPropagation()}>
                        <div className="modal-header">
                            <h3><FiEdit2 /> แก้ไขงวดหวย</h3>
                            <button className="modal-close" onClick={() => { setShowEditModal(false); setEditingRound(null); }}>
                                <FiX />
                            </button>
                        </div>

                        <div className="modal-body">
                            {/* Lottery Type - Disabled for edit */}
                            <div className="form-group">
                                <label className="form-label">ประเภทหวย</label>
                                <div className="lottery-type-grid">
                                    {Object.entries(LOTTERY_TYPES).map(([key, label]) => (
                                        <button
                                            key={key}
                                            type="button"
                                            className={`type-option ${roundForm.lottery_type === key ? 'active' : ''}`}
                                            onClick={() => handleLotteryTypeChange(key)}
                                            disabled={true}
                                            style={{ opacity: roundForm.lottery_type === key ? 1 : 0.5, cursor: 'not-allowed' }}
                                        >
                                            {label}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Custom Name */}
                            <div className="form-group">
                                <label className="form-label">ชื่องวด (ไม่บังคับ)</label>
                                <input
                                    type="text"
                                    className="form-input"
                                    placeholder={LOTTERY_TYPES[roundForm.lottery_type]}
                                    value={roundForm.lottery_name}
                                    onChange={e => setRoundForm({ ...roundForm, lottery_name: e.target.value })}
                                    onFocus={handleInputFocus}
                                    onKeyDown={handleInputKeyDown}
                                />
                            </div>

                            {/* Open Date & Time */}
                            <div className="form-row">
                                <div className="form-group">
                                    <label className="form-label">วันที่เปิด</label>
                                    <input
                                        type="date"
                                        className="form-input"
                                        value={roundForm.open_date}
                                        onChange={e => setRoundForm({ ...roundForm, open_date: e.target.value })}
                                        onKeyDown={handleInputKeyDown}
                                    />
                                </div>
                                <div className="form-group">
                                    <label className="form-label">เวลาเปิด</label>
                                    <input
                                        type="time"
                                        className="form-input"
                                        value={roundForm.open_time}
                                        onChange={e => setRoundForm({ ...roundForm, open_time: e.target.value })}
                                        onKeyDown={handleInputKeyDown}
                                    />
                                </div>
                            </div>

                            {/* Close Date & Time */}
                            <div className="form-row">
                                <div className="form-group">
                                    <label className="form-label">วันที่ปิด</label>
                                    <input
                                        type="date"
                                        className="form-input"
                                        value={roundForm.close_date}
                                        onChange={e => setRoundForm({ ...roundForm, close_date: e.target.value })}
                                        onKeyDown={handleInputKeyDown}
                                    />
                                </div>
                                <div className="form-group">
                                    <label className="form-label">เวลาปิด</label>
                                    <input
                                        type="time"
                                        className="form-input"
                                        value={roundForm.close_time}
                                        onChange={e => setRoundForm({ ...roundForm, close_time: e.target.value })}
                                        onKeyDown={handleInputKeyDown}
                                    />
                                </div>
                            </div>

                            {/* Notify close to groups */}
                            <div className="form-group">
                                <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                                    <input
                                        type="checkbox"
                                        checked={roundForm.notify_close_to_groups ?? true}
                                        onChange={e => setRoundForm({ ...roundForm, notify_close_to_groups: e.target.checked })}
                                        style={{ width: '1.1rem', height: '1.1rem', cursor: 'pointer' }}
                                    />
                                    <span>ส่งการแจ้งปิดไปยังกลุ่ม</span>
                                </label>
                                <p className="form-hint" style={{ marginTop: '0.25rem', fontSize: '0.75rem', opacity: 0.7 }}>
                                    เมื่อถึงเวลาปิด ระบบจะส่งข้อความแจ้งปิดรับไปยังกลุ่ม LINE ที่ผูกไว้โดยอัตโนมัติ
                                </p>
                            </div>

                            {/* Delete After Submit */}
                            <div className="form-row">
                                <div className="form-group" style={{ flex: 1 }}>
                                    <label className="form-label">ยกเลิกหลังป้อนภายใน (นาที)</label>
                                    <input
                                        type="number"
                                        className="form-input"
                                        value={roundForm.delete_after_submit_minutes ?? 120}
                                        onChange={e => setRoundForm({ ...roundForm, delete_after_submit_minutes: parseInt(e.target.value) || 0 })}
                                        onFocus={handleInputFocus}
                                        onKeyDown={handleInputKeyDown}
                                        min="0"
                                        placeholder="0 = ไม่จำกัด"
                                    />
                                    <p className="form-hint" style={{ marginTop: '0.25rem', fontSize: '0.75rem', opacity: 0.7 }}>
                                        0 = ยกเลิกได้จนกว่าจะถึงเวลาก่อนปิดรับ
                                    </p>
                                </div>
                            </div>

                            {/* Delete Before */}
                            <div className="form-row">
                                <div className="form-group">
                                    <label className="form-label">ยกเลิกก่อนปิดรับ (นาที)</label>
                                    <input
                                        type="number"
                                        className="form-input"
                                        value={roundForm.delete_before_minutes}
                                        onChange={e => setRoundForm({ ...roundForm, delete_before_minutes: parseInt(e.target.value) || 0 })}
                                        onFocus={handleInputFocus}
                                        onKeyDown={handleInputKeyDown}
                                    />
                                </div>
                                <div className="form-group">
                                    <label className="form-label">สัญลักษณ์สกุลเงิน</label>
                                    <select
                                        className="form-input"
                                        value={roundForm.currency_symbol}
                                        onChange={e => {
                                            const symbol = e.target.value
                                            const name = symbol === '฿' ? 'บาท' : 'กีบ'
                                            setRoundForm({ ...roundForm, currency_symbol: symbol, currency_name: name })
                                        }}
                                    >
                                        <option value="฿">฿ บาท</option>
                                        <option value="₭">₭ กีบ</option>
                                    </select>
                                </div>
                            </div>

                            {/* Limits by Bet Type - Compact Style */}
                            <div className="form-section">
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.25rem', flexWrap: 'wrap', gap: '0.25rem' }}>
                                    <h4 style={{ margin: 0 }}>ค่าอั้นตามประเภทเลข ({LOTTERY_TYPES[roundForm.lottery_type]})</h4>
                                    <span style={{ fontSize: '0.75rem', color: 'var(--color-primary)', opacity: 0.9 }}>
                                        (เลื่อนซ้าย-ขวาเพื่อตั้งค่า)
                                    </span>
                                </div>
                                <p className="form-hint" style={{ marginBottom: '0.75rem', opacity: 0.7, fontSize: '0.85rem' }}>
                                    อัตราจ่ายจะใช้ตามที่ตั้งค่าให้แต่ละลูกค้า
                                </p>

                                <div className="round-limits-scroll-container">
                                    <div className="round-limits-table-wrapper">
                                        <div style={{
                                            display: 'grid',
                                            gridTemplateColumns: 'repeat(auto-fill, minmax(450px, 1fr))',
                                            gap: '0.5rem'
                                        }}>
                                            {Object.entries(BET_TYPES_BY_LOTTERY[roundForm.lottery_type] || {}).map(([key, config]) => (
                                                <div key={key} style={{
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'space-between',
                                                    padding: '0.6rem 0.8rem',
                                                    background: 'rgba(212, 175, 55, 0.08)',
                                                    borderRadius: 'var(--radius-sm)',
                                                    border: '1px solid rgba(212, 175, 55, 0.2)',
                                                    whiteSpace: 'nowrap'
                                                }}>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexShrink: 0, marginRight: '0.5rem' }}>
                                                        <span style={{ fontWeight: 500, color: 'var(--color-primary)', fontSize: '0.9rem', minWidth: '65px' }}>
                                                            {config.label}
                                                        </span>
                                                        {config.isSet && <span className="set-badge" style={{ fontSize: '0.65rem', padding: '0.1rem 0.25rem' }}>ชุด</span>}
                                                    </div>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'nowrap', flexShrink: 0 }}>
                                                        <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>อั้น</span>
                                                        <input
                                                            type="number"
                                                            className="form-input small"
                                                            style={{ width: '80px', textAlign: 'center', padding: '0.35rem 0.5rem', fontSize: '0.9rem' }}
                                                            value={roundForm.type_limits[key] || 0}
                                                            onChange={e => setRoundForm({
                                                                ...roundForm,
                                                                type_limits: {
                                                                    ...roundForm.type_limits,
                                                                    [key]: parseInt(e.target.value) || 0
                                                                }
                                                            })}
                                                            data-enter-col="type-limit"
                                                            enterKeyHint="enter"
                                                            onPointerDown={handleColPointerDown}
                                                            onTouchStart={handleColPointerDown}
                                                            onFocus={handleInputFocus}
                                                            onBlur={handleColBlur}
                                                            onKeyDown={handleInputKeyDown}
                                                        />
                                                        <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)', minWidth: '25px' }}>{config.isSet ? 'ชุด' : roundForm.currency_name}</span>
                                                        <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)', marginLeft: '0.25rem' }}>ปิด</span>
                                                        <input
                                                            type="time"
                                                            className="form-input small"
                                                            style={{ width: '85px', padding: '0.35rem 0.3rem', fontSize: '0.85rem' }}
                                                            value={roundForm.type_close_times?.[key] || ''}
                                                            onChange={e => setRoundForm({
                                                                ...roundForm,
                                                                type_close_times: {
                                                                    ...roundForm.type_close_times,
                                                                    [key]: e.target.value
                                                                }
                                                            })}
                                                            data-enter-col="type-close-time"
                                                            enterKeyHint="enter"
                                                            onPointerDown={handleColPointerDown}
                                                            onTouchStart={handleColPointerDown}
                                                            onFocus={handleInputFocus}
                                                            onBlur={handleColBlur}
                                                            onKeyDown={handleInputKeyDown}
                                                        />
                                                        <select
                                                            className="form-input small"
                                                            style={{ width: '100px', padding: '0.35rem 0.3rem', fontSize: '0.85rem', marginLeft: '0.25rem' }}
                                                            value={roundForm.type_close_time_behaviors?.[key] || 'close_immediately'}
                                                            onChange={e => setRoundForm({
                                                                ...roundForm,
                                                                type_close_time_behaviors: {
                                                                    ...roundForm.type_close_time_behaviors,
                                                                    [key]: e.target.value
                                                                }
                                                            })}
                                                            data-enter-col="type-close-behavior"
                                                            onPointerDown={handleColPointerDown}
                                                            onTouchStart={handleColPointerDown}
                                                            onFocus={handleInputFocus}
                                                            onBlur={handleColBlur}
                                                            onKeyDown={handleInputKeyDown}
                                                        >
                                                            <option value="close_immediately">ปิดรับทันที</option>
                                                            <option value="return_excess">คืนเลขเกิน</option>
                                                        </select>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="modal-footer round-modal-footer">
                            <div className="round-footer-grid round-footer-grid-edit">
                                <button
                                    type="button"
                                    className="btn btn-secondary round-footer-btn round-footer-btn-cancel"
                                    onClick={() => { setShowEditModal(false); setEditingRound(null); }}
                                >
                                    ยกเลิก
                                </button>
                                <button
                                    type="button"
                                    className="btn btn-primary round-footer-btn"
                                    onClick={handleUpdateRound}
                                >
                                    <FiCheck /> บันทึกการแก้ไข
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Submissions Modal */}
            {showSubmissionsModal && selectedRound && (
                <SubmissionsModal
                    round={selectedRound}
                    onClose={() => setShowSubmissionsModal(false)}
                />
            )}

            {/* Results Modal */}
            {showResultsModal && selectedRound && (
                <ResultsModal
                    round={selectedRound}
                    onClose={() => {
                        delete roundHeaderSummaryCacheRef.current[selectedRound.id]
                        setShowResultsModal(false)
                        fetchData()
                    }}
                />
            )}

            {/* Number Limits Modal */}
            {showNumberLimitsModal && selectedRound && (
                <NumberLimitsModal
                    round={selectedRound}
                    onClose={() => {
                        delete roundHeaderSummaryCacheRef.current[selectedRound.id]
                        setShowNumberLimitsModal(false)
                    }}
                />
            )}

            {/* Inactive Notice Modal */}
            <InactiveNoticeModal
                isOpen={!!inactiveNoticeRound}
                round={inactiveNoticeRound}
                onClose={() => setInactiveNoticeRound(null)}
                onSaved={(updatedRound) => {
                    setRounds(prev => prev.map(r => r.id === updatedRound.id ? updatedRound : r))
                    setSelectedRound(prev => prev?.id === updatedRound.id ? updatedRound : prev)
                }}
            />

            {/* Topup Credit Modal */}
            {showTopupModal && (
                <div className="modal-overlay" onClick={handleCloseTopupModal}>
                    <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '520px' }}>
                        <div className="modal-header">
                            <h3><FiDollarSign /> เติมเครดิต</h3>
                            <button className="modal-close" onClick={handleCloseTopupModal}>
                                <FiX />
                            </button>
                        </div>
                        <div className="modal-body">
                            {topupSuccessData ? (
                                /* Success Alert Card / Popup inside modal */
                                <div style={{ textAlign: 'center', padding: '1.5rem 1rem' }}>
                                    <div style={{
                                        width: '72px',
                                        height: '72px',
                                        borderRadius: '50%',
                                        background: 'rgba(34, 197, 94, 0.15)',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        color: 'var(--color-success)',
                                        marginBottom: '1rem'
                                    }}>
                                        <FiCheck size={40} />
                                    </div>
                                    <h3 style={{ color: 'var(--color-success)', marginBottom: '0.5rem', fontWeight: 700 }}>
                                        เติมเครดิตสำเร็จ!
                                    </h3>
                                    <p style={{ fontSize: '1.15rem', color: 'var(--color-text)', marginBottom: '0.75rem', fontWeight: 600 }}>
                                        เติมเครดิตจำนวน ฿{topupSuccessData.formattedAmount} เรียบร้อยแล้ว
                                    </p>
                                    {topupSuccessData.debtRecovered > 0 && (
                                        <div style={{
                                            background: 'rgba(245, 158, 11, 0.1)',
                                            border: '1px solid rgba(245, 158, 11, 0.3)',
                                            borderRadius: '8px',
                                            padding: '0.6rem 1rem',
                                            color: '#f59e0b',
                                            fontSize: '0.85rem',
                                            marginBottom: '1rem'
                                        }}>
                                            มีการหักยอดค้างชำระอัตโนมัติ ฿{topupSuccessData.debtRecovered.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                                        </div>
                                    )}
                                    <div style={{
                                        background: 'var(--color-bg-secondary)',
                                        borderRadius: '8px',
                                        padding: '0.75rem',
                                        fontSize: '0.9rem',
                                        color: 'var(--color-text-muted)',
                                        marginBottom: '1.5rem'
                                    }}>
                                        เครดิตคงเหลือปัจจุบัน:{' '}
                                        <strong style={{ color: 'var(--color-success)', fontSize: '1.1rem' }}>
                                            ฿{topupSuccessData.newBalance.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                                        </strong>
                                    </div>
                                    <button
                                        type="button"
                                        className="btn btn-primary"
                                        style={{ minWidth: '140px', padding: '0.6rem 2rem' }}
                                        onClick={handleCloseTopupModal}
                                    >
                                        ตกลง
                                    </button>
                                </div>
                            ) : (
                                /* Regular / Verifying / Manual fallback flow */
                                <>
                                    {/* Current Balance */}
                                    <div style={{
                                        background: 'var(--color-bg-secondary)',
                                        padding: '0.85rem 1rem',
                                        borderRadius: '8px',
                                        marginBottom: '1rem',
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center'
                                    }}>
                                        <span style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)' }}>เครดิตคงเหลือปัจจุบัน</span>
                                        <span style={{ fontSize: '1.35rem', fontWeight: 'bold', color: 'var(--color-success)' }}>
                                            ฿{(dealerCredit?.balance || 0).toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                                        </span>
                                    </div>

                                    {/* Bank Account Info */}
                                    {assignedBankAccount ? (
                                        <div style={{
                                            background: 'linear-gradient(135deg, #1a1a2e 0%, #16213e 100%)',
                                            padding: '1rem 1.25rem',
                                            borderRadius: '8px',
                                            marginBottom: '1rem',
                                            border: '1px solid rgba(212, 175, 55, 0.4)'
                                        }}>
                                            <div style={{ fontSize: '0.8rem', color: 'var(--color-primary)', marginBottom: '0.25rem', fontWeight: 'bold' }}>
                                                โอนเงินเข้าบัญชีนี้
                                            </div>
                                            <div style={{ fontSize: '0.95rem', fontWeight: 'bold', color: 'white' }}>
                                                {assignedBankAccount.bank_name}
                                            </div>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', margin: '0.35rem 0' }}>
                                                <span style={{ fontSize: '1.25rem', fontFamily: 'monospace', color: 'var(--color-primary)', fontWeight: 'bold', letterSpacing: '0.05em' }}>
                                                    {assignedBankAccount.account_number}
                                                </span>
                                                <CopyButton text={assignedBankAccount.account_number} size={14} />
                                            </div>
                                            <div style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)' }}>
                                                {assignedBankAccount.account_name}
                                            </div>
                                        </div>
                                    ) : (
                                        <div style={{
                                            background: 'rgba(239, 68, 68, 0.15)',
                                            padding: '1rem',
                                            borderRadius: '8px',
                                            marginBottom: '1rem',
                                            border: '1px solid var(--color-danger)',
                                            textAlign: 'center'
                                        }}>
                                            <FiAlertTriangle style={{ fontSize: '1.5rem', color: 'var(--color-danger)', marginBottom: '0.5rem' }} />
                                            <div style={{ color: 'var(--color-danger)', fontWeight: 'bold' }}>
                                                ยังไม่มีข้อมูลบัญชีธนาคารสำหรับโอนเงิน
                                            </div>
                                            <div style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)' }}>
                                                กรุณาติดต่อ Admin เพื่อตั้งค่าบัญชีธนาคาร
                                            </div>
                                        </div>
                                    )}

                                    {assignedBankAccount && (
                                        <>
                                            {/* Slip Upload Dropzone */}
                                            <div className="form-group" style={{ marginBottom: '1rem' }}>
                                                <label className="form-label" style={{ display: 'block', marginBottom: '0.4rem', fontWeight: 600 }}>
                                                    แนบสลิปการโอนเงิน <span style={{ color: 'var(--color-danger)' }}>*</span>
                                                </label>
                                                <div
                                                    style={{
                                                        border: slipPreview ? '1px solid var(--color-border)' : '2px dashed var(--color-primary)',
                                                        borderRadius: '12px',
                                                        padding: slipPreview ? '0.75rem' : '1.5rem 1rem',
                                                        textAlign: 'center',
                                                        cursor: 'pointer',
                                                        background: slipPreview ? 'rgba(255,255,255,0.02)' : 'rgba(212, 175, 55, 0.03)',
                                                        transition: 'all 0.2s ease',
                                                        position: 'relative'
                                                    }}
                                                    onClick={() => !slipVerifying && document.getElementById('slip-file-input').click()}
                                                    onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
                                                    onDrop={(e) => {
                                                        e.preventDefault();
                                                        e.stopPropagation();
                                                        if (!slipVerifying && e.dataTransfer.files && e.dataTransfer.files[0]) {
                                                            handleProcessSlipFile(e.dataTransfer.files[0]);
                                                        }
                                                    }}
                                                >
                                                    {slipPreview ? (
                                                        <div>
                                                            <img
                                                                src={slipPreview}
                                                                alt="Slip Preview"
                                                                style={{ maxWidth: '100%', maxHeight: '200px', borderRadius: '6px', boxShadow: '0 4px 12px rgba(0,0,0,0.3)' }}
                                                            />
                                                            {!slipVerifying && (
                                                                <div style={{ fontSize: '0.85rem', color: 'var(--color-primary)', marginTop: '0.5rem', fontWeight: 500 }}>
                                                                    คลิกเพื่อเปลี่ยนรูปสลิปใหม่
                                                                </div>
                                                            )}
                                                        </div>
                                                    ) : (
                                                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.4rem' }}>
                                                            <div style={{
                                                                width: '48px',
                                                                height: '48px',
                                                                borderRadius: '50%',
                                                                background: 'rgba(212, 175, 55, 0.1)',
                                                                display: 'flex',
                                                                alignItems: 'center',
                                                                justifyContent: 'center',
                                                                color: 'var(--color-primary)',
                                                                marginBottom: '0.2rem'
                                                            }}>
                                                                <FiPackage size={24} />
                                                            </div>
                                                            <div style={{ fontWeight: 600, color: 'var(--color-text)', fontSize: '0.9rem' }}>
                                                                คลิกเลือกไฟล์สลิป หรือลากไฟล์มาวางที่นี่
                                                            </div>
                                                            <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)' }}>
                                                                รองรับ JPG, PNG, WEBP (ไม่เกิน 5MB)
                                                            </div>
                                                            <div style={{
                                                                marginTop: '0.35rem',
                                                                fontSize: '0.75rem',
                                                                color: 'var(--color-primary)',
                                                                background: 'rgba(212, 175, 55, 0.08)',
                                                                padding: '0.25rem 0.75rem',
                                                                borderRadius: '20px',
                                                                fontWeight: 500
                                                            }}>
                                                                ⚡ ระบบตรวจสลิปอัตโนมัติและเติมเครดิตให้ทันที
                                                            </div>
                                                        </div>
                                                    )}
                                                </div>
                                                <input
                                                    id="slip-file-input"
                                                    type="file"
                                                    accept="image/jpeg,image/jpg,image/png,image/webp"
                                                    onChange={handleSlipFileChange}
                                                    disabled={slipVerifying}
                                                    style={{ display: 'none' }}
                                                />
                                            </div>

                                            {/* Status Feedback */}
                                            {slipVerifying && (
                                                <div style={{
                                                    padding: '0.85rem 1rem',
                                                    borderRadius: '8px',
                                                    background: 'rgba(54, 162, 235, 0.1)',
                                                    border: '1px solid rgba(54, 162, 235, 0.3)',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    gap: '0.6rem',
                                                    color: '#36a2eb',
                                                    marginBottom: '1rem'
                                                }}>
                                                    <FiRefreshCw className="spin" size={18} style={{ animation: 'spin 1s linear infinite' }} />
                                                    <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>
                                                        กำลังตรวจสอบสลิปด้วยระบบ SlipOK ในเบื้องหลัง...
                                                    </span>
                                                </div>
                                            )}

                                            {verificationStatus === 'already_used' && (
                                                <div style={{
                                                    padding: '0.85rem 1rem',
                                                    borderRadius: '8px',
                                                    background: 'rgba(239, 68, 68, 0.12)',
                                                    border: '1px solid var(--color-danger)',
                                                    color: 'var(--color-danger)',
                                                    fontSize: '0.85rem',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    gap: '0.5rem',
                                                    marginBottom: '1rem'
                                                }}>
                                                    <FiAlertCircle size={18} style={{ flexShrink: 0 }} />
                                                    <span>{verificationError || 'สลิปนี้ถูกใช้งานไปแล้ว ไม่สามารถเติมซ้ำได้'}</span>
                                                </div>
                                            )}

                                            {verificationStatus === 'manual_required' && (
                                                <>
                                                    {/* Warning message explaining why manual input is needed */}
                                                    <div style={{
                                                        padding: '0.85rem 1rem',
                                                        borderRadius: '8px',
                                                        background: 'rgba(245, 158, 11, 0.12)',
                                                        border: '1px solid rgba(245, 158, 11, 0.3)',
                                                        color: '#f59e0b',
                                                        fontSize: '0.85rem',
                                                        lineHeight: '1.5',
                                                        display: 'flex',
                                                        alignItems: 'flex-start',
                                                        gap: '0.6rem',
                                                        marginBottom: '1rem'
                                                    }}>
                                                        <FiAlertTriangle size={20} style={{ flexShrink: 0, marginTop: '2px' }} />
                                                        <div>
                                                            <div style={{ fontWeight: 'bold', marginBottom: '0.2rem' }}>
                                                                ไม่สามารถตรวจสอบสลิปอัตโนมัติได้
                                                            </div>
                                                            <div>
                                                                สลิปอาจจะเอียงหรือถ่ายไม่ชัด กรุณากรอกจำนวนเงินที่เติมด้านล่าง เพื่อส่งให้ SuperAdmin ตรวจสอบและอนุมัติสลิปแทน
                                                            </div>
                                                        </div>
                                                    </div>

                                                    {/* Amount Input (Fallback) */}
                                                    <div className="form-group" style={{ marginBottom: '1.25rem' }}>
                                                        <label className="form-label" style={{ display: 'block', marginBottom: '0.4rem', fontWeight: 600 }}>
                                                            จำนวนเงินที่เติม (บาท) <span style={{ color: 'var(--color-danger)' }}>*</span>
                                                        </label>
                                                        <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                                                            <span style={{
                                                                position: 'absolute',
                                                                left: '1rem',
                                                                fontSize: '1.25rem',
                                                                fontWeight: 'bold',
                                                                color: 'var(--color-primary)',
                                                                pointerEvents: 'none',
                                                                userSelect: 'none'
                                                            }}>
                                                                ฿
                                                            </span>
                                                            <input
                                                                type="number"
                                                                className="form-input"
                                                                value={topupForm.amount}
                                                                onChange={(e) => setTopupForm({ ...topupForm, amount: e.target.value })}
                                                                placeholder="0.00"
                                                                min="1"
                                                                step="0.01"
                                                                autoFocus
                                                                style={{
                                                                    paddingLeft: '2.5rem',
                                                                    paddingRight: '1rem',
                                                                    fontSize: '1.25rem',
                                                                    fontWeight: 'bold',
                                                                    color: 'var(--color-primary)',
                                                                    background: 'var(--color-bg)',
                                                                    border: '1px solid var(--color-border)',
                                                                    borderRadius: 'var(--radius-md)',
                                                                    height: '48px',
                                                                    width: '100%',
                                                                    boxSizing: 'border-box'
                                                                }}
                                                            />
                                                        </div>
                                                        {/* Quick Amount Buttons */}
                                                        <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem', flexWrap: 'wrap' }}>
                                                            {[500, 1000, 2000, 5000, 10000].map(val => (
                                                                <button
                                                                    key={val}
                                                                    type="button"
                                                                    onClick={() => setTopupForm({ ...topupForm, amount: String(val) })}
                                                                    className="btn btn-outline btn-sm"
                                                                    style={{
                                                                        padding: '0.2rem 0.65rem',
                                                                        fontSize: '0.8rem',
                                                                        borderRadius: '20px',
                                                                        borderColor: topupForm.amount === String(val) ? 'var(--color-primary)' : 'var(--color-border)',
                                                                        color: topupForm.amount === String(val) ? 'var(--color-primary)' : 'var(--color-text-muted)',
                                                                        background: topupForm.amount === String(val) ? 'rgba(212, 175, 55, 0.1)' : 'transparent',
                                                                        transition: 'all 0.15s ease'
                                                                    }}
                                                                >
                                                                    +{val.toLocaleString()}
                                                                </button>
                                                            ))}
                                                        </div>
                                                    </div>
                                                </>
                                            )}

                                            {/* Info Guide */}
                                            <div style={{
                                                background: 'rgba(59, 130, 246, 0.08)',
                                                padding: '0.65rem 0.85rem',
                                                borderRadius: '8px',
                                                fontSize: '0.8rem',
                                                color: 'var(--color-text-muted)',
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '0.5rem'
                                            }}>
                                                <FiInfo style={{ flexShrink: 0, color: '#3b82f6' }} />
                                                <span>
                                                    {verificationStatus === 'manual_required'
                                                        ? 'หลังจากกดส่งคำขอ SuperAdmin จะตรวจสอบสลิปและอนุมัติเครดิตให้'
                                                        : 'แนบสลิปที่มี QR Code ชัดเจน ระบบ SlipOK จะตรวจและเติมเครดิตให้อัตโนมัติทันที'}
                                                </span>
                                            </div>
                                        </>
                                    )}

                                    {/* Topup History */}
                                    {topupHistory.length > 0 && (
                                        <div style={{ marginTop: '1rem' }}>
                                            <div style={{ fontSize: '0.85rem', fontWeight: 'bold', marginBottom: '0.4rem' }}>
                                                ประวัติการเติมเครดิตล่าสุด
                                            </div>
                                            <div style={{ maxHeight: '130px', overflowY: 'auto' }}>
                                                {topupHistory.slice(0, 5).map(item => (
                                                    <div key={item.id} style={{
                                                        display: 'flex',
                                                        justifyContent: 'space-between',
                                                        padding: '0.4rem 0.5rem',
                                                        borderBottom: '1px solid var(--color-border)',
                                                        fontSize: '0.85rem'
                                                    }}>
                                                        <span style={{ color: 'var(--color-text-muted)' }}>
                                                            {new Date(item.created_at).toLocaleDateString('th-TH')}
                                                        </span>
                                                        <span style={{
                                                            color: item.status === 'approved' ? 'var(--color-success)' :
                                                                item.status === 'rejected' ? 'var(--color-danger)' :
                                                                    'var(--color-warning)',
                                                            fontWeight: 'bold'
                                                        }}>
                                                            +{item.amount?.toLocaleString()} ฿
                                                        </span>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                </>
                            )}
                        </div>
                        {!topupSuccessData && (
                            <div className="modal-footer">
                                <button
                                    className="btn btn-secondary"
                                    onClick={handleCloseTopupModal}
                                    disabled={slipVerifying || topupLoading}
                                >
                                    ยกเลิก
                                </button>
                                {verificationStatus === 'manual_required' && assignedBankAccount && (
                                    <button
                                        className="btn btn-primary"
                                        onClick={handleManualTopupSubmit}
                                        disabled={topupLoading || !topupForm.amount || parseFloat(topupForm.amount) <= 0}
                                    >
                                        {topupLoading ? 'กำลังส่งคำขอ...' : <><FiSend /> ส่งคำขอให้ SuperAdmin ตรวจสอบและอนุมัติ</>}
                                    </button>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* Add Member Modal */}
            {showAddMemberModal && (
                <div className="modal-overlay" onClick={() => { setShowAddMemberModal(false); setNewMemberCredentials(null); }}>
                    <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '450px' }}>
                        <div className="modal-header">
                            <h3><FiPlus /> เพิ่มสมาชิกใหม่</h3>
                            <button className="modal-close" onClick={() => { setShowAddMemberModal(false); setNewMemberCredentials(null); }}>
                                <FiX />
                            </button>
                        </div>
                        <div className="modal-body">
                            {newMemberCredentials ? (
                                <div className="credentials-result">
                                    <div style={{
                                        textAlign: 'center',
                                        padding: '1rem',
                                        background: 'rgba(34, 197, 94, 0.1)',
                                        borderRadius: 'var(--radius-md)',
                                        marginBottom: '1rem'
                                    }}>
                                        <FiCheck style={{ fontSize: '2rem', color: 'var(--color-success)' }} />
                                        <h4 style={{ margin: '0.5rem 0', color: 'var(--color-success)' }}>สร้างสมาชิกสำเร็จ!</h4>
                                    </div>

                                    <div style={{
                                        background: 'var(--color-surface-light)',
                                        padding: '1rem',
                                        borderRadius: 'var(--radius-md)',
                                        marginBottom: '1rem'
                                    }}>
                                        <div style={{ marginBottom: '0.75rem' }}>
                                            <label style={{ color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>ชื่อ</label>
                                            <div style={{ fontWeight: 600 }}>{newMemberCredentials.full_name || '-'}</div>
                                        </div>
                                        <div style={{ marginBottom: '0.75rem' }}>
                                            <label style={{ color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>อีเมล</label>
                                            <div style={{ fontWeight: 600 }}>{newMemberCredentials.email}</div>
                                        </div>
                                        <div style={{ marginBottom: '0.75rem' }}>
                                            <label style={{ color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>รหัสผ่าน</label>
                                            <div style={{ fontWeight: 600, color: 'var(--color-primary)' }}>{newMemberCredentials.password}</div>
                                        </div>
                                        <div>
                                            <label style={{ color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>ลิงก์เข้าสู่ระบบ</label>
                                            <div style={{ fontWeight: 600, fontSize: '0.9rem', wordBreak: 'break-all' }}>{newMemberCredentials.url}</div>
                                        </div>
                                    </div>

                                    <button
                                        className="btn btn-primary"
                                        style={{ width: '100%' }}
                                        onClick={() => {
                                            const text = `🎰 ข้อมูลเข้าสู่ระบบ\n\n👤 ชื่อ: ${newMemberCredentials.full_name || '-'}\n📧 อีเมล: ${newMemberCredentials.email}\n🔑 รหัสผ่าน: ${newMemberCredentials.password}\n🔗 ลิงก์: ${newMemberCredentials.url}\n\n⚠️ กรุณาเปลี่ยนรหัสผ่านหลังเข้าสู่ระบบ`
                                            navigator.clipboard.writeText(text).then(() => {
                                                toast.success('คัดลอกข้อมูลแล้ว!')
                                            })
                                        }}
                                    >
                                        <FiCopy /> คัดลอกข้อมูลทั้งหมด
                                    </button>

                                    <p style={{
                                        marginTop: '1rem',
                                        fontSize: '0.85rem',
                                        color: 'var(--color-warning)',
                                        textAlign: 'center'
                                    }}>
                                        ⚠️ แนะนำให้สมาชิกเปลี่ยนรหัสผ่านหลังเข้าสู่ระบบ
                                    </p>
                                </div>
                            ) : (
                                <div className="add-member-form">
                                    <div className="form-group" style={{ marginBottom: '1rem' }}>
                                        <label className="form-label">อีเมล *</label>
                                        <input
                                            type="email"
                                            className="form-input"
                                            placeholder="example@email.com"
                                            value={addMemberForm.email}
                                            onChange={e => setAddMemberForm({ ...addMemberForm, email: e.target.value })}
                                        />
                                    </div>
                                    <div className="form-group" style={{ marginBottom: '1rem' }}>
                                        <label className="form-label">ชื่อ-นามสกุล</label>
                                        <input
                                            type="text"
                                            className="form-input"
                                            placeholder="ชื่อ นามสกุล"
                                            value={addMemberForm.full_name}
                                            onChange={e => setAddMemberForm({ ...addMemberForm, full_name: e.target.value })}
                                        />
                                    </div>
                                    <div className="form-group" style={{ marginBottom: '1rem' }}>
                                        <label className="form-label">เบอร์โทรศัพท์</label>
                                        <input
                                            type="tel"
                                            className="form-input"
                                            placeholder="0812345678"
                                            value={addMemberForm.phone}
                                            onChange={e => setAddMemberForm({ ...addMemberForm, phone: e.target.value })}
                                        />
                                    </div>

                                    <div style={{
                                        padding: '0.75rem',
                                        background: 'rgba(212, 175, 55, 0.1)',
                                        borderRadius: 'var(--radius-md)',
                                        border: '1px solid rgba(212, 175, 55, 0.3)',
                                        fontSize: '0.85rem'
                                    }}>
                                        <strong>หมายเหตุ:</strong> สมาชิกใหม่จะได้รับรหัสผ่านเริ่มต้น <strong>123456</strong> และสามารถเปลี่ยนได้ภายหลัง
                                    </div>
                                </div>
                            )}
                        </div>
                        <div className="modal-footer">
                            {newMemberCredentials ? (
                                <button className="btn btn-secondary" onClick={() => { setShowAddMemberModal(false); setNewMemberCredentials(null); }}>
                                    ปิด
                                </button>
                            ) : (
                                <>
                                    <button className="btn btn-secondary" onClick={() => setShowAddMemberModal(false)}>
                                        ยกเลิก
                                    </button>
                                    <button
                                        className="btn btn-primary"
                                        onClick={handleAddMember}
                                        disabled={addingMember}
                                    >
                                        {addingMember ? 'กำลังสร้าง...' : <><FiPlus /> สร้างสมาชิก</>}
                                    </button>
                                </>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* Summary Modal */}
            {showSummaryModal && selectedRound && (
                <SummaryModal
                    round={selectedRound}
                    onClose={() => setShowSummaryModal(false)}
                />
            )}
        </div>
    )
}

// Submissions Modal Component - With 3 Tabs
function SubmissionsModal({ round, onClose }) {
    const { user } = useAuth()
    const [activeTab, setActiveTab] = useState('total') // 'total' | 'excess' | 'transferred'
    const [submissions, setSubmissions] = useState([])
    const [typeLimits, setTypeLimits] = useState({})
    const [numberLimits, setNumberLimits] = useState([])
    const [transfers, setTransfers] = useState([])
    const [loading, setLoading] = useState(true)
    const [selectedUser, setSelectedUser] = useState('all')
    const [betTypeFilter, setBetTypeFilter] = useState('all')
    const [selectedBatch, setSelectedBatch] = useState('all')

    // Upstream dealers for transfer selection
    const [upstreamDealers, setUpstreamDealers] = useState([])
    const [selectedUpstreamDealer, setSelectedUpstreamDealer] = useState(null) // null = manual, object = linked
    const [upstreamRoundStatus, setUpstreamRoundStatus] = useState(null) // null = not checked, 'checking', 'available', 'unavailable'

    // Transfer modal state
    const [showTransferModal, setShowTransferModal] = useState(false)
    const [transferTarget, setTransferTarget] = useState(null)
    const [transferForm, setTransferForm] = useState({
        amount: 0,
        target_dealer_name: '',
        target_dealer_contact: '',
        notes: ''
    })
    const [savingTransfer, setSavingTransfer] = useState(false)

    // Bulk transfer state
    const [selectedExcessItems, setSelectedExcessItems] = useState({}) // { 'betType|numbers': true/false }
    const [showBulkTransferModal, setShowBulkTransferModal] = useState(false)
    const [bulkTransferForm, setBulkTransferForm] = useState({
        target_dealer_name: '',
        target_dealer_contact: '',
        notes: ''
    })

    useEffect(() => {
        fetchAllData()
        fetchUpstreamDealers()
    }, [])

    // Fetch upstream dealers for transfer selection
    async function fetchUpstreamDealers() {
        if (!user?.id) return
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

            // Merge commission/payout settings from user_settings for linked in-system upstream dealers
            // (upstream dealers set our rates in user_settings where user_id = us, dealer_id = upstream_dealer_id)
            const linkedUpstreamIds = [...new Set(
                allDealers
                    .filter(d => d.is_linked && d.upstream_dealer_id)
                    .map(d => d.upstream_dealer_id)
            )]
            if (linkedUpstreamIds.length > 0) {
                const { data: linkedSettingsData } = await supabase
                    .from('user_settings')
                    .select('dealer_id, lottery_settings')
                    .eq('user_id', user.id)
                    .in('dealer_id', linkedUpstreamIds)
                if (linkedSettingsData && linkedSettingsData.length > 0) {
                    const linkedSettingsByDealer = {}
                    linkedSettingsData.forEach(s => {
                        if (s.dealer_id && s.lottery_settings) {
                            linkedSettingsByDealer[s.dealer_id] = s.lottery_settings
                        }
                    })
                    allDealers = allDealers.map(d => {
                        if (d.is_linked && d.upstream_dealer_id && linkedSettingsByDealer[d.upstream_dealer_id]) {
                            return { ...d, lottery_settings: linkedSettingsByDealer[d.upstream_dealer_id] }
                        }
                        return d
                    })
                }
            }

            setUpstreamDealers(allDealers)
        } catch (error) {
            console.error('Error fetching upstream dealers:', error)
        }
    }

    async function fetchAllData() {
        setLoading(true)
        try {
            // Fetch submissions
            const { data: subsData } = await fetchAllRows(
                (from, to) => supabase
                    .from('submissions')
                    .select(`*, profiles (full_name, email)`)
                    .eq('round_id', round.id)
                    .eq('is_deleted', false)
                    .order('created_at', { ascending: false })
                    .range(from, to)
            )

            setSubmissions(subsData || [])

            // Fetch type limits
            const { data: typeLimitsData } = await supabase
                .from('type_limits')
                .select('*')
                .eq('round_id', round.id)

            const limitsObj = {}
            typeLimitsData?.forEach(l => {
                limitsObj[l.bet_type] = l.max_per_number
            })
            setTypeLimits(limitsObj)

            // Fetch number-specific limits
            const { data: numberLimitsData } = await supabase
                .from('number_limits')
                .select('*')
                .eq('round_id', round.id)

            setNumberLimits(numberLimitsData || [])

            // Fetch transfers
            const { data: transfersData } = await supabase
                .from('bet_transfers')
                .select('*')
                .eq('round_id', round.id)
                .order('created_at', { ascending: false })

            setTransfers(transfersData || [])

        } catch (error) {
            console.error('Error fetching data:', error)
        } finally {
            setLoading(false)
        }
    }

    // Calculate excess items
    const calculateExcessItems = () => {
        // Determine if this is a Lao/Hanoi lottery (set-based betting)
        const isSetBasedLottery = ['lao', 'hanoi'].includes(round.lottery_type)
        // Get set price for 4_top from round settings
        const setPrice = round?.set_prices?.['4_top'] || 120

        // Group submissions by bet_type + numbers
        const grouped = {}
        submissions.forEach(sub => {
            const key = `${sub.bet_type}|${sub.numbers}`
            if (!grouped[key]) {
                grouped[key] = {
                    bet_type: sub.bet_type,
                    numbers: sub.numbers,
                    total: 0,
                    setCount: 0, // Track number of sets for set-based bets
                    submissions: []
                }
            }
            grouped[key].total += sub.amount
            grouped[key].submissions.push(sub)

            // For set-based bets (4_set, 4_top in Lao/Hanoi), count number of sets
            if (isSetBasedLottery && (sub.bet_type === '4_set' || sub.bet_type === '4_top')) {
                grouped[key].setCount += Math.ceil(sub.amount / setPrice)
            }
        })

        // Calculate excess for each group
        const excessItems = []

        // For Lao/Hanoi: Calculate 3_set excess (3 ตัวตรงชุด - last 3 digits match)
        if (isSetBasedLottery) {
            // Get 3_set limit
            const limit3Set = typeLimits['3_set'] || 999999999
            const limit4Set = typeLimits['4_set'] || typeLimits['4_top'] || 999999999

            // Group 4-digit submissions by their last 3 digits
            const groupedByLast3 = {}
            Object.values(grouped).forEach(group => {
                if ((group.bet_type === '4_set' || group.bet_type === '4_top') && group.numbers?.length === 4) {
                    const last3 = group.numbers.slice(-3) // Get last 3 digits
                    if (!groupedByLast3[last3]) {
                        groupedByLast3[last3] = {
                            last3Digits: last3,
                            exactMatches: {}, // Groups with exact 4-digit match
                            totalSets: 0,
                            submissions: []
                        }
                    }

                    // Add to exact matches by full 4-digit number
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

                // Sort by earliest submission (FIFO - first in, first out)
                exactMatchGroups.sort((a, b) => {
                    const aTime = Math.min(...a.submissions.map(s => new Date(s.created_at).getTime()))
                    const bTime = Math.min(...b.submissions.map(s => new Date(s.created_at).getTime()))
                    return aTime - bTime
                })

                // Calculate transferred sets for 4_set
                const transferred4Set = transfers
                    .filter(t => (t.bet_type === '4_set' || t.bet_type === '4_top'))
                    .reduce((sum, t) => {
                        // Count transfers for any 4-digit number with matching last 3 digits
                        if (t.numbers?.slice(-3) === group3.last3Digits) {
                            return sum + Math.floor((t.amount || 0) / setPrice)
                        }
                        return sum
                    }, 0)

                // Calculate transferred sets for 3_set
                const transferred3Set = transfers
                    .filter(t => t.bet_type === '3_set' && t.numbers === group3.last3Digits)
                    .reduce((sum, t) => sum + Math.floor((t.amount || 0) / setPrice), 0)

                // Process 4_set excess first (exact 4-digit match)
                let remaining4SetLimit = limit4Set + transferred4Set
                let setsUsedFor4Set = 0

                exactMatchGroups.forEach(exactGroup => {
                    // Sort submissions within group by created_at (FIFO)
                    exactGroup.submissions.sort((a, b) => new Date(a.created_at) - new Date(b.created_at))

                    // Check if this exact 4-digit number exceeds 4_set limit
                    const exactTransferred = transfers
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
                            transferredAmount: exactTransferred,
                            isSetBased: true,
                            excessType: '4_set'
                        })
                        setsUsedFor4Set += effectiveLimit // Only count sets within limit
                    } else {
                        setsUsedFor4Set += exactGroup.setCount
                    }
                })

                // Now calculate 3_set excess (different 4-digit numbers with same last 3 digits)
                // Count unique 4-digit numbers with same last 3 digits
                const uniqueNumbers = Object.keys(group3.exactMatches)

                if (uniqueNumbers.length > 1) {
                    // There are multiple different 4-digit numbers with same last 3 digits
                    // These count toward 3_set limit (excluding the first one that matches 4_set)

                    // Sort unique numbers by their earliest submission time
                    const sortedNumbers = uniqueNumbers.sort((a, b) => {
                        const aTime = Math.min(...group3.exactMatches[a].submissions.map(s => new Date(s.created_at).getTime()))
                        const bTime = Math.min(...group3.exactMatches[b].submissions.map(s => new Date(s.created_at).getTime()))
                        return aTime - bTime
                    })

                    // The first number's sets (up to 4_set limit) don't count toward 3_set
                    // Remaining different numbers count toward 3_set limit
                    let remaining3SetLimit = limit3Set + transferred3Set

                    sortedNumbers.forEach((num, idx) => {
                        const exactGroup = group3.exactMatches[num]

                        if (idx === 0) {
                            // First number - already handled by 4_set limit
                            return
                        }

                        // This is a different 4-digit number with same last 3 digits
                        // It counts toward 3_set limit
                        if (remaining3SetLimit > 0) {
                            const setsToKeep = Math.min(exactGroup.setCount, remaining3SetLimit)
                            remaining3SetLimit -= setsToKeep

                            const excess3 = exactGroup.setCount - setsToKeep
                            if (excess3 > 0) {
                                excessItems.push({
                                    bet_type: '3_set',
                                    numbers: num,
                                    displayNumbers: `${num} (3ตัวหลัง: ${group3.last3Digits})`,
                                    total: excess3 * setPrice,
                                    setCount: exactGroup.setCount,
                                    submissions: exactGroup.submissions.slice(-excess3),
                                    limit: limit3Set,
                                    excess: excess3,
                                    transferredAmount: transferred3Set,
                                    isSetBased: true,
                                    excessType: '3_set',
                                    last3Digits: group3.last3Digits
                                })
                            }
                        } else {
                            // All remaining sets are excess
                            excessItems.push({
                                bet_type: '3_set',
                                numbers: num,
                                displayNumbers: `${num} (3ตัวหลัง: ${group3.last3Digits})`,
                                total: exactGroup.setCount * setPrice,
                                setCount: exactGroup.setCount,
                                submissions: exactGroup.submissions,
                                limit: limit3Set,
                                excess: exactGroup.setCount,
                                transferredAmount: transferred3Set,
                                isSetBased: true,
                                excessType: '3_set',
                                last3Digits: group3.last3Digits
                            })
                        }
                    })
                }
            })
        }

        // Process non-4_set bets normally
        Object.values(grouped).forEach(group => {
            // Skip 4_set for Lao/Hanoi - already handled above
            if (isSetBasedLottery && (group.bet_type === '4_set' || group.bet_type === '4_top')) {
                return
            }

            // For 4_set, map to 4_top for limit lookup (the underlying limit type)
            const limitLookupBetType = group.bet_type === '4_set' ? '4_top' : group.bet_type

            // Get limit: first check number_limits, then type_limits
            const numberLimit = numberLimits.find(nl => {
                // Also handle 4_set -> 4_top mapping for number limits
                const nlBetType = nl.bet_type === '4_set' ? '4_top' : nl.bet_type
                return nlBetType === limitLookupBetType && nl.numbers === group.numbers
            })
            const typeLimit = typeLimits[limitLookupBetType]
            const isRateLimitDef = isRateLimitDefault(numberLimit)
            const limit = (numberLimit && !isRateLimitDef) ? numberLimit.max_amount : (typeLimit || 999999999)

            // Calculate already transferred amount for this number
            const transferredAmount = transfers
                .filter(t => {
                    // Handle 4_set -> 4_top mapping for transfers
                    const tBetType = t.bet_type === '4_set' ? '4_top' : t.bet_type
                    return tBetType === limitLookupBetType && t.numbers === group.numbers
                })
                .reduce((sum, t) => sum + (t.amount || 0), 0)

            // For set-based bets in Lao/Hanoi, compare by number of sets, not money amount
            const isSetBased = isSetBasedLottery && (group.bet_type === '4_set' || group.bet_type === '4_top')

            // For set-based bets, transferred amount is also in sets
            const transferredSets = isSetBased ? Math.floor(transferredAmount / setPrice) : 0

            if (isSetBased) {
                // For set-based: limit is in "sets", compare setCount vs limit
                const effectiveExcess = group.setCount - limit - transferredSets
                if (effectiveExcess > 0) {
                    excessItems.push({
                        ...group,
                        limit,
                        excess: effectiveExcess, // Excess in number of sets
                        transferredAmount: transferredSets,
                        isSetBased: true
                    })
                }
            } else {
                // For normal bets: compare total amount vs limit
                const effectiveExcess = group.total - limit - transferredAmount
                if (effectiveExcess > 0) {
                    excessItems.push({
                        ...group,
                        limit,
                        excess: effectiveExcess,
                        transferredAmount
                    })
                }
            }
        })

        return excessItems
    }

    const excessItems = calculateExcessItems()

    // Get unique transfer batches (sorted by earliest created_at - oldest first)
    const uniqueBatches = [...new Set(transfers.map(t => t.transfer_batch_id))]
        .map(batchId => ({
            batchId,
            createdAt: transfers.find(t => t.transfer_batch_id === batchId)?.created_at
        }))
        .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
        .map(item => item.batchId)

    // Filter transfers by batch
    const filteredTransfers = selectedBatch === 'all'
        ? transfers
        : transfers.filter(t => t.transfer_batch_id === selectedBatch)

    // Handle transfer creation
    const handleOpenTransfer = (item) => {
        setTransferTarget(item)
        setSelectedUpstreamDealer(null)
        setTransferForm({
            amount: item.excess,
            target_dealer_name: '',
            target_dealer_contact: '',
            notes: ''
        })
        setShowTransferModal(true)
    }

    // Handle upstream dealer selection
    const handleSelectUpstreamDealer = async (dealer) => {
        setSelectedUpstreamDealer(dealer)
        setUpstreamRoundStatus(null)

        if (dealer) {
            setTransferForm({
                ...transferForm,
                target_dealer_name: dealer.upstream_name,
                target_dealer_contact: dealer.upstream_contact || ''
            })

            // Check if linked dealer has an active round for same lottery type
            if (dealer.is_linked && dealer.upstream_dealer_id) {
                setUpstreamRoundStatus('checking')
                try {
                    const { data: upstreamRounds, error } = await supabase
                        .from('lottery_rounds')
                        .select('id, round_date, close_time, status, lottery_type')
                        .eq('dealer_id', dealer.upstream_dealer_id)
                        .eq('lottery_type', round.lottery_type)
                        .is('dealer_deleted_at', null)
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
            setTransferForm({
                ...transferForm,
                target_dealer_name: '',
                target_dealer_contact: ''
            })
        }
    }

    // Find matching round from upstream dealer for linked transfers
    const findUpstreamRound = async (upstreamDealerId) => {
        if (!upstreamDealerId) return null

        try {
            // Find an open round from the upstream dealer with matching lottery_type and date
            const { data: rounds, error } = await supabase
                .from('lottery_rounds')
                .select('id, lottery_name, lottery_type, round_date, status, close_time')
                .eq('dealer_id', upstreamDealerId)
                .eq('lottery_type', round.lottery_type)
                .eq('round_date', round.round_date)
                .is('dealer_deleted_at', null)
                .in('status', ['open'])
                .gte('close_time', new Date().toISOString())
                .order('created_at', { ascending: false })
                .limit(1)

            if (error || !rounds || rounds.length === 0) {
                return null
            }

            return rounds[0]
        } catch (error) {
            console.error('Error finding upstream round:', error)
            return null
        }
    }

    const handleSaveTransfer = async () => {
        if (!transferTarget || !transferForm.amount || !transferForm.target_dealer_name) {
            toast.warning('กรุณากรอกข้อมูลให้ครบถ้วน')
            return
        }

        setSavingTransfer(true)
        try {
            // Check upstream dealer's credit if linked
            if (selectedUpstreamDealer?.is_linked && selectedUpstreamDealer?.upstream_dealer_id) {
                const upstreamRound = await findUpstreamRound(selectedUpstreamDealer.upstream_dealer_id)
                if (upstreamRound) {
                    const creditCheck = await checkUpstreamDealerCredit(
                        selectedUpstreamDealer.upstream_dealer_id,
                        upstreamRound.id,
                        transferForm.amount
                    )
                    if (!creditCheck.allowed) {
                        toast.error(`ไม่สามารถตีออกได้: ${creditCheck.message}`)
                        setSavingTransfer(false)
                        return
                    }
                }
            }

            const batchId = generateBatchId()
            let targetRoundId = null
            let targetSubmissionId = null

            // If linked dealer, try to create submission in their round
            if (selectedUpstreamDealer?.is_linked && selectedUpstreamDealer?.upstream_dealer_id) {
                const upstreamRound = await findUpstreamRound(selectedUpstreamDealer.upstream_dealer_id)

                if (upstreamRound) {
                    // Create submission in upstream dealer's round
                    const { data: newSubmission, error: subError } = await supabase
                        .from('submissions')
                        .insert({
                            round_id: upstreamRound.id,
                            user_id: user.id, // The transferring dealer becomes the "user" in upstream round
                            bet_type: transferTarget.bet_type,
                            numbers: transferTarget.numbers,
                            amount: transferForm.amount,
                            commission_rate: 0,
                            commission_amount: 0
                        })
                        .select('id')
                        .single()

                    if (!subError && newSubmission) {
                        targetRoundId = upstreamRound.id
                        targetSubmissionId = newSubmission.id
                    } else {
                        console.warn('Could not create submission in upstream round:', subError)
                    }
                }
            }

            // Create transfer record
            const { error } = await supabase
                .from('bet_transfers')
                .insert({
                    round_id: round.id,
                    bet_type: transferTarget.bet_type,
                    numbers: transferTarget.numbers,
                    amount: transferForm.amount,
                    target_dealer_name: transferForm.target_dealer_name,
                    target_dealer_contact: transferForm.target_dealer_contact,
                    notes: transferForm.notes,
                    transfer_batch_id: batchId,
                    upstream_dealer_id: selectedUpstreamDealer?.upstream_dealer_id || null,
                    is_linked: selectedUpstreamDealer?.is_linked || false,
                    target_round_id: targetRoundId,
                    target_submission_id: targetSubmissionId
                })

            if (error) throw error

            // Update pending deduction for upstream dealer's credit (if linked)
            if (targetSubmissionId && selectedUpstreamDealer?.upstream_dealer_id) {
                try {
                    await updatePendingDeduction(selectedUpstreamDealer.upstream_dealer_id)
                    console.log('Upstream dealer pending deduction updated')
                } catch (err) {
                    console.log('Error updating upstream pending deduction:', err)
                }
            }

            // NOTE: Do NOT update current dealer's pending deduction when transferring OUT
            // The dealer who transfers OUT does not get charged - only the RECEIVING dealer does
            // Just refresh the credit display
            await fetchDealerCredit()

            // Show success message
            if (targetSubmissionId) {
                toast.success(`ตีออกสำเร็จ! เลขถูกส่งไปยังงวดของ ${transferForm.target_dealer_name} แล้ว`)
            }

            // Refresh data
            await fetchAllData()
            setShowTransferModal(false)
            setTransferTarget(null)
            setSelectedUpstreamDealer(null)
        } catch (error) {
            console.error('Error saving transfer:', error)
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        } finally {
            setSavingTransfer(false)
        }
    }

    // Handle undo transfer (bulk delete)
    const handleUndoTransfer = async () => {
        const itemsToUndo = filteredTransfers
        if (itemsToUndo.length === 0) return

        const undoLabel = selectedBatch === 'all'
            ? `ทั้งหมด ${itemsToUndo.length} รายการ`
            : `ครั้งนี้ ${itemsToUndo.length} รายการ`
        const totalAmount = itemsToUndo.reduce((sum, t) => sum + (t.amount || 0), 0)

        if (!confirm(`ต้องการเอาคืน${undoLabel} ยอดรวม ${round.currency_symbol}${totalAmount.toLocaleString()} หรือไม่?`)) {
            return
        }

        try {
            const ids = itemsToUndo.map(t => t.id)
            const { error } = await supabase
                .from('bet_transfers')
                .delete()
                .in('id', ids)

            if (error) throw error

            // Reset batch filter if the batch no longer exists
            setSelectedBatch('all')
            // Refresh data
            await fetchAllData()
        } catch (error) {
            console.error('Error undoing transfer:', error)
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        }
    }

    // Generate transfer text for copy/share
    const generateTransferText = () => {
        const items = filteredTransfers
        if (items.length === 0) return ''

        const batchLabel = selectedBatch === 'all'
            ? 'ทั้งหมด'
            : `ครั้งที่ ${uniqueBatches.indexOf(selectedBatch) + 1}`
        const totalAmount = items.reduce((sum, t) => sum + (t.amount || 0), 0)
        const targetDealer = items[0]?.target_dealer_name || '-'

        let text = `📤 ยอดตีออก - ${round.lottery_name}\n`
        text += `📅 ${batchLabel} (${items.length} รายการ)\n`
        text += `👤 ตีออกให้: ${targetDealer}\n`
        text += `💰 ยอดรวม: ${round.currency_symbol}${totalAmount.toLocaleString()}\n`
        text += `━━━━━━━━━━━━━━━━\n`

        // Group by bet type
        const groupedByType = {}
        items.forEach(t => {
            if (!groupedByType[t.bet_type]) {
                groupedByType[t.bet_type] = []
            }
            groupedByType[t.bet_type].push(t)
        })

        // Output each group
        Object.entries(groupedByType).forEach(([betType, typeItems]) => {
            text += `${BET_TYPES[betType]}\n`
            typeItems.forEach(t => {
                text += `${t.numbers}=${t.amount?.toLocaleString()}\n`
            })
            text += `━━━━━━━━━━━━━━━━\n`
        })

        text += `รวม: ${round.currency_symbol}${totalAmount.toLocaleString()}`

        return text
    }

    // Copy transfers to clipboard
    const handleCopyTransfers = async () => {
        const text = generateTransferText()
        if (!text) return

        try {
            await navigator.clipboard.writeText(text)
            toast.success('คัดลอกสำเร็จ!')
        } catch (error) {
            console.error('Error copying:', error)
            // Fallback for older browsers
            const textArea = document.createElement('textarea')
            textArea.value = text
            document.body.appendChild(textArea)
            textArea.select()
            document.execCommand('copy')
            document.body.removeChild(textArea)
            toast.success('คัดลอกสำเร็จ!')
        }
    }

    // Generate and share PDF with Thai font support
    const handleShareTransfers = async () => {
        const items = filteredTransfers
        if (items.length === 0) return

        const batchLabel = selectedBatch === 'all'
            ? 'ทั้งหมด'
            : `ครั้งที่ ${uniqueBatches.indexOf(selectedBatch) + 1}`
        const totalAmount = items.reduce((sum, t) => sum + (t.amount || 0), 0)
        const targetDealer = items[0]?.target_dealer_name || '-'

        const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })

        // Try to load Thai font
        const hasThaiFon = await addThaiFont(doc)
        if (!hasThaiFon) {
            doc.setFont('helvetica')
        }

        let y = 20
        const lineHeight = 7
        const pageWidth = doc.internal.pageSize.getWidth()

        // Title
        doc.setFontSize(16)
        if (hasThaiFon) {
            doc.text(`ยอดตีออก - ${round.lottery_name}`, pageWidth / 2, y, { align: 'center' })
        } else {
            doc.text('Transfer Report', pageWidth / 2, y, { align: 'center' })
        }
        y += lineHeight * 2

        // Header info
        doc.setFontSize(11)
        doc.text(`${hasThaiFon ? 'ครั้งที่' : 'Batch'}: ${batchLabel} (${items.length} ${hasThaiFon ? 'รายการ' : 'items'})`, 20, y)
        y += lineHeight
        doc.text(`${hasThaiFon ? 'ตีออกให้' : 'To'}: ${targetDealer}`, 20, y)
        y += lineHeight
        doc.text(`${hasThaiFon ? 'ยอดรวม' : 'Total'}: ${round.currency_symbol}${totalAmount.toLocaleString()}`, 20, y)
        y += lineHeight
        doc.text(`${hasThaiFon ? 'วันที่' : 'Date'}: ${new Date().toLocaleDateString('th-TH')}`, 20, y)
        y += lineHeight * 1.5

        doc.setLineWidth(0.5)
        doc.line(20, y, pageWidth - 20, y)
        y += lineHeight

        // Group by bet type
        const groupedByType = {}
        items.forEach(t => {
            if (!groupedByType[t.bet_type]) groupedByType[t.bet_type] = []
            groupedByType[t.bet_type].push(t)
        })

        // Output each group
        Object.entries(groupedByType).forEach(([betType, typeItems]) => {
            if (y > 260) { doc.addPage(); y = 20 }

            // Just the type label without count/subtotal
            doc.setFontSize(11)
            const typeLabel = BET_TYPES[betType] || betType
            doc.text(typeLabel, 20, y)
            y += lineHeight * 0.8
            doc.setFontSize(10)

            // Items in columns
            const colWidth = 40, startX = 20, itemsPerRow = 4
            let col = 0
            typeItems.forEach(t => {
                if (y > 280) { doc.addPage(); y = 20; col = 0 }
                doc.text(`${t.numbers}=${t.amount?.toLocaleString()}`, startX + (col * colWidth), y)
                col++
                if (col >= itemsPerRow) { col = 0; y += lineHeight * 0.7 }
            })
            if (col > 0) y += lineHeight * 0.7
            y += lineHeight * 0.8
        })

        // Total line
        y += lineHeight * 0.5
        doc.setLineWidth(0.5)
        doc.line(20, y, pageWidth - 20, y)
        y += lineHeight
        doc.setFontSize(12)
        doc.text(`${hasThaiFon ? 'รวมทั้งหมด' : 'TOTAL'}: ${round.currency_symbol}${totalAmount.toLocaleString()}`, 20, y)

        // Generate and share/download
        const dateStr = new Date().toISOString().split('T')[0]
        const filename = `transfer_${dateStr}.pdf`
        const pdfBlob = doc.output('blob')
        const pdfFile = new File([pdfBlob], filename, { type: 'application/pdf' })

        if (navigator.share && navigator.canShare && navigator.canShare({ files: [pdfFile] })) {
            try {
                await navigator.share({ title: hasThaiFon ? 'ยอดตีออก' : 'Transfer Report', files: [pdfFile] })
            } catch (error) {
                if (error.name !== 'AbortError') doc.save(filename)
            }
        } else {
            doc.save(filename)
        }
    }

    const toggleExcessItem = (item) => {
        const key = `${item.bet_type}|${item.numbers}`
        setSelectedExcessItems(prev => ({
            ...prev,
            [key]: !prev[key]
        }))
    }

    // Select/Deselect all excess items
    const toggleSelectAll = () => {
        const allSelected = excessItems.every(item => selectedExcessItems[`${item.bet_type}|${item.numbers}`])
        if (allSelected) {
            setSelectedExcessItems({})
        } else {
            const newSelected = {}
            excessItems.forEach(item => {
                newSelected[`${item.bet_type}|${item.numbers}`] = true
            })
            setSelectedExcessItems(newSelected)
        }
    }

    // Get selected excess items count
    const selectedCount = excessItems.filter(item => selectedExcessItems[`${item.bet_type}|${item.numbers}`]).length
    const selectedTotalExcess = excessItems
        .filter(item => selectedExcessItems[`${item.bet_type}|${item.numbers}`])
        .reduce((sum, item) => sum + item.excess, 0)

    // Handle bulk transfer
    const handleOpenBulkTransfer = () => {
        if (selectedCount === 0) {
            toast.warning('กรุณาเลือกรายการที่ต้องการตีออก')
            return
        }
        setSelectedUpstreamDealer(null)
        setBulkTransferForm({
            target_dealer_name: '',
            target_dealer_contact: '',
            notes: ''
        })
        setShowBulkTransferModal(true)
    }

    const handleSaveBulkTransfer = async () => {
        if (!bulkTransferForm.target_dealer_name) {
            toast.warning('กรุณากรอกชื่อเจ้ามือที่ต้องการตีออก')
            return
        }

        setSavingTransfer(true)
        try {
            // Get all selected items
            const selectedItems = excessItems.filter(item =>
                selectedExcessItems[`${item.bet_type}|${item.numbers}`]
            )

            // Generate a batch ID for this transfer session
            const batchId = generateBatchId()

            let targetRoundId = null
            let createdSubmissionIds = []

            // If linked dealer, try to create submissions in their round
            if (selectedUpstreamDealer?.is_linked && selectedUpstreamDealer?.upstream_dealer_id) {
                const upstreamRound = await findUpstreamRound(selectedUpstreamDealer.upstream_dealer_id)

                if (upstreamRound) {
                    targetRoundId = upstreamRound.id

                    // Create submissions in upstream dealer's round
                    const submissionRecords = selectedItems.map(item => ({
                        round_id: upstreamRound.id,
                        user_id: user.id,
                        bet_type: item.bet_type,
                        numbers: item.numbers,
                        amount: item.excess,
                        commission_rate: 0,
                        commission_amount: 0
                    }))

                    const { data: newSubmissions, error: subError } = await supabase
                        .from('submissions')
                        .insert(submissionRecords)
                        .select('id')

                    if (!subError && newSubmissions) {
                        createdSubmissionIds = newSubmissions.map(s => s.id)
                    } else {
                        console.warn('Could not create submissions in upstream round:', subError)
                    }
                }
            }

            // Create batch transfer records with same batch ID
            const transferRecords = selectedItems.map((item, index) => ({
                round_id: round.id,
                bet_type: item.bet_type,
                numbers: item.numbers,
                amount: item.excess,
                target_dealer_name: bulkTransferForm.target_dealer_name,
                target_dealer_contact: bulkTransferForm.target_dealer_contact,
                notes: bulkTransferForm.notes,
                transfer_batch_id: batchId,
                upstream_dealer_id: selectedUpstreamDealer?.upstream_dealer_id || null,
                is_linked: selectedUpstreamDealer?.is_linked || false,
                target_round_id: targetRoundId,
                target_submission_id: createdSubmissionIds[index] || null
            }))

            const { error } = await supabase
                .from('bet_transfers')
                .insert(transferRecords)

            if (error) throw error

            // Update pending deduction for upstream dealer's credit (if linked)
            // Only the RECEIVING dealer (upstream) should have their credit affected
            if (createdSubmissionIds.length > 0 && selectedUpstreamDealer?.upstream_dealer_id) {
                try {
                    await updatePendingDeduction(selectedUpstreamDealer.upstream_dealer_id)
                    console.log('Upstream dealer pending deduction updated')
                } catch (err) {
                    console.log('Error updating upstream pending deduction:', err)
                }
            }

            // NOTE: Do NOT update current dealer's pending deduction when transferring OUT
            // The dealer who transfers OUT does not get charged - only the RECEIVING dealer does
            // Just refresh the credit display
            await fetchDealerCredit()

            // Refresh data and reset selection
            await fetchAllData()
            setSelectedExcessItems({})
            setShowBulkTransferModal(false)
            setSelectedUpstreamDealer(null)

            // Show success message
            if (createdSubmissionIds.length > 0) {
                toast.success(`ตีออกสำเร็จ ${selectedItems.length} รายการ! เลขถูกส่งไปยังงวดของ ${bulkTransferForm.target_dealer_name} แล้ว`)
            } else {
                toast.success(`ตีออกสำเร็จ ${selectedItems.length} รายการ!`)
            }
        } catch (error) {
            console.error('Error saving bulk transfer:', error)
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        } finally {
            setSavingTransfer(false)
        }
    }

    // Extract unique users from submissions
    const uniqueUsers = [...new Map(
        submissions.map(s => [s.user_id, {
            id: s.user_id,
            name: s.profiles?.full_name || 'ไม่ระบุ',
            email: s.profiles?.email || ''
        }])
    ).values()]

    // Filter by user first
    const userFilteredSubmissions = selectedUser === 'all'
        ? submissions
        : submissions.filter(s => s.user_id === selectedUser)

    // Then filter by bet type
    const filteredSubmissions = betTypeFilter === 'all'
        ? userFilteredSubmissions
        : userFilteredSubmissions.filter(s => s.bet_type === betTypeFilter)

    // Group by bet type for summary (based on user-filtered submissions)
    const summaryByType = userFilteredSubmissions.reduce((acc, sub) => {
        if (!acc[sub.bet_type]) {
            acc[sub.bet_type] = { count: 0, amount: 0 }
        }
        acc[sub.bet_type].count++
        acc[sub.bet_type].amount += sub.amount
        return acc
    }, {})

    const totalAmount = userFilteredSubmissions.reduce((sum, s) => sum + (s.amount || 0), 0)
    const totalExcess = excessItems.reduce((sum, item) => sum + item.excess, 0)
    const totalTransferred = transfers.reduce((sum, t) => sum + (t.amount || 0), 0)

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal modal-xl" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h3><FiEye /> รายการที่ส่งเข้ามา - {round.lottery_name}</h3>
                    <button className="modal-close" onClick={onClose}>
                        <FiX />
                    </button>
                </div>

                {/* Tabs */}
                <div className="modal-tabs">
                    <button
                        className={`modal-tab-btn ${activeTab === 'total' ? 'active' : ''}`}
                        onClick={() => setActiveTab('total')}
                    >
                        ยอดรวม
                    </button>
                    <button
                        className={`modal-tab-btn ${activeTab === 'excess' ? 'active' : ''}`}
                        onClick={() => setActiveTab('excess')}
                    >
                        ยอดเกิน {excessItems.length > 0 && <span className="tab-badge">{excessItems.length}</span>}
                    </button>
                    <button
                        className={`modal-tab-btn ${activeTab === 'transferred' ? 'active' : ''}`}
                        onClick={() => setActiveTab('transferred')}
                    >
                        ยอดตีออก {transfers.length > 0 && <span className="tab-badge">{transfers.length}</span>}
                    </button>
                </div>

                <div className="modal-body">
                    {loading ? (
                        <div className="loading-state">
                            <div className="spinner"></div>
                        </div>
                    ) : (
                        <>
                            {/* Tab: ยอดรวม (Total) */}
                            {activeTab === 'total' && (
                                <>
                                    {/* Summary - Only Total Amount */}
                                    <div className="summary-grid">
                                        <div className="summary-card highlight">
                                            <span className="summary-value">
                                                {round.currency_symbol}{totalAmount.toLocaleString()}
                                            </span>
                                            <span className="summary-label">ยอดรวม</span>
                                        </div>
                                    </div>

                                    {/* User Filter */}
                                    <div className="filter-section">
                                        <label className="filter-label"><FiUser /> เลือกผู้ส่ง:</label>
                                        <div className="filter-row">
                                            <button
                                                className={`filter-btn ${selectedUser === 'all' ? 'active' : ''}`}
                                                onClick={() => setSelectedUser('all')}
                                            >
                                                ทั้งหมด ({submissions.length})
                                            </button>
                                            {uniqueUsers.map(user => {
                                                const userCount = submissions.filter(s => s.user_id === user.id).length
                                                return (
                                                    <button
                                                        key={user.id}
                                                        className={`filter-btn ${selectedUser === user.id ? 'active' : ''}`}
                                                        onClick={() => setSelectedUser(user.id)}
                                                        title={user.email}
                                                    >
                                                        {user.name} ({userCount})
                                                    </button>
                                                )
                                            })}
                                        </div>
                                    </div>

                                    {/* Bet Type Filter */}
                                    <div className="filter-section">
                                        <label className="filter-label"><FiGrid /> ประเภท:</label>
                                        <div className="filter-row">
                                            <button
                                                className={`filter-btn ${betTypeFilter === 'all' ? 'active' : ''}`}
                                                onClick={() => setBetTypeFilter('all')}
                                            >
                                                ทั้งหมด
                                            </button>
                                            {Object.entries(summaryByType).map(([key, data]) => (
                                                <button
                                                    key={key}
                                                    className={`filter-btn ${betTypeFilter === key ? 'active' : ''}`}
                                                    onClick={() => setBetTypeFilter(key)}
                                                >
                                                    {BET_TYPES[key]} ({data.count})
                                                </button>
                                            ))}
                                        </div>
                                    </div>

                                    {/* Table */}
                                    {filteredSubmissions.length === 0 ? (
                                        <div className="empty-state">
                                            <p>ไม่มีรายการ</p>
                                        </div>
                                    ) : (
                                        <div className="table-wrap">
                                            <table className="data-table">
                                                <thead>
                                                    <tr>
                                                        <th>ประเภท</th>
                                                        <th>เลข</th>
                                                        <th>จำนวน</th>
                                                        <th>เวลา</th>
                                                        <th>สถานะ</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {filteredSubmissions.map(sub => (
                                                        <tr key={sub.id} className={sub.is_winner ? 'winner-row' : ''}>
                                                            <td>
                                                                <span className="type-badge">{BET_TYPES[sub.bet_type]}</span>
                                                            </td>
                                                            <td className="number-cell">{sub.numbers}</td>
                                                            <td>{round.currency_symbol}{sub.amount?.toLocaleString()}</td>
                                                            <td className="time-cell">
                                                                {new Date(sub.created_at).toLocaleTimeString('th-TH', {
                                                                    hour: '2-digit',
                                                                    minute: '2-digit'
                                                                })}
                                                            </td>
                                                            <td>
                                                                {round.is_result_announced ? (
                                                                    sub.is_winner ? (
                                                                        <span className="status-badge won"><FiCheck /> ถูกรางวัล</span>
                                                                    ) : (
                                                                        <span className="status-badge lost">ไม่ถูก</span>
                                                                    )
                                                                ) : (
                                                                    <span className="status-badge pending">รอผล</span>
                                                                )}
                                                            </td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    )}
                                </>
                            )}

                            {/* Tab: ยอดเกิน (Excess) */}
                            {activeTab === 'excess' && (
                                <>
                                    {/* Summary */}
                                    <div className="summary-grid">
                                        <div className="summary-card warning">
                                            <span className="summary-value">
                                                {round.currency_symbol}{totalExcess.toLocaleString()}
                                            </span>
                                            <span className="summary-label">ยอดเกินรวม</span>
                                        </div>
                                        {selectedCount > 0 && (
                                            <div className="summary-card">
                                                <span className="summary-value">
                                                    {round.currency_symbol}{selectedTotalExcess.toLocaleString()}
                                                </span>
                                                <span className="summary-label">เลือกแล้ว ({selectedCount})</span>
                                            </div>
                                        )}
                                    </div>

                                    {excessItems.length === 0 ? (
                                        <div className="empty-state">
                                            <FiCheck style={{ fontSize: '2rem', color: 'var(--color-success)', marginBottom: '0.5rem' }} />
                                            <p>ไม่มีเลขที่เกินค่าอั้น</p>
                                        </div>
                                    ) : (
                                        <>
                                            {/* Bulk Actions */}
                                            <div className="bulk-actions">
                                                <label className="checkbox-container">
                                                    <input
                                                        type="checkbox"
                                                        checked={excessItems.length > 0 && excessItems.every(item => selectedExcessItems[`${item.bet_type}|${item.numbers}`])}
                                                        onChange={toggleSelectAll}
                                                    />
                                                    <span className="checkmark"></span>
                                                    เลือกทั้งหมด ({excessItems.length})
                                                </label>
                                                <button
                                                    className="btn btn-warning"
                                                    onClick={handleOpenBulkTransfer}
                                                    disabled={selectedCount === 0}
                                                >
                                                    <FiSend /> ตีออกที่เลือก ({selectedCount})
                                                </button>
                                            </div>

                                            <div className="excess-list" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                                {excessItems.map((item, idx) => {
                                                    const isSelected = selectedExcessItems[`${item.bet_type}|${item.numbers}`]
                                                    return (
                                                        <div
                                                            key={idx}
                                                            className={`excess-card ${isSelected ? 'selected' : ''}`}
                                                            onClick={() => toggleExcessItem(item)}
                                                            style={{
                                                                display: 'flex',
                                                                alignItems: 'center',
                                                                gap: '0.75rem',
                                                                padding: '0.75rem 1rem',
                                                                background: isSelected ? 'rgba(255, 193, 7, 0.15)' : 'var(--color-surface)',
                                                                border: isSelected ? '2px solid var(--color-warning)' : '1px solid var(--color-border)',
                                                                borderRadius: '8px',
                                                                cursor: 'pointer'
                                                            }}
                                                        >
                                                            <input
                                                                type="checkbox"
                                                                checked={isSelected || false}
                                                                onChange={() => { }}
                                                                style={{ width: '18px', height: '18px', accentColor: 'var(--color-warning)', flexShrink: 0 }}
                                                            />
                                                            <div style={{ flex: 1, minWidth: 0 }}>
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
                                                                    <span className="type-badge">{BET_TYPES[item.bet_type]}</span>
                                                                    <span style={{ fontWeight: 600, color: 'var(--color-primary)', fontSize: '1.1rem' }}>{item.numbers}</span>
                                                                </div>
                                                                <div style={{ display: 'flex', gap: '0.75rem', fontSize: '0.8rem', color: 'var(--color-text-muted)', flexWrap: 'wrap' }}>
                                                                    <span>ยอด: {item.isSetBased ? `${item.setCount} ชุด` : `${round.currency_symbol}${item.total.toLocaleString()}`}</span>
                                                                    <span>อั้น: {item.isSetBased ? `${item.limit} ชุด` : `${round.currency_symbol}${item.limit.toLocaleString()}`}</span>
                                                                </div>
                                                            </div>
                                                            <div style={{ textAlign: 'right', flexShrink: 0 }}>
                                                                <div style={{ color: 'var(--color-warning)', fontWeight: 600, fontSize: '1rem' }}>
                                                                    {item.isSetBased ? `${item.excess} ชุด` : `${round.currency_symbol}${item.excess.toLocaleString()}`}
                                                                </div>
                                                                <div style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)' }}>เกิน</div>
                                                            </div>
                                                        </div>
                                                    )
                                                })}
                                            </div>
                                        </>
                                    )}
                                </>
                            )}

                            {/* Tab: ยอดตีออก (Transferred) */}
                            {activeTab === 'transferred' && (
                                <>
                                    {/* Summary */}
                                    <div className="summary-grid">
                                        <div className="summary-card">
                                            <span className="summary-value">
                                                {round.currency_symbol}{totalTransferred.toLocaleString()}
                                            </span>
                                            <span className="summary-label">ตีออกรวม</span>
                                        </div>
                                        {selectedBatch !== 'all' && (
                                            <div className="summary-card highlight">
                                                <span className="summary-value">
                                                    {round.currency_symbol}{filteredTransfers.reduce((sum, t) => sum + (t.amount || 0), 0).toLocaleString()}
                                                </span>
                                                <span className="summary-label">
                                                    ครั้งที่ {uniqueBatches.indexOf(selectedBatch) + 1} ({filteredTransfers.length} รายการ)
                                                </span>
                                            </div>
                                        )}
                                    </div>

                                    {/* Batch Filter */}
                                    {uniqueBatches.length >= 1 && (
                                        <div className="filter-section">
                                            <label className="filter-label"><FiClock /> ดูตาม:</label>
                                            <div className="filter-row">
                                                <button
                                                    className={`filter-btn ${selectedBatch === 'all' ? 'active' : ''}`}
                                                    onClick={() => setSelectedBatch('all')}
                                                >
                                                    ทั้งหมด ({transfers.length})
                                                </button>
                                                {uniqueBatches.map((batchId, idx) => {
                                                    const batchCount = transfers.filter(t => t.transfer_batch_id === batchId).length
                                                    const batchTime = transfers.find(t => t.transfer_batch_id === batchId)?.created_at
                                                    return (
                                                        <button
                                                            key={batchId}
                                                            className={`filter-btn ${selectedBatch === batchId ? 'active' : ''}`}
                                                            onClick={() => setSelectedBatch(batchId)}
                                                        >
                                                            ครั้งที่ {idx + 1} ({batchCount})
                                                        </button>
                                                    )
                                                })}
                                            </div>
                                        </div>
                                    )}

                                    {/* Action Buttons */}
                                    {filteredTransfers.length > 0 && (
                                        <div className="transfer-actions">
                                            <div className="action-group">
                                                <button
                                                    className="btn btn-outline"
                                                    onClick={handleCopyTransfers}
                                                >
                                                    <FiCopy /> คัดลอก
                                                </button>
                                                <button
                                                    className="btn btn-outline"
                                                    onClick={handleShareTransfers}
                                                >
                                                    <FiShare2 /> แชร์ PDF
                                                </button>
                                            </div>
                                            <button
                                                className="btn btn-danger"
                                                onClick={handleUndoTransfer}
                                            >
                                                <FiRotateCcw /> เอาคืน{selectedBatch === 'all' ? 'ทั้งหมด' : 'ครั้งนี้'} ({filteredTransfers.length})
                                            </button>
                                        </div>
                                    )}

                                    {filteredTransfers.length === 0 ? (
                                        <div className="empty-state">
                                            <p>ยังไม่มีรายการตีออก</p>
                                        </div>
                                    ) : (
                                        <div className="table-wrap">
                                            <table className="data-table">
                                                <thead>
                                                    <tr>
                                                        <th>ประเภท</th>
                                                        <th>เลข</th>
                                                        <th>จำนวน</th>
                                                        <th>ตีออกให้</th>
                                                        <th>เวลา</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {filteredTransfers.map(transfer => (
                                                        <tr key={transfer.id}>
                                                            <td>
                                                                <span className="type-badge">{BET_TYPES[transfer.bet_type]}</span>
                                                            </td>
                                                            <td className="number-cell">{transfer.numbers}</td>
                                                            <td>{round.currency_symbol}{transfer.amount?.toLocaleString()}</td>
                                                            <td>
                                                                <div className="dealer-info">
                                                                    <span>{transfer.target_dealer_name}</span>
                                                                    {transfer.target_dealer_contact && (
                                                                        <small>{transfer.target_dealer_contact}</small>
                                                                    )}
                                                                </div>
                                                            </td>
                                                            <td className="time-cell">
                                                                {new Date(transfer.created_at).toLocaleTimeString('th-TH', {
                                                                    hour: '2-digit',
                                                                    minute: '2-digit'
                                                                })}
                                                            </td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    )}
                                </>
                            )}
                        </>
                    )}
                </div>
            </div>

            {/* Transfer Modal */}
            {showTransferModal && transferTarget && (
                <div className="modal-overlay nested" onClick={() => setShowTransferModal(false)}>
                    <div className="modal modal-sm" onClick={e => e.stopPropagation()}>
                        <div className="modal-header">
                            <h3><FiSend /> ตีออกเลข</h3>
                            <button className="modal-close" onClick={() => setShowTransferModal(false)}>
                                <FiX />
                            </button>
                        </div>
                        <div className="modal-body">
                            <div className="transfer-info">
                                <span className="type-badge">{BET_TYPES[transferTarget.bet_type]}</span>
                                <span className="transfer-number">{transferTarget.numbers}</span>
                                <span className="transfer-excess">
                                    ยอดเกิน: {round.currency_symbol}{transferTarget.excess.toLocaleString()}
                                </span>
                            </div>

                            <div className="form-group">
                                <label className="form-label">จำนวนที่ต้องการตีออก</label>
                                <input
                                    type="number"
                                    className="form-input"
                                    value={transferForm.amount}
                                    onChange={e => setTransferForm({ ...transferForm, amount: parseFloat(e.target.value) || 0 })}
                                    max={transferTarget.excess}
                                />
                            </div>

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
                                                    กำลังตรวจสอบงวดหวย...
                                                </p>
                                            )}
                                            {upstreamRoundStatus === 'available' && (
                                                <p className="form-hint success">
                                                    <FiCheck /> เจ้ามือมีงวดหวยเปิดรับอยู่ - เลขจะถูกส่งไปโดยอัตโนมัติ
                                                </p>
                                            )}
                                            {upstreamRoundStatus === 'unavailable' && (
                                                <p className="form-hint" style={{ color: 'var(--color-danger)' }}>
                                                    <FiX /> เจ้ามือไม่มีงวดหวยประเภทนี้เปิดรับอยู่
                                                </p>
                                            )}
                                        </>
                                    )}
                                </div>
                            )}

                            <div className="form-group">
                                <label className="form-label">ตีออกไปให้ (ชื่อเจ้ามือ/ร้าน) *</label>
                                <input
                                    type="text"
                                    className="form-input"
                                    placeholder="เช่น ร้านโชคดี"
                                    value={transferForm.target_dealer_name}
                                    onChange={e => setTransferForm({ ...transferForm, target_dealer_name: e.target.value })}
                                    disabled={selectedUpstreamDealer !== null}
                                />
                            </div>

                            <div className="form-group">
                                <label className="form-label">เบอร์โทร / Line ID (ไม่บังคับ)</label>
                                <input
                                    type="text"
                                    className="form-input"
                                    placeholder="เช่น 08x-xxx-xxxx"
                                    value={transferForm.target_dealer_contact}
                                    onChange={e => setTransferForm({ ...transferForm, target_dealer_contact: e.target.value })}
                                    disabled={selectedUpstreamDealer !== null}
                                />
                            </div>

                            <div className="form-group">
                                <label className="form-label">หมายเหตุ</label>
                                <textarea
                                    className="form-input"
                                    rows="2"
                                    placeholder="หมายเหตุเพิ่มเติม (ไม่บังคับ)"
                                    value={transferForm.notes}
                                    onChange={e => setTransferForm({ ...transferForm, notes: e.target.value })}
                                />
                            </div>
                        </div>
                        <div className="modal-footer">
                            <button
                                className="btn btn-secondary"
                                onClick={() => setShowTransferModal(false)}
                                disabled={savingTransfer}
                            >
                                ยกเลิก
                            </button>
                            <button
                                className="btn btn-primary"
                                onClick={handleSaveTransfer}
                                disabled={savingTransfer || !transferForm.amount || !transferForm.target_dealer_name || (selectedUpstreamDealer?.is_linked && upstreamRoundStatus === 'unavailable') || upstreamRoundStatus === 'checking'}
                            >
                                {savingTransfer ? 'กำลังบันทึก...' : (selectedUpstreamDealer?.is_linked && upstreamRoundStatus === 'unavailable') ? 'ไม่มีงวดหวยตรงกัน' : '✓ บันทึก'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Bulk Transfer Modal */}
            {showBulkTransferModal && (
                <div className="modal-overlay nested" onClick={() => setShowBulkTransferModal(false)}>
                    <div className="modal modal-sm" onClick={e => e.stopPropagation()}>
                        <div className="modal-header">
                            <h3><FiSend /> ตีออกหลายรายการ</h3>
                            <button className="modal-close" onClick={() => setShowBulkTransferModal(false)}>
                                <FiX />
                            </button>
                        </div>
                        <div className="modal-body">
                            <div className="bulk-transfer-summary">
                                <div className="bulk-summary-item">
                                    <span className="bulk-summary-label">จำนวนรายการ:</span>
                                    <span className="bulk-summary-value">{selectedCount} รายการ</span>
                                </div>
                                <div className="bulk-summary-item">
                                    <span className="bulk-summary-label">ยอดรวม:</span>
                                    <span className="bulk-summary-value text-warning">
                                        {round.currency_symbol}{selectedTotalExcess.toLocaleString()}
                                    </span>
                                </div>
                            </div>

                            {/* Upstream Dealer Selection */}
                            {upstreamDealers.length > 0 && (
                                <div className="form-group">
                                    <label className="form-label">เลือกเจ้ามือตีออก</label>
                                    <div className="upstream-dealer-select">
                                        <button
                                            type="button"
                                            className={`dealer-select-btn ${!selectedUpstreamDealer ? 'active' : ''}`}
                                            onClick={() => {
                                                setSelectedUpstreamDealer(null)
                                                setBulkTransferForm({ ...bulkTransferForm, target_dealer_name: '', target_dealer_contact: '' })
                                            }}
                                        >
                                            <FiEdit2 /> กรอกเอง
                                        </button>
                                        {upstreamDealers.map(dealer => (
                                            <button
                                                key={dealer.id}
                                                type="button"
                                                className={`dealer-select-btn ${selectedUpstreamDealer?.id === dealer.id ? 'active' : ''} ${dealer.is_linked ? 'linked' : ''}`}
                                                onClick={() => {
                                                    handleSelectUpstreamDealer(dealer)
                                                    setBulkTransferForm({
                                                        ...bulkTransferForm,
                                                        target_dealer_name: dealer.upstream_name,
                                                        target_dealer_contact: dealer.upstream_contact || ''
                                                    })
                                                }}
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
                                                    กำลังตรวจสอบงวดหวย...
                                                </p>
                                            )}
                                            {upstreamRoundStatus === 'available' && (
                                                <p className="form-hint success">
                                                    <FiCheck /> เจ้ามือมีงวดหวยเปิดรับอยู่ - เลขจะถูกส่งไปโดยอัตโนมัติ
                                                </p>
                                            )}
                                            {upstreamRoundStatus === 'unavailable' && (
                                                <p className="form-hint" style={{ color: 'var(--color-danger)' }}>
                                                    <FiX /> เจ้ามือไม่มีงวดหวยประเภทนี้เปิดรับอยู่
                                                </p>
                                            )}
                                        </>
                                    )}
                                </div>
                            )}

                            <div className="form-group">
                                <label className="form-label">ชื่อเจ้ามือที่ตีออก *</label>
                                <input
                                    type="text"
                                    className="form-input"
                                    placeholder="ชื่อเจ้ามือรับ"
                                    value={bulkTransferForm.target_dealer_name}
                                    onChange={e => setBulkTransferForm({ ...bulkTransferForm, target_dealer_name: e.target.value })}
                                    disabled={selectedUpstreamDealer !== null}
                                />
                            </div>

                            <div className="form-group">
                                <label className="form-label">เบอร์ติดต่อ</label>
                                <input
                                    type="text"
                                    className="form-input"
                                    placeholder="เบอร์โทร/Line ID (ไม่บังคับ)"
                                    value={bulkTransferForm.target_dealer_contact}
                                    onChange={e => setBulkTransferForm({ ...bulkTransferForm, target_dealer_contact: e.target.value })}
                                    disabled={selectedUpstreamDealer !== null}
                                />
                            </div>

                            <div className="form-group">
                                <label className="form-label">หมายเหตุ</label>
                                <textarea
                                    className="form-input"
                                    rows="2"
                                    placeholder="หมายเหตุเพิ่มเติม (ไม่บังคับ)"
                                    value={bulkTransferForm.notes}
                                    onChange={e => setBulkTransferForm({ ...bulkTransferForm, notes: e.target.value })}
                                />
                            </div>
                        </div>
                        <div className="modal-footer">
                            <button
                                className="btn btn-secondary"
                                onClick={() => setShowBulkTransferModal(false)}
                                disabled={savingTransfer}
                            >
                                ยกเลิก
                            </button>
                            <button
                                className="btn btn-primary"
                                onClick={handleSaveBulkTransfer}
                                disabled={savingTransfer || !bulkTransferForm.target_dealer_name || (selectedUpstreamDealer?.is_linked && upstreamRoundStatus === 'unavailable') || upstreamRoundStatus === 'checking'}
                            >
                                {savingTransfer ? 'กำลังบันทึก...' : (selectedUpstreamDealer?.is_linked && upstreamRoundStatus === 'unavailable') ? 'ไม่มีงวดหวยตรงกัน' : `✓ ตีออก ${selectedCount} รายการ`}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}



// Member Settings Component - With Lottery Type Tabs
// Refactored from UserSettingsModal to support inline rendering
function MemberSettings({ member, onClose, isInline = false }) {
    const { user } = useAuth()
    const [loading, setLoading] = useState(true)
    const [saving, setSaving] = useState(false)
    const [activeTab, setActiveTab] = useState('thai')

    // Default settings structure with commission and payout rates
    const getDefaultSettings = () => ({
        thai: {
            'run_top': { commission: 15, payout: 3 },
            'run_bottom': { commission: 15, payout: 4 },
            'pak_top': { commission: 15, payout: 8 },
            'pak_bottom': { commission: 15, payout: 6 },
            '2_top': { commission: 15, payout: 65 },
            '2_front': { commission: 15, payout: 65 },
            '2_center': { commission: 15, payout: 65 },
            '2_run': { commission: 15, payout: 10 },
            '2_bottom': { commission: 15, payout: 65 },
            '3_top': { commission: 30, payout: 550 },
            '3_tod': { commission: 15, payout: 100 },
            '3_bottom': { commission: 15, payout: 135 },
            '4_run': { commission: 15, payout: 20 },
            '5_run': { commission: 15, payout: 10 }
        },
        lao: {
            '4_set': {
                commission: 25,
                setPrice: 120,
                isSet: true,
                prizes: {
                    '4_straight_set': 100000,
                    '4_tod_set': 4000,
                    '3_straight_set': 30000,
                    '3_tod_set': 3000,
                    '2_front_set': 1000,
                    '2_back_set': 1000
                }
            },
            'run_top': { commission: 15, payout: 3 },
            'run_bottom': { commission: 15, payout: 4 },
            'pak_top': { commission: 15, payout: 8 },
            'pak_bottom': { commission: 15, payout: 6 },
            '2_top': { commission: 15, payout: 65 },
            '2_front': { commission: 15, payout: 65 },
            '2_center': { commission: 15, payout: 65 },
            '2_run': { commission: 15, payout: 10 },
            '2_bottom': { commission: 15, payout: 65 },
            '3_straight': { commission: 30, payout: 550 },
            '3_tod_single': { commission: 15, payout: 100 },
            '4_run': { commission: 15, payout: 20 },
            '5_run': { commission: 15, payout: 10 }
        },
        hanoi: {
            '4_set': {
                commission: 25,
                setPrice: 120,
                isSet: true,
                prizes: {
                    '4_straight_set': 100000,
                    '4_tod_set': 4000,
                    '3_straight_set': 30000,
                    '3_tod_set': 3000,
                    '2_front_set': 1000,
                    '2_back_set': 1000
                }
            },
            'run_top': { commission: 15, payout: 3 },
            'run_bottom': { commission: 15, payout: 4 },
            'pak_top': { commission: 15, payout: 8 },
            'pak_bottom': { commission: 15, payout: 6 },
            '2_top': { commission: 15, payout: 65 },
            '2_front': { commission: 15, payout: 65 },
            '2_center': { commission: 15, payout: 65 },
            '2_run': { commission: 15, payout: 10 },
            '2_bottom': { commission: 15, payout: 65 },
            '3_straight': { commission: 30, payout: 550 },
            '3_tod_single': { commission: 15, payout: 100 },
            '4_run': { commission: 15, payout: 20 },
            '5_run': { commission: 15, payout: 10 }
        },
        stock: {
            'run_top': { commission: 15, payout: 3 },
            'run_bottom': { commission: 15, payout: 4 },
            'pak_top': { commission: 15, payout: 8 },
            'pak_bottom': { commission: 15, payout: 6 },
            '2_top': { commission: 15, payout: 65 },
            '2_front': { commission: 15, payout: 65 },
            '2_center': { commission: 15, payout: 65 },
            '2_run': { commission: 15, payout: 10 },
            '2_bottom': { commission: 15, payout: 65 },
            '3_top': { commission: 30, payout: 550 },
            '3_tod': { commission: 15, payout: 100 },
            '4_run': { commission: 15, payout: 20 },
            '5_run': { commission: 15, payout: 10 }
        }
    })

    const [settings, setSettings] = useState(getDefaultSettings())

    // Labels for each bet type
    const BET_LABELS = {
        thai: {
            'run_top': 'ลอยบน',
            'run_bottom': 'ลอยล่าง',
            'pak_top': 'ปักบน',
            'pak_bottom': 'ปักล่าง',
            '2_top': '2 ตัวบน',
            '2_front': '2 ตัวหน้า',
            '2_center': '2 ตัวถ่าง',
            '2_run': '2 ตัวลอย',
            '2_bottom': '2 ตัวล่าง',
            '3_top': '3 ตัวบน',
            '3_tod': '3 ตัวโต๊ด',
            '3_bottom': '3 ตัวล่าง',
            '4_run': '4 ตัวลอย',
            '5_run': '5 ตัวลอย'
        },
        lao: {
            '4_set': '4 ตัวชุด',
            'run_top': 'ลอยบน',
            'run_bottom': 'ลอยล่าง',
            'pak_top': 'ปักบน',
            'pak_bottom': 'ปักล่าง',
            '2_top': '2 ตัวบน',
            '2_front': '2 ตัวหน้า',
            '2_center': '2 ตัวถ่าง',
            '2_run': '2 ตัวลอย',
            '2_bottom': '2 ตัวล่าง',
            '3_top': '3 ตัวตรง',
            '3_straight': '3 ตัวตรง',
            '3_tod_single': '3 ตัวโต๊ด',
            '4_run': '4 ตัวลอย',
            '5_run': '5 ตัวลอย'
        },
        hanoi: {
            '4_set': '4 ตัวชุด',
            'run_top': 'ลอยบน',
            'run_bottom': 'ลอยล่าง',
            'pak_top': 'ปักบน',
            'pak_bottom': 'ปักล่าง',
            '2_top': '2 ตัวบน',
            '2_front': '2 ตัวหน้า',
            '2_center': '2 ตัวถ่าง',
            '2_run': '2 ตัวลอย',
            '2_bottom': '2 ตัวล่าง',
            '3_top': '3 ตัวตรง',
            '3_straight': '3 ตัวตรง',
            '3_tod_single': '3 ตัวโต๊ด',
            '4_run': '4 ตัวลอย',
            '5_run': '5 ตัวลอย'
        },
        stock: {
            'run_top': 'ลอยบน',
            'run_bottom': 'ลอยล่าง',
            'pak_top': 'ปักบน',
            'pak_bottom': 'ปักล่าง',
            '2_top': '2 ตัวบน',
            '2_front': '2 ตัวหน้า',
            '2_center': '2 ตัวถ่าง',
            '2_run': '2 ตัวลอย',
            '2_bottom': '2 ตัวล่าง',
            '3_top': '3 ตัวบน',
            '3_tod': '3 ตัวโต๊ด',
            '4_run': '4 ตัวลอย',
            '5_run': '5 ตัวลอย'
        }
    }

    const SET_PRIZE_LABELS = {
        '4_straight_set': '4 ตัวตรงชุด',
        '4_tod_set': '4 ตัวโต๊ดชุด',
        '3_straight_set': '3 ตัวตรงชุด',
        '3_tod_set': '3 ตัวโต๊ดชุด',
        '2_front_set': '2 ตัวหน้าชุด',
        '2_back_set': '2 ตัวหลังชุด'
    }

    useEffect(() => {
        fetchSettings()
    }, [member.id])

    async function fetchSettings() {
        setLoading(true)
        try {
            const { data, error } = await supabase
                .from('user_settings')
                .select('*')
                .eq('user_id', member.id)
                .eq('dealer_id', user.id)
                .single()

            if (data && data.lottery_settings) {
                const merged = { ...getDefaultSettings() }
                Object.keys(data.lottery_settings).forEach(tab => {
                    if (merged[tab]) {
                        Object.keys(data.lottery_settings[tab]).forEach(key => {
                            if (merged[tab][key]) {
                                // Handle 4_set with nested prizes structure
                                if (key === '4_set' && data.lottery_settings[tab][key].prizes) {
                                    merged[tab][key] = {
                                        ...merged[tab][key],
                                        ...data.lottery_settings[tab][key],
                                        prizes: {
                                            ...merged[tab][key].prizes,
                                            ...data.lottery_settings[tab][key].prizes
                                        }
                                    }
                                } else {
                                    merged[tab][key] = { ...merged[tab][key], ...data.lottery_settings[tab][key] }
                                }
                            }
                        })
                    }
                })
                setSettings(merged)
            }
        } catch (error) {
            console.error('Error fetching user settings:', error)
        } finally {
            setLoading(false)
        }
    }

    async function handleSave() {
        setSaving(true)
        try {
            const { error } = await supabase
                .from('user_settings')
                .upsert({
                    user_id: member.id,
                    dealer_id: user.id,
                    lottery_settings: settings,
                    updated_at: new Date().toISOString()
                }, { onConflict: 'user_id, dealer_id' })

            if (error) throw error
            toast.success('บันทึกการตั้งค่าสำเร็จ')
            if (!isInline) onClose()
        } catch (error) {
            console.error('Error saving user settings:', error)
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        } finally {
            setSaving(false)
        }
    }

    const updateSetting = (tab, key, field, value) => {
        setSettings(prev => ({
            ...prev,
            [tab]: {
                ...prev[tab],
                [key]: {
                    ...prev[tab][key],
                    [field]: parseFloat(value) || 0
                }
            }
        }))
    }

    // Handle Enter key to jump to next input and select all
    const handleSettingsInputKeyDown = (e) => {
        if (e.key === 'Enter') {
            e.preventDefault()
            const form = e.target.closest('.settings-form, .member-settings-inline')
            if (!form) return

            const inputs = Array.from(form.querySelectorAll('input[type="number"]:not([disabled])'))
            const currentIndex = inputs.indexOf(e.target)

            if (currentIndex >= 0 && currentIndex < inputs.length - 1) {
                const nextInput = inputs[currentIndex + 1]
                nextInput.focus()
                nextInput.select() // Select all text in next input
            }
        }
    }

    // Handle focus to select all text
    const handleSettingsInputFocus = (e) => {
        e.target.select()
    }

    const LOTTERY_TABS = [
        { key: 'thai', label: 'หวยไทย' },
        { key: 'lao', label: 'หวยลาว' },
        { key: 'hanoi', label: 'หวยฮานอย' },
        { key: 'stock', label: 'หวยหุ้น' }
    ]

    const content = (
        <div className={isInline ? "member-settings-inline" : "modal modal-xl"} onClick={e => !isInline && e.stopPropagation()}>
            {!isInline && (
                <div className="modal-header">
                    <h3><FiSettings /> ตั้งค่าสมาชิก: {member.full_name}</h3>
                    <button className="modal-close" onClick={onClose}>
                        <FiX />
                    </button>
                </div>
            )}

            {isInline && (
                <div className="settings-header-inline" style={{ marginBottom: '1rem' }}>
                    <h3 style={{ margin: 0 }}>ตั้งค่า: {member.full_name}</h3>
                </div>
            )}

            <div className={isInline ? "settings-body" : "modal-body"}>
                {loading ? (
                    <div className="loading-state">
                        <div className="spinner"></div>
                    </div>
                ) : (
                    <div className="settings-form">
                        <div className="settings-tabs">
                            {LOTTERY_TABS.map(tab => (
                                <button
                                    key={tab.key}
                                    className={`settings-tab ${activeTab === tab.key ? 'active' : ''}`}
                                    onClick={() => setActiveTab(tab.key)}
                                >
                                    {tab.label}
                                </button>
                            ))}
                        </div>

                        {/* 4 ตัวชุด Section for Lao or Hanoi */}
                        {(activeTab === 'lao' || activeTab === 'hanoi') && settings[activeTab]?.['4_set'] && (
                            <div className="set-settings-section" style={{ marginBottom: '1.5rem' }}>
                                <h4 style={{ marginBottom: '1rem', color: 'var(--color-primary)' }}>
                                    <FiPackage style={{ marginRight: '0.5rem' }} />
                                    4 ตัวชุด
                                </h4>

                                {/* Set Price and Commission Row */}
                                <div className="set-config-row">
                                    <div className="set-config-item">
                                        <span className="info-label">ราคาชุดละ:</span>
                                        <div className="input-group input-group-wide">
                                            <input
                                                type="number"
                                                className="form-input"
                                                value={settings[activeTab]['4_set'].setPrice || 120}
                                                onChange={e => {
                                                    const newSettings = { ...settings }
                                                    newSettings[activeTab]['4_set'].setPrice = Number(e.target.value)
                                                    setSettings(newSettings)
                                                }}
                                                onKeyDown={handleSettingsInputKeyDown}
                                                onFocus={handleSettingsInputFocus}
                                            />
                                            <span className="input-suffix">บาท</span>
                                        </div>
                                    </div>
                                    <div className="set-config-item">
                                        <span className="info-label">ค่าคอม:</span>
                                        <div className="input-group input-group-wide">
                                            <input
                                                type="number"
                                                className="form-input"
                                                value={settings[activeTab]['4_set'].commission}
                                                onChange={e => {
                                                    const newSettings = { ...settings }
                                                    newSettings[activeTab]['4_set'].commission = Number(e.target.value)
                                                    setSettings(newSettings)
                                                }}
                                                onKeyDown={handleSettingsInputKeyDown}
                                                onFocus={handleSettingsInputFocus}
                                            />
                                            <span className="input-suffix">฿/ชุด</span>
                                        </div>
                                    </div>
                                </div>

                                {/* Prize Table */}
                                <table className="settings-table settings-table-wide">
                                    <thead>
                                        <tr>
                                            <th>ประเภทรางวัล</th>
                                            <th>เงินรางวัล (บาท/ชุด)</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {Object.entries(settings[activeTab]['4_set'].prizes || {}).map(([prizeKey, prizeAmount]) => (
                                            <tr key={prizeKey}>
                                                <td className="type-cell">{SET_PRIZE_LABELS[prizeKey] || prizeKey}</td>
                                                <td>
                                                    <div className="input-group input-group-wide">
                                                        <input
                                                            type="number"
                                                            className="form-input"
                                                            value={prizeAmount}
                                                            onChange={e => {
                                                                const newSettings = { ...settings }
                                                                newSettings[activeTab]['4_set'].prizes[prizeKey] = Number(e.target.value)
                                                                setSettings(newSettings)
                                                            }}
                                                            onKeyDown={handleSettingsInputKeyDown}
                                                            onFocus={handleSettingsInputFocus}
                                                        />
                                                        <span className="input-suffix">บาท</span>
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}

                        {/* Regular Bet Types Table */}
                        <div className="settings-table-wrap">
                            <table className="settings-table">
                                <thead>
                                    <tr>
                                        <th>ประเภท</th>
                                        <th>ค่าคอม</th>
                                        <th>อัตราจ่าย</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {Object.entries(settings[activeTab] || {})
                                        .filter(([key]) => key !== '4_set')
                                        .map(([key, value]) => (
                                            <tr key={key}>
                                                <td className="type-cell">
                                                    {BET_LABELS[activeTab]?.[key] || key}
                                                </td>
                                                <td>
                                                    <div className="input-group">
                                                        <input
                                                            type="number"
                                                            className="form-input small"
                                                            value={value.commission}
                                                            onChange={e => updateSetting(activeTab, key, 'commission', e.target.value)}
                                                            onKeyDown={handleSettingsInputKeyDown}
                                                            onFocus={handleSettingsInputFocus}
                                                        />
                                                        <span className="input-suffix">%</span>
                                                    </div>
                                                </td>
                                                <td>
                                                    <div className="input-group">
                                                        <input
                                                            type="number"
                                                            className="form-input small"
                                                            value={value.payout}
                                                            onChange={e => updateSetting(activeTab, key, 'payout', e.target.value)}
                                                            onKeyDown={handleSettingsInputKeyDown}
                                                            onFocus={handleSettingsInputFocus}
                                                        />
                                                        <span className="input-suffix">เท่า</span>
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                </tbody>
                            </table>
                        </div>

                        {/* Save Button - Inline mode only */}
                        {isInline && (
                            <div className="settings-footer" style={{ marginTop: '1.5rem', paddingTop: '1rem', borderTop: '1px solid var(--color-border)', display: 'flex', justifyContent: 'flex-end' }}>
                                <button
                                    className="btn btn-primary"
                                    onClick={handleSave}
                                    disabled={loading || saving}
                                    style={{ minWidth: '180px' }}
                                >
                                    {saving ? 'กำลังบันทึก...' : <><FiCheck /> บันทึกการตั้งค่า</>}
                                </button>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {!isInline && (
                <div className="modal-footer">
                    <button className="btn btn-secondary" onClick={onClose}>
                        ยกเลิก
                    </button>
                    <button
                        className="btn btn-primary"
                        onClick={handleSave}
                        disabled={loading || saving}
                    >
                        {saving ? 'กำลังบันทึก...' : <><FiCheck /> บันทึกการตั้งค่า</>}
                    </button>
                </div>
            )}
        </div>
    )

    if (isInline) return content

    return (
        <div className="modal-overlay" onClick={onClose}>
            {content}
        </div>
    )
}
