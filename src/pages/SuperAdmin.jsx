import { useState, useEffect, useRef } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { useTheme, DASHBOARDS } from '../contexts/ThemeContext'
import { supabase, fetchAllRows } from '../lib/supabase'
import {
    FiHome,
    FiUsers,
    FiCalendar,
    FiCreditCard,
    FiShare2,
    FiCpu,
    FiSettings,
    FiRefreshCw,
    FiGitBranch,
    FiList,
    FiActivity
} from 'react-icons/fi'
import { LOTTERY_TYPES } from '../constants/lotteryTypes'
import { isMalayLottery, buildMalayWinningNumbers } from '../utils/malay4dHelper'
import { confirmDialog } from '../utils/confirmDialog'
import { parseSupabaseLimits, evaluateSystemHealthAlerts, evaluatePlatformUsageAlerts } from '../utils/systemHealthHelper'
import OverviewTab from '../components/superadmin/OverviewTab'
import DealersTab from '../components/superadmin/DealersTab'
import MembersTab from '../components/superadmin/MembersTab'
import DealerRoundsAdminTab from '../components/admin/DealerRoundsAdminTab'
import EditMemberModal from '../components/admin/EditMemberModal'
import FinanceTab from '../components/superadmin/FinanceTab'
import SuperAdminReferralsTab from '../components/superadmin/SuperAdminReferralsTab'
import AICrawlerTab from '../components/superadmin/AICrawlerTab'
import SettingsTab from '../components/superadmin/SettingsTab'
import SystemHealthTab from '../components/superadmin/SystemHealthTab'
import SuperAdminModals from '../components/superadmin/SuperAdminModals'
import './SuperAdmin.css'

const DEFAULT_OPENROUTER_MODELS = [
    { id: 'google/gemini-2.5-flash-lite:online', name: 'Google: Gemini 2.5 Flash Lite (แนะนำ)' },
    { id: 'google/gemini-2.5-flash:online', name: 'Google: Gemini 2.5 Flash' },
    { id: 'google/gemini-2.5-pro:online', name: 'Google: Gemini 2.5 Pro' },
    { id: 'google/gemini-3.6-flash', name: 'Google: Gemini 3.6 Flash' },
    { id: 'google/gemini-flash-1.5', name: 'Google: Gemini Flash 1.5' },
    { id: 'anthropic/claude-3.5-sonnet', name: 'Anthropic: Claude 3.5 Sonnet' },
    { id: 'anthropic/claude-3.5-haiku', name: 'Anthropic: Claude 3.5 Haiku' },
    { id: 'openai/gpt-4o-mini', name: 'OpenAI: GPT-4o Mini' },
    { id: 'openai/gpt-4o', name: 'OpenAI: GPT-4o' },
    { id: 'deepseek/deepseek-chat', name: 'DeepSeek: DeepSeek V3' },
    { id: 'deepseek/deepseek-r1', name: 'DeepSeek: DeepSeek R1' },
    { id: 'meta-llama/llama-3.3-70b-instruct', name: 'Meta: Llama 3.3 70B' }
]

const THAI_BANKS = [
    { code: '002', name: 'ธนาคารกรุงเทพ (BBL)' },
    { code: '004', name: 'ธนาคารกสิกรไทย (KBANK)' },
    { code: '006', name: 'ธนาคารกรุงไทย (KTB)' },
    { code: '011', name: 'ธนาคารทหารไทยธนชาต (TTB)' },
    { code: '014', name: 'ธนาคารไทยพาณิชย์ (SCB)' },
    { code: '025', name: 'ธนาคารกรุงศรีอยุธยา (BAY)' },
    { code: '030', name: 'ธนาคารออมสิน (GSB)' },
    { code: '069', name: 'ธนาคารเกียรตินาคินภัทร (KKP)' },
    { code: '034', name: 'ธนาคารธ.ก.ส. (BAAC)' },
    { code: '024', name: 'ธนาคารยูโอบี (UOB)' }
]

const APP_SETTINGS_KEYS = [
    'openrouter_api_key',
    'openrouter_model',
    'supabase_db_limit_mb',
    'supabase_storage_limit_mb',
    'supabase_egress_limit_gb',
    'supabase_func_invocations_limit',
    'supabase_mau_limit'
]

export default function SuperAdmin() {
    const { user, isSuperAdmin, loading } = useAuth()
    const { toast } = useToast()
    const { setActiveDashboard } = useTheme()
    const [searchParams] = useSearchParams()

    // Navigation & Sub-navigation State
    const [activeTab, setActiveTab] = useState(() => searchParams.get('tab') || 'overview')
    const [dealersSubTab, setDealersSubTab] = useState(() => searchParams.get('sub') || 'dealers') // 'dealers' | 'users' | 'tree'
    const [financeSubTab, setFinanceSubTab] = useState('pending') // 'pending' | 'ledger' | 'invoices'

    // Member Management State (integrated from Admin.jsx)
    const [allUsers, setAllUsers] = useState([])
    const [memberships, setMemberships] = useState([])
    const [loadingUsers, setLoadingUsers] = useState(false)
    const [usersFetchedOnce, setUsersFetchedOnce] = useState(false)
    const [editingMember, setEditingMember] = useState(null)
    const [showEditMemberModal, setShowEditMemberModal] = useState(false)

    // OpenRouter Combobox State (lazy loaded when settings opens)
    const [openRouterModels, setOpenRouterModels] = useState(DEFAULT_OPENROUTER_MODELS)
    const [modelsFetchedOnce, setModelsFetchedOnce] = useState(false)
    const [isLoadingModels, setIsLoadingModels] = useState(false)
    const [modelDropdownOpen, setModelDropdownOpen] = useState(false)
    const [modelSearchTerm, setModelSearchTerm] = useState('')
    const [modelProviderFilter, setModelProviderFilter] = useState('')
    const modelComboboxRef = useRef(null)

    // Dashboard Stats
    const [stats, setStats] = useState({
        totalDealers: 0,
        activeDealers: 0,
        totalUsers: 0,
        activeSubscriptions: 0,
        pendingPayments: 0,
        pendingReferralWithdrawals: 0,
        thisMonthRevenue: 0,
        lastMonthRevenue: 0,
        expiringSubscriptions: 0
    })

    // Data States
    const [dealers, setDealers] = useState([])
    const [packages, setPackages] = useState([])
    const [invoices, setInvoices] = useState([])
    const [payments, setPayments] = useState([])
    const [settings, setSettings] = useState({})
    const [dealerCredits, setDealerCredits] = useState([])
    const [creditTransactions, setCreditTransactions] = useState([])
    const [creditDeductions, setCreditDeductions] = useState([])
    const [bankAccounts, setBankAccounts] = useState([])
    const [dealerBankAssignments, setDealerBankAssignments] = useState([])
    const [topupRequests, setTopupRequests] = useState([])
    const [billingRecords, setBillingRecords] = useState([])
    const [aiCrawlerResults, setAiCrawlerResults] = useState([])
    const [aiCrawlerJobs, setAiCrawlerJobs] = useState([])
    const [systemHealth, setSystemHealth] = useState(null)
    const [loadingSystemHealth, setLoadingSystemHealth] = useState(false)
    const [systemHealthError, setSystemHealthError] = useState(null)
    const [platformUsage, setPlatformUsage] = useState(null)
    const [loadingPlatformUsage, setLoadingPlatformUsage] = useState(false)
    const [platformUsageError, setPlatformUsageError] = useState(null)

    // AI Crawler / Manual Result UI States
    const [testingCrawler, setTestingCrawler] = useState(false)
    const [aiSearchModalOpen, setAiSearchModalOpen] = useState(false)
    const [aiSearchLotteryType, setAiSearchLotteryType] = useState('lao')
    const [aiSearchRoundDate, setAiSearchRoundDate] = useState(new Date().toISOString().slice(0, 10))
    const [manualResultOpen, setManualResultOpen] = useState(false)
    const [manualLotteryType, setManualLotteryType] = useState('thai')
    const [manualRoundDate, setManualRoundDate] = useState('')
    const [manualInputs, setManualInputs] = useState({})
    const [manualSaving, setManualSaving] = useState(false)
    const [editingResult, setEditingResult] = useState(null)

    // General UI & Filters
    const [isLoading, setIsLoading] = useState(true)
    const [isRefreshing, setIsRefreshing] = useState(false)
    const [searchTerm, setSearchTerm] = useState('')
    const [filterStatus, setFilterStatus] = useState('all')
    const [paymentStatusFilter, setPaymentStatusFilter] = useState('all')
    const [paymentDealerSearch, setPaymentDealerSearch] = useState('')

    // Modals
    const [showInviteModal, setShowInviteModal] = useState(false)
    const [previewSlipUrl, setPreviewSlipUrl] = useState(null)
    const [selectedInvoice, setSelectedInvoice] = useState(null)
    const [showPasswordModal, setShowPasswordModal] = useState(false)
    const [showPackageModal, setShowPackageModal] = useState(false)
    const [editingPackage, setEditingPackage] = useState(null)
    const [showDealerModal, setShowDealerModal] = useState(false)
    const [selectedDealer, setSelectedDealer] = useState(null)
    const [editingLotteryTypes, setEditingLotteryTypes] = useState([])
    const [savingLotteryTypes, setSavingLotteryTypes] = useState(false)
    const [showAssignPackageModal, setShowAssignPackageModal] = useState(false)
    const [assignPackageForm, setAssignPackageForm] = useState({
        package_id: '',
        billing_cycle: 'monthly',
        is_trial: false,
        trial_days: 30,
        has_expiry: false,
        expires_at: ''
    })
    const [showTopupModal, setShowTopupModal] = useState(false)
    const [topupForm, setTopupForm] = useState({ dealer_id: '', amount: '', description: '' })
    const [topupLoading, setTopupLoading] = useState(false)
    const [showDeductModal, setShowDeductModal] = useState(false)
    const [deductForm, setDeductForm] = useState({ dealer_id: '', dealer_name: '', amount: '', reason: '' })
    const [deductLoading, setDeductLoading] = useState(false)
    const [showBankAccountModal, setShowBankAccountModal] = useState(false)
    const [editingBankAccount, setEditingBankAccount] = useState(null)
    const [bankAccountForm, setBankAccountForm] = useState({
        bank_code: '',
        bank_name: '',
        account_number: '',
        account_name: '',
        is_active: true,
        is_default: false
    })
    const [showAssignBankModal, setShowAssignBankModal] = useState(false)
    const [assignBankForm, setAssignBankForm] = useState({ dealer_id: '', bank_account_id: '' })

    const [packageForm, setPackageForm] = useState({
        name: '',
        description: '',
        billing_model: 'package',
        monthly_price: '',
        yearly_price: '',
        percentage_rate: '',
        profit_percentage_rate: '',
        price_per_user_per_year: '',
        min_amount_before_charge: '',
        min_deduction: '0',
        max_deduction: '100000',
        max_users: '',
        extra_user_price: '',
        features: [],
        is_featured: false,
        is_active: true,
        is_default: false
    })

    // Bulk Selection States (Long-Press to Delete)
    const [topupSelectMode, setTopupSelectMode] = useState(false)
    const [topupSelectedIds, setTopupSelectedIds] = useState(new Set())
    const [txSelectMode, setTxSelectMode] = useState(false)
    const [txSelectedIds, setTxSelectedIds] = useState(new Set())
    const [paySelectMode, setPaySelectMode] = useState(false)
    const [paySelectedIds, setPaySelectedIds] = useState(new Set())
    const [bulkDeleting, setBulkDeleting] = useState(false)

    // Effects
    useEffect(() => {
        setActiveDashboard(DASHBOARDS.SUPERADMIN)
    }, [setActiveDashboard])

    useEffect(() => {
        const handleClickOutside = (event) => {
            if (modelComboboxRef.current && !modelComboboxRef.current.contains(event.target)) {
                setModelDropdownOpen(false)
            }
        }
        document.addEventListener('mousedown', handleClickOutside)
        return () => document.removeEventListener('mousedown', handleClickOutside)
    }, [])

    const hasFetchedInitialDataRef = useRef(false)

    useEffect(() => {
        if (user?.id && isSuperAdmin) {
            const isSilent = hasFetchedInitialDataRef.current
            hasFetchedInitialDataRef.current = true
            fetchAllData(isSilent)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user?.id, isSuperAdmin])

    useEffect(() => {
        if (activeTab === 'settings' && !modelsFetchedOnce) {
            setModelsFetchedOnce(true)
            fetchOpenRouterModels()
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeTab, modelsFetchedOnce])

    useEffect(() => {
        if (activeTab === 'dealers' && (dealersSubTab === 'users' || dealersSubTab === 'tree') && !usersFetchedOnce && user && isSuperAdmin) {
            setUsersFetchedOnce(true)
            fetchAllUsers()
        }
    }, [activeTab, dealersSubTab, usersFetchedOnce, user, isSuperAdmin])

    // === OPENROUTER MODELS ===
    const prioritizeModels = (models) => {
        const popularPrefixes = ['google/', 'anthropic/', 'openai/', 'deepseek/', 'meta-llama/']
        return [...models].sort((a, b) => {
            const aIndex = popularPrefixes.findIndex(p => a.id.toLowerCase().startsWith(p))
            const bIndex = popularPrefixes.findIndex(p => b.id.toLowerCase().startsWith(p))
            if (aIndex !== -1 && bIndex !== -1) {
                if (aIndex !== bIndex) return aIndex - bIndex
                return a.id.localeCompare(b.id)
            }
            if (aIndex !== -1) return -1
            if (bIndex !== -1) return 1
            return a.id.localeCompare(b.id)
        })
    }

    const fetchOpenRouterModels = async () => {
        setIsLoadingModels(true)
        try {
            const res = await fetch('https://openrouter.ai/api/v1/models')
            if (res.ok) {
                const json = await res.json()
                if (json && Array.isArray(json.data) && json.data.length > 0) {
                    const fetchedList = json.data.map(m => ({ id: m.id, name: m.name || m.id }))
                    setOpenRouterModels(prioritizeModels(fetchedList))
                }
            }
        } catch (err) {
            console.error('Error fetching OpenRouter models:', err)
        } finally {
            setIsLoadingModels(false)
        }
    }

    // === DATA FETCHING ===
    const fetchAllData = async (silent = false) => {
        if (silent) setIsRefreshing(true)
        else setIsLoading(true)

        try {
            await Promise.all([
                fetchStats(),
                fetchDealers(),
                fetchPackages(),
                fetchInvoices(),
                fetchPayments(),
                fetchSettings(),
                fetchDealerCredits(),
                fetchBankAccounts(),
                fetchTopupRequests(),
                fetchCreditDeductions(),
                fetchBillingRecords(),
                fetchAICrawlerData(),
                fetchSystemHealth(),
                fetchPlatformUsage(),
                ...(usersFetchedOnce ? [fetchAllUsers()] : [])
            ])
        } catch (error) {
            console.error('Error fetching data:', error)
        } finally {
            setIsLoading(false)
            setIsRefreshing(false)
        }
    }

    const fetchSystemHealth = async () => {
        setLoadingSystemHealth(true)
        try {
            const { data, error } = await supabase.rpc('superadmin_get_system_health')
            if (error) {
                setSystemHealthError(error.message || 'ไม่สามารถดึงสถานะระบบได้')
                return
            }
            setSystemHealth(data)
            setSystemHealthError(null)
        } catch (err) {
            setSystemHealthError(err?.message || 'ไม่สามารถดึงสถานะระบบได้')
        } finally {
            setLoadingSystemHealth(false)
        }
    }

    const fetchPlatformUsage = async () => {
        setLoadingPlatformUsage(true)
        try {
            const { data, error } = await supabase.functions.invoke('superadmin-platform-usage', {
                method: 'POST'
            })
            if (error) {
                setPlatformUsageError(error.message || 'ไม่สามารถเชื่อมต่อ Edge Function superadmin-platform-usage ได้')
                return
            }
            if (data?.error) {
                setPlatformUsageError(data.error)
                return
            }
            setPlatformUsage(data)
            setPlatformUsageError(null)
        } catch (err) {
            setPlatformUsageError(err?.message || 'ไม่สามารถดึงข้อมูลแพลตฟอร์มได้')
        } finally {
            setLoadingPlatformUsage(false)
        }
    }

    const handleRefreshAllHealth = async () => {
        await Promise.all([fetchSystemHealth(), fetchPlatformUsage()])
    }

    const handleSaveSupabaseQuotas = async ({
        dbLimitMb,
        storageLimitMb,
        egressLimitGb,
        funcInvocationsLimit,
        mauLimit
    }) => {
        try {
            const { error } = await supabase.from('app_settings').upsert(
                [
                    { key: 'supabase_db_limit_mb', value: String(dbLimitMb) },
                    { key: 'supabase_storage_limit_mb', value: String(storageLimitMb) },
                    { key: 'supabase_egress_limit_gb', value: String(egressLimitGb) },
                    { key: 'supabase_func_invocations_limit', value: String(funcInvocationsLimit) },
                    { key: 'supabase_mau_limit', value: String(mauLimit) }
                ],
                { onConflict: 'key' }
            )
            if (error) throw error
            await fetchSettings()
            toast.success('บันทึกโควตา Supabase เรียบร้อยแล้ว')
        } catch (error) {
            toast.error('บันทึกโควตาไม่สำเร็จ: ' + (error?.message || ''))
        }
    }

    const fetchStats = async () => {
        try {
            const startOfMonth = new Date()
            startOfMonth.setDate(1)
            startOfMonth.setHours(0, 0, 0, 0)

            const startOfLastMonth = new Date(startOfMonth)
            startOfLastMonth.setMonth(startOfLastMonth.getMonth() - 1)

            const sevenDaysLater = new Date()
            sevenDaysLater.setDate(sevenDaysLater.getDate() + 7)

            const [
                { data: dealerRows },
                { count: activeDealers },
                { count: totalUsers },
                { data: activeSubRows },
                { count: pendingPayments },
                { data: thisMonthPayments },
                { data: lastMonthPayments },
                { data: recentCreditTxs },
                { data: expiringSubRows },
                { count: pendingRefWithdrawals }
            ] = await Promise.all([
                supabase.from('profiles').select('id').eq('role', 'dealer'),
                supabase.from('profiles').select('*', { count: 'exact', head: true }).eq('role', 'dealer').eq('is_active', true),
                supabase.from('profiles').select('*', { count: 'exact', head: true }).eq('role', 'user'),
                supabase.from('dealer_subscriptions').select('dealer_id').in('status', ['active', 'trial']),
                supabase.from('payments').select('*', { count: 'exact', head: true }).eq('status', 'pending'),
                supabase.from('payments').select('amount').eq('status', 'confirmed').gte('created_at', startOfMonth.toISOString()),
                supabase.from('payments').select('amount').eq('status', 'confirmed').gte('created_at', startOfLastMonth.toISOString()).lt('created_at', startOfMonth.toISOString()),
                fetchAllRows((from, to) =>
                    supabase
                        .from('credit_transactions')
                        .select('transaction_type, amount, created_at')
                        .in('transaction_type', ['deduction', 'refund'])
                        .gte('created_at', startOfLastMonth.toISOString())
                        .order('created_at', { ascending: false })
                        .range(from, to)
                ),
                supabase.from('dealer_subscriptions').select('dealer_id').in('status', ['active', 'trial']).not('expires_at', 'is', null).lte('expires_at', sevenDaysLater.toISOString()),
                supabase.from('referral_withdrawals').select('*', { count: 'exact', head: true }).eq('status', 'pending')
            ])

            const dealerIdSet = new Set((dealerRows || []).map(d => d.id))
            const activeSubDealerIds = new Set(
                (activeSubRows || []).map(s => s.dealer_id).filter(id => id && dealerIdSet.has(id))
            )
            const expiringSubDealerIds = new Set(
                (expiringSubRows || []).map(s => s.dealer_id).filter(id => id && dealerIdSet.has(id))
            )

            const thisMonthPaymentRev = thisMonthPayments?.reduce((sum, p) => sum + Number(p.amount || 0), 0) || 0
            const lastMonthPaymentRev = lastMonthPayments?.reduce((sum, p) => sum + Number(p.amount || 0), 0) || 0

            const startOfMonthMs = startOfMonth.getTime()
            let thisMonthCreditRev = 0
            let lastMonthCreditRev = 0
            ;(recentCreditTxs || []).forEach(tx => {
                const absAmt = Math.abs(Number(tx.amount || 0))
                const signed = tx.transaction_type === 'deduction' ? absAmt : -absAmt
                const txMs = new Date(tx.created_at).getTime()
                if (txMs >= startOfMonthMs) {
                    thisMonthCreditRev += signed
                } else {
                    lastMonthCreditRev += signed
                }
            })

            const thisMonthRevenue = Math.round((thisMonthPaymentRev + thisMonthCreditRev) * 100) / 100
            const lastMonthRevenue = Math.round((lastMonthPaymentRev + lastMonthCreditRev) * 100) / 100

            setStats({
                totalDealers: dealerIdSet.size,
                activeDealers: activeDealers || 0,
                totalUsers: totalUsers || 0,
                activeSubscriptions: activeSubDealerIds.size,
                pendingPayments: pendingPayments || 0,
                pendingReferralWithdrawals: pendingRefWithdrawals || 0,
                thisMonthRevenue,
                lastMonthRevenue,
                expiringSubscriptions: expiringSubDealerIds.size
            })
        } catch (error) {
            console.error('Error fetching stats:', error)
        }
    }

    const fetchDealers = async () => {
        try {
            const [{ data: dealersData, error: dealersError }, { data: subData }] = await Promise.all([
                supabase.from('profiles').select('*').eq('role', 'dealer').order('created_at', { ascending: false }),
                supabase.from('dealer_subscriptions').select('*, subscription_packages (*)').order('created_at', { ascending: false })
            ])

            if (dealersError) throw dealersError
            const subscriptionsData = subData || []
            const dealersWithSubs = (dealersData || []).map(dealer => ({
                ...dealer,
                dealer_subscriptions: subscriptionsData.filter(sub => sub.dealer_id === dealer.id)
            }))
            setDealers(dealersWithSubs)
        } catch (error) {
            console.error('Error fetching dealers:', error)
            setDealers([])
        }
    }

    const fetchPackages = async () => {
        try {
            const { data, error } = await supabase
                .from('subscription_packages')
                .select('*')
                .order('sort_order', { ascending: true })
            if (error) throw error
            setPackages(data || [])
        } catch (error) {
            console.error('Error fetching packages:', error)
        }
    }

    const fetchInvoices = async () => {
        try {
            const { data, error } = await fetchAllRows((from, to) =>
                supabase
                    .from('invoices')
                    .select('*, profiles:dealer_id (full_name, email)')
                    .order('created_at', { ascending: false })
                    .range(from, to)
            )
            if (!error && data) setInvoices(data)
        } catch (error) {
            console.error('Error fetching invoices:', error)
        }
    }

    const fetchPayments = async () => {
        try {
            const { data, error } = await fetchAllRows((from, to) =>
                supabase
                    .from('payments')
                    .select('*, profiles:dealer_id (full_name, email), invoices (invoice_number)')
                    .order('created_at', { ascending: false })
                    .range(from, to)
            )
            if (!error && data) setPayments(data)
        } catch (error) {
            console.error('Error fetching payments:', error)
        }
    }

    const fetchSettings = async () => {
        try {
            const [{ data: systemData, error: systemError }, { data: appData, error: appError }] = await Promise.all([
                supabase.from('system_settings').select('*'),
                supabase.from('app_settings').select('*').in('key', APP_SETTINGS_KEYS)
            ])
            if (systemError) throw systemError
            if (appError) throw appError

            const settingsObj = {}
            systemData?.forEach(s => {
                try {
                    settingsObj[s.key] = typeof s.value === 'string' ? JSON.parse(s.value) : s.value
                } catch {
                    settingsObj[s.key] = s.value
                }
            })

            appData?.forEach(s => {
                if (s.key === 'openrouter_api_key' && s.value) {
                    settingsObj.has_openrouter_api_key = true
                    settingsObj.openrouter_api_key = '••••••••••••••••'
                } else {
                    settingsObj[s.key] = s.value
                }
            })

            setSettings(settingsObj)
        } catch (error) {
            console.error('Error fetching settings:', error)
        }
    }

    const enrichTransactionsWithRounds = async (txList) => {
        if (!Array.isArray(txList) || txList.length === 0) return []
        const roundIds = [...new Set(txList.filter(d => d.reference_type === 'round' && d.reference_id).map(d => d.reference_id))]
        const roundsMap = {}
        if (roundIds.length > 0) {
            for (let i = 0; i < roundIds.length; i += 200) {
                const chunk = roundIds.slice(i, i + 200)
                const { data: roundsData } = await supabase
                    .from('lottery_rounds')
                    .select('id, lottery_type, lottery_name, round_date, close_time')
                    .in('id', chunk)
                if (roundsData) {
                    roundsData.forEach(r => {
                        roundsMap[r.id] = r
                    })
                }
            }
            // Fallback to round_history and user_round_history for permanently deleted rounds
            const missingIds = roundIds.filter(id => !roundsMap[id])
            for (let i = 0; i < missingIds.length; i += 200) {
                const chunk = missingIds.slice(i, i + 200)
                const { data: historyData } = await supabase
                    .from('round_history')
                    .select('round_id, lottery_type, lottery_name, round_date, close_time')
                    .in('round_id', chunk)
                if (historyData) {
                    historyData.forEach(h => {
                        if (h.round_id && !roundsMap[h.round_id]) {
                            roundsMap[h.round_id] = {
                                id: h.round_id,
                                lottery_type: h.lottery_type,
                                lottery_name: h.lottery_name,
                                round_date: h.round_date,
                                close_time: h.close_time
                            }
                        }
                    })
                }
            }
            const stillMissingIds = roundIds.filter(id => !roundsMap[id])
            for (let i = 0; i < stillMissingIds.length; i += 200) {
                const chunk = stillMissingIds.slice(i, i + 200)
                const { data: userHistoryData } = await supabase
                    .from('user_round_history')
                    .select('round_id, lottery_type, round_date')
                    .in('round_id', chunk)
                if (userHistoryData) {
                    userHistoryData.forEach(uh => {
                        if (uh.round_id && !roundsMap[uh.round_id]) {
                            roundsMap[uh.round_id] = {
                                id: uh.round_id,
                                lottery_type: uh.lottery_type,
                                round_date: uh.round_date
                            }
                        }
                    })
                }
            }
        }
        return txList.map(tx => ({
            ...tx,
            round: tx.reference_type === 'round' ? (roundsMap[tx.reference_id] || null) : null
        }))
    }

    const fetchDealerCredits = async () => {
        try {
            const [creditsRes, transRes] = await Promise.all([
                supabase
                    .from('dealer_credits')
                    .select('*, dealer:dealer_id (id, full_name, email, phone), package:package_id (id, name, fee_percentage)')
                    .order('updated_at', { ascending: false }),
                fetchAllRows((from, to) =>
                    supabase
                        .from('credit_transactions')
                        .select('*, dealer:dealer_id (id, full_name, email), performer:performed_by (id, full_name, email)')
                        .order('created_at', { ascending: false })
                        .range(from, to)
                )
            ])
            if (!creditsRes.error && creditsRes.data) setDealerCredits(creditsRes.data)
            if (!transRes.error && transRes.data) {
                const enriched = await enrichTransactionsWithRounds(transRes.data)
                setCreditTransactions(enriched)
            }
        } catch (error) {
            console.log('Credit tables not available yet:', error)
        }
    }

    const fetchCreditDeductions = async () => {
        try {
            const { data, error } = await fetchAllRows((from, to) =>
                supabase
                    .from('credit_transactions')
                    .select('*, dealer:dealer_id (id, full_name, email)')
                    .eq('transaction_type', 'deduction')
                    .order('created_at', { ascending: false })
                    .range(from, to)
            )

            if (!error && data) {
                const enriched = await enrichTransactionsWithRounds(data)
                setCreditDeductions(enriched)
            }
        } catch (err) {
            console.log('Credit deductions not available:', err)
        }
    }

    const fetchBillingRecords = async () => {
        try {
            const { data, error } = await fetchAllRows((from, to) =>
                supabase
                    .from('dealer_billing_records')
                    .select('*, dealer:dealer_id (id, full_name, email), round:round_id (id, lottery_type, round_date)')
                    .order('created_at', { ascending: false })
                    .range(from, to)
            )
            if (!error && data) setBillingRecords(data)
        } catch (err) {
            console.log('Billing records not available:', err)
        }
    }

    const fetchBankAccounts = async () => {
        try {
            const [accRes, assignRes] = await Promise.all([
                supabase.from('admin_bank_accounts').select('*').order('created_at', { ascending: false }),
                supabase
                    .from('dealer_bank_assignments')
                    .select('*, dealer:dealer_id (id, full_name, email), bank_account:bank_account_id (id, bank_name, account_number, account_name)')
                    .order('assigned_at', { ascending: false })
            ])
            if (!accRes.error && accRes.data) setBankAccounts(accRes.data)
            if (!assignRes.error && assignRes.data) setDealerBankAssignments(assignRes.data)
        } catch (error) {
            console.log('Bank accounts tables not available yet:', error)
        }
    }

    const fetchTopupRequests = async () => {
        try {
            const { data, error } = await fetchAllRows((from, to) =>
                supabase
                    .from('credit_topup_requests')
                    .select('*, dealer:dealer_id (id, full_name, email), bank_account:bank_account_id (id, bank_name, account_number, account_name), verifier:verified_by (id, full_name)')
                    .order('created_at', { ascending: false })
                    .range(from, to)
            )
            if (!error && data) setTopupRequests(data)
        } catch (error) {
            console.log('Topup requests table not available yet:', error)
        }
    }

    const fetchAICrawlerData = async () => {
        try {
            const [resultsRes, jobsRes] = await Promise.all([
                supabase.from('central_lottery_results').select('*').order('round_date', { ascending: false }).limit(100),
                supabase.from('central_ai_search_jobs').select('*').order('updated_at', { ascending: false }).limit(100)
            ])
            if (!resultsRes.error && resultsRes.data) setAiCrawlerResults(resultsRes.data)
            if (!jobsRes.error && jobsRes.data) setAiCrawlerJobs(jobsRes.data)
        } catch (err) {
            console.log('AI crawler data not available:', err)
        }
    }

    // === AI CRAWLER & MANUAL RESULTS HANDLERS ===
    const openManualResultForm = () => {
        setEditingResult(null)
        setManualResultOpen(true)
        setManualLotteryType('thai')
        setManualRoundDate(new Date().toISOString().slice(0, 10))
        setManualInputs({})
    }

    const closeManualResultForm = () => {
        setManualResultOpen(false)
        setEditingResult(null)
        setManualInputs({})
        setManualRoundDate('')
    }

    const handleManualInputChange = (field, value) => {
        setManualInputs(prev => ({ ...prev, [field]: value }))
    }

    const submitManualResult = async () => {
        if (!manualRoundDate) {
            toast.error('กรุณาเลือกงวดวันที่')
            return
        }
        setManualSaving(true)
        try {
            let primary_number = null
            let secondary_number = null
            let three_digit_sets = null
            let derivedAll = {}

            if (manualLotteryType === 'thai') {
                const sixDigit = (manualInputs.official_6_digit || '').trim()
                const twoBottom = (manualInputs.bottom_2_digit || '').trim()
                const front3 = [manualInputs.three_digit_front_1, manualInputs.three_digit_front_2].filter(v => v && v.trim()).map(v => v.trim())
                const back3 = [manualInputs.three_digit_back_1, manualInputs.three_digit_back_2].filter(v => v && v.trim()).map(v => v.trim())

                if (!/^\d{6}$/.test(sixDigit)) { toast.error('เลข 6 ตัวบน ต้องเป็นตัวเลข 6 หลัก'); setManualSaving(false); return }
                if (twoBottom && !/^\d{2}$/.test(twoBottom)) { toast.error('เลข 2 ตัวล่าง ต้องเป็นตัวเลข 2 หลัก'); setManualSaving(false); return }

                primary_number = sixDigit
                secondary_number = twoBottom || null
                three_digit_sets = [...front3, ...back3]
                derivedAll = {
                    '6_top': sixDigit,
                    '3_top': sixDigit.slice(-3),
                    '2_top': sixDigit.slice(-2),
                    '2_bottom': secondary_number,
                    '3_bottom': three_digit_sets
                }
            } else if (manualLotteryType === 'lao' || manualLotteryType === 'hanoi') {
                const fourDigit = (manualInputs.primary_4_digit || '').trim()
                if (!/^\d{4}$/.test(fourDigit)) { toast.error('เลข 4 ตัว ต้องเป็นตัวเลข 4 หลัก'); setManualSaving(false); return }

                primary_number = fourDigit
                secondary_number = fourDigit.slice(0, 2)
                derivedAll = {
                    '4_set': fourDigit,
                    '3_top': fourDigit.slice(-3),
                    '2_top': fourDigit.slice(-2),
                    '2_bottom': secondary_number
                }
            } else if (manualLotteryType === 'stock') {
                const index2 = (manualInputs.index_2_digit || '').trim()
                const change2 = (manualInputs.change_2_digit || '').trim()
                if (!/^\d{2}$/.test(index2)) { toast.error('เลข 2 ตัวบน (index) ต้องเป็นตัวเลข 2 หลัก'); setManualSaving(false); return }
                if (change2 && !/^\d{2}$/.test(change2)) { toast.error('เลข 2 ตัวล่าง (change) ต้องเป็นตัวเลข 2 หลัก'); setManualSaving(false); return }

                primary_number = index2
                secondary_number = change2 || null
                derivedAll = { '2_top': index2, '2_bottom': change2 || null }
            } else if (isMalayLottery(manualLotteryType)) {
                const p1 = (manualInputs.prize_1 || '').trim()
                const p2 = (manualInputs.prize_2 || '').trim()
                const p3 = (manualInputs.prize_3 || '').trim()
                if (!/^\d{4}$/.test(p1) || !/^\d{4}$/.test(p2) || !/^\d{4}$/.test(p3)) {
                    toast.error('กรุณากรอกรางวัลที่ 1 (A), รางวัลที่ 2 (B) และรางวัลที่ 3 (C) ให้ครบ 4 หลัก')
                    setManualSaving(false)
                    return
                }
                derivedAll = buildMalayWinningNumbers({
                    prize_1: p1,
                    prize_2: p2,
                    prize_3: p3,
                    special: Array.isArray(manualInputs.special) ? manualInputs.special : [],
                    consolation: Array.isArray(manualInputs.consolation) ? manualInputs.consolation : []
                })
                primary_number = derivedAll.prize_1
                secondary_number = derivedAll.prize_2
                three_digit_sets = null
            }

            const insertObj = {
                lottery_type: manualLotteryType,
                round_date: manualRoundDate,
                primary_number,
                secondary_number,
                three_digit_sets,
                win_number_3_top: derivedAll['3_top'] || null,
                win_number_2_bottom: derivedAll['2_bottom'] || null,
                win_number_3_tod: derivedAll['3_top'] || null,
                win_number_all: derivedAll,
                is_verified: true
            }

            const { error } = editingResult
                ? await supabase.from('central_lottery_results').update(insertObj).eq('id', editingResult.id)
                : await supabase.from('central_lottery_results').insert(insertObj)

            if (error) throw error
            toast.success(editingResult ? 'แก้ไขผลรางวัลเรียบร้อยแล้ว' : 'บันทึกผลรางวัลเรียบร้อยแล้ว')
            closeManualResultForm()
            await fetchAICrawlerData()
        } catch (error) {
            console.error('Error saving manual result:', error)
            toast.error(`เกิดข้อผิดพลาด: ${error.message}`)
        } finally {
            setManualSaving(false)
        }
    }

    const handleDeleteJob = async (job) => {
        if (!(await confirmDialog({ title: 'ยืนยันการลบ', message: `ต้องการลบสถานะการค้นหาของ ${job.lottery_type} งวดวันที่ ${job.round_date}?`, confirmText: 'ลบเลย' }))) return
        try {
            const { error } = await supabase.from('central_ai_search_jobs').delete().eq('id', job.id)
            if (error) throw error
            toast.success('ลบสถานะการค้นหาเรียบร้อยแล้ว')
            await fetchAICrawlerData()
        } catch (err) {
            toast.error(`ไม่สามารถลบรายการได้: ${err.message}`)
        }
    }

    const handleDeleteResult = async (result) => {
        if (!(await confirmDialog({ title: 'ยืนยันการลบ', message: `ต้องการลบผลรางวัลของ ${result.lottery_type} งวดวันที่ ${result.round_date}?`, confirmText: 'ลบเลย' }))) return
        try {
            const { error } = await supabase.from('central_lottery_results').delete().eq('id', result.id)
            if (error) throw error
            toast.success('ลบผลรางวัลเรียบร้อยแล้ว')
            await fetchAICrawlerData()
        } catch (err) {
            toast.error(`ไม่สามารถลบรายการได้: ${err.message}`)
        }
    }

    const handleEditResult = (result) => {
        setEditingResult(result)
        setManualLotteryType(result.lottery_type)
        setManualRoundDate(result.round_date)
        const inputs = {}
        if (result.lottery_type === 'thai') {
            inputs.official_6_digit = result.primary_number || ''
            inputs.bottom_2_digit = result.secondary_number || ''
            const threeDigits = result.three_digit_sets || []
            inputs.three_digit_front_1 = threeDigits[0] || ''
            inputs.three_digit_front_2 = threeDigits[1] || ''
            inputs.three_digit_back_1 = threeDigits[2] || ''
            inputs.three_digit_back_2 = threeDigits[3] || ''
        } else if (result.lottery_type === 'lao' || result.lottery_type === 'hanoi') {
            inputs.primary_4_digit = result.primary_number || ''
        } else if (result.lottery_type === 'stock') {
            inputs.index_2_digit = result.primary_number || ''
            inputs.change_2_digit = result.secondary_number || ''
        } else if (isMalayLottery(result.lottery_type)) {
            const all = result.win_number_all || {}
            inputs.prize_1 = all.prize_1 || result.primary_number || ''
            inputs.prize_2 = all.prize_2 || result.secondary_number || ''
            inputs.prize_3 = all.prize_3 || ''
            inputs.special = Array.from({ length: 10 }, (_, i) => (all.special || [])[i] || '')
            inputs.consolation = Array.from({ length: 10 }, (_, i) => (all.consolation || [])[i] || '')
        }
        setManualInputs(inputs)
        setManualResultOpen(true)
    }

    const handleTestCrawler = async () => {
        setTestingCrawler(true)
        setAiSearchModalOpen(false)
        try {
            const { data: settingsRows, error: settingsErr } = await supabase
                .from('app_settings')
                .select('key, value')
                .in('key', ['line_bot_function_url', 'line_bot_cron_secret'])

            if (settingsErr) throw settingsErr
            const functionUrl = settingsRows?.find(r => r.key === 'line_bot_function_url')?.value
            const cronSecret = settingsRows?.find(r => r.key === 'line_bot_cron_secret')?.value
            if (!functionUrl || !cronSecret) {
                throw new Error('ไม่พบ line_bot_function_url หรือ line_bot_cron_secret ใน app_settings')
            }

            const res = await fetch(functionUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'central_crawl_results',
                    secret: cronSecret,
                    lottery_type: aiSearchLotteryType,
                    round_date: aiSearchRoundDate
                })
            })
            const json = await res.json()
            if (res.ok) {
                const result = json.crawlResults?.[0]
                if (result?.status === 'success') toast.success(`ค้นหาสำเร็จ! จากแหล่ง: ${result.source}`)
                else if (result?.status === 'failed') toast.error(`ค้นหาเสร็จสิ้น: ${result.reason || 'ไม่พบผลรางวัลในรอบนี้'}`)
                else if (result?.status === 'deferred') toast.warning(`เลื่อนการค้นหา: ${result.reason}`)
                else toast.success('ค้นหาเสร็จสิ้น! รีเฟรชข้อมูลเรียบร้อย')
            } else {
                toast.error(`เกิดข้อผิดพลาด: ${json.error || res.statusText}`)
            }
            await fetchAICrawlerData()
        } catch (error) {
            console.error('Error initiating AI search:', error)
            toast.error('ค้นหาไม่สำเร็จ: ' + error.message)
        } finally {
            setTestingCrawler(false)
        }
    }

    // === BANK ACCOUNTS HANDLERS ===
    const handleOpenBankAccountModal = (account = null) => {
        if (account) {
            setEditingBankAccount(account)
            setBankAccountForm({
                bank_code: account.bank_code || '',
                bank_name: account.bank_name,
                account_number: account.account_number,
                account_name: account.account_name,
                is_active: account.is_active,
                is_default: account.is_default || false
            })
        } else {
            setEditingBankAccount(null)
            setBankAccountForm({
                bank_code: '',
                bank_name: '',
                account_number: '',
                account_name: '',
                is_active: true,
                is_default: false
            })
        }
        setShowBankAccountModal(true)
    }

    const handleSaveBankAccount = async () => {
        if (!bankAccountForm.bank_name || !bankAccountForm.account_number || !bankAccountForm.account_name) {
            toast.error('กรุณากรอกข้อมูลให้ครบ')
            return
        }
        try {
            if (bankAccountForm.is_default) {
                await supabase.from('admin_bank_accounts').update({ is_default: false }).neq('id', editingBankAccount?.id || '')
            }
            if (editingBankAccount) {
                const { error } = await supabase
                    .from('admin_bank_accounts')
                    .update({ ...bankAccountForm, updated_at: new Date().toISOString() })
                    .eq('id', editingBankAccount.id)
                if (error) throw error
                toast.success('แก้ไขบัญชีธนาคารสำเร็จ')
            } else {
                const { error } = await supabase
                    .from('admin_bank_accounts')
                    .insert({ ...bankAccountForm, created_by: user.id })
                if (error) throw error
                toast.success('เพิ่มบัญชีธนาคารสำเร็จ')
            }
            setShowBankAccountModal(false)
            setEditingBankAccount(null)
            fetchBankAccounts()
        } catch (error) {
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        }
    }

    const setBankAccountAsDefault = async (account) => {
        try {
            await supabase.from('admin_bank_accounts').update({ is_default: false }).neq('id', account.id)
            const { error } = await supabase.from('admin_bank_accounts').update({ is_default: true }).eq('id', account.id)
            if (error) throw error
            toast.success(`ตั้ง "${account.bank_name}" เป็นบัญชีเริ่มต้นสำเร็จ`)
            fetchBankAccounts()
        } catch {
            toast.error('เกิดข้อผิดพลาด')
        }
    }

    const handleDeleteBankAccount = async (id) => {
        if (!(await confirmDialog({ title: 'ยืนยันการลบ', message: 'ต้องการลบบัญชีธนาคารนี้?', confirmText: 'ลบเลย' }))) return
        try {
            const { error } = await supabase.from('admin_bank_accounts').delete().eq('id', id)
            if (error) throw error
            toast.success('ลบบัญชีธนาคารสำเร็จ')
            fetchBankAccounts()
        } catch (error) {
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        }
    }

    const handleAssignBankToDealer = async () => {
        if (!assignBankForm.dealer_id || !assignBankForm.bank_account_id) {
            toast.error('กรุณาเลือกข้อมูลให้ครบ')
            return
        }
        try {
            const { error } = await supabase.from('dealer_bank_assignments').insert({
                dealer_id: assignBankForm.dealer_id,
                bank_account_id: assignBankForm.bank_account_id,
                assigned_by: user.id,
                is_active: true
            })
            if (error) throw error
            toast.success('ผูกบัญชีธนาคารกับ Dealer สำเร็จ')
            setShowAssignBankModal(false)
            setAssignBankForm({ dealer_id: '', bank_account_id: '' })
            fetchBankAccounts()
        } catch (error) {
            toast.error(error.code === '23505' ? 'Dealer นี้ผูกกับบัญชีนี้อยู่แล้ว' : 'เกิดข้อผิดพลาด: ' + error.message)
        }
    }

    const handleRemoveBankAssignment = async (id) => {
        if (!(await confirmDialog({ title: 'ยืนยันการยกเลิก', message: 'ต้องการยกเลิกการผูกบัญชีนี้?', confirmText: 'ยกเลิก' }))) return
        try {
            const { error } = await supabase.from('dealer_bank_assignments').delete().eq('id', id)
            if (error) throw error
            toast.success('ยกเลิกการผูกบัญชีสำเร็จ')
            fetchBankAccounts()
        } catch (error) {
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        }
    }

    // === CREDIT HANDLERS ===
    const handleApproveTopup = async (requestId) => {
        if (!(await confirmDialog({ title: 'ยืนยันการอนุมัติ', message: 'ต้องการอนุมัติคำขอเติมเครดิตนี้?', confirmText: 'อนุมัติ', variant: 'primary' }))) return
        try {
            const { data: request, error: fetchError } = await supabase
                .from('credit_topup_requests')
                .select('*')
                .eq('id', requestId)
                .eq('status', 'pending')
                .single()

            if (fetchError || !request) {
                toast.error('ไม่พบคำขอหรือคำขอถูกดำเนินการแล้ว')
                fetchTopupRequests()
                return
            }

            const { error: updateError } = await supabase
                .from('credit_topup_requests')
                .update({ status: 'approved', verified_at: new Date().toISOString(), verified_by: user.id })
                .eq('id', requestId)
            if (updateError) throw updateError

            const { data: creditData } = await supabase
                .from('dealer_credits')
                .select('*')
                .eq('dealer_id', request.dealer_id)
                .maybeSingle()

            const topupAmount = parseFloat(request.amount)
            let debtRecovered = 0
            if (creditData) {
                const currentBalance = creditData.balance || 0
                const outstandingDebt = creditData.outstanding_debt || 0
                let newBalance = currentBalance + topupAmount
                let newDebt = outstandingDebt
                if (outstandingDebt > 0 && newBalance > 0) {
                    debtRecovered = Math.min(outstandingDebt, newBalance)
                    newBalance -= debtRecovered
                    newDebt = outstandingDebt - debtRecovered
                }
                const shouldUnblock = newDebt <= 0 && newBalance >= 0
                await supabase
                    .from('dealer_credits')
                    .update({
                        balance: newBalance,
                        outstanding_debt: newDebt,
                        is_blocked: shouldUnblock ? false : Boolean(creditData.is_blocked),
                        ...(shouldUnblock ? { blocked_reason: null, blocked_at: null } : {}),
                        updated_at: new Date().toISOString()
                    })
                    .eq('dealer_id', request.dealer_id)
            } else {
                await supabase.from('dealer_credits').insert({ dealer_id: request.dealer_id, balance: topupAmount, outstanding_debt: 0 })
            }

            const finalBal = creditData ? (creditData.balance || 0) + topupAmount - debtRecovered : topupAmount
            await supabase.from('credit_transactions').insert({
                dealer_id: request.dealer_id,
                transaction_type: 'topup',
                amount: topupAmount,
                balance_after: finalBal,
                description: `เติมเครดิตจากสลิป (SuperAdmin อนุมัติ)${debtRecovered > 0 ? ` - หักยอดค้าง ฿${debtRecovered.toLocaleString('th-TH', { minimumFractionDigits: 2 })}` : ''}`,
                performed_by: user.id
            })

            if (debtRecovered > 0) {
                await supabase.from('credit_transactions').insert({
                    dealer_id: request.dealer_id,
                    transaction_type: 'debt_recovery',
                    amount: -debtRecovered,
                    balance_after: finalBal,
                    description: `หักยอดค้างชำระ ฿${debtRecovered.toLocaleString('th-TH', { minimumFractionDigits: 2 })} จากการเติมเครดิต`,
                    performed_by: user.id
                })
            }

            const debtMsg = debtRecovered > 0 ? ` (หักยอดค้าง ฿${debtRecovered.toLocaleString('th-TH', { minimumFractionDigits: 2 })})` : ''
            toast.success(`อนุมัติคำขอเติมเครดิตสำเร็จ${debtMsg}`)
            fetchTopupRequests()
            fetchDealerCredits()
        } catch (error) {
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        }
    }

    const handleRejectTopup = async (requestId) => {
        if (!(await confirmDialog({ title: 'ยืนยันการปฏิเสธ', message: 'ต้องการปฏิเสธคำขอเติมเครดิตนี้?', confirmText: 'ปฏิเสธ' }))) return
        const reason = prompt('ระบุเหตุผลที่ปฏิเสธ (ไม่บังคับ):') || 'ไม่ผ่านการตรวจสอบ'
        try {
            const { data, error } = await supabase
                .from('credit_topup_requests')
                .update({
                    status: 'rejected',
                    rejection_reason: reason,
                    verified_at: new Date().toISOString(),
                    verified_by: user.id
                })
                .eq('id', requestId)
                .eq('status', 'pending')
                .select()
            if (error) throw error
            if (!data || data.length === 0) {
                toast.error('ไม่พบคำขอหรือคำขอถูกดำเนินการแล้ว')
            } else {
                toast.success('ปฏิเสธคำขอเติมเครดิตแล้ว')
            }
            fetchTopupRequests()
        } catch (error) {
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        }
    }

    const handleDeductCredit = async () => {
        if (!deductForm.dealer_id || !deductForm.amount || !deductForm.reason) {
            toast.error('กรุณากรอกจำนวนเงินและเหตุผลให้ครบ')
            return
        }
        const amount = parseFloat(deductForm.amount)
        if (amount <= 0) {
            toast.error('จำนวนเงินต้องมากกว่า 0')
            return
        }
        setDeductLoading(true)
        try {
            const { data: creditData, error: fetchError } = await supabase
                .from('dealer_credits')
                .select('*')
                .eq('dealer_id', deductForm.dealer_id)
                .single()

            if (fetchError || !creditData) {
                toast.error('ไม่พบข้อมูลเครดิตของเจ้ามือ')
                return
            }

            const newBalance = (creditData.balance || 0) - amount
            const { error: updateError } = await supabase
                .from('dealer_credits')
                .update({ balance: newBalance, is_blocked: newBalance <= 0, updated_at: new Date().toISOString() })
                .eq('dealer_id', deductForm.dealer_id)
            if (updateError) throw updateError

            await supabase.from('credit_transactions').insert({
                dealer_id: deductForm.dealer_id,
                transaction_type: 'deduction',
                amount: -amount,
                balance_after: newBalance,
                description: deductForm.reason,
                performed_by: user.id
            })

            toast.success(`หักเครดิต ฿${amount.toLocaleString('th-TH', { minimumFractionDigits: 2 })} สำเร็จ`)
            setShowDeductModal(false)
            setDeductForm({ dealer_id: '', dealer_name: '', amount: '', reason: '' })
            fetchDealerCredits()
            fetchCreditDeductions()
        } catch (error) {
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        } finally {
            setDeductLoading(false)
        }
    }

    const handleTopupCredit = async () => {
        if (!topupForm.dealer_id || !topupForm.amount) {
            toast.error('กรุณากรอกข้อมูลให้ครบ')
            return
        }
        setTopupLoading(true)
        try {
            const amount = parseFloat(topupForm.amount)
            let success = false
            try {
                const { error } = await supabase.rpc('add_dealer_credit', {
                    p_dealer_id: topupForm.dealer_id,
                    p_amount: amount,
                    p_transaction_type: 'topup',
                    p_reference_type: 'admin_topup',
                    p_performed_by: user.id,
                    p_description: topupForm.description || 'เติมเครดิตโดย Admin'
                })
                if (!error) success = true
            } catch {
                // Fallback below
            }

            if (!success) {
                const { data: creditData } = await supabase
                    .from('dealer_credits')
                    .select('*')
                    .eq('dealer_id', topupForm.dealer_id)
                    .maybeSingle()

                let newBalance = amount
                let adminDebtRecovered = 0
                if (creditData) {
                    const currentBalance = creditData.balance || 0
                    const outstandingDebt = creditData.outstanding_debt || 0
                    newBalance = currentBalance + amount
                    let newDebt = outstandingDebt
                    if (outstandingDebt > 0 && newBalance > 0) {
                        adminDebtRecovered = Math.min(outstandingDebt, newBalance)
                        newBalance -= adminDebtRecovered
                        newDebt = outstandingDebt - adminDebtRecovered
                    }
                    const shouldUnblock = newDebt <= 0 && newBalance >= 0
                    const { error: updateError } = await supabase
                        .from('dealer_credits')
                        .update({
                            balance: newBalance,
                            outstanding_debt: newDebt,
                            is_blocked: shouldUnblock ? false : Boolean(creditData.is_blocked),
                            ...(shouldUnblock ? { blocked_reason: null, blocked_at: null } : {}),
                            updated_at: new Date().toISOString()
                        })
                        .eq('dealer_id', topupForm.dealer_id)
                    if (updateError) throw updateError
                } else {
                    const { error: insertError } = await supabase
                        .from('dealer_credits')
                        .insert({ dealer_id: topupForm.dealer_id, balance: amount, outstanding_debt: 0, warning_threshold: 1000 })
                    if (insertError) throw insertError
                }

                await supabase.from('credit_transactions').insert({
                    dealer_id: topupForm.dealer_id,
                    transaction_type: 'topup',
                    amount,
                    balance_after: newBalance,
                    reference_type: 'admin_topup',
                    performed_by: user.id,
                    description: adminDebtRecovered > 0
                        ? `เติมเครดิตโดย Admin - หักยอดค้าง ฿${adminDebtRecovered.toLocaleString('th-TH', { minimumFractionDigits: 2 })}`
                        : (topupForm.description || 'เติมเครดิตโดย Admin')
                })
            }

            toast.success(`เติมเครดิต ฿${amount.toLocaleString()} สำเร็จ`)
            setShowTopupModal(false)
            setTopupForm({ dealer_id: '', amount: '', description: '' })
            fetchDealerCredits()
        } catch (error) {
            toast.error('เกิดข้อผิดพลาดในการเติมเครดิต: ' + (error.message || 'Unknown error'))
        } finally {
            setTopupLoading(false)
        }
    }

    // === BULK LONG-PRESS HELPERS ===
    const longPressRef = useRef({ timer: null, moved: false, startX: 0, startY: 0 })
    const makeLongPress = (setMode, setIds) => ({
        start: (idOrIds, e) => {
            longPressRef.current.moved = false
            if (e.touches) {
                longPressRef.current.startX = e.touches[0].clientX
                longPressRef.current.startY = e.touches[0].clientY
            }
            longPressRef.current.timer = setTimeout(() => {
                if (!longPressRef.current.moved) {
                    const idList = Array.isArray(idOrIds) ? idOrIds : [idOrIds]
                    setMode(true)
                    setIds(new Set(idList))
                }
            }, 600)
        },
        move: (e) => {
            if (longPressRef.current.timer && e.touches) {
                const dx = Math.abs(e.touches[0].clientX - longPressRef.current.startX)
                const dy = Math.abs(e.touches[0].clientY - longPressRef.current.startY)
                if (dx > 10 || dy > 10) {
                    longPressRef.current.moved = true
                    clearTimeout(longPressRef.current.timer)
                    longPressRef.current.timer = null
                }
            }
        },
        end: () => {
            if (longPressRef.current.timer) {
                clearTimeout(longPressRef.current.timer)
                longPressRef.current.timer = null
            }
        }
    })

    const topupLP = makeLongPress(setTopupSelectMode, setTopupSelectedIds)
    const txLP = makeLongPress(setTxSelectMode, setTxSelectedIds)
    const payLP = makeLongPress(setPaySelectMode, setPaySelectedIds)

    const toggleSetItem = (setFn, idOrIds) => {
        const ids = Array.isArray(idOrIds) ? idOrIds : [idOrIds]
        setFn(prev => {
            const next = new Set(prev)
            const allSelected = ids.length > 0 && ids.every(id => next.has(id))
            if (allSelected) {
                ids.forEach(id => next.delete(id))
            } else {
                ids.forEach(id => next.add(id))
            }
            return next
        })
    }

    const toggleSetAll = (currentSet, setFn, ids) => {
        setFn(currentSet.size === ids.length ? new Set() : new Set(ids))
    }

    const handleBulkDeleteTopupRequests = async () => {
        if (topupSelectedIds.size === 0) return
        if (!(await confirmDialog({ title: 'ยืนยันการลบ', message: `ต้องการลบคำขอเติมเครดิตที่เลือก ${topupSelectedIds.size} รายการ?`, confirmText: 'ลบเลย' }))) return
        setBulkDeleting(true)
        try {
            const { data, error } = await supabase.from('credit_topup_requests').delete().in('id', [...topupSelectedIds]).select('id')
            if (error) throw error
            toast.success(`ลบคำขอเติมเครดิต ${data?.length || 0} รายการสำเร็จ`)
            setTopupSelectMode(false)
            setTopupSelectedIds(new Set())
            fetchTopupRequests()
        } catch (error) {
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        } finally {
            setBulkDeleting(false)
        }
    }

    const handleBulkDeleteTransactions = async () => {
        if (txSelectedIds.size === 0) return
        if (!(await confirmDialog({ title: 'ยืนยันการลบ', message: `ต้องการลบประวัติการทำรายการ ${txSelectedIds.size} รายการ?\nหมายเหตุ: การลบจะไม่กระทบยอดเครดิต`, confirmText: 'ลบเลย' }))) return
        setBulkDeleting(true)
        try {
            const { data, error } = await supabase.from('credit_transactions').delete().in('id', [...txSelectedIds]).select('id')
            if (error) throw error
            toast.success(`ลบประวัติการทำรายการ ${data?.length || 0} รายการสำเร็จ`)
            setTxSelectMode(false)
            setTxSelectedIds(new Set())
            fetchDealerCredits()
            fetchCreditDeductions()
        } catch (error) {
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        } finally {
            setBulkDeleting(false)
        }
    }

    const handleBulkDeletePayments = async () => {
        if (paySelectedIds.size === 0) return
        if (!(await confirmDialog({ title: 'ยืนยันการลบ', message: `ต้องการลบรายการชำระเงิน ${paySelectedIds.size} รายการ?`, confirmText: 'ลบเลย' }))) return
        setBulkDeleting(true)
        try {
            const { data, error } = await supabase.from('payments').delete().in('id', [...paySelectedIds]).select('id')
            if (error) throw error
            toast.success(`ลบรายการชำระเงิน ${data?.length || 0} รายการสำเร็จ`)
            setPaySelectMode(false)
            setPaySelectedIds(new Set())
            fetchPayments()
        } catch (error) {
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        } finally {
            setBulkDeleting(false)
        }
    }

    // === DEALER MANAGEMENT ===
    const handleSaveLotteryTypes = async () => {
        if (!selectedDealer) return
        setSavingLotteryTypes(true)
        try {
            const { error } = await supabase.from('profiles').update({ allowed_lottery_types: editingLotteryTypes }).eq('id', selectedDealer.id)
            if (error) throw error
            toast.success('บันทึกประเภทหวยสำเร็จ')
            setSelectedDealer({ ...selectedDealer, allowed_lottery_types: editingLotteryTypes })
            await fetchDealers()
        } catch {
            toast.error('เกิดข้อผิดพลาดในการบันทึก')
        } finally {
            setSavingLotteryTypes(false)
        }
    }

    const toggleLotteryType = (type) => {
        setEditingLotteryTypes(prev => (prev.includes(type) ? prev.filter(t => t !== type) : [...prev, type]))
    }

    const toggleDealerStatus = async (dealer, activate) => {
        if (!activate) {
            const dealerName = dealer.full_name || dealer.email || 'เจ้ามือรายนี้'
            if (!(await confirmDialog({
                title: 'ยืนยันการปิดใช้งานเจ้ามือ',
                message: `ต้องการปิดใช้งานเจ้ามือ "${dealerName}" ใช่หรือไม่?\nเจ้ามือจะไม่สามารถเปิดรับแทงหรือใช้งานระบบได้จนกว่าจะเปิดใช้งานอีกครั้ง`,
                confirmText: 'ปิดใช้งาน',
                type: 'danger'
            }))) return
        }

        try {
            const { error } = await supabase.from('profiles').update({ is_active: activate }).eq('id', dealer.id)
            if (error) throw error
            try {
                await supabase.from('dealer_activity_log').insert({
                    dealer_id: dealer.id,
                    action: activate ? 'manual_activation' : 'manual_deactivation',
                    description: activate ? 'เปิดใช้งานโดย Super Admin' : 'ปิดใช้งานโดย Super Admin',
                    performed_by: user.id
                })
            } catch {
                // Ignore activity log error
            }
            toast.success(activate ? 'เปิดใช้งานเจ้ามือสำเร็จ' : 'ปิดใช้งานเจ้ามือสำเร็จ')
            await fetchDealers()
            fetchStats()
        } catch (error) {
            toast.error('เกิดข้อผิดพลาดในการเปลี่ยนสถานะ: ' + error.message)
        }
    }

    const toggleDealerPermanentDelete = async (dealer, allow) => {
        if (!dealer) return
        try {
            const { error: rpcError } = await supabase.rpc('superadmin_set_dealer_permanent_round_delete', {
                p_dealer_id: dealer.id,
                p_allow: !!allow
            })

            if (rpcError) {
                const { error: updateError } = await supabase
                    .from('profiles')
                    .update({ allow_permanent_round_delete: !!allow })
                    .eq('id', dealer.id)
                if (updateError) throw updateError
            }

            try {
                await supabase.from('dealer_activity_log').insert({
                    dealer_id: dealer.id,
                    action: allow ? 'enable_permanent_round_delete' : 'disable_permanent_round_delete',
                    description: allow
                        ? 'อนุญาตให้เจ้ามือลบงวดหวยถาวรได้ทันที (Super Admin)'
                        : 'ซ่อนงวดหวยที่เจ้ามือลบไว้ให้ Super Admin ตรวจสอบ (Super Admin)',
                    performed_by: user.id
                })
            } catch {
                // Ignore activity log error
            }

            if (selectedDealer && selectedDealer.id === dealer.id) {
                setSelectedDealer(prev => prev ? { ...prev, allow_permanent_round_delete: !!allow } : prev)
            }
            toast.success(
                allow
                    ? 'อนุญาตให้เจ้ามือรายนี้ลบงวดหวยถาวรแล้ว'
                    : 'ตั้งค่าเป็นซ่อนงวดที่เจ้ามือลบไว้เพื่อตรวจสอบแล้ว'
            )
            await fetchDealers()
        } catch (error) {
            const msg = error?.message || ''
            if (msg.includes('allow_permanent_round_delete') || msg.includes('schema cache') || msg.includes('does not exist')) {
                toast.error('ยังไม่ได้รัน Migration 272 และ 273 บนฐานข้อมูล Supabase กรุณารันไฟล์ SQL ก่อนใช้งาน')
            } else {
                toast.error('เกิดข้อผิดพลาดในการบันทึกสิทธิ์ลบงวด: ' + msg)
            }
        }
    }

    // === PACKAGE MANAGEMENT ===
    const openPackageModal = (pkg = null) => {
        if (pkg) {
            setEditingPackage(pkg)
            setPackageForm({
                name: pkg.name || '',
                description: pkg.description || '',
                billing_model: pkg.billing_model || 'package',
                monthly_price: pkg.monthly_price || '',
                yearly_price: pkg.yearly_price || '',
                percentage_rate: pkg.percentage_rate || '',
                profit_percentage_rate: pkg.profit_percentage_rate || '',
                price_per_user_per_year: pkg.price_per_user_per_year || '',
                max_users: pkg.max_users || '',
                extra_user_price: pkg.extra_user_price || '',
                features: pkg.features || [],
                is_featured: pkg.is_featured || false,
                is_active: pkg.is_active ?? true,
                is_default: pkg.is_default || false,
                min_amount_before_charge: pkg.min_amount_before_charge || '',
                min_deduction: pkg.min_deduction ?? '0',
                max_deduction: pkg.max_deduction ?? '100000'
            })
        } else {
            setEditingPackage(null)
            setPackageForm({
                name: '',
                description: '',
                billing_model: 'package',
                monthly_price: '',
                yearly_price: '',
                percentage_rate: '',
                profit_percentage_rate: '',
                price_per_user_per_year: '',
                min_amount_before_charge: '',
                min_deduction: '0',
                max_deduction: '100000',
                max_users: '',
                extra_user_price: '',
                features: [],
                is_featured: false,
                is_active: true,
                is_default: false
            })
        }
        setShowPackageModal(true)
    }

    const handleSavePackage = async () => {
        try {
            if (packageForm.is_default) {
                await supabase.from('subscription_packages').update({ is_default: false }).neq('id', editingPackage?.id || '')
            }
            const packageData = {
                name: packageForm.name,
                description: packageForm.description,
                billing_model: packageForm.billing_model,
                monthly_price: parseFloat(packageForm.monthly_price) || 0,
                yearly_price: parseFloat(packageForm.yearly_price) || 0,
                percentage_rate: parseFloat(packageForm.percentage_rate) || 0,
                profit_percentage_rate: parseFloat(packageForm.profit_percentage_rate) || 0,
                price_per_user_per_year: parseFloat(packageForm.price_per_user_per_year) || 0,
                min_amount_before_charge: parseFloat(packageForm.min_amount_before_charge) || 0,
                min_deduction: parseFloat(packageForm.min_deduction) || 0,
                max_deduction: parseFloat(packageForm.max_deduction) || 100000,
                max_users: parseInt(packageForm.max_users, 10) || 0,
                extra_user_price: parseFloat(packageForm.extra_user_price) || 0,
                features: packageForm.features,
                is_featured: packageForm.is_featured,
                is_active: packageForm.is_active,
                is_default: packageForm.is_default
            }

            const { error } = editingPackage
                ? await supabase.from('subscription_packages').update(packageData).eq('id', editingPackage.id)
                : await supabase.from('subscription_packages').insert(packageData)

            if (error) throw error
            setShowPackageModal(false)
            fetchPackages()
            toast.success('บันทึกแพ็คเกจสำเร็จ')
        } catch {
            toast.error('เกิดข้อผิดพลาดในการบันทึกแพ็คเกจ')
        }
    }

    const setPackageAsDefault = async (pkg) => {
        try {
            await supabase.from('subscription_packages').update({ is_default: false }).neq('id', pkg.id)
            const { error } = await supabase.from('subscription_packages').update({ is_default: true }).eq('id', pkg.id)
            if (error) throw error
            toast.success(`ตั้ง "${pkg.name}" เป็นแพ็คเกจเริ่มต้นสำเร็จ`)
            fetchPackages()
        } catch {
            toast.error('เกิดข้อผิดพลาด')
        }
    }

    const deletePackage = async (pkg) => {
        if (!(await confirmDialog({ title: 'ยืนยันการลบแพ็คเกจ', message: `ต้องการลบแพ็คเกจ "${pkg.name}" หรือไม่?`, confirmText: 'ลบเลย' }))) return
        try {
            const { error } = await supabase.from('subscription_packages').delete().eq('id', pkg.id)
            if (error) throw error
            fetchPackages()
            toast.success('ลบแพ็คเกจสำเร็จ')
        } catch {
            toast.error('เกิดข้อผิดพลาดในการลบแพ็คเกจ')
        }
    }

    // === PAYMENT ACTION ===
    const handlePaymentAction = async (payment, action, reason = '') => {
        try {
            const updateData = {
                status: action,
                confirmed_by: user.id,
                confirmed_at: new Date().toISOString()
            }
            if (action === 'rejected') updateData.rejection_reason = reason

            const { error: paymentError } = await supabase.from('payments').update(updateData).eq('id', payment.id)
            if (paymentError) throw paymentError

            if (action === 'confirmed') {
                await supabase.from('invoices').update({ status: 'paid', paid_date: new Date().toISOString().split('T')[0] }).eq('id', payment.invoice_id)
                const { data: invoice } = await supabase.from('invoices').select('subscription_id').eq('id', payment.invoice_id).single()
                if (invoice?.subscription_id) {
                    await supabase.from('dealer_subscriptions').update({ status: 'active' }).eq('id', invoice.subscription_id)
                }
                await supabase.from('profiles').update({ subscription_status: 'active', is_active: true }).eq('id', payment.dealer_id)
            }

            await supabase.from('dealer_activity_log').insert({
                dealer_id: payment.dealer_id,
                action: action === 'confirmed' ? 'payment_confirmed' : 'payment_rejected',
                description: action === 'confirmed' ? `ยืนยันการชำระเงิน ฿${payment.amount}` : `ปฏิเสธการชำระเงิน: ${reason}`,
                performed_by: user.id,
                metadata: { payment_id: payment.id, amount: payment.amount }
            })

            toast.success(action === 'confirmed' ? 'ยืนยันการชำระเงินแล้ว' : 'ปฏิเสธการชำระเงินแล้ว')
            fetchPayments()
            fetchInvoices()
            fetchStats()
        } catch {
            toast.error('เกิดข้อผิดพลาดในการดำเนินการ')
        }
    }

    // === ASSIGN PACKAGE ===
    const handleAssignPackage = async () => {
        if (!selectedDealer || !assignPackageForm.package_id) {
            toast.warning('กรุณาเลือกแพ็คเกจ')
            return
        }
        try {
            const selectedPackage = packages.find(p => p.id === assignPackageForm.package_id)
            if (!selectedPackage) throw new Error('Package not found')

            const isFixedPrice = ['monthly', 'yearly', 'per_machine'].includes(selectedPackage.billing_model)
            let priceToDeduct = 0
            if (isFixedPrice && !assignPackageForm.is_trial) {
                priceToDeduct = assignPackageForm.billing_cycle === 'yearly'
                    ? parseFloat(selectedPackage.yearly_price || 0)
                    : parseFloat(selectedPackage.monthly_price || 0)
            }

            if (priceToDeduct > 0) {
                const { data: dealerCredit } = await supabase
                    .from('dealer_credits')
                    .select('balance, pending_deduction, is_blocked')
                    .eq('dealer_id', selectedDealer.id)
                    .maybeSingle()

                const availableCredit = (dealerCredit?.balance || 0) - (dealerCredit?.pending_deduction || 0)
                if (dealerCredit?.is_blocked) {
                    toast.error('เจ้ามือถูกระงับการใช้งานเครดิต ไม่สามารถสมัครแพ็คเกจได้')
                    return
                }
                if (availableCredit < priceToDeduct) {
                    toast.error(`เครดิตไม่เพียงพอ! ต้องการ ฿${priceToDeduct.toLocaleString()} แต่เครดิตคงเหลือ ฿${availableCredit.toLocaleString()}`)
                    return
                }
            }

            const startDate = new Date()
            const endDate = new Date()
            if (assignPackageForm.is_trial) endDate.setDate(endDate.getDate() + (assignPackageForm.trial_days || 30))
            else if (assignPackageForm.billing_cycle === 'yearly') endDate.setFullYear(endDate.getFullYear() + 1)
            else endDate.setMonth(endDate.getMonth() + 1)

            let expiresAt = null
            if (assignPackageForm.has_expiry && assignPackageForm.expires_at) {
                expiresAt = new Date(assignPackageForm.expires_at + 'T23:59:59').toISOString()
            } else if ((isFixedPrice && !assignPackageForm.is_trial) || assignPackageForm.is_trial) {
                expiresAt = endDate.toISOString()
            }

            const subscriptionData = {
                dealer_id: selectedDealer.id,
                package_id: assignPackageForm.package_id,
                billing_model: selectedPackage.billing_model,
                billing_cycle: assignPackageForm.billing_cycle,
                start_date: startDate.toISOString().split('T')[0],
                end_date: endDate.toISOString().split('T')[0],
                status: assignPackageForm.is_trial ? 'trial' : 'active',
                is_trial: assignPackageForm.is_trial,
                trial_days: assignPackageForm.is_trial ? assignPackageForm.trial_days : null,
                package_snapshot: selectedPackage,
                expires_at: expiresAt
            }

            const { data: existingSub } = await supabase
                .from('dealer_subscriptions')
                .select('id')
                .eq('dealer_id', selectedDealer.id)
                .maybeSingle()

            const { error: subError } = existingSub
                ? await supabase.from('dealer_subscriptions').update(subscriptionData).eq('dealer_id', selectedDealer.id)
                : await supabase.from('dealer_subscriptions').insert(subscriptionData)
            if (subError) throw subError

            if (priceToDeduct > 0) {
                const { data: creditData } = await supabase
                    .from('dealer_credits')
                    .select('balance')
                    .eq('dealer_id', selectedDealer.id)
                    .single()
                const newBalance = (creditData?.balance || 0) - priceToDeduct
                await supabase.from('dealer_credits').update({ balance: newBalance, updated_at: new Date().toISOString() }).eq('dealer_id', selectedDealer.id)
                await supabase.from('credit_transactions').insert({
                    dealer_id: selectedDealer.id,
                    transaction_type: 'deduction',
                    amount: -priceToDeduct,
                    balance_after: newBalance,
                    reference_type: 'subscription',
                    description: `ค่าแพ็คเกจ "${selectedPackage.name}" (${assignPackageForm.billing_cycle === 'yearly' ? 'รายปี' : 'รายเดือน'})`,
                    metadata: { package_id: selectedPackage.id, package_name: selectedPackage.name, price: priceToDeduct }
                })
            }

            await supabase.from('profiles').update({
                subscription_status: assignPackageForm.is_trial ? 'trial' : 'active',
                is_active: true
            }).eq('id', selectedDealer.id)

            setShowAssignPackageModal(false)
            setAssignPackageForm({ package_id: '', billing_cycle: 'monthly', is_trial: false, trial_days: 30, has_expiry: false, expires_at: '' })
            fetchDealers()
            fetchStats()
            toast.success('กำหนดแพ็คเกจสำเร็จ!')
        } catch (error) {
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        }
    }

    // === SETTINGS ===
    const handleUpdateSetting = async (key, value) => {
        try {
            if (APP_SETTINGS_KEYS.includes(key)) {
                if (key === 'openrouter_api_key' && value === '••••••••••••••••') {
                    toast.success('บันทึกการตั้งค่าสำเร็จ')
                    return
                }
                const { error } = await supabase.from('app_settings').upsert({ key, value }, { onConflict: 'key' })
                if (error) throw error
            } else {
                const { error } = await supabase
                    .from('system_settings')
                    .upsert({ key, value: JSON.stringify(value), updated_by: user.id }, { onConflict: 'key' })
                if (error) throw error
            }
            fetchSettings()
            toast.success('บันทึกการตั้งค่าสำเร็จ')
        } catch {
            toast.error('เกิดข้อผิดพลาดในการบันทึกการตั้งค่า')
        }
    }

    // === NAVIGATION HELPER ===
    const handleNavigate = (tabId, options = {}) => {
        setActiveTab(tabId)
        if (options.financeSubTab) setFinanceSubTab(options.financeSubTab)
        if (options.dealersSubTab) setDealersSubTab(options.dealersSubTab)
        if (options.dealerFilter) setFilterStatus(options.dealerFilter)
    }

    // === INTEGRATED MEMBER MANAGEMENT HANDLERS ===
    const fetchAllUsers = async () => {
        setLoadingUsers(true)
        try {
            const [usersRes, memRes] = await Promise.all([
                fetchAllRows((from, to) =>
                    supabase
                        .from('profiles')
                        .select('*')
                        .order('created_at', { ascending: false })
                        .range(from, to)
                ),
                fetchAllRows((from, to) =>
                    supabase
                        .from('user_dealer_memberships')
                        .select('*')
                        .order('created_at', { ascending: false })
                        .range(from, to)
                )
            ])
            if (!usersRes.error && usersRes.data) setAllUsers(usersRes.data)
            if (!memRes.error && memRes.data) setMemberships(memRes.data)
        } catch (err) {
            console.error('Error fetching users:', err)
        } finally {
            setLoadingUsers(false)
        }
    }

    const handleUpdateUserRole = async (userId, newRole) => {
        try {
            const { error } = await supabase.from('profiles').update({ role: newRole }).eq('id', userId)
            if (error) throw error
            toast.success('อัปเดตสิทธิ์สมาชิกสำเร็จ')
            fetchAllUsers()
            fetchDealers()
        } catch (error) {
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
        }
    }

    const handleToggleBlockUser = async (targetUser) => {
        const isCurrentlyBlocked = targetUser.is_active === false
        const actionText = isCurrentlyBlocked ? 'ปลดบล็อก' : 'ระงับการใช้งาน (บล็อก)'
        if (!(await confirmDialog({
            title: `ยืนยัน${actionText}`,
            message: `ต้องการ${actionText} สมาชิกคุณ ${targetUser.full_name || targetUser.email}?`,
            confirmText: actionText,
            type: isCurrentlyBlocked ? 'info' : 'danger'
        }))) return
        try {
            const { error } = await supabase
                .from('profiles')
                .update({
                    is_active: isCurrentlyBlocked ? true : false,
                    deactivated_at: isCurrentlyBlocked ? null : new Date().toISOString()
                })
                .eq('id', targetUser.id)
            if (error) throw error
            toast.success(`${actionText}สมาชิกเรียบร้อยแล้ว`)
            fetchAllUsers()
        } catch {
            toast.error('เกิดข้อผิดพลาดในการเปลี่ยนสถานะสมาชิก')
        }
    }

    const handleToggleMultiDeviceLogin = async (targetUser) => {
        const nextAllowed = targetUser.allow_multi_device_login !== true
        const actionTitle = nextAllowed ? 'อนุญาต Login หลายเครื่อง' : 'จำกัด Login ทีละเครื่อง'
        const actionDesc = nextAllowed
            ? `ต้องการอนุญาตให้คุณ ${targetUser.full_name || targetUser.email} เข้าสู่ระบบได้หลายเครื่องพร้อมกันหรือไม่?`
            : `ต้องการจำกัดให้คุณ ${targetUser.full_name || targetUser.email} เข้าสู่ระบบได้ทีละเครื่องหรือไม่?`
        if (!(await confirmDialog({
            title: actionTitle,
            message: actionDesc,
            confirmText: nextAllowed ? 'อนุญาตหลายเครื่อง' : 'จำกัดทีละเครื่อง',
            type: nextAllowed ? 'info' : 'warning'
        }))) return
        try {
            const { error } = await supabase
                .from('profiles')
                .update({ allow_multi_device_login: nextAllowed })
                .eq('id', targetUser.id)
            if (error) throw error
            toast.success(`ตั้งค่าการเข้าสู่ระบบของ ${targetUser.full_name || targetUser.email} เรียบร้อยแล้ว`)
            fetchAllUsers()
        } catch (error) {
            toast.error('เกิดข้อผิดพลาด: ' + (error.message || ''))
        }
    }

    const handleDeleteUser = async (targetUser) => {
        if (!(await confirmDialog({
            title: 'ยืนยันการลบสมาชิก',
            message: `ต้องการลบสมาชิกคุณ ${targetUser.full_name || targetUser.email}? การกระทำนี้ไม่สามารถย้อนกลับได้`,
            confirmText: 'ลบสมาชิก',
            type: 'danger'
        }))) return
        try {
            const { error: rpcError } = await supabase.rpc('delete_user_by_superadmin', { target_user_id: targetUser.id })
            if (rpcError) {
                const { error: directError } = await supabase.from('profiles').delete().eq('id', targetUser.id)
                if (directError) throw directError
            }
            toast.success('ลบสมาชิกเรียบร้อยแล้ว')
            fetchAllUsers()
            fetchDealers()
            fetchStats()
        } catch (error) {
            toast.error('เกิดข้อผิดพลาดในการลบสมาชิก: ' + (error.message || ''))
        }
    }

    // === FORMATTING HELPERS ===
    const getLotteryTypeLabel = (type) => {
        const labels = { thai: 'ไทย', lao: 'ลาว', hanoi: 'ฮานอย', stock: 'หุ้น', yeekee: 'จับยี่กี่' }
        return labels[type] || type || '-'
    }

    const formatDeductionDescription = (deduction) => {
        const { description, metadata } = deduction
        if (metadata?.type === 'profit_percentage_deduction') return `หักกำไร ${metadata.profitPercentageRate || 5}%`
        if (metadata?.details?.percentage_rate) return `หักยอด ${metadata.details.percentage_rate}%`
        if (description) {
            const match = description.match(/(\d+(?:\.\d+)?)%/)
            if (match) return description.includes('กำไร') ? `หักกำไร ${match[1]}%` : `หักยอด ${match[1]}%`
        }
        return description || '-'
    }

    const formatCurrency = (amount) =>
        new Intl.NumberFormat('th-TH', { style: 'currency', currency: 'THB', minimumFractionDigits: 0 }).format(amount || 0)

    const formatDate = (date) =>
        new Date(date).toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric' })

    const getStatusBadge = (status) => {
        const badges = {
            active: { label: 'ใช้งาน', class: 'badge-success' },
            trial: { label: 'ทดลอง', class: 'badge-info' },
            pending: { label: 'รอดำเนินการ', class: 'badge-warning' },
            expired: { label: 'หมดอายุ', class: 'badge-danger' },
            suspended: { label: 'ระงับ', class: 'badge-danger' },
            cancelled: { label: 'ยกเลิก', class: 'badge-secondary' },
            inactive: { label: 'ไม่เปิดใช้', class: 'badge-secondary' },
            confirmed: { label: 'ยืนยันแล้ว', class: 'badge-success' },
            rejected: { label: 'ปฏิเสธ', class: 'badge-danger' },
            paid: { label: 'ชำระแล้ว', class: 'badge-success' },
            overdue: { label: 'เกินกำหนด', class: 'badge-danger' },
            draft: { label: 'ร่าง', class: 'badge-secondary' }
        }
        const badge = badges[status] || { label: status, class: 'badge-secondary' }
        return <span className={`status-badge ${badge.class}`}>{badge.label}</span>
    }

    const getBillingModelLabel = (model) => {
        const labels = {
            per_device: 'ต่อเครื่อง + User',
            package: 'แพ็คเกจ',
            percentage: 'เปอร์เซ็นต์',
            profit_percentage: '% จากกำไร',
            per_user_yearly: 'รายหัวต่อปี (สมาชิก)'
        }
        return labels[model] || model
    }

    // === AUTH GUARD ===
    if (loading) {
        return (
            <div className="loading-screen">
                <div className="spinner"></div>
                <p>กำลังโหลด...</p>
            </div>
        )
    }

    if (!user || !isSuperAdmin) {
        return <Navigate to="/" replace />
    }

    const pendingTopupCount = topupRequests.filter(r => r.status === 'pending').length
    const parsedSupabaseLimits = parseSupabaseLimits(settings)
    const systemHealthAlerts = [
        ...evaluateSystemHealthAlerts(systemHealth, parsedSupabaseLimits),
        ...evaluatePlatformUsageAlerts(platformUsage, parsedSupabaseLimits)
    ]
    const criticalHealthAlerts = systemHealthAlerts.filter(a => a.severity === 'critical')
    const navItems = [
        { id: 'overview', label: 'ภาพรวม', title: 'ภาพรวมระบบ', icon: <FiHome /> },
        { id: 'dealers', label: 'เจ้ามือ/สมาชิก', title: 'จัดการเจ้ามือ & สมาชิก', icon: <FiUsers /> },
        { id: 'rounds', label: 'งวดหวย', title: 'จัดการงวดหวยทั้งระบบ', icon: <FiCalendar /> },
        { id: 'finance', label: 'การเงิน', title: 'การเงิน & บิล', icon: <FiCreditCard />, badge: pendingTopupCount + stats.pendingPayments },
        { id: 'referrals', label: 'แนะนำ', title: 'ระบบแนะนำเจ้ามือ', icon: <FiShare2 />, badge: stats.pendingReferralWithdrawals },
        { id: 'aiCrawler', label: 'ผล AI', title: 'AI ค้นหาผลรางวัล', icon: <FiCpu /> },
        { id: 'settings', label: 'ตั้งค่า&แพ็คเกจ', title: 'ตั้งค่าระบบ & แพ็คเกจ', icon: <FiSettings /> },
        { id: 'systemHealth', label: 'สถานะระบบ', title: 'สถานะระบบ & ฐานข้อมูล', icon: <FiActivity />, badge: criticalHealthAlerts.length }
    ]

    const currentSection = navItems.find(item => item.id === activeTab)

    return (
        <div className="super-admin">
            {/* Consolidated Minimal Sidebar (Desktop) + Pill Bar (Mobile) */}
            <aside className="sidebar">
                <div className="sidebar-header">
                    <h2>Super Admin</h2>
                </div>
                <nav className="sidebar-nav" aria-label="เมนูหลัก Super Admin">
                    {navItems.map(tab => (
                        <button
                            key={tab.id}
                            type="button"
                            className={`nav-item ${activeTab === tab.id ? 'active' : ''}`}
                            onClick={() => setActiveTab(tab.id)}
                        >
                            {tab.icon}
                            <span>{tab.label}</span>
                            {tab.badge > 0 && <span className="nav-badge">{tab.badge}</span>}
                        </button>
                    ))}
                </nav>
            </aside>

            {/* Main Content */}
            <main className="main-content-admin">
                <header className="content-header">
                    <h1>{currentSection?.title || 'Super Admin'}</h1>
                    <button
                        type="button"
                        className="btn btn-icon"
                        onClick={() => fetchAllData(true)}
                        disabled={isRefreshing}
                        title="รีเฟรชข้อมูล"
                    >
                        <FiRefreshCw className={isRefreshing ? 'spin' : ''} />
                    </button>
                </header>

                <div className="content-body">
                    {isLoading ? (
                        <div className="loading-state">
                            <div className="spinner"></div>
                            <p>กำลังโหลดข้อมูล...</p>
                        </div>
                    ) : (
                        <>
                            {activeTab === 'overview' && (
                                <OverviewTab
                                    stats={stats}
                                    topupRequests={topupRequests}
                                    payments={payments}
                                    criticalHealthAlerts={criticalHealthAlerts}
                                    formatCurrency={formatCurrency}
                                    formatDate={formatDate}
                                    getStatusBadge={getStatusBadge}
                                    onNavigate={handleNavigate}
                                    onQuickTopup={() => setShowTopupModal(true)}
                                    onOpenInvite={() => setShowInviteModal(true)}
                                    onSelectSlip={setPreviewSlipUrl}
                                />
                            )}

                            {activeTab === 'dealers' && (
                                <div className="sa-section-stack">
                                    <div className="sa-subtabs" role="tablist" aria-label="หมวดย่อยเจ้ามือและสมาชิก">
                                        <button
                                            type="button"
                                            role="tab"
                                            aria-selected={dealersSubTab === 'dealers'}
                                            className={`sa-subtab-btn ${dealersSubTab === 'dealers' ? 'active' : ''}`}
                                            onClick={() => setDealersSubTab('dealers')}
                                        >
                                            <FiUsers /> เจ้ามือ & เครดิต ({dealers.length})
                                        </button>
                                        <button
                                            type="button"
                                            role="tab"
                                            aria-selected={dealersSubTab === 'users'}
                                            className={`sa-subtab-btn ${dealersSubTab === 'users' ? 'active' : ''}`}
                                            onClick={() => setDealersSubTab('users')}
                                        >
                                            <FiList /> สมาชิกทั้งหมด {usersFetchedOnce ? `(${allUsers.length})` : ''}
                                        </button>
                                        <button
                                            type="button"
                                            role="tab"
                                            aria-selected={dealersSubTab === 'tree'}
                                            className={`sa-subtab-btn ${dealersSubTab === 'tree' ? 'active' : ''}`}
                                            onClick={() => setDealersSubTab('tree')}
                                        >
                                            <FiGitBranch /> แผนผังความสัมพันธ์
                                        </button>
                                    </div>

                                    {dealersSubTab === 'dealers' && (
                                        <DealersTab
                                            dealers={dealers}
                                            dealerCredits={dealerCredits}
                                            creditTransactions={creditTransactions}
                                            searchTerm={searchTerm}
                                            onSearchChange={setSearchTerm}
                                            filterStatus={filterStatus}
                                            onFilterChange={setFilterStatus}
                                            onOpenInvite={() => setShowInviteModal(true)}
                                            onSelectDealer={(dealer, subscription) => {
                                                setSelectedDealer({ ...dealer, subscription })
                                                setEditingLotteryTypes(dealer.allowed_lottery_types || Object.keys(LOTTERY_TYPES))
                                                setShowDealerModal(true)
                                            }}
                                            onOpenAssignPackage={(dealer, subscription) => {
                                                setSelectedDealer({ ...dealer, subscription })
                                                setShowAssignPackageModal(true)
                                            }}
                                            onOpenTopup={(dealerId) => {
                                                setTopupForm({ dealer_id: dealerId, amount: '', description: '' })
                                                setShowTopupModal(true)
                                            }}
                                            onOpenDeduct={(dealer) => {
                                                setDeductForm({
                                                    dealer_id: dealer.id,
                                                    dealer_name: dealer.full_name || 'ไม่ระบุ',
                                                    amount: '',
                                                    reason: ''
                                                })
                                                setShowDeductModal(true)
                                            }}
                                            onToggleDealerStatus={toggleDealerStatus}
                                            getBillingModelLabel={getBillingModelLabel}
                                            formatDate={formatDate}
                                        />
                                    )}

                                    {(dealersSubTab === 'users' || dealersSubTab === 'tree') && (
                                        <MembersTab
                                            mode={dealersSubTab === 'tree' ? 'tree' : 'table'}
                                            users={allUsers}
                                            memberships={memberships}
                                            loadingUsers={loadingUsers}
                                            currentUserId={user?.id}
                                            onUpdateUserRole={handleUpdateUserRole}
                                            onToggleBlockUser={handleToggleBlockUser}
                                            onToggleMultiDeviceLogin={handleToggleMultiDeviceLogin}
                                            onDeleteUser={handleDeleteUser}
                                            onEditUser={(member) => {
                                                setEditingMember(member)
                                                setShowEditMemberModal(true)
                                            }}
                                        />
                                    )}
                                </div>
                            )}

                            {activeTab === 'rounds' && <DealerRoundsAdminTab currentUser={user} />}

                            {activeTab === 'finance' && (
                                <FinanceTab
                                    financeSubTab={financeSubTab}
                                    onFinanceSubTabChange={setFinanceSubTab}
                                    dealerSearch={paymentDealerSearch}
                                    onDealerSearchChange={setPaymentDealerSearch}
                                    topupRequests={topupRequests}
                                    payments={payments}
                                    creditTransactions={creditTransactions}
                                    creditDeductions={creditDeductions}
                                    billingRecords={billingRecords}
                                    invoices={invoices}
                                    stats={stats}
                                    filterStatus={paymentStatusFilter}
                                    onFilterStatusChange={setPaymentStatusFilter}
                                    onOpenTopupModal={() => setShowTopupModal(true)}
                                    onApproveTopup={handleApproveTopup}
                                    onRejectTopup={handleRejectTopup}
                                    onPaymentAction={handlePaymentAction}
                                    onSelectSlip={setPreviewSlipUrl}
                                    onSelectInvoice={setSelectedInvoice}
                                    formatCurrency={formatCurrency}
                                    formatDate={formatDate}
                                    getStatusBadge={getStatusBadge}
                                    getLotteryTypeLabel={getLotteryTypeLabel}
                                    formatDeductionDescription={formatDeductionDescription}
                                    topupSelectMode={topupSelectMode}
                                    topupSelectedIds={topupSelectedIds}
                                    topupLongPressStart={topupLP.start}
                                    topupLongPressMove={topupLP.move}
                                    topupLongPressEnd={topupLP.end}
                                    toggleTopupSelect={(id) => toggleSetItem(setTopupSelectedIds, id)}
                                    toggleTopupSelectAll={(ids) => toggleSetAll(topupSelectedIds, setTopupSelectedIds, ids)}
                                    cancelTopupSelect={() => { setTopupSelectMode(false); setTopupSelectedIds(new Set()) }}
                                    handleBulkDeleteTopupRequests={handleBulkDeleteTopupRequests}
                                    txSelectMode={txSelectMode}
                                    txSelectedIds={txSelectedIds}
                                    txLongPressStart={txLP.start}
                                    txLongPressMove={txLP.move}
                                    txLongPressEnd={txLP.end}
                                    toggleTxSelect={(id) => toggleSetItem(setTxSelectedIds, id)}
                                    toggleTxSelectAll={(ids) => toggleSetAll(txSelectedIds, setTxSelectedIds, ids)}
                                    cancelTxSelect={() => { setTxSelectMode(false); setTxSelectedIds(new Set()) }}
                                    handleBulkDeleteTransactions={handleBulkDeleteTransactions}
                                    paySelectMode={paySelectMode}
                                    paySelectedIds={paySelectedIds}
                                    payLongPressStart={payLP.start}
                                    payLongPressMove={payLP.move}
                                    payLongPressEnd={payLP.end}
                                    togglePaySelect={(id) => toggleSetItem(setPaySelectedIds, id)}
                                    togglePaySelectAll={(ids) => toggleSetAll(paySelectedIds, setPaySelectedIds, ids)}
                                    cancelPaySelect={() => { setPaySelectMode(false); setPaySelectedIds(new Set()) }}
                                    handleBulkDeletePayments={handleBulkDeletePayments}
                                    bulkDeleting={bulkDeleting}
                                />
                            )}

                            {activeTab === 'referrals' && <SuperAdminReferralsTab />}

                            {activeTab === 'aiCrawler' && (
                                <AICrawlerTab
                                    aiCrawlerResults={aiCrawlerResults}
                                    aiCrawlerJobs={aiCrawlerJobs}
                                    testingCrawler={testingCrawler}
                                    aiSearchModalOpen={aiSearchModalOpen}
                                    setAiSearchModalOpen={setAiSearchModalOpen}
                                    aiSearchLotteryType={aiSearchLotteryType}
                                    setAiSearchLotteryType={setAiSearchLotteryType}
                                    aiSearchRoundDate={aiSearchRoundDate}
                                    setAiSearchRoundDate={setAiSearchRoundDate}
                                    onRunCrawler={handleTestCrawler}
                                    onDeleteJob={handleDeleteJob}
                                    onDeleteResult={handleDeleteResult}
                                    onEditResult={handleEditResult}
                                    manualResultOpen={manualResultOpen}
                                    openManualResultForm={openManualResultForm}
                                    closeManualResultForm={closeManualResultForm}
                                    editingResult={editingResult}
                                    manualLotteryType={manualLotteryType}
                                    setManualLotteryType={setManualLotteryType}
                                    manualRoundDate={manualRoundDate}
                                    setManualRoundDate={setManualRoundDate}
                                    manualInputs={manualInputs}
                                    setManualInputs={setManualInputs}
                                    handleManualInputChange={handleManualInputChange}
                                    submitManualResult={submitManualResult}
                                    manualSaving={manualSaving}
                                />
                            )}

                            {activeTab === 'settings' && (
                                <SettingsTab
                                    settings={settings}
                                    setSettings={setSettings}
                                    packages={packages}
                                    bankAccounts={bankAccounts}
                                    dealerBankAssignments={dealerBankAssignments}
                                    onUpdateSetting={handleUpdateSetting}
                                    onOpenPackageModal={openPackageModal}
                                    onSetPackageAsDefault={setPackageAsDefault}
                                    onDeletePackage={deletePackage}
                                    onOpenBankAccountModal={handleOpenBankAccountModal}
                                    onOpenAssignBankModal={() => setShowAssignBankModal(true)}
                                    onSetBankAccountAsDefault={setBankAccountAsDefault}
                                    onDeleteBankAccount={handleDeleteBankAccount}
                                    onRemoveBankAssignment={handleRemoveBankAssignment}
                                    onOpenPasswordModal={() => setShowPasswordModal(true)}
                                    getBillingModelLabel={getBillingModelLabel}
                                    formatCurrency={formatCurrency}
                                    toast={toast}
                                    openRouterModels={openRouterModels}
                                    isLoadingModels={isLoadingModels}
                                    modelDropdownOpen={modelDropdownOpen}
                                    setModelDropdownOpen={setModelDropdownOpen}
                                    modelSearchTerm={modelSearchTerm}
                                    setModelSearchTerm={setModelSearchTerm}
                                    modelProviderFilter={modelProviderFilter}
                                    setModelProviderFilter={setModelProviderFilter}
                                    modelComboboxRef={modelComboboxRef}
                                    onFetchOpenRouterModels={fetchOpenRouterModels}
                                />
                            )}

                            {activeTab === 'systemHealth' && (
                                <SystemHealthTab
                                    healthData={systemHealth}
                                    loading={loadingSystemHealth}
                                    error={systemHealthError}
                                    platformData={platformUsage}
                                    loadingPlatform={loadingPlatformUsage}
                                    platformError={platformUsageError}
                                    onRefresh={handleRefreshAllHealth}
                                    settings={settings}
                                    onSaveQuotas={handleSaveSupabaseQuotas}
                                    onNavigate={handleNavigate}
                                />
                            )}
                        </>
                    )}
                </div>
            </main>

            <SuperAdminModals
                showInviteModal={showInviteModal}
                setShowInviteModal={setShowInviteModal}
                toast={toast}
                previewSlipUrl={previewSlipUrl}
                setPreviewSlipUrl={setPreviewSlipUrl}
                selectedInvoice={selectedInvoice}
                setSelectedInvoice={setSelectedInvoice}
                showPackageModal={showPackageModal}
                setShowPackageModal={setShowPackageModal}
                editingPackage={editingPackage}
                packageForm={packageForm}
                setPackageForm={setPackageForm}
                handleSavePackage={handleSavePackage}
                showAssignPackageModal={showAssignPackageModal}
                setShowAssignPackageModal={setShowAssignPackageModal}
                assignPackageForm={assignPackageForm}
                setAssignPackageForm={setAssignPackageForm}
                handleAssignPackage={handleAssignPackage}
                packages={packages}
                showTopupModal={showTopupModal}
                setShowTopupModal={setShowTopupModal}
                topupForm={topupForm}
                setTopupForm={setTopupForm}
                topupLoading={topupLoading}
                handleTopupCredit={handleTopupCredit}
                showDeductModal={showDeductModal}
                setShowDeductModal={setShowDeductModal}
                deductForm={deductForm}
                setDeductForm={setDeductForm}
                deductLoading={deductLoading}
                handleDeductCredit={handleDeductCredit}
                showBankAccountModal={showBankAccountModal}
                setShowBankAccountModal={setShowBankAccountModal}
                editingBankAccount={editingBankAccount}
                bankAccountForm={bankAccountForm}
                setBankAccountForm={setBankAccountForm}
                handleSaveBankAccount={handleSaveBankAccount}
                thaiBanks={THAI_BANKS}
                showAssignBankModal={showAssignBankModal}
                setShowAssignBankModal={setShowAssignBankModal}
                assignBankForm={assignBankForm}
                setAssignBankForm={setAssignBankForm}
                handleAssignBankToDealer={handleAssignBankToDealer}
                bankAccounts={bankAccounts}
                showDealerModal={showDealerModal}
                setShowDealerModal={setShowDealerModal}
                selectedDealer={selectedDealer}
                dealerCredits={dealerCredits}
                dealerBankAssignments={dealerBankAssignments}
                editingLotteryTypes={editingLotteryTypes}
                toggleLotteryType={toggleLotteryType}
                savingLotteryTypes={savingLotteryTypes}
                handleSaveLotteryTypes={handleSaveLotteryTypes}
                toggleDealerStatus={toggleDealerStatus}
                toggleDealerPermanentDelete={toggleDealerPermanentDelete}
                dealers={dealers}
                formatCurrency={formatCurrency}
                formatDate={formatDate}
                getStatusBadge={getStatusBadge}
                showPasswordModal={showPasswordModal}
                setShowPasswordModal={setShowPasswordModal}
            />

            <EditMemberModal
                isOpen={showEditMemberModal}
                user={editingMember}
                onClose={() => {
                    setShowEditMemberModal(false)
                    setEditingMember(null)
                }}
                onUpdated={() => {
                    fetchAllUsers()
                    fetchDealers()
                }}
            />
        </div>
    )
}
