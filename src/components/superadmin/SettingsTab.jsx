import { useState } from 'react'
import {
    FiSettings,
    FiPackage,
    FiCreditCard,
    FiCpu,
    FiSave,
    FiPlus,
    FiEdit2,
    FiCheck,
    FiTrash2,
    FiUsers,
    FiShare2,
    FiSearch,
    FiX,
    FiChevronUp,
    FiChevronDown,
    FiRefreshCw,
    FiShield
} from 'react-icons/fi'
import CopyButton from '../CopyButton'

export default function SettingsTab({
    settings,
    setSettings,
    packages,
    bankAccounts,
    dealerBankAssignments,
    onUpdateSetting,
    onOpenPackageModal,
    onSetPackageAsDefault,
    onDeletePackage,
    onOpenBankAccountModal,
    onOpenAssignBankModal,
    onSetBankAccountAsDefault,
    onDeleteBankAccount,
    onRemoveBankAssignment,
    onOpenPasswordModal,
    getBillingModelLabel,
    formatCurrency,
    toast,
    // OpenRouter Combobox props
    openRouterModels,
    isLoadingModels,
    modelDropdownOpen,
    setModelDropdownOpen,
    modelSearchTerm,
    setModelSearchTerm,
    modelProviderFilter,
    setModelProviderFilter,
    modelComboboxRef,
    onFetchOpenRouterModels
}) {
    const [subTab, setSubTab] = useState('general') // 'general' | 'banking' | 'ai_security'

    return (
        <div className="sa-section-stack">
            {/* Sub-Tabs */}
            <div className="sa-subtabs" role="tablist" aria-label="หมวดย่อยการตั้งค่า">
                <button
                    type="button"
                    role="tab"
                    aria-selected={subTab === 'general'}
                    className={`sa-subtab-btn ${subTab === 'general' ? 'active' : ''}`}
                    onClick={() => setSubTab('general')}
                >
                    <FiPackage /> ระบบ & แพ็คเกจ ({packages.length})
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={subTab === 'banking'}
                    className={`sa-subtab-btn ${subTab === 'banking' ? 'active' : ''}`}
                    onClick={() => setSubTab('banking')}
                >
                    <FiCreditCard /> การเงิน & บัญชีธนาคาร
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={subTab === 'ai_security'}
                    className={`sa-subtab-btn ${subTab === 'ai_security' ? 'active' : ''}`}
                    onClick={() => setSubTab('ai_security')}
                >
                    <FiCpu /> AI & ความปลอดภัย
                </button>
            </div>

            {/* SUB-TAB 1: SYSTEM & PACKAGES */}
            {subTab === 'general' && (
                <div className="sa-section-stack">
                    {/* General System Settings */}
                    <div className="settings-section">
                        <h3>ค่าตั้งระบบทั่วไป</h3>
                        <div className="settings-grid">
                            <div className="setting-item">
                                <label>จำนวนวันทดลองใช้งาน (Default)</label>
                                <div className="setting-input">
                                    <input
                                        type="number"
                                        value={settings.default_trial_days ?? 30}
                                        onChange={(e) => setSettings({ ...settings, default_trial_days: parseInt(e.target.value, 10) || 0 })}
                                    />
                                    <span className="unit">วัน</span>
                                    <button
                                        type="button"
                                        className="btn btn-sm btn-primary"
                                        onClick={() => onUpdateSetting('default_trial_days', parseInt(settings.default_trial_days, 10) || 30)}
                                    >
                                        <FiSave />
                                    </button>
                                </div>
                            </div>

                            <div className="setting-item">
                                <label>Auto-deactivation หลังหมดอายุ</label>
                                <div className="setting-input">
                                    <input
                                        type="number"
                                        value={settings.auto_deactivation_days ?? 3}
                                        onChange={(e) => setSettings({ ...settings, auto_deactivation_days: parseInt(e.target.value, 10) || 0 })}
                                    />
                                    <span className="unit">วัน</span>
                                    <button
                                        type="button"
                                        className="btn btn-sm btn-primary"
                                        onClick={() => onUpdateSetting('auto_deactivation_days', parseInt(settings.auto_deactivation_days, 10) || 3)}
                                    >
                                        <FiSave />
                                    </button>
                                </div>
                            </div>

                            <div className="setting-item">
                                <label>สกุลเงินหลัก</label>
                                <div className="setting-input">
                                    <select
                                        value={settings.default_currency || 'THB'}
                                        onChange={(e) => {
                                            setSettings({ ...settings, default_currency: e.target.value })
                                            onUpdateSetting('default_currency', e.target.value)
                                        }}
                                    >
                                        <option value="THB">บาท (THB)</option>
                                        <option value="LAK">กีบ (LAK)</option>
                                    </select>
                                </div>
                            </div>

                            <div className="setting-item">
                                <label>แพ็คเกจเริ่มต้นสำหรับ Dealer ใหม่</label>
                                <div className="setting-input">
                                    <select
                                        value={settings.default_dealer_package || ''}
                                        onChange={(e) => {
                                            setSettings({ ...settings, default_dealer_package: e.target.value })
                                            onUpdateSetting('default_dealer_package', e.target.value)
                                        }}
                                    >
                                        <option value="">ไม่กำหนด (ต้องกำหนดเอง)</option>
                                        {packages.map(pkg => (
                                            <option key={pkg.id} value={pkg.id}>
                                                {pkg.name} ({pkg.billing_model === 'per_user_yearly' ? `${pkg.price_per_user_per_year}/คน/ปี` : pkg.billing_model === 'profit_percentage' ? `${pkg.profit_percentage_rate}% กำไร` : pkg.billing_model === 'percentage' ? `${pkg.percentage_rate}%` : `฿${pkg.monthly_price || 0}`})
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            </div>

                            <div className="setting-item">
                                <label>รอบการเรียกเก็บเริ่มต้น</label>
                                <div className="setting-input">
                                    <select
                                        value={settings.default_billing_cycle || 'monthly'}
                                        onChange={(e) => {
                                            setSettings({ ...settings, default_billing_cycle: e.target.value })
                                            onUpdateSetting('default_billing_cycle', e.target.value)
                                        }}
                                    >
                                        <option value="monthly">รายเดือน</option>
                                        <option value="yearly">รายปี</option>
                                        <option value="immediate">เก็บทันทีหลังปิดงวด</option>
                                    </select>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Test Round Settings */}
                    <div className="settings-section">
                        <h3>🧪 ตั้งค่างวดทดลอง (ไม่หักเครดิต / ลบถาวรได้ทันที)</h3>
                        <p style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)', marginTop: '-0.25rem', marginBottom: '0.85rem' }}>
                            กำหนดโควตาและเพดานสำหรับงวดทดลอง เพื่อให้เจ้ามือใหม่ลองใช้งานก่อนโดยไม่เสียเครดิต (ใส่ 0 = ไม่จำกัด)
                        </p>
                        <div className="settings-grid">
                            <div className="setting-item">
                                <label>เปิดใช้งานงวดทดลอง</label>
                                <div className="setting-input">
                                    <select
                                        value={String(settings.test_round_enabled !== false && settings.test_round_enabled !== 'false')}
                                        onChange={(e) => {
                                            const enabled = e.target.value === 'true'
                                            setSettings({ ...settings, test_round_enabled: enabled })
                                            onUpdateSetting('test_round_enabled', enabled)
                                        }}
                                    >
                                        <option value="true">เปิดใช้งาน (อนุญาตให้สร้างงวดทดลอง)</option>
                                        <option value="false">ปิดใช้งาน (สร้างได้เฉพาะงวดจริง)</option>
                                    </select>
                                </div>
                            </div>

                            <div className="setting-item">
                                <label>จำนวนงวดทดลองสูงสุด</label>
                                <div className="setting-input">
                                    <input
                                        type="number"
                                        min="0"
                                        value={settings.test_round_max_rounds ?? 3}
                                        onChange={(e) => setSettings({ ...settings, test_round_max_rounds: Math.max(0, parseInt(e.target.value, 10) || 0) })}
                                    />
                                    <span className="unit">งวด</span>
                                    <button
                                        type="button"
                                        className="btn btn-sm btn-primary"
                                        onClick={() => onUpdateSetting('test_round_max_rounds', Math.max(0, parseInt(settings.test_round_max_rounds ?? 3, 10) || 0))}
                                    >
                                        <FiSave />
                                    </button>
                                </div>
                                <small style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)', marginTop: '0.2rem', display: 'block' }}>0 = ไม่จำกัด</small>
                            </div>

                            <div className="setting-item">
                                <label>จำนวนรายการสูงสุด</label>
                                <div className="setting-input">
                                    <input
                                        type="number"
                                        min="0"
                                        value={settings.test_round_max_items ?? 50}
                                        onChange={(e) => setSettings({ ...settings, test_round_max_items: Math.max(0, parseInt(e.target.value, 10) || 0) })}
                                    />
                                    <span className="unit">รายการ</span>
                                    <button
                                        type="button"
                                        className="btn btn-sm btn-primary"
                                        onClick={() => onUpdateSetting('test_round_max_items', Math.max(0, parseInt(settings.test_round_max_items ?? 50, 10) || 0))}
                                    >
                                        <FiSave />
                                    </button>
                                </div>
                                <small style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)', marginTop: '0.2rem', display: 'block' }}>0 = ไม่จำกัด</small>
                            </div>

                            <div className="setting-item">
                                <label>ยอดรวมสูงสุด</label>
                                <div className="setting-input">
                                    <input
                                        type="number"
                                        min="0"
                                        value={settings.test_round_max_amount ?? 5000}
                                        onChange={(e) => setSettings({ ...settings, test_round_max_amount: Math.max(0, parseInt(e.target.value, 10) || 0) })}
                                    />
                                    <span className="unit">บาท</span>
                                    <button
                                        type="button"
                                        className="btn btn-sm btn-primary"
                                        onClick={() => onUpdateSetting('test_round_max_amount', Math.max(0, parseInt(settings.test_round_max_amount ?? 5000, 10) || 0))}
                                    >
                                        <FiSave />
                                    </button>
                                </div>
                                <small style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)', marginTop: '0.2rem', display: 'block' }}>0 = ไม่จำกัด</small>
                            </div>
                        </div>
                    </div>

                    {/* Packages Section (Integrated cleanly) */}
                    <div className="sa-section-stack">
                        <div className="sa-section-title-row">
                            <h3 className="sa-section-heading"><FiPackage /> แพ็คเกจสมาชิก ({packages.length})</h3>
                            <button type="button" className="btn btn-primary btn-sm" onClick={() => onOpenPackageModal()}>
                                <FiPlus /> เพิ่มแพ็คเกจใหม่
                            </button>
                        </div>

                        <div className="packages-grid">
                            {packages.map(pkg => (
                                <div key={pkg.id} className={`package-card ${pkg.is_default ? 'default' : pkg.is_featured ? 'featured' : ''} ${!pkg.is_active ? 'inactive' : ''}`}>
                                    {pkg.is_default && <div className="default-badge">เริ่มต้น</div>}
                                    {!pkg.is_default && pkg.is_featured && <div className="featured-badge">แนะนำ</div>}
                                    {!pkg.is_active && <div className="inactive-overlay">ปิดใช้งาน</div>}

                                    <div className="package-header">
                                        <h3>{pkg.name}</h3>
                                        <span className="billing-model">{getBillingModelLabel(pkg.billing_model)}</span>
                                    </div>

                                    <div className="package-pricing">
                                        {pkg.billing_model === 'profit_percentage' ? (
                                            <>
                                                <div className="price">
                                                    <span className="amount">{pkg.profit_percentage_rate}%</span>
                                                    <span className="period">ของกำไร</span>
                                                </div>
                                                <div className="price" style={{ fontSize: '0.8em', opacity: 0.7 }}>
                                                    <span className="amount">{pkg.percentage_rate}%</span>
                                                    <span className="period">รอตัด (จากยอด)</span>
                                                </div>
                                            </>
                                        ) : pkg.billing_model === 'percentage' ? (
                                            <div className="price">
                                                <span className="amount">{pkg.percentage_rate}%</span>
                                                <span className="period">ของยอด</span>
                                            </div>
                                        ) : pkg.billing_model === 'per_user_yearly' ? (
                                            <div className="price">
                                                <span className="amount">฿{(parseFloat(pkg.price_per_user_per_year) || 0).toLocaleString()}</span>
                                                <span className="period">/คน/ปี</span>
                                            </div>
                                        ) : (
                                            <>
                                                <div className="price">
                                                    <span className="amount">{formatCurrency(pkg.monthly_price)}</span>
                                                    <span className="period">/เดือน</span>
                                                </div>
                                                {pkg.yearly_price > 0 && (
                                                    <div className="price yearly">
                                                        <span className="amount">{formatCurrency(pkg.yearly_price)}</span>
                                                        <span className="period">/ปี</span>
                                                    </div>
                                                )}
                                            </>
                                        )}
                                    </div>

                                    <div className="package-features">
                                        <div className="feature">
                                            <FiUsers /> {pkg.max_users === 0 ? 'ไม่จำกัดลูกค้า' : `${pkg.max_users} ลูกค้า`}
                                        </div>
                                        {pkg.extra_user_price > 0 && (
                                            <div className="feature">
                                                ลูกค้าเพิ่ม {formatCurrency(pkg.extra_user_price)}/คน
                                            </div>
                                        )}
                                    </div>

                                    {pkg.description && <p className="package-description">{pkg.description}</p>}

                                    <div className="package-actions">
                                        <button type="button" className="btn btn-sm" onClick={() => onOpenPackageModal(pkg)}>
                                            <FiEdit2 /> แก้ไข
                                        </button>
                                        {!pkg.is_default && (
                                            <button type="button" className="btn btn-sm btn-success" onClick={() => onSetPackageAsDefault(pkg)}>
                                                <FiCheck /> ตั้งเริ่มต้น
                                            </button>
                                        )}
                                        <button type="button" className="btn btn-sm btn-danger" onClick={() => onDeletePackage(pkg)}>
                                            <FiTrash2 />
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            )}

            {/* SUB-TAB 2: BANKING & SLIP APPROVAL */}
            {subTab === 'banking' && (
                <div className="sa-section-stack">
                    {/* Approval Mode Card (Moved from Credits Tab) */}
                    <div className="settings-section">
                        <div className="sa-crawler-header">
                            <div>
                                <h3 style={{ margin: 0, marginBottom: '0.35rem' }}>โหมดอนุมัติคำขอเติมเครดิต</h3>
                                <p className="sa-card-sub">
                                    {settings.slip_approval_mode === 'auto'
                                        ? 'ระบบตรวจสอบสลิปผ่าน SlipOK และอนุมัติเครดิตอัตโนมัติ'
                                        : 'แอดมินตรวจสอบสลิปและอนุมัติด้วยตนเอง'}
                                </p>
                            </div>
                            <div className="sa-action-wrap">
                                <button
                                    type="button"
                                    className={`btn btn-sm ${settings.slip_approval_mode === 'auto' ? 'btn-success' : ''}`}
                                    onClick={() => {
                                        setSettings({ ...settings, slip_approval_mode: 'auto' })
                                        onUpdateSetting('slip_approval_mode', 'auto')
                                        toast.success('เปลี่ยนเป็นโหมดอนุมัติอัตโนมัติ')
                                    }}
                                >
                                    <FiCheck /> อัตโนมัติ (SlipOK)
                                </button>
                                <button
                                    type="button"
                                    className={`btn btn-sm ${settings.slip_approval_mode !== 'auto' ? 'btn-primary' : ''}`}
                                    onClick={() => {
                                        setSettings({ ...settings, slip_approval_mode: 'manual' })
                                        onUpdateSetting('slip_approval_mode', 'manual')
                                        toast.success('เปลี่ยนเป็นโหมดอนุมัติโดย Admin')
                                    }}
                                >
                                    <FiUsers /> อนุมัติโดย Admin
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* Bank Accounts List */}
                    <div className="card">
                        <div className="card-header sa-card-header-wrap">
                            <h3><FiCreditCard /> บัญชีธนาคารรับเงิน ({bankAccounts.length})</h3>
                            <div className="sa-action-wrap">
                                <button type="button" className="btn btn-sm" onClick={onOpenAssignBankModal}>
                                    <FiShare2 /> ผูกบัญชีกับ Dealer
                                </button>
                                <button type="button" className="btn btn-primary btn-sm" onClick={() => onOpenBankAccountModal(null)}>
                                    <FiPlus /> เพิ่มบัญชีธนาคาร
                                </button>
                            </div>
                        </div>
                        <div className="data-table-container sa-table-flat">
                            <table className="data-table sa-responsive-table">
                                <thead>
                                    <tr>
                                        <th>ธนาคาร</th>
                                        <th>เลขบัญชี</th>
                                        <th>ชื่อบัญชี</th>
                                        <th>สถานะ</th>
                                        <th>จัดการ</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {bankAccounts.map(account => (
                                        <tr key={account.id}>
                                            <td data-label="ธนาคาร">
                                                <div className="sa-stack-cell">
                                                    <strong>{account.bank_name}</strong>
                                                    {account.bank_code && <small className="text-muted">รหัส: {account.bank_code}</small>}
                                                </div>
                                            </td>
                                            <td data-label="เลขบัญชี" style={{ fontFamily: 'monospace' }}>
                                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                    {account.account_number}
                                                    <CopyButton text={account.account_number} />
                                                </span>
                                            </td>
                                            <td data-label="ชื่อบัญชี">{account.account_name}</td>
                                            <td data-label="สถานะ">
                                                <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                                                    <span className={`status-badge ${account.is_active ? 'badge-success' : 'badge-secondary'}`}>
                                                        {account.is_active ? 'ใช้งาน' : 'ปิดใช้งาน'}
                                                    </span>
                                                    {account.is_default && (
                                                        <span className="status-badge badge-info">เริ่มต้น</span>
                                                    )}
                                                </div>
                                            </td>
                                            <td data-label="จัดการ">
                                                <div className="action-buttons">
                                                    <button
                                                        type="button"
                                                        className="btn btn-icon btn-sm"
                                                        title="แก้ไข"
                                                        onClick={() => onOpenBankAccountModal(account)}
                                                    >
                                                        <FiEdit2 />
                                                    </button>
                                                    {!account.is_default && (
                                                        <button
                                                            type="button"
                                                            className="btn btn-icon btn-sm btn-success"
                                                            title="ตั้งเป็นบัญชีเริ่มต้น"
                                                            onClick={() => onSetBankAccountAsDefault(account)}
                                                        >
                                                            <FiCheck />
                                                        </button>
                                                    )}
                                                    <button
                                                        type="button"
                                                        className="btn btn-icon btn-sm btn-danger"
                                                        title="ลบบัญชี"
                                                        onClick={() => onDeleteBankAccount(account.id)}
                                                    >
                                                        <FiTrash2 />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                            {bankAccounts.length === 0 && (
                                <div className="empty-state">ยังไม่มีบัญชีธนาคาร</div>
                            )}
                        </div>
                    </div>

                    {/* Dealer Bank Assignments */}
                    <div className="card">
                        <div className="card-header">
                            <h3><FiShare2 /> การผูกบัญชีเฉพาะเจ้ามือ ({dealerBankAssignments.length})</h3>
                        </div>
                        <div className="data-table-container sa-table-flat">
                            <table className="data-table sa-responsive-table">
                                <thead>
                                    <tr>
                                        <th>เจ้ามือ</th>
                                        <th>บัญชีธนาคาร</th>
                                        <th>วันที่ผูก</th>
                                        <th>จัดการ</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {dealerBankAssignments.map(assign => (
                                        <tr key={assign.id}>
                                            <td data-label="เจ้ามือ">
                                                <div className="dealer-info">
                                                    <span className="dealer-name">{assign.dealer?.full_name || 'ไม่ระบุ'}</span>
                                                    <span className="dealer-email">{assign.dealer?.email}</span>
                                                </div>
                                            </td>
                                            <td data-label="บัญชีธนาคาร">
                                                <div className="sa-stack-cell">
                                                    <strong>{assign.bank_account?.bank_name}</strong>
                                                    <small className="text-muted">
                                                        {assign.bank_account?.account_number} - {assign.bank_account?.account_name}
                                                    </small>
                                                </div>
                                            </td>
                                            <td data-label="วันที่ผูก">{new Date(assign.assigned_at).toLocaleDateString('th-TH')}</td>
                                            <td data-label="จัดการ">
                                                <button
                                                    type="button"
                                                    className="btn btn-sm btn-danger"
                                                    onClick={() => onRemoveBankAssignment(assign.id)}
                                                >
                                                    <FiTrash2 /> ยกเลิก
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                            {dealerBankAssignments.length === 0 && (
                                <div className="empty-state">ยังไม่มีการผูกบัญชีเฉพาะราย</div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* SUB-TAB 3: AI & SECURITY */}
            {subTab === 'ai_security' && (
                <div className="sa-section-stack">
                    {/* OpenRouter AI Config */}
                    <div className="settings-section">
                        <h3>การตั้งค่า AI ค้นหาผลรางวัล (OpenRouter)</h3>
                        <div className="settings-grid">
                            <div className="setting-item sa-span-2">
                                <label>OpenRouter API Key</label>
                                <div className="setting-input">
                                    <input
                                        type="password"
                                        placeholder="sk-or-v1-..."
                                        value={settings.openrouter_api_key || ''}
                                        onChange={(e) => setSettings({ ...settings, openrouter_api_key: e.target.value })}
                                    />
                                    <button
                                        type="button"
                                        className="btn btn-sm btn-primary"
                                        onClick={() => onUpdateSetting('openrouter_api_key', settings.openrouter_api_key)}
                                        title="บันทึก API Key"
                                    >
                                        <FiSave />
                                    </button>
                                </div>
                            </div>

                            <div className="setting-item sa-span-2">
                                <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <span>AI Model Name</span>
                                    {isLoadingModels && (
                                        <span style={{ fontSize: '0.75rem', color: 'var(--color-primary, #667eea)' }}>
                                            กำลังอัปเดตรายชื่อโมเดล...
                                        </span>
                                    )}
                                </label>
                                <div className="setting-input">
                                    <div className="model-combobox-wrapper" ref={modelComboboxRef}>
                                        <input
                                            type="text"
                                            list="openrouter-models-datalist"
                                            placeholder="เช่น google/gemini-2.5-flash-lite:online"
                                            value={settings.openrouter_model || ''}
                                            onChange={(e) => setSettings({ ...settings, openrouter_model: e.target.value })}
                                            onFocus={() => setModelDropdownOpen(true)}
                                            style={{ width: '100%', paddingRight: '2.5rem' }}
                                        />
                                        <button
                                            type="button"
                                            className="combobox-toggle-btn"
                                            onClick={() => setModelDropdownOpen(!modelDropdownOpen)}
                                            title="เลือกรายชื่อโมเดล"
                                            style={{
                                                position: 'absolute',
                                                right: '8px',
                                                background: 'transparent',
                                                border: 'none',
                                                color: 'inherit',
                                                opacity: 0.6,
                                                cursor: 'pointer',
                                                padding: '4px 8px',
                                                display: 'flex',
                                                alignItems: 'center'
                                            }}
                                        >
                                            {modelDropdownOpen ? <FiChevronUp /> : <FiChevronDown />}
                                        </button>

                                        <datalist id="openrouter-models-datalist">
                                            {openRouterModels.slice(0, 100).map(m => (
                                                <option key={m.id} value={m.id}>{m.name}</option>
                                            ))}
                                        </datalist>

                                        {modelDropdownOpen && (
                                            <div className="openrouter-models-dropdown">
                                                <div className="sa-dropdown-search">
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' }}>
                                                        <FiSearch style={{ opacity: 0.5, fontSize: '0.9rem' }} />
                                                        <input
                                                            type="text"
                                                            placeholder="ค้นหาโมเดล (เช่น gemini, claude, gpt)..."
                                                            value={modelSearchTerm}
                                                            onChange={(e) => setModelSearchTerm(e.target.value)}
                                                        />
                                                        {modelSearchTerm && (
                                                            <button
                                                                type="button"
                                                                onClick={() => setModelSearchTerm('')}
                                                                style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer' }}
                                                            >
                                                                <FiX />
                                                            </button>
                                                        )}
                                                    </div>

                                                    <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                                                        {['ทั้งหมด', 'google', 'anthropic', 'openai', 'deepseek'].map(provider => {
                                                            const provKey = provider === 'ทั้งหมด' ? '' : provider
                                                            const isActive = modelProviderFilter === provKey
                                                            return (
                                                                <button
                                                                    key={provider}
                                                                    type="button"
                                                                    onClick={() => setModelProviderFilter(provKey)}
                                                                    className={`sa-provider-chip ${isActive ? 'active' : ''}`}
                                                                >
                                                                    {provider.toUpperCase()}
                                                                </button>
                                                            )
                                                        })}
                                                    </div>
                                                </div>

                                                <div style={{ flex: 1, overflowY: 'auto', padding: '4px 0' }}>
                                                    {openRouterModels
                                                        .filter(m => {
                                                            const matchesSearch =
                                                                !modelSearchTerm ||
                                                                m.id.toLowerCase().includes(modelSearchTerm.toLowerCase()) ||
                                                                m.name.toLowerCase().includes(modelSearchTerm.toLowerCase())
                                                            const matchesProvider =
                                                                !modelProviderFilter ||
                                                                m.id.toLowerCase().startsWith(modelProviderFilter.toLowerCase() + '/')
                                                            return matchesSearch && matchesProvider
                                                        })
                                                        .map(m => {
                                                            const isSelected = settings.openrouter_model === m.id
                                                            return (
                                                                <div
                                                                    key={m.id}
                                                                    onClick={() => {
                                                                        setSettings({ ...settings, openrouter_model: m.id })
                                                                        setModelDropdownOpen(false)
                                                                    }}
                                                                    className={`model-item-row ${isSelected ? 'selected' : ''}`}
                                                                >
                                                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                                        <span style={{ fontWeight: isSelected ? '600' : 'normal', fontSize: '0.85rem' }}>
                                                                            {m.name}
                                                                        </span>
                                                                        {isSelected && <FiCheck style={{ fontSize: '0.85rem' }} />}
                                                                    </div>
                                                                    <span style={{ fontSize: '0.75rem', opacity: 0.55, fontFamily: 'monospace' }}>
                                                                        {m.id}
                                                                    </span>
                                                                </div>
                                                            )
                                                        })}
                                                </div>
                                            </div>
                                        )}
                                    </div>

                                    <button
                                        type="button"
                                        className="btn btn-sm"
                                        onClick={onFetchOpenRouterModels}
                                        disabled={isLoadingModels}
                                        title="อัปเดตรายชื่อโมเดล"
                                    >
                                        <FiRefreshCw className={isLoadingModels ? 'spin' : ''} />
                                    </button>
                                    <button
                                        type="button"
                                        className="btn btn-sm btn-primary"
                                        onClick={() => onUpdateSetting('openrouter_model', settings.openrouter_model)}
                                        title="บันทึกชื่อโมเดล"
                                    >
                                        <FiSave />
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Security Section */}
                    <div className="settings-section">
                        <div className="sa-crawler-header">
                            <div>
                                <h3 style={{ margin: 0, marginBottom: '0.25rem' }}><FiShield /> ความปลอดภัยบัญชี Super Admin</h3>
                                <p className="sa-card-sub">เปลี่ยนรหัสผ่านสำหรับการเข้าสู่ระบบแอดมิน</p>
                            </div>
                            <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={onOpenPasswordModal}
                            >
                                <FiSettings /> เปลี่ยนรหัสผ่าน
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}
