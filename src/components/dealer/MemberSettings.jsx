import { useState, useEffect } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import { supabase } from '../../lib/supabase'
import {
    FiSettings,
    FiPackage,
    FiCheck,
    FiX,
    FiCreditCard,
    FiStar,
    FiRefreshCw,
    FiPlus
} from 'react-icons/fi'
import CopyButton from '../CopyButton'
import { THAI_BANKS } from '../../constants/bankConstants'
import { resolveBankFromList, normalizeBankLotteryKey, getMalaySubtitle } from '../../utils/bankAssignmentHelper'
import '../../pages/Dealer.css'
import '../../pages/SettingsTabs.css'

// Member Settings Component - With Lottery Type Tabs
// Refactored from UserSettingsModal to support inline rendering
export default function MemberSettings({
    member,
    dealerBankAccounts = [],
    allowedLotteryTypes = null,
    onUpdateBankByType,
    onUpdateMemberPayoutBankByType,
    onClose,
    isInline = false
}) {
    const { user } = useAuth()
    const { toast } = useToast()
    const [loading, setLoading] = useState(true)
    const [saving, setSaving] = useState(false)
    const [savedSuccess, setSavedSuccess] = useState(false)
    const [activeTab, setActiveTab] = useState('thai')

    // Default settings structure with commission and payout rates
    const getDefaultSettings = () => ({
        thai: {
            bonusEnabled: false,
            returnExcessOnOverflow: false,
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
            '3_bottom': { commission: 15, payout: 135, bonus: 0 },
            '4_float': { commission: 15, payout: 20, bonus: 0 },
            '5_float': { commission: 15, payout: 10, bonus: 0 }
        },
        lao: {
            bonusEnabled: false,
            returnExcessOnOverflow: false,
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
            'run_top': { commission: 10, payout: 3, bonus: 0 },
            'run_bottom': { commission: 10, payout: 4, bonus: 0 },
            'pak_top': { commission: 20, payout: 8, bonus: 0 },
            'pak_bottom': { commission: 20, payout: 6, bonus: 0 },
            '2_top': { commission: 20, payout: 70, bonus: 0 },
            '2_front': { commission: 20, payout: 70, bonus: 0 },
            '2_center': { commission: 20, payout: 70, bonus: 0 },
            '2_run': { commission: 20, payout: 10, bonus: 0 },
            '2_bottom': { commission: 20, payout: 70, bonus: 0 },
            '3_straight': { commission: 20, payout: 550, bonus: 0 },
            '3_tod_single': { commission: 20, payout: 100, bonus: 0 },
            '4_float': { commission: 20, payout: 20, bonus: 0 },
            '5_float': { commission: 20, payout: 10, bonus: 0 }
        },
        hanoi: {
            bonusEnabled: false,
            returnExcessOnOverflow: false,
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
            'run_top': { commission: 10, payout: 3, bonus: 0 },
            'run_bottom': { commission: 10, payout: 4, bonus: 0 },
            'pak_top': { commission: 20, payout: 8, bonus: 0 },
            'pak_bottom': { commission: 20, payout: 6, bonus: 0 },
            '2_top': { commission: 20, payout: 70, bonus: 0 },
            '2_front': { commission: 20, payout: 70, bonus: 0 },
            '2_center': { commission: 20, payout: 70, bonus: 0 },
            '2_run': { commission: 20, payout: 10, bonus: 0 },
            '2_bottom': { commission: 20, payout: 70, bonus: 0 },
            '3_straight': { commission: 20, payout: 550, bonus: 0 },
            '3_tod_single': { commission: 20, payout: 100, bonus: 0 },
            '4_float': { commission: 20, payout: 20, bonus: 0 },
            '5_float': { commission: 20, payout: 10, bonus: 0 }
        },
        stock: {
            bonusEnabled: false,
            returnExcessOnOverflow: false,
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
            returnExcessOnOverflow: false,
            '4_a1': { commission: 15, payout: 4500, bonus: 0 },
            '4_b1': { commission: 15, payout: 4500, bonus: 0 },
            '4_c1': { commission: 15, payout: 4500, bonus: 0 },
            '4_small': {
                commission: 15,
                payout: 3000,
                payout_a: 3000,
                payout_b: 2000,
                payout_c: 1000,
                bonus: 0
            },
            '4_big': {
                commission: 15,
                payout: 2000,
                payout_a: 2000,
                payout_b: 1000,
                payout_c: 500,
                payout_special: 250,
                payout_consolation: 75,
                bonus: 0
            },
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

    const [settings, setSettings] = useState(getDefaultSettings())
    const [blockedLotteryTypes, setBlockedLotteryTypes] = useState([])
    const [memberBankAccounts, setMemberBankAccounts] = useState(member?.member_bank_accounts || [])
    const [dealerBanksByType, setDealerBanksByType] = useState(member?.assigned_bank_accounts_by_type || {})
    const [memberBanksByType, setMemberBanksByType] = useState(member?.member_bank_accounts_by_type || {})
    const [aiSlipFallbackByType, setAiSlipFallbackByType] = useState(member?.ai_slip_fallback_by_type || {})
    const [savingAiSlipFallback, setSavingAiSlipFallback] = useState(false)
    const [loadingMemberBanks, setLoadingMemberBanks] = useState(false)
    const [savingBankKey, setSavingBankKey] = useState(null)
    const [showAddMemberBankForm, setShowAddMemberBankForm] = useState(false)
    const [addingMemberBank, setAddingMemberBank] = useState(false)
    const [newMemberBank, setNewMemberBank] = useState({
        bank_name: '',
        bank_account: '',
        account_name: ''
    })

    useEffect(() => {
        setDealerBanksByType(member?.assigned_bank_accounts_by_type || {})
        setMemberBanksByType(member?.member_bank_accounts_by_type || {})
        setAiSlipFallbackByType(member?.ai_slip_fallback_by_type || {})
        if (Array.isArray(member?.member_bank_accounts) && member.member_bank_accounts.length > 0) {
            setMemberBankAccounts(member.member_bank_accounts)
        }
    }, [member?.id, member?.assigned_bank_accounts_by_type, member?.member_bank_accounts_by_type, member?.ai_slip_fallback_by_type, member?.member_bank_accounts])

    async function fetchMemberBankAccounts() {
        if (!member?.id) return
        setLoadingMemberBanks(true)
        try {
            const [{ data: banksData }, { data: membershipData }] = await Promise.all([
                supabase
                    .from('user_bank_accounts')
                    .select('*')
                    .eq('user_id', member.id)
                    .order('is_default', { ascending: false })
                    .order('created_at', { ascending: true }),
                user?.id
                    ? supabase
                        .from('user_dealer_memberships')
                        .select('assigned_bank_accounts_by_type, member_bank_accounts_by_type, ai_slip_fallback_by_type')
                        .eq('dealer_id', user.id)
                        .eq('user_id', member.id)
                        .maybeSingle()
                    : Promise.resolve({ data: null })
            ])
            if (banksData) {
                setMemberBankAccounts(banksData)
            }
            if (membershipData) {
                if (membershipData.assigned_bank_accounts_by_type) {
                    setDealerBanksByType(membershipData.assigned_bank_accounts_by_type)
                }
                if (membershipData.member_bank_accounts_by_type) {
                    setMemberBanksByType(membershipData.member_bank_accounts_by_type)
                }
                if (membershipData.ai_slip_fallback_by_type) {
                    setAiSlipFallbackByType(membershipData.ai_slip_fallback_by_type)
                }
            }
        } catch (err) {
            console.error('Error fetching member bank accounts in MemberSettings:', err)
        } finally {
            setLoadingMemberBanks(false)
        }
    }

    useEffect(() => {
        fetchMemberBankAccounts()
    }, [member?.id, user?.id])

    const handleToggleAiSlipFallback = async (enabled) => {
        if (!user?.id || !member?.id) return
        const prevMap = { ...(aiSlipFallbackByType || {}) }
        const nextMap = { ...prevMap, [activeTab]: Boolean(enabled) }
        setAiSlipFallbackByType(nextMap)
        setSavingAiSlipFallback(true)
        try {
            const { error } = await supabase
                .from('user_dealer_memberships')
                .update({ ai_slip_fallback_by_type: nextMap })
                .eq('dealer_id', user.id)
                .eq('user_id', member.id)
            if (error) throw error
            toast?.success?.(enabled ? 'เปิดใช้ AI อ่านสลิปแทนเมื่อ SlipOK หมดแล้ว' : 'ปิดใช้ AI อ่านสลิปสำหรับหวยประเภทนี้แล้ว')
        } catch (err) {
            console.error('Error updating ai_slip_fallback_by_type:', err)
            setAiSlipFallbackByType(prevMap)
            toast?.error?.('บันทึกไม่สำเร็จ (กรุณารัน migration 295_add_ai_slip_fallback_by_type.sql ก่อน)')
        } finally {
            setSavingAiSlipFallback(false)
        }
    }

    const handleDealerBankChange = async (bankId) => {
        const nextVal = bankId || null
        setSavingBankKey('dealer')
        try {
            const nextMap = { ...(dealerBanksByType || {}) }
            if (nextVal) nextMap[activeTab] = nextVal
            else delete nextMap[activeTab]
            setDealerBanksByType(nextMap)
            if (onUpdateBankByType) {
                const ok = await onUpdateBankByType(activeTab, nextVal)
                if (!ok) setDealerBanksByType(member?.assigned_bank_accounts_by_type || {})
            }
        } finally {
            setSavingBankKey(null)
        }
    }

    const handleMemberPayoutBankChange = async (bankId) => {
        const nextVal = bankId || null
        setSavingBankKey('member')
        try {
            const nextMap = { ...(memberBanksByType || {}) }
            if (nextVal) nextMap[activeTab] = nextVal
            else delete nextMap[activeTab]
            setMemberBanksByType(nextMap)
            if (onUpdateMemberPayoutBankByType) {
                const ok = await onUpdateMemberPayoutBankByType(activeTab, nextVal)
                if (!ok) setMemberBanksByType(member?.member_bank_accounts_by_type || {})
            }
        } finally {
            setSavingBankKey(null)
        }
    }

    const handleDealerAddMemberBank = async () => {
        if (!member?.id) return
        const bankName = String(newMemberBank.bank_name || '').trim()
        const bankAccount = String(newMemberBank.bank_account || '').trim()
        const accountName = String(newMemberBank.account_name || '').trim()

        if (!bankName) {
            toast?.error('กรุณาเลือกธนาคาร')
            return
        }
        if (!bankAccount) {
            toast?.error('กรุณากรอกเลขที่บัญชี')
            return
        }

        const cleanDigits = bankAccount.replace(/[^0-9]/g, '')
        const isDuplicate = (memberBankAccounts || []).some(b => {
            const existingDigits = String(b.bank_account || '').replace(/[^0-9]/g, '')
            return existingDigits && cleanDigits && existingDigits === cleanDigits
        })
        if (isDuplicate) {
            toast?.error('สมาชิกมีเลขที่บัญชีนี้ในระบบแล้ว')
            return
        }

        setAddingMemberBank(true)
        try {
            const isFirstBank = (memberBankAccounts || []).length === 0
            const { data: inserted, error } = await supabase
                .from('user_bank_accounts')
                .insert({
                    user_id: member.id,
                    bank_name: bankName,
                    bank_account: bankAccount,
                    account_name: accountName || member.full_name || null,
                    is_default: isFirstBank
                })
                .select()
                .single()

            if (error) throw error

            setMemberBankAccounts(prev => [...(prev || []), inserted])
            setNewMemberBank({ bank_name: '', bank_account: '', account_name: '' })
            setShowAddMemberBankForm(false)
            toast?.success(`เพิ่มบัญชี ${bankName} ให้สมาชิกเรียบร้อยแล้ว`)

            // Auto-assign the newly added bank to the current lottery tab
            if (inserted?.id && onUpdateMemberPayoutBankByType) {
                await handleMemberPayoutBankChange(inserted.id)
            }
        } catch (err) {
            console.error('Error adding member bank account by dealer:', err)
            toast?.error('ไม่สามารถเพิ่มบัญชีให้สมาชิกได้: ' + (err.message || 'กรุณาตรวจสอบสิทธิ์ RLS'))
        } finally {
            setAddingMemberBank(false)
        }
    }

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
                    if (tab === '_blocked_lottery_types') return
                    if (merged[tab]) {
                        // Merge bonusEnabled flag
                        if (data.lottery_settings[tab].bonusEnabled !== undefined) {
                            merged[tab].bonusEnabled = data.lottery_settings[tab].bonusEnabled
                        }
                        // Merge returnExcessOnOverflow flag
                        if (data.lottery_settings[tab].returnExcessOnOverflow !== undefined) {
                            merged[tab].returnExcessOnOverflow = data.lottery_settings[tab].returnExcessOnOverflow
                        }
                        Object.keys(data.lottery_settings[tab]).forEach(key => {
                            if (key === 'bonusEnabled') return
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
                // Load blocked lottery types
                if (data.lottery_settings._blocked_lottery_types) {
                    setBlockedLotteryTypes(data.lottery_settings._blocked_lottery_types)
                }
            }
        } catch (error) {
            console.error('Error fetching user settings:', error)
        } finally {
            setLoading(false)
        }
    }

    async function handleSave() {
        setSaving(true)
        setSavedSuccess(false)
        try {
            const settingsToSave = { ...settings, _blocked_lottery_types: blockedLotteryTypes }
            const { error } = await supabase
                .from('user_settings')
                .upsert({
                    user_id: member.id,
                    dealer_id: user.id,
                    lottery_settings: settingsToSave,
                    updated_at: new Date().toISOString()
                }, { onConflict: 'user_id, dealer_id' })

            if (error) throw error

            // Immediate success feedback to user
            setSaving(false)
            setSavedSuccess(true)
            toast.success('บันทึกการตั้งค่าสำเร็จ')
            setTimeout(() => {
                setSavedSuccess(false)
            }, 3000)

            if (!isInline) onClose()

            // Sync commission for OPEN rounds only (asynchronous, non-blocking)
            syncOpenRoundsCommission(user.id, member.id, settingsToSave).catch(syncErr => {
                console.warn('Background sync open rounds commission error:', syncErr)
            })
        } catch (error) {
            console.error('Error saving user settings:', error)
            toast.error('เกิดข้อผิดพลาด: ' + error.message)
            setSaving(false)
        }
    }

    // Sync commission for active OPEN rounds only (non-blocking)
    async function syncOpenRoundsCommission(dealerId, memberId, settingsToSave) {
        if (!dealerId || !memberId || !settingsToSave) return
        try {
            // Only sync active OPEN rounds - do NOT touch closed or announced historical rounds
            const { data: openRounds } = await supabase
                .from('lottery_rounds')
                .select('id, lottery_type')
                .eq('dealer_id', dealerId)
                .eq('status', 'open')

            if (!openRounds || openRounds.length === 0) return

            const POSITION_MAP = {
                'front_top_1': 'pak_top', 'middle_top_1': 'pak_top', 'back_top_1': 'pak_top',
                'front_bottom_1': 'pak_bottom', 'back_bottom_1': 'pak_bottom',
                '2_spread': '2_center', '2_tang': '2_center',
                '2_teng': '2_run', '2_have': '2_run',
                '2_back': '2_top', '2_front_single': '2_front'
            }
            const LAO_MAP = { '3_top': '3_straight', '3_tod': '3_tod_single' }

            for (const r of openRounds) {
                const lKey = r.lottery_type === 'lao' ? 'lao' : r.lottery_type === 'hanoi' ? 'hanoi' : r.lottery_type === 'stock' ? 'stock' : 'thai'
                const tabSettings = settingsToSave[lKey]
                if (!tabSettings) continue

                const { data: memberSubs } = await supabase
                    .from('submissions')
                    .select('id, bet_type, amount')
                    .eq('round_id', r.id)
                    .eq('user_id', memberId)
                    .eq('is_deleted', false)

                if (memberSubs && memberSubs.length > 0) {
                    const updatePromises = memberSubs.map(sub => {
                        let sKey = POSITION_MAP[sub.bet_type] || sub.bet_type
                        if (lKey === 'lao' || lKey === 'hanoi') {
                            sKey = LAO_MAP[sKey] || sKey
                        }
                        const bSetting = tabSettings[sKey]
                        const amt = Number(sub.amount || 0)
                        let commAmt = 0
                        if (bSetting?.commission !== undefined) {
                            const isFixed = bSetting.isFixed || bSetting.isSet || sub.bet_type === '4_set' || sub.bet_type === '4_top'
                            commAmt = isFixed ? Number(bSetting.commission) : (amt * Number(bSetting.commission)) / 100
                        } else {
                            const defRate = sub.bet_type === '3_top' ? 30 : (sub.bet_type === 'run_top' || sub.bet_type === 'run_bottom') ? 10 : 15
                            commAmt = (amt * defRate) / 100
                        }
                        return supabase.from('submissions').update({ commission_amount: commAmt }).eq('id', sub.id)
                    })
                    await Promise.allSettled(updatePromises)
                }
            }
        } catch (err) {
            console.warn('Failed to sync open rounds commission:', err)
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

    const malaySubtitle = getMalaySubtitle(allowedLotteryTypes)
    const ALL_LOTTERY_TABS = [
        { key: 'thai', label: 'หวยไทย' },
        { key: 'lao', label: 'หวยลาว' },
        { key: 'hanoi', label: 'หวยฮานอย' },
        { key: 'malay', label: 'หวยมาเลย์', subtitle: malaySubtitle },
        { key: 'stock', label: 'หวยหุ้น' }
    ]

    const allowedTabKeys = Array.isArray(allowedLotteryTypes) && allowedLotteryTypes.length > 0
        ? new Set(allowedLotteryTypes.map(normalizeBankLotteryKey).filter(Boolean))
        : null

    const filteredTabs = allowedTabKeys
        ? ALL_LOTTERY_TABS.filter(tab => allowedTabKeys.has(tab.key))
        : ALL_LOTTERY_TABS

    const LOTTERY_TABS = filteredTabs.length > 0 ? filteredTabs : ALL_LOTTERY_TABS

    useEffect(() => {
        if (LOTTERY_TABS.length > 0 && !LOTTERY_TABS.some(t => t.key === activeTab)) {
            setActiveTab(LOTTERY_TABS[0].key)
        }
    }, [allowedLotteryTypes, activeTab])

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

                        {/* Per-Lottery-Type Bank Account Assignment (Dealer + Member) */}
                        {(() => {
                            const activeTabLabel = LOTTERY_TABS.find(t => t.key === activeTab)?.label || activeTab
                            const selectedDealerBankId = dealerBanksByType?.[activeTab] || ''
                            const effectiveDealerBankId = selectedDealerBankId || member?.assigned_bank_account_id || null
                            const defaultDealerBank = resolveBankFromList(dealerBankAccounts, null)
                            const effectiveDealerBank = resolveBankFromList(dealerBankAccounts, effectiveDealerBankId)

                            const selectedMemberBankId = memberBanksByType?.[activeTab] || ''
                            const effectiveMemberBankId = selectedMemberBankId || member?.member_bank_account_id || null
                            const defaultMemberBank = resolveBankFromList(memberBankAccounts, null)
                            const effectiveMemberBank = resolveBankFromList(memberBankAccounts, effectiveMemberBankId)

                            return (
                                <div style={{
                                    margin: '1rem 0',
                                    padding: '1rem 1.15rem',
                                    background: 'rgba(212, 175, 55, 0.06)',
                                    borderRadius: 'var(--radius-md)',
                                    border: '1px solid rgba(212, 175, 55, 0.25)'
                                }}>
                                    <div style={{
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                        gap: '0.5rem',
                                        marginBottom: '0.75rem',
                                        flexWrap: 'wrap'
                                    }}>
                                        <div style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '0.45rem',
                                            fontSize: '0.92rem',
                                            fontWeight: 600,
                                            color: 'var(--color-primary)'
                                        }}>
                                            <FiCreditCard />
                                            <span>บัญชีธนาคารสำหรับ{activeTabLabel} (แสดงในเว็บ &amp; LINE Bot /สรุป /ยอดรวม)</span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={fetchMemberBankAccounts}
                                            disabled={loadingMemberBanks}
                                            style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '0.3rem',
                                                padding: '0.25rem 0.6rem',
                                                fontSize: '0.76rem',
                                                background: 'rgba(255,255,255,0.06)',
                                                border: '1px solid var(--color-border)',
                                                borderRadius: '6px',
                                                color: 'var(--color-text-muted)',
                                                cursor: loadingMemberBanks ? 'not-allowed' : 'pointer'
                                            }}
                                            title="รีเฟรชรายการบัญชีสมาชิก"
                                        >
                                            <FiRefreshCw size={12} />
                                            <span>{loadingMemberBanks ? 'กำลังโหลด...' : 'รีเฟรช'}</span>
                                        </button>
                                    </div>

                                    <div style={{
                                        display: 'grid',
                                        gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                                        gap: '0.85rem'
                                    }}>
                                        {/* 1. Dealer Bank Account (Member -> Dealer) */}
                                        <div style={{
                                            padding: '0.85rem',
                                            background: 'rgba(255, 255, 255, 0.03)',
                                            borderRadius: '8px',
                                            border: '1px solid var(--color-border)'
                                        }}>
                                            <label style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '0.35rem',
                                                fontSize: '0.84rem',
                                                fontWeight: 600,
                                                color: 'var(--color-primary)',
                                                marginBottom: '0.4rem'
                                            }}>
                                                <FiStar size={13} />
                                                <span>บัญชีเจ้ามือ (ให้สมาชิกโอนชำระ)</span>
                                            </label>
                                            {dealerBankAccounts.length > 0 ? (
                                                <>
                                                    <select
                                                        className="form-input"
                                                        value={selectedDealerBankId}
                                                        onChange={(e) => handleDealerBankChange(e.target.value)}
                                                        disabled={savingBankKey === 'dealer' || !onUpdateBankByType}
                                                        style={{ width: '100%', fontSize: '0.86rem', padding: '0.55rem 0.75rem' }}
                                                    >
                                                        <option value="">
                                                            {defaultDealerBank
                                                                ? `ใช้บัญชีหลักของร้าน (${defaultDealerBank.bank_name} - ${defaultDealerBank.bank_account})`
                                                                : 'ใช้บัญชีหลักของร้าน (Default)'}
                                                        </option>
                                                        {dealerBankAccounts.map(bank => (
                                                            <option key={bank.id} value={bank.id}>
                                                                {bank.bank_name} - {bank.bank_account}
                                                                {bank.is_default ? ' (หลัก)' : ''}
                                                            </option>
                                                        ))}
                                                    </select>
                                                    {effectiveDealerBank && (
                                                        <div style={{
                                                            marginTop: '0.45rem',
                                                            fontSize: '0.78rem',
                                                            color: 'var(--color-text-muted)',
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'space-between',
                                                            gap: '0.4rem'
                                                        }}>
                                                            <span>
                                                                ใช้งาน: <strong style={{ color: 'var(--color-text)' }}>{effectiveDealerBank.bank_name}</strong>{' '}
                                                                <span style={{ fontFamily: 'monospace' }}>{effectiveDealerBank.bank_account}</span>
                                                            </span>
                                                            <CopyButton text={effectiveDealerBank.bank_account} size={12} />
                                                        </div>
                                                    )}
                                                </>
                                            ) : (
                                                <div style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>
                                                    ยังไม่มีบัญชีธนาคารของร้าน (เพิ่มได้ที่เมนูโปรไฟล์)
                                                </div>
                                            )}
                                        </div>

                                        {/* 2. Member Payout Bank Account (Dealer -> Member) */}
                                        <div style={{
                                            padding: '0.85rem',
                                            background: 'rgba(34, 197, 94, 0.04)',
                                            borderRadius: '8px',
                                            border: '1px solid rgba(34, 197, 94, 0.22)'
                                        }}>
                                            <div style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'space-between',
                                                gap: '0.5rem',
                                                marginBottom: '0.45rem'
                                            }}>
                                                <label style={{
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    gap: '0.35rem',
                                                    fontSize: '0.84rem',
                                                    fontWeight: 600,
                                                    color: '#22c55e',
                                                    margin: 0
                                                }}>
                                                    <FiCreditCard size={13} />
                                                    <span>บัญชีรับเงินรางวัล (ของสมาชิก)</span>
                                                </label>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setShowAddMemberBankForm(prev => !prev)
                                                        setNewMemberBank({
                                                            bank_name: '',
                                                            bank_account: '',
                                                            account_name: member?.full_name || ''
                                                        })
                                                    }}
                                                    style={{
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '0.25rem',
                                                        padding: '0.2rem 0.55rem',
                                                        fontSize: '0.75rem',
                                                        fontWeight: 600,
                                                        background: showAddMemberBankForm ? 'rgba(239, 68, 68, 0.15)' : 'rgba(34, 197, 94, 0.15)',
                                                        border: `1px solid ${showAddMemberBankForm ? 'rgba(239, 68, 68, 0.4)' : 'rgba(34, 197, 94, 0.4)'}`,
                                                        borderRadius: '6px',
                                                        color: showAddMemberBankForm ? '#f87171' : '#4ade80',
                                                        cursor: 'pointer'
                                                    }}
                                                >
                                                    {showAddMemberBankForm ? <FiX size={12} /> : <FiPlus size={12} />}
                                                    <span>{showAddMemberBankForm ? 'ปิด' : 'เพิ่มบัญชี'}</span>
                                                </button>
                                            </div>

                                            {showAddMemberBankForm && (
                                                <div style={{
                                                    marginBottom: '0.75rem',
                                                    padding: '0.75rem',
                                                    background: 'rgba(0, 0, 0, 0.22)',
                                                    borderRadius: '8px',
                                                    border: '1px solid rgba(34, 197, 94, 0.25)',
                                                    display: 'flex',
                                                    flexDirection: 'column',
                                                    gap: '0.5rem'
                                                }}>
                                                    <select
                                                        className="form-input"
                                                        value={newMemberBank.bank_name}
                                                        onChange={(e) => setNewMemberBank(prev => ({ ...prev, bank_name: e.target.value }))}
                                                        disabled={addingMemberBank}
                                                        style={{ width: '100%', fontSize: '0.84rem', padding: '0.45rem 0.65rem' }}
                                                    >
                                                        <option value="">-- เลือกธนาคาร --</option>
                                                        {THAI_BANKS.map(bank => (
                                                            <option key={bank} value={bank}>{bank}</option>
                                                        ))}
                                                    </select>
                                                    <input
                                                        type="text"
                                                        className="form-input"
                                                        placeholder="เลขที่บัญชี (เช่น 1234567890)"
                                                        value={newMemberBank.bank_account}
                                                        onChange={(e) => setNewMemberBank(prev => ({ ...prev, bank_account: e.target.value }))}
                                                        disabled={addingMemberBank}
                                                        style={{ width: '100%', fontSize: '0.84rem', padding: '0.45rem 0.65rem' }}
                                                    />
                                                    <input
                                                        type="text"
                                                        className="form-input"
                                                        placeholder="ชื่อบัญชี (ชื่อ-นามสกุล เจ้าของบัญชี)"
                                                        value={newMemberBank.account_name}
                                                        onChange={(e) => setNewMemberBank(prev => ({ ...prev, account_name: e.target.value }))}
                                                        disabled={addingMemberBank}
                                                        style={{ width: '100%', fontSize: '0.84rem', padding: '0.45rem 0.65rem' }}
                                                    />
                                                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.45rem', marginTop: '0.15rem' }}>
                                                        <button
                                                            type="button"
                                                            onClick={() => setShowAddMemberBankForm(false)}
                                                            disabled={addingMemberBank}
                                                            style={{
                                                                padding: '0.35rem 0.75rem',
                                                                fontSize: '0.78rem',
                                                                background: 'rgba(255,255,255,0.08)',
                                                                border: '1px solid var(--color-border)',
                                                                borderRadius: '6px',
                                                                color: 'var(--color-text-muted)',
                                                                cursor: 'pointer'
                                                            }}
                                                        >
                                                            ยกเลิก
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={handleDealerAddMemberBank}
                                                            disabled={addingMemberBank}
                                                            style={{
                                                                display: 'inline-flex',
                                                                alignItems: 'center',
                                                                gap: '0.3rem',
                                                                padding: '0.35rem 0.85rem',
                                                                fontSize: '0.78rem',
                                                                fontWeight: 600,
                                                                background: '#16a34a',
                                                                border: 'none',
                                                                borderRadius: '6px',
                                                                color: '#fff',
                                                                cursor: addingMemberBank ? 'not-allowed' : 'pointer'
                                                            }}
                                                        >
                                                            <FiCheck size={13} />
                                                            <span>{addingMemberBank ? 'กำลังบันทึก...' : 'บันทึกบัญชี'}</span>
                                                        </button>
                                                    </div>
                                                </div>
                                            )}

                                            {memberBankAccounts.length > 0 ? (
                                                <>
                                                    <select
                                                        className="form-input"
                                                        value={selectedMemberBankId}
                                                        onChange={(e) => handleMemberPayoutBankChange(e.target.value)}
                                                        disabled={savingBankKey === 'member' || !onUpdateMemberPayoutBankByType}
                                                        style={{ width: '100%', fontSize: '0.86rem', padding: '0.55rem 0.75rem' }}
                                                    >
                                                        <option value="">
                                                            {defaultMemberBank
                                                                ? `ใช้บัญชีหลักของสมาชิก (${defaultMemberBank.bank_name} - ${defaultMemberBank.bank_account})`
                                                                : 'ใช้บัญชีหลักของสมาชิก (Default)'}
                                                        </option>
                                                        {memberBankAccounts.map(bank => (
                                                            <option key={bank.id} value={bank.id}>
                                                                {bank.bank_name} - {bank.bank_account}
                                                                {bank.is_default ? ' (หลัก)' : ''}
                                                            </option>
                                                        ))}
                                                    </select>
                                                    {effectiveMemberBank && (
                                                        <div style={{
                                                            marginTop: '0.45rem',
                                                            fontSize: '0.78rem',
                                                            color: 'var(--color-text-muted)',
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'space-between',
                                                            gap: '0.4rem'
                                                        }}>
                                                            <span>
                                                                รับเงิน: <strong style={{ color: '#22c55e' }}>{effectiveMemberBank.bank_name}</strong>{' '}
                                                                <span style={{ fontFamily: 'monospace', color: '#22c55e', fontWeight: 600 }}>{effectiveMemberBank.bank_account}</span>
                                                                {effectiveMemberBank.account_name ? ` (${effectiveMemberBank.account_name})` : ''}
                                                            </span>
                                                            <CopyButton text={effectiveMemberBank.bank_account} size={12} />
                                                        </div>
                                                    )}
                                                </>
                                            ) : (
                                                <div style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>
                                                    สมาชิกยังไม่ได้เพิ่มบัญชีธนาคารในโปรไฟล์/LINE
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    {/* Per-Lottery-Type AI OCR Slip Fallback Toggle */}
                                    <div style={{
                                        marginTop: '0.85rem',
                                        paddingTop: '0.75rem',
                                        borderTop: '1px dashed rgba(212, 175, 55, 0.25)',
                                        display: 'flex',
                                        alignItems: 'flex-start',
                                        justifyContent: 'space-between',
                                        gap: '0.75rem'
                                    }}>
                                        <label style={{
                                            display: 'flex',
                                            alignItems: 'flex-start',
                                            gap: '0.55rem',
                                            cursor: savingAiSlipFallback ? 'wait' : 'pointer',
                                            userSelect: 'none',
                                            flex: 1
                                        }}>
                                            <input
                                                type="checkbox"
                                                checked={Boolean(aiSlipFallbackByType?.[activeTab])}
                                                disabled={savingAiSlipFallback}
                                                onChange={(e) => handleToggleAiSlipFallback(e.target.checked)}
                                                style={{
                                                    marginTop: '0.18rem',
                                                    width: '16px',
                                                    height: '16px',
                                                    accentColor: '#22c55e',
                                                    cursor: 'pointer',
                                                    flexShrink: 0
                                                }}
                                            />
                                            <div>
                                                <div style={{
                                                    fontSize: '0.85rem',
                                                    fontWeight: 600,
                                                    color: aiSlipFallbackByType?.[activeTab] ? '#22c55e' : 'var(--color-text)'
                                                }}>
                                                    🤖 อนุญาตใช้ AI อ่านสลิปแทนเมื่อโควต้า SlipOK หมด ({activeTabLabel})
                                                    {savingAiSlipFallback && (
                                                        <span style={{ marginLeft: '0.45rem', fontSize: '0.75rem', color: 'var(--color-text-muted)', fontWeight: 400 }}>
                                                            กำลังบันทึก...
                                                        </span>
                                                    )}
                                                </div>
                                                <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', marginTop: '0.15rem', lineHeight: 1.4 }}>
                                                    สำหรับสมาชิกที่ไว้ใจ: ระบบจะตรวจ SlipOK ก่อนเสมอ (ถ้ามี Key) หากโควต้า SlipOK หมดหรือไม่ได้ใส่ Key รวมถึงสลิปที่เจ้ามือโอนจ่ายสมาชิก จะใช้ AI ถอดข้อความจากสลิปเพื่อบันทึกชำระเงินอัตโนมัติ
                                                </div>
                                            </div>
                                        </label>
                                    </div>
                                </div>
                            )
                        })()}

                        {/* Settings Options Bar */}
                        <div style={{
                            display: 'flex',
                            flexWrap: 'wrap',
                            gap: '1.25rem',
                            margin: '1rem 0 1.25rem',
                            padding: '0.85rem 1.25rem',
                            background: 'rgba(255, 255, 255, 0.03)',
                            borderRadius: 'var(--radius-md)',
                            border: '1px solid var(--color-border)',
                            alignItems: 'center'
                        }}>
                            {/* 1. อนุญาติให้ส่งเลข ประเภทหวยนั้นที่ตั้งค่า */}
                            <label
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '0.5rem',
                                    cursor: 'pointer',
                                    fontSize: '0.95rem',
                                    color: !blockedLotteryTypes.includes(activeTab) ? '#22c55e' : '#ef4444',
                                    margin: 0
                                }}
                            >
                                <input
                                    type="checkbox"
                                    checked={!blockedLotteryTypes.includes(activeTab)}
                                    onChange={(e) => {
                                        setBlockedLotteryTypes(prev => 
                                            e.target.checked 
                                                ? prev.filter(t => t !== activeTab)
                                                : [...prev, activeTab]
                                        )
                                    }}
                                    style={{ width: '18px', height: '18px', accentColor: '#22c55e', cursor: 'pointer' }}
                                />
                                <span style={{ fontWeight: 500 }}>
                                    อนุญาตให้ส่งเลข
                                </span>
                            </label>

                            {/* 2. เพิ่มเปอร์เซนต์แถม */}
                            <label
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '0.5rem',
                                    cursor: 'pointer',
                                    fontSize: '0.95rem',
                                    color: settings[activeTab]?.bonusEnabled ? '#22c55e' : 'var(--color-text-muted)',
                                    margin: 0
                                }}
                            >
                                <input
                                    type="checkbox"
                                    checked={settings[activeTab]?.bonusEnabled || false}
                                    onChange={(e) => {
                                        setSettings(prev => ({
                                            ...prev,
                                            [activeTab]: {
                                                ...prev[activeTab],
                                                bonusEnabled: e.target.checked
                                            }
                                        }))
                                    }}
                                    style={{ width: '18px', height: '18px', accentColor: '#22c55e', cursor: 'pointer' }}
                                />
                                <span style={{ fontWeight: 500 }}>เพิ่มเปอร์เซนต์แถม</span>
                            </label>

                            {/* 3. คืนเลขเกินลิมิต */}
                            <label
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '0.5rem',
                                    cursor: 'pointer',
                                    fontSize: '0.95rem',
                                    color: settings[activeTab]?.returnExcessOnOverflow ? '#eab308' : 'var(--color-text-muted)',
                                    margin: 0
                                }}
                            >
                                <input
                                    type="checkbox"
                                    checked={settings[activeTab]?.returnExcessOnOverflow || false}
                                    onChange={(e) => {
                                        setSettings(prev => ({
                                            ...prev,
                                            [activeTab]: {
                                                ...prev[activeTab],
                                                returnExcessOnOverflow: e.target.checked
                                            }
                                        }))
                                    }}
                                    style={{ width: '18px', height: '18px', accentColor: '#eab308', cursor: 'pointer' }}
                                />
                                <span style={{ fontWeight: 500 }}>คืนเลขเกินลิมิต</span>
                            </label>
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

                        {/* Malay 4D Multi-Tier Payout Settings (4 ตัวเล็ก ล & 4 ตัวใหญ่ ญ) */}
                        {activeTab === 'malay' && settings.malay && (
                            <div className="set-settings-section" style={{ marginBottom: '1rem' }}>
                                <div className="section-header" style={{ marginBottom: '0.75rem' }}>
                                    <FiPackage /> อัตราจ่ายหวยมาเลย์ 4 ตัว (ใช้ร่วมกันทั้ง Magnum / Toto / Da Ma Cai)
                                </div>

                                {/* 4 ตัวเล็ก (ล) — 3 tiers */}
                                <div style={{ marginBottom: '1rem', padding: '0.75rem', borderRadius: '8px', background: 'rgba(255,255,255,0.03)', border: '1px solid var(--color-border)' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                                        <strong style={{ color: 'var(--color-primary)' }}>4 ตัวเล็ก (ล / ชล) — ตรวจ 3 รางวัลใหญ่</strong>
                                        <div className="input-group" style={{ width: 'auto' }}>
                                            <span className="input-suffix" style={{ marginRight: '0.35rem' }}>ค่าคอม</span>
                                            <input
                                                type="number"
                                                className="form-input small"
                                                style={{ width: '72px' }}
                                                value={settings.malay['4_small']?.commission ?? 15}
                                                onChange={e => updateSetting('malay', '4_small', 'commission', e.target.value)}
                                                onKeyDown={handleSettingsInputKeyDown}
                                                onFocus={handleSettingsInputFocus}
                                            />
                                            <span className="input-suffix">%</span>
                                        </div>
                                    </div>
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '0.5rem' }}>
                                        {[
                                            { field: 'payout_a', label: 'รางวัลที่ 1 (A)', fallback: 3000 },
                                            { field: 'payout_b', label: 'รางวัลที่ 2 (B)', fallback: 2000 },
                                            { field: 'payout_c', label: 'รางวัลที่ 3 (C)', fallback: 1000 }
                                        ].map(({ field, label, fallback }) => (
                                            <div key={field}>
                                                <label style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', display: 'block', marginBottom: '0.2rem' }}>{label}</label>
                                                <div className="input-group">
                                                    <input
                                                        type="number"
                                                        className="form-input small"
                                                        value={settings.malay['4_small']?.[field] ?? fallback}
                                                        onChange={e => {
                                                            const val = Number(e.target.value)
                                                            updateSetting('malay', '4_small', field, val)
                                                            if (field === 'payout_a') updateSetting('malay', '4_small', 'payout', val)
                                                        }}
                                                        onKeyDown={handleSettingsInputKeyDown}
                                                        onFocus={handleSettingsInputFocus}
                                                    />
                                                    <span className="input-suffix">เท่า</span>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>

                                {/* 4 ตัวใหญ่ (ญ) — 5 tiers */}
                                <div style={{ padding: '0.75rem', borderRadius: '8px', background: 'rgba(255,255,255,0.03)', border: '1px solid var(--color-border)' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                                        <strong style={{ color: 'var(--color-primary)' }}>4 ตัวใหญ่ (ญ / ชญ) — ตรวจครบ 23 รางวัล</strong>
                                        <div className="input-group" style={{ width: 'auto' }}>
                                            <span className="input-suffix" style={{ marginRight: '0.35rem' }}>ค่าคอม</span>
                                            <input
                                                type="number"
                                                className="form-input small"
                                                style={{ width: '72px' }}
                                                value={settings.malay['4_big']?.commission ?? 15}
                                                onChange={e => updateSetting('malay', '4_big', 'commission', e.target.value)}
                                                onKeyDown={handleSettingsInputKeyDown}
                                                onFocus={handleSettingsInputFocus}
                                            />
                                            <span className="input-suffix">%</span>
                                        </div>
                                    </div>
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))', gap: '0.5rem' }}>
                                        {[
                                            { field: 'payout_a', label: 'รางวัลที่ 1 (A)', fallback: 2000 },
                                            { field: 'payout_b', label: 'รางวัลที่ 2 (B)', fallback: 1000 },
                                            { field: 'payout_c', label: 'รางวัลที่ 3 (C)', fallback: 500 },
                                            { field: 'payout_special', label: 'รางวัลพิเศษ (10)', fallback: 250 },
                                            { field: 'payout_consolation', label: 'รางวัลปลอบใจ (10)', fallback: 75 }
                                        ].map(({ field, label, fallback }) => (
                                            <div key={field}>
                                                <label style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', display: 'block', marginBottom: '0.2rem' }}>{label}</label>
                                                <div className="input-group">
                                                    <input
                                                        type="number"
                                                        className="form-input small"
                                                        value={settings.malay['4_big']?.[field] ?? fallback}
                                                        onChange={e => {
                                                            const val = Number(e.target.value)
                                                            updateSetting('malay', '4_big', field, val)
                                                            if (field === 'payout_a') updateSetting('malay', '4_big', 'payout', val)
                                                        }}
                                                        onKeyDown={handleSettingsInputKeyDown}
                                                        onFocus={handleSettingsInputFocus}
                                                    />
                                                    <span className="input-suffix">เท่า</span>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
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
                                        {settings[activeTab]?.bonusEnabled && <th>+% แถม</th>}
                                    </tr>
                                </thead>
                                <tbody>
                                    {Object.entries(settings[activeTab] || {})
                                        .filter(([key]) => key !== '4_set' && key !== '4_small' && key !== '4_big' && key !== 'bonusEnabled' && key !== 'returnExcessOnOverflow')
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
                                                {settings[activeTab]?.bonusEnabled && (
                                                    <td>
                                                        <div className="input-group">
                                                            <input
                                                                type="number"
                                                                className="form-input small"
                                                                value={value.bonus || 0}
                                                                onChange={e => updateSetting(activeTab, key, 'bonus', e.target.value)}
                                                                onKeyDown={handleSettingsInputKeyDown}
                                                                onFocus={handleSettingsInputFocus}
                                                            />
                                                            <span className="input-suffix">%</span>
                                                        </div>
                                                    </td>
                                                )}
                                            </tr>
                                        ))}
                                </tbody>
                            </table>
                        </div>

                        {/* Save Button - Inline mode only */}
                        {isInline && (
                            <div className="settings-footer" style={{ marginTop: '1.5rem', paddingTop: '1rem', borderTop: '1px solid var(--color-border)', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '0.75rem' }}>
                                {savedSuccess && (
                                    <span style={{ color: '#10b981', fontSize: '0.85rem', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                                        <FiCheck size={16} /> บันทึกการตั้งค่าสำเร็จแล้ว
                                    </span>
                                )}
                                <button
                                    className={`btn ${savedSuccess ? 'btn-success' : 'btn-primary'}`}
                                    onClick={handleSave}
                                    disabled={loading || saving}
                                    style={{ 
                                        minWidth: '180px',
                                        background: savedSuccess ? '#10b981' : undefined,
                                        borderColor: savedSuccess ? '#10b981' : undefined,
                                        color: savedSuccess ? '#fff' : undefined,
                                        transition: 'all 0.2s ease'
                                    }}
                                >
                                    {saving ? 'กำลังบันทึก...' : savedSuccess ? <><FiCheck /> บันทึกสำเร็จแล้ว</> : <><FiCheck /> บันทึกการตั้งค่า</>}
                                </button>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {!isInline && (
                <div className="modal-footer" style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '0.75rem' }}>
                    {savedSuccess && (
                        <span style={{ color: '#10b981', fontSize: '0.85rem', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                            <FiCheck size={16} /> บันทึกการตั้งค่าสำเร็จแล้ว
                        </span>
                    )}
                    <button className="btn btn-secondary" onClick={onClose}>
                        ยกเลิก
                    </button>
                    <button
                        className={`btn ${savedSuccess ? 'btn-success' : 'btn-primary'}`}
                        onClick={handleSave}
                        disabled={loading || saving}
                        style={{
                            background: savedSuccess ? '#10b981' : undefined,
                            borderColor: savedSuccess ? '#10b981' : undefined,
                            color: savedSuccess ? '#fff' : undefined,
                            transition: 'all 0.2s ease'
                        }}
                    >
                        {saving ? 'กำลังบันทึก...' : savedSuccess ? <><FiCheck /> บันทึกสำเร็จแล้ว</> : <><FiCheck /> บันทึกการตั้งค่า</>}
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

