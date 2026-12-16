import { useState, useEffect } from 'react'
import { useToast } from '../../contexts/ToastContext'
import { supabase } from '../../lib/supabase'
import ChangePasswordModal from '../ChangePasswordModal'
import { confirmDialog } from '../../utils/confirmDialog'
import {
    FiUser,
    FiEdit2,
    FiPackage,
    FiAlertCircle,
    FiSave,
    FiLock,
    FiPlus,
    FiStar,
    FiTrash2,
    FiCheck,
    FiX,
    FiSettings,
    FiCreditCard
} from 'react-icons/fi'
import '../../pages/Dealer.css'
import '../../pages/SettingsTabs.css'
import CopyButton from '../CopyButton'
import { THAI_BANKS } from '../../constants/bankConstants'

// Dealer Profile Tab Component
export default function DealerProfileTab({ user, profile, subscription, formatDate, onBankAccountsChange }) {
    const [isEditingInfo, setIsEditingInfo] = useState(false)
    const [isEditingInterpretation, setIsEditingInterpretation] = useState(false)
    const [saving, setSaving] = useState(false)
    const [bankAccounts, setBankAccounts] = useState([])
    const [loadingBanks, setLoadingBanks] = useState(true)
    const [showAddBankModal, setShowAddBankModal] = useState(false)
    const [editingBank, setEditingBank] = useState(null)
    const [toast, setToast] = useState(null)
    const [showPasswordModal, setShowPasswordModal] = useState(false)
    const [activeSettingsTab, setActiveSettingsTab] = useState('info')

    // Local profile data
    const [profileData, setProfileData] = useState({
        full_name: profile?.full_name || '',
        phone: profile?.phone || '',
        role: profile?.role || 'dealer',
        x_separator_behavior: profile?.x_separator_behavior || 'revert',
        hyphen_separator_behavior: profile?.hyphen_separator_behavior || 'equal',
        three_digit_perm_mode: profile?.three_digit_perm_mode || 'literal',
        asterisk_separator_behavior: profile?.asterisk_separator_behavior || 'revert'
    })
    const [formData, setFormData] = useState({
        full_name: profile?.full_name || '',
        phone: profile?.phone || '',
        x_separator_behavior: profile?.x_separator_behavior || 'revert',
        hyphen_separator_behavior: profile?.hyphen_separator_behavior || 'equal',
        three_digit_perm_mode: profile?.three_digit_perm_mode || 'literal',
        asterisk_separator_behavior: profile?.asterisk_separator_behavior || 'revert'
    })

    // Bank form data
    const [bankFormData, setBankFormData] = useState({
        bank_name: '',
        bank_account: '',
        account_name: '',
        is_default: false
    })

    const bankOptions = THAI_BANKS

    // Update local state when profile prop changes
    useEffect(() => {
        if (profile) {
            setProfileData({
                full_name: profile.full_name || '',
                phone: profile.phone || '',
                role: profile.role || 'dealer',
                x_separator_behavior: profile.x_separator_behavior || 'revert',
                hyphen_separator_behavior: profile.hyphen_separator_behavior || 'equal',
                three_digit_perm_mode: profile.three_digit_perm_mode || 'literal',
                asterisk_separator_behavior: profile.asterisk_separator_behavior || 'revert'
            })
            setFormData({
                full_name: profile.full_name || '',
                phone: profile.phone || '',
                x_separator_behavior: profile.x_separator_behavior || 'revert',
                hyphen_separator_behavior: profile.hyphen_separator_behavior || 'equal',
                three_digit_perm_mode: profile.three_digit_perm_mode || 'literal',
                asterisk_separator_behavior: profile.asterisk_separator_behavior || 'revert'
            })
        }
    }, [profile])

    // Fetch bank accounts on mount
    useEffect(() => {
        fetchBankAccounts()
    }, [user?.id])

    // Auto-hide toast
    useEffect(() => {
        if (toast) {
            const timer = setTimeout(() => setToast(null), 3000)
            return () => clearTimeout(timer)
        }
    }, [toast])

    async function fetchBankAccounts() {
        if (!user?.id) return
        setLoadingBanks(true)
        try {
            const { data, error } = await supabase
                .from('dealer_bank_accounts')
                .select('*')
                .eq('dealer_id', user.id)
                .order('is_default', { ascending: false })
                .order('created_at', { ascending: true })

            if (!error) {
                setBankAccounts(data || [])
            }
        } catch (error) {
            console.error('Error fetching bank accounts:', error)
        } finally {
            setLoadingBanks(false)
        }
    }

    // Save personal info changes
    async function handleSaveInfo() {
        setSaving(true)
        try {
            const { error } = await supabase
                .from('profiles')
                .update({
                    full_name: formData.full_name,
                    phone: formData.phone
                })
                .eq('id', user.id)

            if (error) throw error

            setProfileData({
                ...profileData,
                full_name: formData.full_name,
                phone: formData.phone
            })

            setIsEditingInfo(false)
            setToast({ type: 'success', message: 'บันทึกข้อมูลส่วนตัวสำเร็จ!' })
        } catch (error) {
            console.error('Error saving profile info:', error)
            setToast({ type: 'error', message: 'เกิดข้อผิดพลาด: ' + error.message })
        } finally {
            setSaving(false)
        }
    }

    // Save symbol interpretation settings
    async function handleSaveInterpretation() {
        setSaving(true)
        try {
            const { error } = await supabase
                .from('profiles')
                .update({
                    x_separator_behavior: formData.x_separator_behavior,
                    hyphen_separator_behavior: formData.hyphen_separator_behavior,
                    three_digit_perm_mode: formData.three_digit_perm_mode,
                    asterisk_separator_behavior: formData.asterisk_separator_behavior
                })
                .eq('id', user.id)

            if (error) throw error

            setProfileData({
                ...profileData,
                x_separator_behavior: formData.x_separator_behavior,
                hyphen_separator_behavior: formData.hyphen_separator_behavior,
                three_digit_perm_mode: formData.three_digit_perm_mode,
                asterisk_separator_behavior: formData.asterisk_separator_behavior
            })

            setIsEditingInterpretation(false)
            setToast({ type: 'success', message: 'บันทึกการตีความสัญลักษณ์สำเร็จ!' })
        } catch (error) {
            console.error('Error saving interpretation settings:', error)
            setToast({ type: 'error', message: 'เกิดข้อผิดพลาด: ' + error.message })
        } finally {
            setSaving(false)
        }
    }

    // Add or update bank account
    async function handleSaveBank() {
        setSaving(true)
        try {
            if (editingBank) {
                const shouldBeDefault = bankFormData.is_default
                if (shouldBeDefault) {
                    const { error: resetError } = await supabase
                        .from('dealer_bank_accounts')
                        .update({ is_default: false })
                        .eq('dealer_id', user.id)
                        .neq('id', editingBank.id)
                    if (resetError) throw resetError
                }

                // Update existing
                const { error } = await supabase
                    .from('dealer_bank_accounts')
                    .update({
                        bank_name: bankFormData.bank_name,
                        bank_account: bankFormData.bank_account,
                        account_name: bankFormData.account_name,
                        is_default: shouldBeDefault
                    })
                    .eq('id', editingBank.id)
                    .eq('dealer_id', user.id)

                if (error) throw error
                setToast({ type: 'success', message: 'แก้ไขบัญชีสำเร็จ!' })
            } else {
                // Insert new - set as default if first account
                const isFirst = bankAccounts.length === 0
                const shouldBeDefault = isFirst ? true : bankFormData.is_default

                if (shouldBeDefault && !isFirst) {
                    const { error: resetError } = await supabase
                        .from('dealer_bank_accounts')
                        .update({ is_default: false })
                        .eq('dealer_id', user.id)
                    if (resetError) throw resetError
                }

                const { error } = await supabase
                    .from('dealer_bank_accounts')
                    .insert({
                        dealer_id: user.id,
                        bank_name: bankFormData.bank_name,
                        bank_account: bankFormData.bank_account,
                        account_name: bankFormData.account_name,
                        is_default: shouldBeDefault
                    })

                if (error) throw error
                setToast({ type: 'success', message: 'เพิ่มบัญชีสำเร็จ!' })
            }

            setShowAddBankModal(false)
            setEditingBank(null)
            setBankFormData({ bank_name: '', bank_account: '', account_name: '', is_default: false })
            await fetchBankAccounts()
            onBankAccountsChange?.()
        } catch (error) {
            console.error('Error saving bank:', error)
            setToast({ type: 'error', message: 'เกิดข้อผิดพลาด: ' + error.message })
        } finally {
            setSaving(false)
        }
    }

    // Delete bank account
    async function handleDeleteBank(bankId) {
        if (!(await confirmDialog({ title: 'ยืนยันการลบ', message: 'ต้องการลบบัญชีนี้?', confirmText: 'ลบเลย' }))) return

        try {
            const targetBank = bankAccounts.find(b => b.id === bankId)
            const remaining = bankAccounts.filter(b => b.id !== bankId)

            const { error } = await supabase
                .from('dealer_bank_accounts')
                .delete()
                .eq('id', bankId)
                .eq('dealer_id', user.id)

            if (error) throw error

            // If we deleted the only default account and others remain, promote the first remaining account
            if (targetBank?.is_default && remaining.length > 0 && !remaining.some(b => b.is_default)) {
                await supabase
                    .from('dealer_bank_accounts')
                    .update({ is_default: true })
                    .eq('id', remaining[0].id)
                    .eq('dealer_id', user.id)
            }

            setToast({ type: 'success', message: 'ลบบัญชีสำเร็จ!' })
            await fetchBankAccounts()
            onBankAccountsChange?.()
        } catch (error) {
            console.error('Error deleting bank:', error)
            setToast({ type: 'error', message: 'เกิดข้อผิดพลาด: ' + error.message })
        }
    }

    // Set as default (strictly single default per dealer)
    async function handleSetDefault(bankId) {
        try {
            const { error: resetError } = await supabase
                .from('dealer_bank_accounts')
                .update({ is_default: false })
                .eq('dealer_id', user.id)
                .neq('id', bankId)

            if (resetError) throw resetError

            const { error } = await supabase
                .from('dealer_bank_accounts')
                .update({ is_default: true })
                .eq('id', bankId)
                .eq('dealer_id', user.id)

            if (error) throw error
            setToast({ type: 'success', message: 'ตั้งเป็นบัญชีหลัก (ค่าเริ่มต้น) สำเร็จ!' })
            await fetchBankAccounts()
            onBankAccountsChange?.()
        } catch (error) {
            console.error('Error setting default:', error)
            setToast({ type: 'error', message: 'เกิดข้อผิดพลาด: ' + error.message })
        }
    }

    // Open edit modal
    function openEditBank(bank) {
        setEditingBank(bank)
        setBankFormData({
            bank_name: bank.bank_name,
            bank_account: bank.bank_account,
            account_name: bank.account_name || '',
            is_default: bank.is_default
        })
        setShowAddBankModal(true)
    }

    // Open add modal
    function openAddBank() {
        setEditingBank(null)
        setBankFormData({ bank_name: '', bank_account: '', account_name: '', is_default: false })
        setShowAddBankModal(true)
    }

    return (
        <div className="profile-section">
            {/* Profile Header Card */}
            <div className="profile-card card">
                <div className="profile-header">
                    <div className="profile-avatar">
                        <FiUser />
                    </div>
                    <div className="profile-info">
                        <h2>{profileData.full_name || 'ไม่ระบุชื่อ'}</h2>
                        <p className="email">{user?.email}</p>
                        <div className="profile-badges">
                            <span className={`role-badge role-${profileData.role}`}>
                                {profileData.role === 'dealer' ? 'เจ้ามือ' :
                                    profileData.role === 'superadmin' ? 'Admin' : 'สมาชิก'}
                            </span>
                        </div>
                    </div>
                </div>

                {/* Subscription/Package Info */}
                <div className="subscription-status-inline">
                    <div className="sub-icon">
                        <FiPackage />
                    </div>
                    <div className="sub-info">
                        {subscription?.subscription_packages ? (
                            <>
                                <div className="sub-name">
                                    {subscription.subscription_packages.name}
                                    {subscription.is_trial && (
                                        <span className="trial-badge">ทดลองใช้</span>
                                    )}
                                </div>
                                <div className="sub-details">
                                    <span className={`sub-status status-${subscription.status}`}>
                                        {subscription.status === 'active' ? 'ใช้งานอยู่' :
                                            subscription.status === 'trial' ? 'ทดลองใช้' :
                                                subscription.status === 'expired' ? 'หมดอายุ' : subscription.status}
                                    </span>
                                    <span className="sub-type" style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>
                                        {(() => {
                                            const pkg = subscription.subscription_packages || subscription.package_snapshot || {}
                                            const billingModel = pkg.billing_model || subscription.billing_model
                                            if (billingModel === 'per_user_yearly') {
                                                const price = parseFloat(pkg.price_per_user_per_year ?? subscription.price_per_user_per_year ?? 0)
                                                return `รายหัวต่อปี ฿${price.toLocaleString()}/คน/ปี`
                                            }
                                            if (billingModel === 'profit_percentage') {
                                                const profitRate = pkg.profit_percentage_rate ?? subscription.profit_percentage_rate ?? 0
                                                const percentRate = pkg.percentage_rate ?? subscription.percentage_rate ?? 0
                                                if (Number(percentRate) > 0) {
                                                    return `หักกำไร ${profitRate}% / ยอด ${percentRate}%`
                                                }
                                                return `หักกำไร ${profitRate}%`
                                            }
                                            if (billingModel === 'percentage') {
                                                const percentRate = pkg.percentage_rate ?? subscription.percentage_rate ?? 0
                                                return `หักยอดขาย ${percentRate}%`
                                            }
                                            return subscription.billing_cycle === 'yearly' ? 'รายปี' : 'รายเดือน'
                                        })()}
                                    </span>
                                </div>
                                {subscription.expires_at ? (() => {
                                    const now = new Date()
                                    const expiry = new Date(subscription.expires_at)
                                    const daysLeft = Math.ceil((expiry - now) / (1000 * 60 * 60 * 24))
                                    const isExpired = daysLeft <= 0
                                    const isExpiringSoon = daysLeft > 0 && daysLeft <= 7
                                    return (
                                        <div className="sub-expiry-detail" style={{
                                            marginTop: '0.25rem',
                                            fontSize: '0.8rem',
                                            padding: '0.25rem 0.5rem',
                                            borderRadius: '4px',
                                            background: isExpired ? 'rgba(239, 68, 68, 0.1)' : isExpiringSoon ? 'rgba(245, 158, 11, 0.1)' : 'transparent',
                                            color: isExpired ? '#ef4444' : isExpiringSoon ? '#f59e0b' : 'var(--color-text-muted)'
                                        }}>
                                            {isExpired 
                                                ? `หมดอายุแล้ว (${formatDate(subscription.expires_at)})`
                                                : isExpiringSoon
                                                    ? `หมดอายุใน ${daysLeft} วัน (${formatDate(subscription.expires_at)})`
                                                    : `หมดอายุ: ${formatDate(subscription.expires_at)} (เหลือ ${daysLeft} วัน)`
                                            }
                                        </div>
                                    )
                                })() : (
                                    <div style={{ marginTop: '0.25rem', fontSize: '0.8rem', color: 'var(--color-success)' }}>
                                        ไม่มีวันหมดอายุ
                                    </div>
                                )}
                            </>
                        ) : (
                            <>
                                <div className="sub-name no-package">
                                    <FiAlertCircle /> ยังไม่มีแพ็คเกจ
                                </div>
                                <div className="sub-details">
                                    กรุณาติดต่อผู้ดูแลระบบเพื่อเลือกแพ็คเกจ
                                </div>
                            </>
                        )}
                    </div>
                </div>
            </div>

            {/* Unified Settings Section with Tabs */}
            <div className="profile-details card">
                <div className="section-header" style={{ marginBottom: '1rem' }}>
                    <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <FiSettings /> ตั้งค่า
                    </h3>
                </div>

                {/* Settings Navigation Tabs */}
                <div className="settings-nav-tabs" style={{
                    display: 'flex',
                    gap: '0.5rem',
                    marginBottom: '1.5rem',
                    borderBottom: '1px solid var(--color-border)',
                    overflowX: 'auto',
                    WebkitOverflowScrolling: 'touch'
                }}>
                    <button
                        type="button"
                        onClick={() => setActiveSettingsTab('info')}
                        style={{
                            padding: '0.75rem 1.25rem',
                            background: 'transparent',
                            border: 'none',
                            borderBottom: activeSettingsTab === 'info' ? '2px solid var(--color-primary)' : '2px solid transparent',
                            color: activeSettingsTab === 'info' ? 'var(--color-primary)' : 'var(--color-text-muted)',
                            fontWeight: activeSettingsTab === 'info' ? '600' : '500',
                            cursor: 'pointer',
                            transition: 'all 0.2s',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.5rem',
                            fontSize: '0.95rem',
                            whiteSpace: 'nowrap'
                        }}
                    >
                        <FiUser />
                        ข้อมูลส่วนตัว
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveSettingsTab('bank')}
                        style={{
                            padding: '0.75rem 1.25rem',
                            background: 'transparent',
                            border: 'none',
                            borderBottom: activeSettingsTab === 'bank' ? '2px solid var(--color-primary)' : '2px solid transparent',
                            color: activeSettingsTab === 'bank' ? 'var(--color-primary)' : 'var(--color-text-muted)',
                            fontWeight: activeSettingsTab === 'bank' ? '600' : '500',
                            cursor: 'pointer',
                            transition: 'all 0.2s',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.5rem',
                            fontSize: '0.95rem',
                            whiteSpace: 'nowrap'
                        }}
                    >
                        <FiCreditCard />
                        บัญชีธนาคาร
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveSettingsTab('security')}
                        style={{
                            padding: '0.75rem 1.25rem',
                            background: 'transparent',
                            border: 'none',
                            borderBottom: activeSettingsTab === 'security' ? '2px solid var(--color-primary)' : '2px solid transparent',
                            color: activeSettingsTab === 'security' ? 'var(--color-primary)' : 'var(--color-text-muted)',
                            fontWeight: activeSettingsTab === 'security' ? '600' : '500',
                            cursor: 'pointer',
                            transition: 'all 0.2s',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.5rem',
                            fontSize: '0.95rem',
                            whiteSpace: 'nowrap'
                        }}
                    >
                        <FiLock />
                        ความปลอดภัย
                    </button>
                </div>

                {/* Tab 1: ข้อมูลส่วนตัว */}
                {activeSettingsTab === 'info' && (
                    <div className="tab-pane-content" style={{ animation: 'fadeIn 0.25s ease' }}>
                        <div className="section-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                            <h4 style={{ margin: 0, fontSize: '1.05rem', color: 'var(--color-text)' }}>ข้อมูลส่วนตัว</h4>
                            {!isEditingInfo && (
                                <button
                                    className="btn btn-outline btn-sm"
                                    onClick={() => setIsEditingInfo(true)}
                                >
                                    <FiEdit2 /> แก้ไข
                                </button>
                            )}
                        </div>

                        {isEditingInfo ? (
                            <div className="profile-form">
                                <div className="form-group">
                                    <label className="form-label">ชื่อ-นามสกุล</label>
                                    <input
                                        type="text"
                                        className="form-input"
                                        value={formData.full_name}
                                        onChange={e => setFormData({ ...formData, full_name: e.target.value })}
                                        placeholder="ชื่อ-นามสกุล"
                                    />
                                </div>
                                <div className="form-group">
                                    <label className="form-label">เบอร์โทรศัพท์</label>
                                    <input
                                        type="tel"
                                        className="form-input"
                                        value={formData.phone}
                                        onChange={e => setFormData({ ...formData, phone: e.target.value })}
                                        placeholder="0xx-xxx-xxxx"
                                    />
                                </div>
                                <div className="form-actions">
                                    <button
                                        className="btn btn-secondary"
                                        onClick={() => {
                                            setIsEditingInfo(false)
                                            setFormData({
                                                ...formData,
                                                full_name: profileData.full_name || '',
                                                phone: profileData.phone || ''
                                            })
                                        }}
                                    >
                                        ยกเลิก
                                    </button>
                                    <button
                                        className="btn btn-primary"
                                        onClick={handleSaveInfo}
                                        disabled={saving}
                                    >
                                        {saving ? 'กำลังบันทึก...' : <><FiSave /> บันทึก</>}
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <div className="profile-info-list">
                                <div className="info-row">
                                    <span className="info-label">ชื่อ-นามสกุล</span>
                                    <span className="info-value">{profileData.full_name || '-'}</span>
                                </div>
                                <div className="info-row">
                                    <span className="info-label">อีเมล</span>
                                    <span className="info-value">{user?.email || '-'}</span>
                                </div>
                                <div className="info-row">
                                    <span className="info-label">เบอร์โทรศัพท์</span>
                                    <span className="info-value">{profileData.phone || '-'}</span>
                                </div>
                            </div>
                        )}
                    </div>
                )}

                {/* Tab 2: บัญชีธนาคาร */}
                {activeSettingsTab === 'bank' && (
                    <div className="tab-pane-content" style={{ animation: 'fadeIn 0.25s ease' }}>
                        <div className="section-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                            <h4 style={{ margin: 0, fontSize: '1.05rem', color: 'var(--color-text)' }}>บัญชีธนาคาร</h4>
                            <button className="btn btn-primary btn-sm" onClick={openAddBank}>
                                <FiPlus /> เพิ่มบัญชี
                            </button>
                        </div>

                        {loadingBanks ? (
                            <div className="loading-state">
                                <div className="spinner"></div>
                            </div>
                        ) : bankAccounts.length === 0 ? (
                            <div className="empty-state" style={{ padding: '2rem', textAlign: 'center' }}>
                                <p className="text-muted">ยังไม่มีบัญชีธนาคาร</p>
                                <button className="btn btn-outline" onClick={openAddBank} style={{ marginTop: '1rem' }}>
                                    <FiPlus /> เพิ่มบัญชีแรก
                                </button>
                            </div>
                        ) : (
                            <div className="bank-accounts-list">
                                {bankAccounts.map(bank => (
                                    <div key={bank.id} className={`bank-account-item ${bank.is_default ? 'default' : ''}`}>
                                        <div className="bank-info">
                                            <div className="bank-header">
                                                <span className="bank-name">{bank.bank_name}</span>
                                                {bank.is_default && (
                                                     <span className="default-badge">
                                                        <FiStar /> ค่าเริ่มต้น
                                                    </span>
                                                )}
                                            </div>
                                            {bank.account_name && (
                                                <div className="account-name">{bank.account_name}</div>
                                            )}
                                            <div className="bank-account-number" style={{ display: 'flex', alignItems: 'center' }}>
                                                {bank.bank_account}
                                                <CopyButton text={bank.bank_account} />
                                            </div>
                                        </div>
                                        <div className="bank-actions">
                                            {(!bank.is_default || bankAccounts.filter(b => b.is_default).length > 1) && (
                                                <button
                                                    className="btn btn-outline btn-sm"
                                                    onClick={() => handleSetDefault(bank.id)}
                                                    title="ตั้งเป็นบัญชีหลัก (ค่าเริ่มต้น)"
                                                >
                                                    <FiStar />
                                                </button>
                                            )}
                                            <button
                                                className="btn btn-outline btn-sm"
                                                onClick={() => openEditBank(bank)}
                                                title="แก้ไข"
                                            >
                                                <FiEdit2 />
                                            </button>
                                            <button
                                                className="btn btn-outline btn-sm danger"
                                                onClick={() => handleDeleteBank(bank.id)}
                                                title="ลบ"
                                            >
                                                <FiTrash2 />
                                            </button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}

                {/* Tab 3: ความปลอดภัย */}
                {activeSettingsTab === 'security' && (
                    <div className="tab-pane-content" style={{ animation: 'fadeIn 0.25s ease' }}>
                        <div className="section-header" style={{ marginBottom: '1rem' }}>
                            <h4 style={{ margin: 0, fontSize: '1.05rem', color: 'var(--color-text)' }}>ความปลอดภัย</h4>
                        </div>
                        <div className="security-section" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '1.5rem', background: 'var(--color-bg)', borderRadius: '0.5rem' }}>
                            <p style={{ margin: '0 0 1rem', fontSize: '0.9rem', color: 'var(--color-text-muted)', textAlign: 'center' }}>เปลี่ยนรหัสผ่านเพื่อความปลอดภัย</p>
                            <button
                                className="btn btn-outline"
                                onClick={() => setShowPasswordModal(true)}
                            >
                                เปลี่ยนรหัสผ่าน
                            </button>
                        </div>
                    </div>
                )}
            </div>

            {/* Symbol Interpretation Settings Card */}
            <div className="profile-details card">
                <div className="section-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                    <h3 style={{ margin: 0 }}>การตีความสัญลักษณ์</h3>
                    {!isEditingInterpretation && (
                        <button
                            className="btn btn-outline btn-sm"
                            onClick={() => setIsEditingInterpretation(true)}
                        >
                            <FiEdit2 /> แก้ไข
                        </button>
                    )}
                </div>

                {isEditingInterpretation ? (
                    <div className="profile-form">
                        <div className="form-group">
                            <label className="form-label">การตีความเครื่องหมาย x / *</label>
                            <select
                                className="form-input"
                                value={formData.x_separator_behavior}
                                onChange={e => setFormData({ ...formData, x_separator_behavior: e.target.value })}
                            >
                                <option value="auto">อัตโนมัติ (ตามประเภทหวย)</option>
                                <option value="revert">ซื้อไป-กลับอัตโนมัติ (ทุกหวย)</option>
                                <option value="straight">ซื้อตรงอย่างเดียว (ทุกหวย)</option>
                            </select>
                        </div>
                        <div className="form-group">
                            <label className="form-label">การตีความเครื่องหมายลบ (-)</label>
                            <select
                                className="form-input"
                                value={formData.hyphen_separator_behavior}
                                onChange={e => setFormData({ ...formData, hyphen_separator_behavior: e.target.value })}
                            >
                                <option value="equal">เปลี่ยนเป็นเครื่องหมายเท่ากับ = (เช่น 123-100*100 เป็น 123=100*100)</option>
                                <option value="separator">เปลี่ยนเป็นเครื่องหมายคั่น / (เช่น 123-100*100 เป็น 123/100=100*100)</option>
                            </select>
                        </div>
                        <div className="form-group">
                            <label className="form-label">การตีความตัวคูณเลข 3 ตัว (เช่น 288-20*6)</label>
                            <select
                                className="form-input"
                                value={formData.three_digit_perm_mode}
                                onChange={e => setFormData({ ...formData, three_digit_perm_mode: e.target.value })}
                            >
                                <option value="literal">ตีความแบบตรงตัว (เช่น 288-20*6 เป็น เต็ง 20, โต๊ด 6)</option>
                                <option value="perm_set">ตีความเป็นคูณชุด (เช่น 288-20*6 เป็น กลับ 3 ประตู ตัวละ 20)</option>
                            </select>
                        </div>
                        <div className="form-group">
                            <label className="form-label">การตีความเครื่องหมายดอกจัน (*)</label>
                            <select
                                className="form-input"
                                value={formData.asterisk_separator_behavior}
                                onChange={e => setFormData({ ...formData, asterisk_separator_behavior: e.target.value })}
                            >
                                <option value="equal">เปลี่ยนเป็นเครื่องหมายเท่ากับ = (เช่น 20*20 เป็น 20=20, 123*20 เป็น 123=20)</option>
                                <option value="revert">ซื้อไป-กลับทุกประตูอัตโนมัติ (เช่น 20*20 เป็น 20=20, 02=20, 123*20 เป็น กลับ 6 ประตู)</option>
                            </select>
                        </div>
                        <div className="form-actions">
                            <button
                                className="btn btn-secondary"
                                onClick={() => {
                                    setIsEditingInterpretation(false)
                                    setFormData({
                                        ...formData,
                                        x_separator_behavior: profileData.x_separator_behavior || 'revert',
                                        hyphen_separator_behavior: profileData.hyphen_separator_behavior || 'equal',
                                        three_digit_perm_mode: profileData.three_digit_perm_mode || 'literal',
                                        asterisk_separator_behavior: profileData.asterisk_separator_behavior || 'revert'
                                    })
                                }}
                            >
                                ยกเลิก
                            </button>
                            <button
                                className="btn btn-primary"
                                onClick={handleSaveInterpretation}
                                disabled={saving}
                            >
                                {saving ? 'กำลังบันทึก...' : <><FiSave /> บันทึก</>}
                            </button>
                        </div>
                    </div>
                ) : (
                    <div className="profile-info-list">
                        <div className="info-row">
                            <span className="info-label">การตีความเครื่องหมาย x / *</span>
                            <span className="info-value">
                                {profileData.x_separator_behavior === 'revert' ? 'ซื้อไป-กลับอัตโนมัติ (ทุกหวย)' :
                                 profileData.x_separator_behavior === 'straight' ? 'ซื้อตรงอย่างเดียว (ทุกหวย)' :
                                 'อัตโนมัติ (ตามประเภทหวย)'}
                            </span>
                        </div>
                        <div className="info-row">
                            <span className="info-label">การตีความเครื่องหมายลบ (-)</span>
                            <span className="info-value">
                                {profileData.hyphen_separator_behavior === 'separator' 
                                    ? 'เปลี่ยนเป็นเครื่องหมายคั่น / (เช่น 123-100*100 เป็น 123/100=100*100)' 
                                    : 'เปลี่ยนเป็นเครื่องหมายเท่ากับ = (เช่น 123-100*100 เป็น 123=100*100)'}
                            </span>
                        </div>
                        <div className="info-row">
                            <span className="info-label">การตีความตัวคูณเลข 3 ตัว (เช่น 288-20*6)</span>
                            <span className="info-value">
                                {profileData.three_digit_perm_mode === 'perm_set' 
                                    ? 'ตีความเป็นคูณชุด (เช่น 288-20*6 เป็น กลับ 3 ประตู ตัวละ 20)' 
                                    : 'ตีความแบบตรงตัว (เช่น 288-20*6 เป็น เต็ง 20, โต๊ด 6)'}
                            </span>
                        </div>
                        <div className="info-row">
                            <span className="info-label">การตีความเครื่องหมายดอกจัน (*)</span>
                            <span className="info-value">
                                {profileData.asterisk_separator_behavior === 'equal' 
                                    ? 'เปลี่ยนเป็นเครื่องหมายเท่ากับ = (เช่น 20*20 เป็น 20=20, 123*20 เป็น 123=20)' 
                                    : 'ซื้อไป-กลับทุกประตูอัตโนมัติ (เช่น 20*20 เป็น 20=20, 02=20)'}
                            </span>
                        </div>
                    </div>
                )}
            </div>

            {/* Add/Edit Bank Modal */}
            {showAddBankModal && (
                <div className="modal-overlay" onClick={() => setShowAddBankModal(false)}>
                    <div className="modal" onClick={e => e.stopPropagation()}>
                        <div className="modal-header">
                            <h3>{editingBank ? <><FiEdit2 /> แก้ไขบัญชี</> : <><FiPlus /> เพิ่มบัญชีใหม่</>}</h3>
                            <button className="modal-close" onClick={() => setShowAddBankModal(false)}>
                                <FiX />
                            </button>
                        </div>
                        <div className="modal-body">
                            <div className="form-group">
                                <label className="form-label">ธนาคาร</label>
                                <select
                                    className="form-input"
                                    value={bankFormData.bank_name}
                                    onChange={e => setBankFormData({ ...bankFormData, bank_name: e.target.value })}
                                >
                                    <option value="">เลือกธนาคาร</option>
                                    {bankOptions.map(bank => (
                                        <option key={bank} value={bank}>{bank}</option>
                                    ))}
                                </select>
                            </div>
                            <div className="form-group">
                                <label className="form-label">เลขบัญชี</label>
                                <input
                                    type="text"
                                    className="form-input"
                                    value={bankFormData.bank_account}
                                    onChange={e => setBankFormData({ ...bankFormData, bank_account: e.target.value })}
                                    placeholder="xxx-x-xxxxx-x"
                                />
                            </div>
                            <div className="form-group">
                                <label className="form-label">ชื่อบัญชี (ไม่บังคับ)</label>
                                <input
                                    type="text"
                                    className="form-input"
                                    value={bankFormData.account_name}
                                    onChange={e => setBankFormData({ ...bankFormData, account_name: e.target.value })}
                                    placeholder="ชื่อเจ้าของบัญชี"
                                />
                            </div>
                            {(bankAccounts.length > 0 && (!editingBank || !editingBank.is_default || bankAccounts.filter(b => b.is_default).length > 1)) && (
                                <div className="form-group">
                                    <label className="checkbox-label">
                                        <input
                                            type="checkbox"
                                            checked={bankFormData.is_default}
                                            onChange={e => setBankFormData({ ...bankFormData, is_default: e.target.checked })}
                                        />
                                        <span>ตั้งเป็นบัญชีหลัก (ค่าเริ่มต้นเดียวของร้าน)</span>
                                    </label>
                                </div>
                            )}
                        </div>
                        <div className="modal-footer">
                            <button className="btn btn-secondary" onClick={() => setShowAddBankModal(false)}>
                                ยกเลิก
                            </button>
                            <button
                                className="btn btn-primary"
                                onClick={handleSaveBank}
                                disabled={saving || !bankFormData.bank_name || !bankFormData.bank_account}
                            >
                                {saving ? 'กำลังบันทึก...' : <><FiCheck /> บันทึก</>}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Toast Notification */}
            {toast && (
                <div className={`toast-notification ${toast.type}`}>
                    <FiCheck /> {toast.message}
                </div>
            )}

            {/* Change Password Modal */}
            <ChangePasswordModal
                isOpen={showPasswordModal}
                onClose={() => setShowPasswordModal(false)}
            />
        </div>
    )
}
