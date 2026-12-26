import { useState, useEffect } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import { supabase } from '../../lib/supabase'
import {
    FiCalendar,
    FiAward,
    FiUser,
    FiDollarSign,
    FiCheck,
    FiCreditCard,
    FiStar,
    FiGift
} from 'react-icons/fi'
import BankAccountCard from '../BankAccountCard'
import {
    BANK_LOTTERY_TABS,
    normalizeBankLotteryKey,
    resolveAssignedDealerBankId,
    resolveAssignedMemberBankId,
    buildUpdatedBankMap,
    resolveBankFromList,
    getMalaySubtitle
} from '../../utils/bankAssignmentHelper'

// Dealer Info Tab Component - Shows selected dealer's information
export default function DealerInfoTab({ dealer, userSettings: userSettingsProp, isOwnDealer }) {
    const { user } = useAuth()
    // Local mirror for optimistic UI updates (toggles reflect immediately without waiting for realtime)
    const [userSettings, setUserSettings] = useState(userSettingsProp)
    useEffect(() => { setUserSettings(userSettingsProp) }, [userSettingsProp])
    const [dealerProfile, setDealerProfile] = useState(null)
    const [dealerBankAccounts, setDealerBankAccounts] = useState([])
    const [assignedBankAccountId, setAssignedBankAccountId] = useState(null)
    const [assignedBanksByType, setAssignedBanksByType] = useState({})
    const [dealerLotteryTypes, setDealerLotteryTypes] = useState([])
    const [bankTab, setBankTab] = useState('thai')
    const [loading, setLoading] = useState(true)
    const [subTab, setSubTab] = useState(isOwnDealer ? 'rounds' : 'profile') // Different default tabs
    const [ratesTab, setRatesTab] = useState('thai') // lottery type tab for rates
    const [savingBonus, setSavingBonus] = useState(false)
    const [savingDealerCanSubmit, setSavingDealerCanSubmit] = useState(false)

    // User's own bank accounts
    const [userBankAccounts, setUserBankAccounts] = useState([])
    const [memberBankAccountId, setMemberBankAccountId] = useState(null)
    const [memberBanksByType, setMemberBanksByType] = useState({})
    const [savingBank, setSavingBank] = useState(false)

    useEffect(() => {
        if (dealer?.id) {
            fetchDealerInfo()
        }
    }, [dealer?.id])

    async function fetchDealerInfo() {
        setLoading(true)
        try {
            // Fetch dealer profile
            const { data: profileData } = await supabase
                .from('profiles')
                .select('*')
                .eq('id', dealer.id)
                .single()

            if (profileData) {
                setDealerProfile(profileData)
            }

            // Fetch dealer bank accounts & distinct lottery types offered by this dealer
            const [{ data: bankData }, { data: dealerRoundsData }] = await Promise.all([
                supabase
                    .from('dealer_bank_accounts')
                    .select('*')
                    .eq('dealer_id', dealer.id)
                    .order('is_default', { ascending: false }),
                supabase
                    .from('lottery_rounds')
                    .select('lottery_type')
                    .eq('dealer_id', dealer.id)
                    .is('dealer_deleted_at', null)
                    .order('created_at', { ascending: false })
                    .limit(200)
            ])

            if (bankData) {
                setDealerBankAccounts(bankData)
            }
            const offeredTypes = Array.from(new Set(
                (dealerRoundsData || [])
                    .map(r => normalizeBankLotteryKey(r.lottery_type))
                    .filter(Boolean)
            ))
            setDealerLotteryTypes(offeredTypes)

            // Fetch membership to get assigned_bank_account_id, member_bank_account_id, and per-type maps
            if (user?.id) {
                const { data: membershipData } = await supabase
                    .from('user_dealer_memberships')
                    .select('assigned_bank_account_id, member_bank_account_id, assigned_bank_accounts_by_type, member_bank_accounts_by_type')
                    .eq('user_id', user.id)
                    .eq('dealer_id', dealer.id)
                    .eq('status', 'active')
                    .maybeSingle()

                if (membershipData) {
                    setAssignedBankAccountId(membershipData.assigned_bank_account_id)
                    setAssignedBanksByType(membershipData.assigned_bank_accounts_by_type || {})
                    setMemberBankAccountId(membershipData.member_bank_account_id)
                    setMemberBanksByType(membershipData.member_bank_accounts_by_type || {})
                }

                // Fetch user's own bank accounts
                const { data: userBanks } = await supabase
                    .from('user_bank_accounts')
                    .select('*')
                    .eq('user_id', user.id)
                    .order('is_default', { ascending: false })
                    .order('created_at', { ascending: true })

                if (userBanks) {
                    setUserBankAccounts(userBanks)
                }
            }
        } catch (error) {
            console.error('Error fetching dealer info:', error)
        } finally {
            setLoading(false)
        }
    }

    // Available lottery tabs for this dealer (respects SuperAdmin allowed_lottery_types and excludes blocked types)
    const blockedLotteryTypes = (userSettings?.lottery_settings?._blocked_lottery_types || []).map(normalizeBankLotteryKey)
    const dealerAllowedKeys = Array.isArray(dealerProfile?.allowed_lottery_types) && dealerProfile.allowed_lottery_types.length > 0
        ? Array.from(new Set(dealerProfile.allowed_lottery_types.map(normalizeBankLotteryKey).filter(Boolean)))
        : null
    const explicitBankTypeKeys = Array.from(new Set([
        ...Object.keys(assignedBanksByType || {}),
        ...Object.keys(memberBanksByType || {})
    ].map(normalizeBankLotteryKey).filter(Boolean)))
    const candidateTypeKeys = dealerAllowedKeys
        ? dealerAllowedKeys
        : (dealerLotteryTypes.length > 0
            ? Array.from(new Set([...dealerLotteryTypes, ...explicitBankTypeKeys]))
            : BANK_LOTTERY_TABS.map(t => t.key))
    const availableBankTabs = BANK_LOTTERY_TABS.filter(
        t => candidateTypeKeys.includes(t.key) && !blockedLotteryTypes.includes(t.key)
    )
    const malayBankSubtitle = getMalaySubtitle(dealerProfile?.allowed_lottery_types)
    const effectiveBankTabs = (availableBankTabs.length > 0 ? availableBankTabs : BANK_LOTTERY_TABS).map(t => (
        t.key === 'malay' ? { ...t, subtitle: malayBankSubtitle } : t
    ))
    const activeBankTab = effectiveBankTabs.some(t => t.key === bankTab)
        ? bankTab
        : effectiveBankTabs[0].key
    const activeBankTabLabel = effectiveBankTabs.find(t => t.key === activeBankTab)?.label || activeBankTab

    // Resolve dealer bank & member bank for the active lottery tab
    const membershipSnapshot = {
        assigned_bank_account_id: assignedBankAccountId,
        assigned_bank_accounts_by_type: assignedBanksByType,
        member_bank_account_id: memberBankAccountId,
        member_bank_accounts_by_type: memberBanksByType
    }
    const primaryBank = resolveBankFromList(
        dealerBankAccounts,
        resolveAssignedDealerBankId(membershipSnapshot, activeBankTab)
    )
    const selectedMemberBankIdForTab = memberBanksByType?.[activeBankTab] || ''
    const currentMemberBank = resolveBankFromList(
        userBankAccounts,
        resolveAssignedMemberBankId(membershipSnapshot, activeBankTab)
    )

    // Update which user bank account is visible to this dealer for the active lottery type
    async function handleUpdateMemberBank(bankAccountId) {
        setSavingBank(true)
        try {
            const nextMap = buildUpdatedBankMap(memberBanksByType, activeBankTab, bankAccountId || null)
            const { error } = await supabase
                .from('user_dealer_memberships')
                .update({ member_bank_accounts_by_type: nextMap })
                .eq('user_id', user.id)
                .eq('dealer_id', dealer.id)
                .eq('status', 'active')

            if (error) throw error
            setMemberBanksByType(nextMap)
        } catch (error) {
            console.error('Error updating member bank by lottery type:', error)
        } finally {
            setSavingBank(false)
        }
    }

    // Commission and payout rates from user settings
    const commissionRates = userSettings?.commission_rates || {}
    const payoutRates = userSettings?.payout_rates || {}

    if (loading) {
        return (
            <div className="loading-state">
                <div className="spinner"></div>
            </div>
        )
    }

    // Default settings and labels for rates display
    const getDefaultSettings = () => ({
        thai: {
            bonusEnabled: false,
            'run_top': { commission: 15, payout: 3, bonus: 0 },
            'run_bottom': { commission: 15, payout: 4, bonus: 0 },
            'pak_top': { commission: 15, payout: 8, bonus: 0 },
            'pak_bottom': { commission: 15, payout: 6, bonus: 0 },
            '2_top': { commission: 15, payout: 65, bonus: 0 },
            '2_front': { commission: 15, payout: 65, bonus: 0 },
            '2_center': { commission: 15, payout: 65, bonus: 0 },
            '2_run': { commission: 15, payout: 10, bonus: 0 },
            '2_bottom': { commission: 15, payout: 65, bonus: 0 },
            '3_top': { commission: 30, payout: 550, bonus: 0 },
            '3_tod': { commission: 15, payout: 100, bonus: 0 },
            '3_bottom': { commission: 15, payout: 135, bonus: 0 },
            '4_float': { commission: 15, payout: 20, bonus: 0 },
            '5_float': { commission: 15, payout: 10, bonus: 0 }
        },
        lao: {
            bonusEnabled: false,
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
            'run_top': { commission: 15, payout: 3, bonus: 0 },
            'run_bottom': { commission: 15, payout: 4, bonus: 0 },
            'pak_top': { commission: 15, payout: 8, bonus: 0 },
            'pak_bottom': { commission: 15, payout: 6, bonus: 0 },
            '2_top': { commission: 15, payout: 65, bonus: 0 },
            '2_front': { commission: 15, payout: 65, bonus: 0 },
            '2_center': { commission: 15, payout: 65, bonus: 0 },
            '2_run': { commission: 15, payout: 10, bonus: 0 },
            '2_bottom': { commission: 15, payout: 65, bonus: 0 },
            '3_straight': { commission: 30, payout: 550, bonus: 0 },
            '3_tod_single': { commission: 15, payout: 100, bonus: 0 },
            '4_float': { commission: 15, payout: 20, bonus: 0 },
            '5_float': { commission: 15, payout: 10, bonus: 0 }
        },
        hanoi: {
            bonusEnabled: false,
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
            'run_top': { commission: 15, payout: 3, bonus: 0 },
            'run_bottom': { commission: 15, payout: 4, bonus: 0 },
            'pak_top': { commission: 15, payout: 8, bonus: 0 },
            'pak_bottom': { commission: 15, payout: 6, bonus: 0 },
            '2_top': { commission: 15, payout: 65, bonus: 0 },
            '2_front': { commission: 15, payout: 65, bonus: 0 },
            '2_center': { commission: 15, payout: 65, bonus: 0 },
            '2_run': { commission: 15, payout: 10, bonus: 0 },
            '2_bottom': { commission: 15, payout: 65, bonus: 0 },
            '3_straight': { commission: 30, payout: 550, bonus: 0 },
            '3_tod_single': { commission: 15, payout: 100, bonus: 0 },
            '4_float': { commission: 15, payout: 20, bonus: 0 },
            '5_float': { commission: 15, payout: 10, bonus: 0 }
        },
        stock: {
            bonusEnabled: false,
            'run_top': { commission: 10, payout: 3, bonus: 0 },
            'run_bottom': { commission: 10, payout: 4, bonus: 0 },
            'pak_top': { commission: 15, payout: 8, bonus: 0 },
            'pak_bottom': { commission: 15, payout: 6, bonus: 0 },
            '2_top': { commission: 15, payout: 65, bonus: 0 },
            '2_front': { commission: 15, payout: 65, bonus: 0 },
            '2_center': { commission: 15, payout: 65, bonus: 0 },
            '2_run': { commission: 15, payout: 10, bonus: 0 },
            '2_bottom': { commission: 15, payout: 65, bonus: 0 },
            '3_top': { commission: 30, payout: 550, bonus: 0 },
            '3_tod': { commission: 15, payout: 100, bonus: 0 },
            '4_float': { commission: 15, payout: 20, bonus: 0 },
            '5_float': { commission: 15, payout: 10, bonus: 0 }
        },
        malay: {
            bonusEnabled: false,
            '4_a1': { commission: 15, payout: 4500, bonus: 0 },
            '4_b1': { commission: 15, payout: 4500, bonus: 0 },
            '4_c1': { commission: 15, payout: 4500, bonus: 0 },
            '4_small': { commission: 15, payout: 3000, bonus: 0 },
            '4_big': { commission: 15, payout: 2000, bonus: 0 },
            'run_top': { commission: 10, payout: 3, bonus: 0 },
            'run_bottom': { commission: 10, payout: 4, bonus: 0 },
            'pak_top': { commission: 20, payout: 8, bonus: 0 },
            'pak_bottom': { commission: 20, payout: 6, bonus: 0 },
            '2_top': { commission: 20, payout: 70, bonus: 0 },
            '2_front': { commission: 20, payout: 70, bonus: 0 },
            '2_center': { commission: 20, payout: 70, bonus: 0 },
            '2_run': { commission: 20, payout: 10, bonus: 0 },
            '2_bottom': { commission: 20, payout: 70, bonus: 0 },
            '3_top': { commission: 20, payout: 550, bonus: 0 },
            '3_tod': { commission: 20, payout: 100, bonus: 0 },
            '4_float': { commission: 20, payout: 20, bonus: 0 },
            '5_float': { commission: 20, payout: 10, bonus: 0 }
        }
    })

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
            '4_float': '4 ตัวลอย',
            '5_float': '5 ตัวลอย'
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
            '3_straight': '3 ตัวตรง',
            '3_tod_single': '3 ตัวโต๊ด',
            '4_float': '4 ตัวลอย',
            '5_float': '5 ตัวลอย'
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
            '3_straight': '3 ตัวตรง',
            '3_tod_single': '3 ตัวโต๊ด',
            '4_float': '4 ตัวลอย',
            '5_float': '5 ตัวลอย'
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
            '4_float': '4 ตัวลอย',
            '5_float': '5 ตัวลอย'
        },
        malay: {
            '4_a1': '4 ตัว A1 (รางวัลที่ 1)',
            '4_b1': '4 ตัว B1 (รางวัลที่ 2)',
            '4_c1': '4 ตัว C1 (รางวัลที่ 3)',
            '4_small': '4 ตัวเล็ก (ล)',
            '4_big': '4 ตัวใหญ่ (ญ)',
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
            '3_tod': '3 ตัวโต๊ด',
            '4_float': '4 ตัวลอย',
            '5_float': '5 ตัวลอย'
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

    // Rates tabs filtered by dealer's allowed_lottery_types (SuperAdmin permission) and excluding member-blocked types
    const effectiveRatesTabs = effectiveBankTabs
    const activeRatesTab = effectiveRatesTabs.some(t => t.key === ratesTab)
        ? ratesTab
        : effectiveRatesTabs[0].key

    // Merge user settings with defaults
    const getMergedSettings = () => {
        const defaults = getDefaultSettings()
        if (!userSettings?.lottery_settings) return defaults

        const merged = { ...defaults }
        Object.keys(userSettings.lottery_settings).forEach(tab => {
            if (tab === '_blocked_lottery_types') return
            if (merged[tab]) {
                if (userSettings.lottery_settings[tab].bonusEnabled !== undefined) {
                    merged[tab].bonusEnabled = userSettings.lottery_settings[tab].bonusEnabled
                }
                if (userSettings.lottery_settings[tab].dealerCanSubmit !== undefined) {
                    merged[tab].dealerCanSubmit = userSettings.lottery_settings[tab].dealerCanSubmit
                }
                Object.keys(userSettings.lottery_settings[tab]).forEach(key => {
                    if (key === 'bonusEnabled' || key === 'dealerCanSubmit') return
                    if (merged[tab][key]) {
                        merged[tab][key] = { ...merged[tab][key], ...userSettings.lottery_settings[tab][key] }
                    }
                })
            }
        })
        return merged
    }

    const settings = getMergedSettings()

    // Save bonus settings (bonusEnabled + bonus %) to user_settings
    async function handleSaveBonusSettings(lotteryKey, bonusEnabled, bonusUpdates) {
        setSavingBonus(true)
        try {
            // Build updated lottery_settings preserving existing data
            const existingSettings = userSettings?.lottery_settings || {}
            const updatedTab = { ...existingSettings[lotteryKey], bonusEnabled }
            // Apply bonus % updates
            for (const [betKey, bonusVal] of Object.entries(bonusUpdates)) {
                if (updatedTab[betKey]) {
                    updatedTab[betKey] = { ...updatedTab[betKey], bonus: bonusVal }
                }
            }
            const newLotterySettings = { ...existingSettings, [lotteryKey]: updatedTab }

            const { error } = await supabase
                .from('user_settings')
                .upsert({
                    user_id: user.id,
                    dealer_id: dealer.id,
                    lottery_settings: newLotterySettings,
                    updated_at: new Date().toISOString()
                }, { onConflict: 'user_id, dealer_id' })

            if (error) throw error
            // Optimistically reflect in local state so UI updates immediately
            setUserSettings(prev => ({ ...(prev || {}), lottery_settings: newLotterySettings }))
        } catch (error) {
            console.error('Error saving bonus settings:', error)
        } finally {
            setSavingBonus(false)
        }
    }

    // Save dealerCanSubmit flag to user_settings.lottery_settings[lotteryKey]
    async function handleSaveDealerCanSubmit(lotteryKey, dealerCanSubmit) {
        setSavingDealerCanSubmit(true)
        try {
            const existingSettings = userSettings?.lottery_settings || {}
            const updatedTab = { ...existingSettings[lotteryKey], dealerCanSubmit }
            const newLotterySettings = { ...existingSettings, [lotteryKey]: updatedTab }

            const { error } = await supabase
                .from('user_settings')
                .upsert({
                    user_id: user.id,
                    dealer_id: dealer.id,
                    lottery_settings: newLotterySettings,
                    updated_at: new Date().toISOString()
                }, { onConflict: 'user_id, dealer_id' })

            if (error) throw error
            // Optimistically reflect in local state so UI updates immediately
            setUserSettings(prev => ({ ...(prev || {}), lottery_settings: newLotterySettings }))
        } catch (error) {
            console.error('Error saving dealerCanSubmit:', error)
        } finally {
            setSavingDealerCanSubmit(false)
        }
    }

    return (
        <div className="dealer-info-section">
            {/* Sub-tabs */}
            <div className="sub-tabs">
                {isOwnDealer ? (
                    // Own dealer tabs: งวดที่เปิด | ผลรางวัล | โปรไฟล์
                    <>
                        <button
                            className={`sub-tab-btn ${subTab === 'rounds' ? 'active' : ''}`}
                            onClick={() => setSubTab('rounds')}
                        >
                            <FiCalendar /> งวดที่เปิด
                        </button>
                        <button
                            className={`sub-tab-btn ${subTab === 'results' ? 'active' : ''}`}
                            onClick={() => setSubTab('results')}
                        >
                            <FiAward /> ผลรางวัล
                        </button>
                        <button
                            className={`sub-tab-btn ${subTab === 'profile' ? 'active' : ''}`}
                            onClick={() => setSubTab('profile')}
                        >
                            <FiUser /> โปรไฟล์
                        </button>
                    </>
                ) : (
                    // Other dealer tabs: งวดที่เปิด | ผลรางวัล | เจ้ามือ
                    <>
                        <button
                            className={`sub-tab-btn ${subTab === 'profile' ? 'active' : ''}`}
                            onClick={() => setSubTab('profile')}
                        >
                            <FiUser /> โปรไฟล์เจ้ามือ
                        </button>
                        <button
                            className={`sub-tab-btn ${subTab === 'rates' ? 'active' : ''}`}
                            onClick={() => setSubTab('rates')}
                        >
                            <FiDollarSign /> ค่าคอม/อัตราจ่าย
                        </button>
                    </>
                )}
            </div>

            {subTab === 'profile' ? (
                <>
                    {/* Dealer Info Card */}
                    <div className="profile-card card">
                        <div className="profile-header">
                            <div className="profile-avatar dealer-avatar">
                                <FiUser />
                            </div>
                            <div className="profile-info">
                                <h2>{dealerProfile?.full_name || dealer.full_name || 'ไม่ระบุชื่อ'}</h2>
                                <p className="email">{dealerProfile?.email || dealer.email}</p>
                                <span className="role-badge role-dealer">เจ้ามือ</span>
                            </div>
                        </div>
                    </div>

                    {/* Contact Info */}
                    <div className="profile-details card">
                        <h3>ข้อมูลติดต่อ</h3>
                        <div className="profile-info-list">
                            <div className="info-row">
                                <span className="info-label">ชื่อ</span>
                                <span className="info-value">{dealerProfile?.full_name || '-'}</span>
                            </div>
                            <div className="info-row">
                                <span className="info-label">อีเมล</span>
                                <span className="info-value">{dealerProfile?.email || '-'}</span>
                            </div>
                            <div className="info-row">
                                <span className="info-label">เบอร์โทร</span>
                                <span className="info-value">{dealerProfile?.phone || '-'}</span>
                            </div>
                        </div>
                    </div>

                    {/* Lottery Type Selector for Bank Accounts */}
                    <div className="profile-details card">
                        <h3 style={{ marginBottom: '0.65rem' }}>
                            <FiCreditCard style={{ verticalAlign: 'text-bottom', marginRight: '0.4rem' }} />
                            บัญชีธนาคารแยกตามประเภทหวย
                        </h3>
                        <div className="rates-tabs" style={{ marginBottom: '1rem' }}>
                            {effectiveBankTabs.map(tab => (
                                <button
                                    key={tab.key}
                                    type="button"
                                    className={`rates-tab ${activeBankTab === tab.key ? 'active' : ''}`}
                                    onClick={() => setBankTab(tab.key)}
                                    style={{
                                        display: 'inline-flex',
                                        flexDirection: 'column',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        lineHeight: 1.25
                                    }}
                                >
                                    <span>{tab.label}</span>
                                    {tab.subtitle && (
                                        <span style={{
                                            fontSize: '0.68rem',
                                            opacity: 0.78,
                                            fontWeight: 400,
                                            marginTop: '2px'
                                        }}>
                                            {tab.subtitle}
                                        </span>
                                    )}
                                </button>
                            ))}
                        </div>

                        {/* Dealer's Bank Account for Transfer */}
                        <div style={{ marginBottom: !isOwnDealer ? '1.25rem' : 0 }}>
                            <h4 style={{ fontSize: '0.95rem', marginBottom: '0.5rem', color: 'var(--color-primary)' }}>
                                บัญชีเจ้ามือ (สำหรับโอนเงิน - {activeBankTabLabel})
                            </h4>
                            {primaryBank ? (
                                <BankAccountCard bank={primaryBank} />
                            ) : (
                                <div className="empty-state small">
                                    <p>ยังไม่มีข้อมูลบัญชีธนาคาร</p>
                                </div>
                            )}
                        </div>

                        {/* My Bank Account visible to this dealer */}
                        {!isOwnDealer && (
                            <div style={{
                                paddingTop: '1rem',
                                borderTop: '1px solid var(--color-border)'
                            }}>
                                <h4 style={{ fontSize: '0.95rem', marginBottom: '0.5rem', color: 'var(--color-text)' }}>
                                    <FiCreditCard style={{ verticalAlign: 'text-bottom', marginRight: '0.35rem' }} />
                                    บัญชีของฉันที่เจ้ามือเห็น ({activeBankTabLabel})
                                </h4>
                                {userBankAccounts.length > 0 ? (
                                    <>
                                        {/* Current assigned bank display */}
                                        {currentMemberBank && (
                                            <div style={{ marginBottom: '0.75rem' }}>
                                                <BankAccountCard bank={currentMemberBank} />
                                            </div>
                                        )}

                                        {/* Dropdown to change */}
                                        <div style={{ marginTop: '0.5rem' }}>
                                            <label style={{
                                                display: 'block',
                                                color: 'var(--color-text-muted)',
                                                fontSize: '0.85rem',
                                                marginBottom: '0.35rem',
                                                fontWeight: 500
                                            }}>
                                                เลือกบัญชีรับเงินสำหรับ{activeBankTabLabel} (หากไม่ระบุจะใช้บัญชีหลัก):
                                            </label>
                                            <select
                                                className="form-input"
                                                value={selectedMemberBankIdForTab}
                                                onChange={(e) => handleUpdateMemberBank(e.target.value || null)}
                                                disabled={savingBank}
                                                style={{ width: '100%', fontSize: '0.9rem' }}
                                            >
                                                <option value="">ใช้บัญชีหลักของฉัน (Default)</option>
                                                {userBankAccounts.map(bank => (
                                                    <option key={bank.id} value={bank.id}>
                                                        {bank.bank_name} - {bank.bank_account}
                                                        {bank.is_default ? ' (หลัก)' : ''}
                                                    </option>
                                                ))}
                                            </select>
                                            {savingBank && (
                                                <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)', marginTop: '0.25rem', display: 'block' }}>
                                                    กำลังบันทึก...
                                                </span>
                                            )}
                                        </div>
                                    </>
                                ) : (
                                    <div className="empty-state small">
                                        <p style={{ color: 'var(--color-text-muted)' }}>
                                            ยังไม่มีบัญชีธนาคาร กรุณาเพิ่มบัญชีที่หน้าโปรไฟล์ก่อน
                                        </p>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                </>
            ) : (
                <>
                    {/* Commission and Payout Rates */}
                    <div className="rates-section card">
                        <h3><FiDollarSign /> ค่าคอมมิชชั่นและอัตราจ่าย</h3>
                        <p className="rates-description">อัตราที่เจ้ามือกำหนดให้กับคุณ</p>

                        {/* Lottery Type Tabs (filtered by dealer's allowed_lottery_types) */}
                        <div className="rates-tabs">
                            {effectiveRatesTabs.map(tab => (
                                <button
                                    key={tab.key}
                                    className={`rates-tab ${activeRatesTab === tab.key ? 'active' : ''}`}
                                    onClick={() => setRatesTab(tab.key)}
                                    style={{
                                        display: 'inline-flex',
                                        flexDirection: 'column',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        lineHeight: 1.25
                                    }}
                                >
                                    <span>{tab.label}</span>
                                    {tab.subtitle && (
                                        <span style={{
                                            fontSize: '0.68rem',
                                            opacity: 0.78,
                                            fontWeight: 400,
                                            marginTop: '2px'
                                        }}>
                                            {tab.subtitle}
                                        </span>
                                    )}
                                </button>
                            ))}
                        </div>

                        {/* 4 ตัวชุด Section for Lao or Hanoi */}
                        {(activeRatesTab === 'lao' || activeRatesTab === 'hanoi') && settings[activeRatesTab]?.['4_set'] && (
                            <div className="set-rates-section" style={{ marginBottom: '1.5rem' }}>
                                <h4 style={{ marginBottom: '0.75rem', color: 'var(--color-primary)', fontSize: '1rem' }}>
                                    4 ตัวชุด (ราคาชุดละ {settings[activeRatesTab]['4_set'].setPrice || 120} บาท)
                                </h4>
                                <div className="info-row" style={{ marginBottom: '0.75rem' }}>
                                    <span className="info-label">ค่าคอม:</span>
                                    <span className="info-value" style={{ fontWeight: 600, color: 'var(--color-primary)' }}>
                                        {settings[activeRatesTab]['4_set'].commission} ฿/ชุด
                                    </span>
                                </div>
                                <table className="rates-table">
                                    <thead>
                                        <tr>
                                            <th>ประเภทรางวัล</th>
                                            <th>เงินรางวัล</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {Object.entries(settings[activeRatesTab]['4_set'].prizes || {}).map(([prizeKey, prizeAmount]) => (
                                            <tr key={prizeKey}>
                                                <td className="type-cell">{SET_PRIZE_LABELS[prizeKey] || prizeKey}</td>
                                                <td className="rate-cell">
                                                    <span className="rate-value">{prizeAmount?.toLocaleString()}</span>
                                                    <span className="rate-unit">บาท/ชุด</span>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}

                        {/* Toggles row: Bonus + Dealer can submit */}
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '1rem', margin: '0.75rem 0' }}>
                            {/* Bonus Settings Toggle */}
                            <label
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '0.5rem',
                                    cursor: 'pointer',
                                    fontSize: '0.95rem',
                                    color: settings[activeRatesTab]?.bonusEnabled ? '#22c55e' : 'var(--color-text)'
                                }}
                                onClick={async (e) => {
                                    const newEnabled = !settings[activeRatesTab]?.bonusEnabled
                                    // Collect current bonus values
                                    const bonusUpdates = {}
                                    Object.entries(settings[activeRatesTab] || {}).forEach(([key, val]) => {
                                        if (key !== '4_set' && key !== 'bonusEnabled' && key !== 'dealerCanSubmit' && key !== 'returnExcessOnOverflow' && typeof val === 'object') {
                                            bonusUpdates[key] = val.bonus || 0
                                        }
                                    })
                                    await handleSaveBonusSettings(activeRatesTab, newEnabled, bonusUpdates)
                                }}
                            >
                                <input
                                    type="checkbox"
                                    checked={settings[activeRatesTab]?.bonusEnabled || false}
                                    readOnly
                                    style={{ width: '18px', height: '18px', accentColor: '#22c55e', cursor: 'pointer' }}
                                />
                                <FiGift style={{ color: settings[activeRatesTab]?.bonusEnabled ? '#22c55e' : 'var(--color-text-muted)' }} />
                                <span style={{ fontWeight: 500 }}>เปิดแถมเงินแทง</span>
                                {savingBonus && <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>กำลังบันทึก...</span>}
                            </label>

                            {/* Dealer can submit toggle */}
                            {(() => {
                                const canSubmit = settings[activeRatesTab]?.dealerCanSubmit !== false // default true
                                return (
                                    <label
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '0.5rem',
                                            cursor: 'pointer',
                                            fontSize: '0.95rem',
                                            color: canSubmit ? '#22c55e' : 'var(--color-text)'
                                        }}
                                        onClick={async () => {
                                            await handleSaveDealerCanSubmit(activeRatesTab, !canSubmit)
                                        }}
                                    >
                                        <input
                                            type="checkbox"
                                            checked={canSubmit}
                                            readOnly
                                            style={{ width: '18px', height: '18px', accentColor: '#22c55e', cursor: 'pointer' }}
                                        />
                                        <FiCheck style={{ color: canSubmit ? '#22c55e' : 'var(--color-text-muted)' }} />
                                        <span style={{ fontWeight: 500 }}>เจ้ามือคีย์แทนได้</span>
                                        {savingDealerCanSubmit && <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>กำลังบันทึก...</span>}
                                    </label>
                                )
                            })()}
                        </div>

                        {/* Regular Rates Table */}
                        <div className="rates-table-container">
                            <table className="rates-table">
                                <thead>
                                    <tr>
                                        <th>ประเภทเลข</th>
                                        <th>ค่าคอม</th>
                                        <th>อัตราจ่าย</th>
                                        {settings[activeRatesTab]?.bonusEnabled && <th>แถม</th>}
                                    </tr>
                                </thead>
                                <tbody>
                                    {Object.entries(settings[activeRatesTab] || {})
                                        .filter(([key, val]) => key !== '4_set' && key !== 'bonusEnabled' && key !== 'dealerCanSubmit' && key !== 'returnExcessOnOverflow' && typeof val === 'object' && val !== null)
                                        .map(([key, value]) => (
                                            <tr key={key}>
                                                <td className="type-cell">{BET_LABELS[activeRatesTab]?.[key] || key}</td>
                                                <td className="rate-cell">
                                                    <span className="rate-value">{value.commission}</span>
                                                    <span className="rate-unit">%</span>
                                                </td>
                                                <td className="rate-cell">
                                                    <span className="rate-value">{value.payout?.toLocaleString()}</span>
                                                    <span className="rate-unit">เท่า</span>
                                                </td>
                                                {settings[activeRatesTab]?.bonusEnabled && (
                                                    <td className="rate-cell">
                                                        <input
                                                            type="number"
                                                            value={value.bonus || 0}
                                                            onChange={async (e) => {
                                                                const newBonus = parseFloat(e.target.value) || 0
                                                                const bonusUpdates = {}
                                                                Object.entries(settings[activeRatesTab] || {}).forEach(([k, v]) => {
                                                                    if (k !== '4_set' && k !== 'bonusEnabled' && k !== 'dealerCanSubmit' && k !== 'returnExcessOnOverflow' && typeof v === 'object') {
                                                                        bonusUpdates[k] = k === key ? newBonus : (v.bonus || 0)
                                                                    }
                                                                })
                                                                await handleSaveBonusSettings(activeRatesTab, true, bonusUpdates)
                                                            }}
                                                            onFocus={(e) => e.target.select()}
                                                            style={{
                                                                width: '50px',
                                                                padding: '0.25rem 0.35rem',
                                                                textAlign: 'center',
                                                                border: '1px solid var(--color-border)',
                                                                borderRadius: '4px',
                                                                background: 'var(--color-surface)',
                                                                color: 'var(--color-text)',
                                                                fontSize: '0.85rem'
                                                            }}
                                                        />
                                                        <span className="rate-unit">%</span>
                                                    </td>
                                                )}
                                            </tr>
                                        ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </>
            )}
        </div>
    )
}
