import QRCode from 'react-qr-code'
import {
    FiX,
    FiSave,
    FiPackage,
    FiCheck,
    FiCreditCard,
    FiShare2,
    FiMinus,
    FiAlertCircle,
    FiRefreshCw,
    FiEye,
    FiPower,
    FiCopy,
    FiPlus,
    FiFileText,
    FiShield,
    FiTrash2
} from 'react-icons/fi'
import ChangePasswordModal from '../ChangePasswordModal'
import { LOTTERY_TYPES } from '../../constants/lotteryTypes'

export default function SuperAdminModals({
    // Invite Modal
    showInviteModal,
    setShowInviteModal,
    toast,
    // Slip Preview Modal
    previewSlipUrl,
    setPreviewSlipUrl,
    // Invoice Detail Modal
    selectedInvoice,
    setSelectedInvoice,
    // Package Modal
    showPackageModal,
    setShowPackageModal,
    editingPackage,
    packageForm,
    setPackageForm,
    handleSavePackage,
    // Assign Package Modal
    showAssignPackageModal,
    setShowAssignPackageModal,
    assignPackageForm,
    setAssignPackageForm,
    handleAssignPackage,
    packages,
    // Topup Modal
    showTopupModal,
    setShowTopupModal,
    topupForm,
    setTopupForm,
    topupLoading,
    handleTopupCredit,
    // Deduct Modal
    showDeductModal,
    setShowDeductModal,
    deductForm,
    setDeductForm,
    deductLoading,
    handleDeductCredit,
    // Bank Account Modal
    showBankAccountModal,
    setShowBankAccountModal,
    editingBankAccount,
    bankAccountForm,
    setBankAccountForm,
    handleSaveBankAccount,
    thaiBanks,
    // Assign Bank Modal
    showAssignBankModal,
    setShowAssignBankModal,
    assignBankForm,
    setAssignBankForm,
    handleAssignBankToDealer,
    bankAccounts,
    // Dealer Detail Modal
    showDealerModal,
    setShowDealerModal,
    selectedDealer,
    dealerCredits,
    dealerBankAssignments,
    editingLotteryTypes,
    toggleLotteryType,
    savingLotteryTypes,
    handleSaveLotteryTypes,
    toggleDealerStatus,
    toggleDealerPermanentDelete,
    // Shared Lists & Helpers
    dealers,
    formatCurrency,
    formatDate,
    getStatusBadge,
    // Password Modal
    showPasswordModal,
    setShowPasswordModal
}) {
    const inviteLink = `${window.location.origin}/register?role=dealer`

    const handleCopyInvite = () => {
        const textArea = document.createElement('textarea')
        textArea.value = inviteLink
        textArea.style.position = 'fixed'
        textArea.style.left = '-9999px'
        document.body.appendChild(textArea)
        textArea.select()
        try {
            document.execCommand('copy')
            toast.success('คัดลอกลิงก์แล้ว!')
        } catch {
            navigator.clipboard?.writeText(inviteLink)
                .then(() => toast.success('คัดลอกลิงก์แล้ว!'))
                .catch(() => toast.error('ไม่สามารถคัดลอกได้ กรุณาคัดลอกด้วยตัวเอง'))
        }
        document.body.removeChild(textArea)
    }

    return (
        <>
            {/* Invite Dealer QR Modal */}
            {showInviteModal && (
                <div className="modal-overlay" onClick={() => setShowInviteModal(false)}>
                    <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '460px' }}>
                        <div className="modal-header">
                            <h3><FiShare2 /> เชิญเจ้ามือใหม่</h3>
                            <button type="button" className="btn btn-icon" onClick={() => setShowInviteModal(false)}>
                                <FiX />
                            </button>
                        </div>
                        <div className="modal-body" style={{ textAlign: 'center' }}>
                            <p className="sa-card-sub" style={{ marginBottom: '1.25rem' }}>
                                ส่งลิงก์หรือให้สแกน QR Code เพื่อสมัครเป็นเจ้ามือในระบบ
                            </p>
                            <div className="qr-code-bg" style={{ display: 'inline-block', marginBottom: '1.25rem' }}>
                                <QRCode value={inviteLink} size={160} />
                            </div>
                            <div className="invitation-link" style={{ marginBottom: '1rem', textAlign: 'left' }}>
                                {inviteLink}
                            </div>
                            <button type="button" className="btn btn-primary" style={{ width: '100%' }} onClick={handleCopyInvite}>
                                <FiCopy /> คัดลอกลิงก์เชิญ
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Slip / Proof Preview Modal */}
            {previewSlipUrl && (
                <div className="modal-overlay" onClick={() => setPreviewSlipUrl(null)}>
                    <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '520px' }}>
                        <div className="modal-header">
                            <h3>หลักฐานการโอนเงิน</h3>
                            <button type="button" className="btn btn-icon" onClick={() => setPreviewSlipUrl(null)}>
                                <FiX />
                            </button>
                        </div>
                        <div className="modal-body" style={{ textAlign: 'center' }}>
                            <img
                                src={previewSlipUrl}
                                alt="สลิปการโอนเงิน"
                                style={{ maxWidth: '100%', maxHeight: '70vh', borderRadius: '10px', objectFit: 'contain' }}
                            />
                        </div>
                        <div className="modal-footer">
                            <a
                                href={previewSlipUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="btn btn-sm"
                            >
                                เปิดในแท็บใหม่
                            </a>
                            <button type="button" className="btn btn-primary btn-sm" onClick={() => setPreviewSlipUrl(null)}>
                                ปิด
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Invoice Detail Modal */}
            {selectedInvoice && (
                <div className="modal-overlay" onClick={() => setSelectedInvoice(null)}>
                    <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '480px' }}>
                        <div className="modal-header">
                            <h3><FiFileText /> รายละเอียดใบแจ้งหนี้</h3>
                            <button type="button" className="btn btn-icon" onClick={() => setSelectedInvoice(null)}>
                                <FiX />
                            </button>
                        </div>
                        <div className="modal-body">
                            <div className="sa-detail-list">
                                <div className="sa-detail-row">
                                    <span>เลขที่ใบแจ้งหนี้</span>
                                    <strong>{selectedInvoice.invoice_number}</strong>
                                </div>
                                <div className="sa-detail-row">
                                    <span>เจ้ามือ</span>
                                    <strong>{selectedInvoice.profiles?.full_name || selectedInvoice.profiles?.email || '-'}</strong>
                                </div>
                                <div className="sa-detail-row">
                                    <span>ยอดเงินรวม</span>
                                    <strong>{formatCurrency(selectedInvoice.total_amount)}</strong>
                                </div>
                                <div className="sa-detail-row">
                                    <span>ครบกำหนดชำระ</span>
                                    <strong>{selectedInvoice.due_date ? formatDate(selectedInvoice.due_date) : '-'}</strong>
                                </div>
                                {selectedInvoice.paid_date && (
                                    <div className="sa-detail-row">
                                        <span>วันที่ชำระ</span>
                                        <strong>{formatDate(selectedInvoice.paid_date)}</strong>
                                    </div>
                                )}
                                <div className="sa-detail-row">
                                    <span>สถานะ</span>
                                    {getStatusBadge(selectedInvoice.status)}
                                </div>
                                {selectedInvoice.notes && (
                                    <div className="sa-detail-row">
                                        <span>หมายเหตุ</span>
                                        <span>{selectedInvoice.notes}</span>
                                    </div>
                                )}
                            </div>
                        </div>
                        <div className="modal-footer">
                            <button type="button" className="btn btn-primary" onClick={() => setSelectedInvoice(null)}>
                                ปิด
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Package Modal */}
            {showPackageModal && (
                <div className="modal-overlay" onClick={() => setShowPackageModal(false)}>
                    <div className="modal-content" onClick={e => e.stopPropagation()}>
                        <div className="modal-header">
                            <h3>{editingPackage ? 'แก้ไขแพ็คเกจ' : 'เพิ่มแพ็คเกจใหม่'}</h3>
                            <button type="button" className="btn btn-icon" onClick={() => setShowPackageModal(false)}>
                                <FiX />
                            </button>
                        </div>
                        <div className="modal-body">
                            <div className="form-group">
                                <label>ชื่อแพ็คเกจ</label>
                                <input
                                    type="text"
                                    value={packageForm.name}
                                    onChange={(e) => setPackageForm({ ...packageForm, name: e.target.value })}
                                    placeholder="เช่น เริ่มต้น, มาตรฐาน, พรีเมียม"
                                />
                            </div>

                            <div className="form-group">
                                <label>รายละเอียด</label>
                                <textarea
                                    value={packageForm.description}
                                    onChange={(e) => setPackageForm({ ...packageForm, description: e.target.value })}
                                    placeholder="คำอธิบายแพ็คเกจ"
                                ></textarea>
                            </div>

                            <div className="form-group">
                                <label>โมเดลการเก็บเงิน</label>
                                <select
                                    value={packageForm.billing_model}
                                    onChange={(e) => setPackageForm({ ...packageForm, billing_model: e.target.value })}
                                >
                                    <option value="package">แพ็คเกจ (รายเดือน/รายปี)</option>
                                    <option value="per_device">ต่อเครื่อง + User</option>
                                    <option value="percentage">เปอร์เซ็นต์จากยอด</option>
                                    <option value="profit_percentage">เปอร์เซ็นต์จากกำไร</option>
                                    <option value="per_user_yearly">รายหัวต่อปี (สมาชิก)</option>
                                </select>
                            </div>

                            {packageForm.billing_model === 'per_user_yearly' ? (
                                <div className="form-group">
                                    <label>ราคาต่อสมาชิกต่อปี (฿)</label>
                                    <input
                                        type="number"
                                        value={packageForm.price_per_user_per_year}
                                        onChange={(e) => setPackageForm({ ...packageForm, price_per_user_per_year: e.target.value })}
                                        placeholder="เช่น 3000"
                                    />
                                    <small className="form-hint">ตัดเครดิตจาก dealer เมื่อสร้าง/รับ/ต่ออายุสมาชิก</small>
                                </div>
                            ) : (packageForm.billing_model !== 'percentage' && packageForm.billing_model !== 'profit_percentage') ? (
                                <div className="form-row">
                                    <div className="form-group">
                                        <label>ราคารายเดือน (฿)</label>
                                        <input
                                            type="number"
                                            value={packageForm.monthly_price}
                                            onChange={(e) => setPackageForm({ ...packageForm, monthly_price: e.target.value })}
                                        />
                                    </div>
                                    <div className="form-group">
                                        <label>ราคารายปี (฿)</label>
                                        <input
                                            type="number"
                                            value={packageForm.yearly_price}
                                            onChange={(e) => setPackageForm({ ...packageForm, yearly_price: e.target.value })}
                                        />
                                    </div>
                                </div>
                            ) : (
                                <>
                                    <div className="form-group">
                                        <label>{packageForm.billing_model === 'profit_percentage' ? 'อัตรา % จากยอดขาย (สำหรับรอตัด)' : 'อัตราเปอร์เซ็นต์ (%)'}</label>
                                        <input
                                            type="number"
                                            step="0.1"
                                            value={packageForm.percentage_rate}
                                            onChange={(e) => setPackageForm({ ...packageForm, percentage_rate: e.target.value })}
                                        />
                                    </div>
                                    {packageForm.billing_model === 'profit_percentage' && (
                                        <div className="form-group">
                                            <label>อัตรา % จากกำไร (สำหรับตัดจริง)</label>
                                            <input
                                                type="number"
                                                step="0.1"
                                                value={packageForm.profit_percentage_rate}
                                                onChange={(e) => setPackageForm({ ...packageForm, profit_percentage_rate: e.target.value })}
                                            />
                                        </div>
                                    )}
                                    <div className="form-group">
                                        <label>จำนวนเงินขั้นต่ำก่อนตัดเครดิต (฿)</label>
                                        <input
                                            type="number"
                                            step="1000"
                                            value={packageForm.min_amount_before_charge}
                                            onChange={(e) => setPackageForm({ ...packageForm, min_amount_before_charge: e.target.value })}
                                            placeholder="0 = ตัดเครดิตตั้งแต่บาทแรก"
                                        />
                                    </div>
                                    <div className="form-row">
                                        <div className="form-group">
                                            <label>ตัดเครดิตขั้นต่ำ (฿)</label>
                                            <input
                                                type="number"
                                                step="1"
                                                value={packageForm.min_deduction}
                                                onChange={(e) => setPackageForm({ ...packageForm, min_deduction: e.target.value })}
                                            />
                                        </div>
                                        <div className="form-group">
                                            <label>ตัดเครดิตสูงสุด (฿)</label>
                                            <input
                                                type="number"
                                                step="1000"
                                                value={packageForm.max_deduction}
                                                onChange={(e) => setPackageForm({ ...packageForm, max_deduction: e.target.value })}
                                            />
                                        </div>
                                    </div>
                                </>
                            )}

                            <div className="form-row">
                                <div className="form-group">
                                    <label>จำนวนลูกค้าสูงสุด (0 = ไม่จำกัด)</label>
                                    <input
                                        type="number"
                                        value={packageForm.max_users}
                                        onChange={(e) => setPackageForm({ ...packageForm, max_users: e.target.value })}
                                    />
                                </div>
                                <div className="form-group">
                                    <label>ค่าลูกค้าเพิ่ม (฿/คน)</label>
                                    <input
                                        type="number"
                                        value={packageForm.extra_user_price}
                                        onChange={(e) => setPackageForm({ ...packageForm, extra_user_price: e.target.value })}
                                    />
                                </div>
                            </div>

                            <div className="form-row checkboxes">
                                <label className="checkbox-label">
                                    <input
                                        type="checkbox"
                                        checked={packageForm.is_featured}
                                        onChange={(e) => setPackageForm({ ...packageForm, is_featured: e.target.checked })}
                                    />
                                    แพ็คเกจแนะนำ
                                </label>
                                <label className="checkbox-label">
                                    <input
                                        type="checkbox"
                                        checked={packageForm.is_active}
                                        onChange={(e) => setPackageForm({ ...packageForm, is_active: e.target.checked })}
                                    />
                                    เปิดใช้งาน
                                </label>
                            </div>
                        </div>
                        <div className="modal-footer">
                            <button type="button" className="btn" onClick={() => setShowPackageModal(false)}>ยกเลิก</button>
                            <button type="button" className="btn btn-primary" onClick={handleSavePackage}>
                                <FiSave /> บันทึก
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Assign Package Modal */}
            {showAssignPackageModal && selectedDealer && (
                <div className="modal-overlay" onClick={() => setShowAssignPackageModal(false)}>
                    <div className="modal" onClick={(e) => e.stopPropagation()}>
                        <div className="modal-header">
                            <h3><FiPackage /> กำหนดแพ็คเกจ</h3>
                            <button type="button" className="btn btn-icon" onClick={() => setShowAssignPackageModal(false)}>
                                <FiX />
                            </button>
                        </div>
                        <div className="modal-body">
                            <div className="dealer-assign-info">
                                <strong>เจ้ามือ:</strong> {selectedDealer.full_name || selectedDealer.email}
                            </div>

                            {selectedDealer.subscription && (
                                <div className="sa-highlight-box" style={{ marginBottom: '1rem' }}>
                                    {(() => {
                                        const sub = selectedDealer.subscription
                                        const pkg = sub.subscription_packages || sub.package_snapshot || {}
                                        return (
                                            <div className="sa-detail-list">
                                                <div className="sa-detail-row">
                                                    <span>แพ็คเกจปัจจุบัน</span>
                                                    <strong>{pkg.name || 'ไม่ระบุ'}</strong>
                                                </div>
                                                {sub.expires_at && (
                                                    <div className="sa-detail-row">
                                                        <span>หมดอายุ</span>
                                                        <strong>{formatDate(sub.expires_at)}</strong>
                                                    </div>
                                                )}
                                            </div>
                                        )
                                    })()}
                                </div>
                            )}

                            <div className="form-group">
                                <label>เลือกแพ็คเกจ</label>
                                <select
                                    value={assignPackageForm.package_id}
                                    onChange={(e) => setAssignPackageForm({ ...assignPackageForm, package_id: e.target.value })}
                                >
                                    <option value="">-- เลือกแพ็คเกจ --</option>
                                    {packages.filter(p => p.is_active).map(pkg => (
                                        <option key={pkg.id} value={pkg.id}>
                                            {pkg.name} - {pkg.billing_model === 'per_user_yearly'
                                                ? `${formatCurrency(pkg.price_per_user_per_year)}/คน/ปี`
                                                : pkg.billing_model === 'profit_percentage'
                                                    ? `${pkg.profit_percentage_rate}% กำไร / ${pkg.percentage_rate}% ยอด`
                                                    : pkg.billing_model === 'percentage'
                                                        ? `${pkg.percentage_rate}% ยอดขาย`
                                                        : `${formatCurrency(pkg.monthly_price)}/เดือน`}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            <div className="form-group">
                                <label>รอบการเรียกเก็บ</label>
                                <select
                                    value={assignPackageForm.billing_cycle}
                                    onChange={(e) => setAssignPackageForm({ ...assignPackageForm, billing_cycle: e.target.value })}
                                    disabled={assignPackageForm.is_trial}
                                >
                                    <option value="monthly">รายเดือน</option>
                                    <option value="yearly">รายปี</option>
                                    <option value="immediate">เก็บทันทีหลังปิดงวด</option>
                                </select>
                            </div>

                            <div className="form-row checkboxes" style={{ marginBottom: '1rem' }}>
                                <label className="checkbox-label">
                                    <input
                                        type="checkbox"
                                        checked={assignPackageForm.is_trial}
                                        onChange={(e) => setAssignPackageForm({ ...assignPackageForm, is_trial: e.target.checked })}
                                    />
                                    ทดลองใช้
                                </label>
                            </div>

                            {assignPackageForm.is_trial && (
                                <div className="form-group">
                                    <label>จำนวนวันทดลอง</label>
                                    <input
                                        type="number"
                                        value={assignPackageForm.trial_days}
                                        onChange={(e) => setAssignPackageForm({ ...assignPackageForm, trial_days: parseInt(e.target.value, 10) || 30 })}
                                        min="1"
                                        max="365"
                                    />
                                </div>
                            )}

                            <div className="form-group">
                                <label>วันหมดอายุแพ็คเกจ</label>
                                <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
                                    <label className="checkbox-label">
                                        <input
                                            type="radio"
                                            name="expiry_type"
                                            checked={!assignPackageForm.has_expiry}
                                            onChange={() => setAssignPackageForm({ ...assignPackageForm, has_expiry: false, expires_at: '' })}
                                        />
                                        ไม่กำหนดเวลา
                                    </label>
                                    <label className="checkbox-label">
                                        <input
                                            type="radio"
                                            name="expiry_type"
                                            checked={assignPackageForm.has_expiry}
                                            onChange={() => setAssignPackageForm({ ...assignPackageForm, has_expiry: true })}
                                        />
                                        กำหนดวันหมดอายุ
                                    </label>
                                </div>
                                {assignPackageForm.has_expiry && (
                                    <input
                                        type="date"
                                        value={assignPackageForm.expires_at}
                                        onChange={(e) => setAssignPackageForm({ ...assignPackageForm, expires_at: e.target.value })}
                                        min={new Date().toISOString().split('T')[0]}
                                    />
                                )}
                            </div>
                        </div>
                        <div className="modal-footer">
                            <button type="button" className="btn" onClick={() => setShowAssignPackageModal(false)}>ยกเลิก</button>
                            <button type="button" className="btn btn-primary" onClick={handleAssignPackage}>
                                <FiCheck /> กำหนดแพ็คเกจ
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Topup Credit Modal */}
            {showTopupModal && (
                <div className="modal-overlay" onClick={() => setShowTopupModal(false)}>
                    <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '480px' }}>
                        <div className="modal-header">
                            <h3><FiCreditCard /> เติมเครดิตเจ้ามือ</h3>
                            <button type="button" className="btn btn-icon" onClick={() => setShowTopupModal(false)}>
                                <FiX />
                            </button>
                        </div>
                        <div className="modal-body">
                            <div className="form-group">
                                <label>เลือกเจ้ามือ</label>
                                <select
                                    value={topupForm.dealer_id}
                                    onChange={(e) => setTopupForm({ ...topupForm, dealer_id: e.target.value })}
                                >
                                    <option value="">-- เลือกเจ้ามือ --</option>
                                    {dealers.map(dealer => (
                                        <option key={dealer.id} value={dealer.id}>
                                            {dealer.full_name || dealer.email}
                                        </option>
                                    ))}
                                </select>
                            </div>
                            <div className="form-group">
                                <label>จำนวนเงิน (บาท)</label>
                                <input
                                    type="number"
                                    value={topupForm.amount}
                                    onChange={(e) => setTopupForm({ ...topupForm, amount: e.target.value })}
                                    placeholder="0.00"
                                    min="0"
                                    step="0.01"
                                />
                            </div>
                            <div className="form-group">
                                <label>หมายเหตุ (ไม่บังคับ)</label>
                                <input
                                    type="text"
                                    value={topupForm.description}
                                    onChange={(e) => setTopupForm({ ...topupForm, description: e.target.value })}
                                    placeholder="เช่น เติมเครดิต, โอนเงินวันที่..."
                                />
                            </div>
                        </div>
                        <div className="modal-footer">
                            <button type="button" className="btn" onClick={() => setShowTopupModal(false)}>ยกเลิก</button>
                            <button
                                type="button"
                                className="btn btn-primary"
                                onClick={handleTopupCredit}
                                disabled={topupLoading || !topupForm.dealer_id || !topupForm.amount}
                            >
                                {topupLoading ? 'กำลังดำเนินการ...' : <><FiCheck /> เติมเครดิต</>}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Deduct Credit Modal */}
            {showDeductModal && (
                <div className="modal-overlay" onClick={() => setShowDeductModal(false)}>
                    <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '480px' }}>
                        <div className="modal-header">
                            <h3><FiMinus /> หักเครดิต</h3>
                            <button type="button" className="btn btn-icon" onClick={() => setShowDeductModal(false)}>
                                <FiX />
                            </button>
                        </div>
                        <div className="modal-body">
                            <div className="alert alert-warning" style={{ marginBottom: '1rem' }}>
                                <FiAlertCircle />
                                <span>การหักเครดิตจะบันทึกในประวัติการทำรายการ</span>
                            </div>
                            <div className="form-group">
                                <label>เจ้ามือ</label>
                                <input type="text" value={deductForm.dealer_name} disabled />
                            </div>
                            <div className="form-group">
                                <label>จำนวนเงินที่ต้องการหัก (฿) *</label>
                                <input
                                    type="number"
                                    placeholder="0.00"
                                    value={deductForm.amount}
                                    onChange={(e) => setDeductForm({ ...deductForm, amount: e.target.value })}
                                    min="0"
                                    step="0.01"
                                />
                            </div>
                            <div className="form-group">
                                <label>เหตุผลในการหักเครดิต *</label>
                                <textarea
                                    placeholder="ระบุเหตุผล เช่น เติมผิด, ยกเลิกรายการ..."
                                    value={deductForm.reason}
                                    onChange={(e) => setDeductForm({ ...deductForm, reason: e.target.value })}
                                    rows={3}
                                />
                            </div>
                        </div>
                        <div className="modal-footer">
                            <button type="button" className="btn" onClick={() => setShowDeductModal(false)}>ยกเลิก</button>
                            <button
                                type="button"
                                className="btn btn-danger"
                                onClick={handleDeductCredit}
                                disabled={deductLoading || !deductForm.amount || !deductForm.reason}
                            >
                                {deductLoading ? <><FiRefreshCw className="spin" /> กำลังดำเนินการ...</> : <><FiMinus /> หักเครดิต</>}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Bank Account Modal */}
            {showBankAccountModal && (
                <div className="modal-overlay" onClick={() => setShowBankAccountModal(false)}>
                    <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '480px' }}>
                        <div className="modal-header">
                            <h3><FiCreditCard /> {editingBankAccount ? 'แก้ไขบัญชีธนาคาร' : 'เพิ่มบัญชีธนาคาร'}</h3>
                            <button type="button" className="btn btn-icon" onClick={() => setShowBankAccountModal(false)}>
                                <FiX />
                            </button>
                        </div>
                        <div className="modal-body">
                            <div className="form-group">
                                <label>ธนาคาร</label>
                                <select
                                    value={bankAccountForm.bank_code}
                                    onChange={(e) => {
                                        const bank = thaiBanks.find(b => b.code === e.target.value)
                                        setBankAccountForm({
                                            ...bankAccountForm,
                                            bank_code: e.target.value,
                                            bank_name: bank ? bank.name : ''
                                        })
                                    }}
                                >
                                    <option value="">-- เลือกธนาคาร --</option>
                                    {thaiBanks.map(bank => (
                                        <option key={bank.code} value={bank.code}>{bank.name}</option>
                                    ))}
                                </select>
                            </div>
                            <div className="form-group">
                                <label>เลขบัญชี</label>
                                <input
                                    type="text"
                                    value={bankAccountForm.account_number}
                                    onChange={(e) => setBankAccountForm({ ...bankAccountForm, account_number: e.target.value })}
                                    placeholder="xxx-x-xxxxx-x"
                                />
                            </div>
                            <div className="form-group">
                                <label>ชื่อบัญชี</label>
                                <input
                                    type="text"
                                    value={bankAccountForm.account_name}
                                    onChange={(e) => setBankAccountForm({ ...bankAccountForm, account_name: e.target.value })}
                                    placeholder="ชื่อ-นามสกุล"
                                />
                            </div>
                            <div className="form-row checkboxes">
                                <label className="checkbox-label">
                                    <input
                                        type="checkbox"
                                        checked={bankAccountForm.is_active}
                                        onChange={(e) => setBankAccountForm({ ...bankAccountForm, is_active: e.target.checked })}
                                    />
                                    เปิดใช้งาน
                                </label>
                            </div>
                        </div>
                        <div className="modal-footer">
                            <button type="button" className="btn" onClick={() => setShowBankAccountModal(false)}>ยกเลิก</button>
                            <button
                                type="button"
                                className="btn btn-primary"
                                onClick={handleSaveBankAccount}
                                disabled={!bankAccountForm.bank_name || !bankAccountForm.account_number || !bankAccountForm.account_name}
                            >
                                <FiCheck /> {editingBankAccount ? 'บันทึก' : 'เพิ่มบัญชี'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Assign Bank to Dealer Modal */}
            {showAssignBankModal && (
                <div className="modal-overlay" onClick={() => setShowAssignBankModal(false)}>
                    <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '480px' }}>
                        <div className="modal-header">
                            <h3><FiShare2 /> ผูกบัญชีธนาคารกับ Dealer</h3>
                            <button type="button" className="btn btn-icon" onClick={() => setShowAssignBankModal(false)}>
                                <FiX />
                            </button>
                        </div>
                        <div className="modal-body">
                            <div className="form-group">
                                <label>เลือก Dealer</label>
                                <select
                                    value={assignBankForm.dealer_id}
                                    onChange={(e) => setAssignBankForm({ ...assignBankForm, dealer_id: e.target.value })}
                                >
                                    <option value="">-- เลือก Dealer --</option>
                                    {dealers.map(dealer => (
                                        <option key={dealer.id} value={dealer.id}>
                                            {dealer.full_name || dealer.email}
                                        </option>
                                    ))}
                                </select>
                            </div>
                            <div className="form-group">
                                <label>เลือกบัญชีธนาคาร</label>
                                <select
                                    value={assignBankForm.bank_account_id}
                                    onChange={(e) => setAssignBankForm({ ...assignBankForm, bank_account_id: e.target.value })}
                                >
                                    <option value="">-- เลือกบัญชี --</option>
                                    {bankAccounts.filter(a => a.is_active).map(account => (
                                        <option key={account.id} value={account.id}>
                                            {account.bank_name} - {account.account_number} ({account.account_name})
                                        </option>
                                    ))}
                                </select>
                            </div>
                        </div>
                        <div className="modal-footer">
                            <button type="button" className="btn" onClick={() => setShowAssignBankModal(false)}>ยกเลิก</button>
                            <button
                                type="button"
                                className="btn btn-primary"
                                onClick={handleAssignBankToDealer}
                                disabled={!assignBankForm.dealer_id || !assignBankForm.bank_account_id}
                            >
                                <FiCheck /> ผูกบัญชี
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Enhanced Unified Dealer Detail Modal */}
            {showDealerModal && selectedDealer && (
                <div className="modal-overlay" onClick={() => setShowDealerModal(false)}>
                    <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '580px' }}>
                        <div className="modal-header">
                            <h3><FiEye /> ข้อมูลเจ้ามือ</h3>
                            <button type="button" className="btn btn-icon" onClick={() => setShowDealerModal(false)}>
                                <FiX />
                            </button>
                        </div>
                        <div className="modal-body">
                            {(() => {
                                const cr = dealerCredits.find(c => c.dealer_id === selectedDealer.id)
                                const bal = cr?.balance || 0
                                const pending = cr?.pending_deduction || 0
                                const debt = cr?.outstanding_debt || 0
                                const available = bal - pending
                                const assignedBanks = dealerBankAssignments.filter(a => a.dealer_id === selectedDealer.id)

                                return (
                                    <div className="sa-section-stack">
                                        <div className="sa-detail-list">
                                            <div className="sa-detail-row">
                                                <span>ชื่อ</span>
                                                <strong>{selectedDealer.full_name || '-'}</strong>
                                            </div>
                                            <div className="sa-detail-row">
                                                <span>อีเมล</span>
                                                <strong>{selectedDealer.email || '-'}</strong>
                                            </div>
                                            <div className="sa-detail-row">
                                                <span>เบอร์โทร</span>
                                                <strong>{selectedDealer.phone || '-'}</strong>
                                            </div>
                                            <div className="sa-detail-row">
                                                <span>แพ็คเกจ</span>
                                                <strong>{selectedDealer.subscription?.subscription_packages?.name || selectedDealer.subscription?.package_snapshot?.name || 'ไม่มีแพ็คเกจ'}</strong>
                                            </div>
                                            <div className="sa-detail-row">
                                                <span>เครดิตคงเหลือ</span>
                                                <div style={{ textAlign: 'right' }}>
                                                    <strong style={{ color: available <= 0 ? 'var(--color-danger, #f5576c)' : 'var(--color-success, #38ef7d)' }}>
                                                        ฿{available.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                                                    </strong>
                                                    {(pending > 0 || debt > 0) && (
                                                        <div className="text-muted" style={{ fontSize: '0.75rem' }}>
                                                            {pending > 0 && `รอตัด ฿${pending.toLocaleString()} `}
                                                            {debt > 0 && `ค้าง ฿${debt.toLocaleString()}`}
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                            {assignedBanks.length > 0 && (
                                                <div className="sa-detail-row">
                                                    <span>บัญชีรับเงินที่ผูก</span>
                                                    <div style={{ textAlign: 'right' }}>
                                                        {assignedBanks.map(b => (
                                                            <div key={b.id} style={{ fontSize: '0.85rem' }}>
                                                                {b.bank_account?.bank_name} ({b.bank_account?.account_number})
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                            )}
                                            <div className="sa-detail-row">
                                                <span>วันที่สมัคร</span>
                                                <strong>{selectedDealer.created_at ? formatDate(selectedDealer.created_at) : '-'}</strong>
                                            </div>
                                        </div>

                                        {/* Quick Controls */}
                                        <div className="sa-action-wrap">
                                            <button
                                                type="button"
                                                className="btn btn-sm btn-success"
                                                onClick={() => {
                                                    setTopupForm({ dealer_id: selectedDealer.id, amount: '', description: '' })
                                                    setShowDealerModal(false)
                                                    setShowTopupModal(true)
                                                }}
                                            >
                                                <FiPlus /> เติมเครดิต
                                            </button>
                                            <button
                                                type="button"
                                                className="btn btn-sm btn-danger"
                                                onClick={() => {
                                                    setDeductForm({
                                                        dealer_id: selectedDealer.id,
                                                        dealer_name: selectedDealer.full_name || 'ไม่ระบุ',
                                                        amount: '',
                                                        reason: ''
                                                    })
                                                    setShowDealerModal(false)
                                                    setShowDeductModal(true)
                                                }}
                                            >
                                                <FiMinus /> ลดเครดิต
                                            </button>
                                            <button
                                                type="button"
                                                className="btn btn-sm btn-primary"
                                                onClick={() => {
                                                    setShowDealerModal(false)
                                                    setShowAssignPackageModal(true)
                                                }}
                                            >
                                                <FiPackage /> เปลี่ยนแพ็คเกจ
                                            </button>
                                        </div>

                                        {/* Allowed Lottery Types */}
                                        <div className="sa-highlight-box">
                                            <div style={{ fontWeight: '600', marginBottom: '0.75rem' }}>
                                                ประเภทหวยที่อนุญาต
                                            </div>
                                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.75rem' }}>
                                                {Object.entries(LOTTERY_TYPES).map(([key, label]) => {
                                                    const active = editingLotteryTypes.includes(key)
                                                    return (
                                                        <button
                                                            key={key}
                                                            type="button"
                                                            className={`filter-btn ${active ? 'active' : ''}`}
                                                            onClick={() => toggleLotteryType(key)}
                                                        >
                                                            {active ? '✓ ' : ''}{label}
                                                        </button>
                                                    )
                                                })}
                                            </div>
                                            <button
                                                type="button"
                                                className="btn btn-primary btn-sm"
                                                onClick={handleSaveLotteryTypes}
                                                disabled={savingLotteryTypes}
                                                style={{ width: '100%' }}
                                            >
                                                {savingLotteryTypes ? 'กำลังบันทึก...' : <><FiSave /> บันทึกประเภทหวย</>}
                                            </button>
                                        </div>

                                        {/* Permanent Round Delete Permission (Audit Protection) */}
                                        <div className="sa-highlight-box" style={{ marginTop: '0.85rem' }}>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem', flexWrap: 'wrap' }}>
                                                <div style={{ fontWeight: '600', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                                    <FiShield /> สิทธิ์ลบงวดหวยของเจ้ามือ
                                                </div>
                                                <span className={`status-badge ${selectedDealer.allow_permanent_round_delete ? 'badge-warning' : 'badge-success'}`}>
                                                    {selectedDealer.allow_permanent_round_delete ? 'ลบถาวรทันที' : 'ซ่อนเก็บไว้ตรวจสอบ'}
                                                </span>
                                            </div>
                                            <p className="text-muted" style={{ fontSize: '0.78rem', margin: '0 0 0.7rem', lineHeight: 1.45 }}>
                                                ไม่ว่าจะเลือกแบบไหน ฝั่งเจ้ามือจะเห็นว่าลบงวดออกตามปกติ แต่หากตั้งเป็น <strong>"ไม่อนุญาต (ซ่อนไว้)"</strong> ระบบจะยังเก็บงวดและโพยไว้ให้ Super Admin ตรวจสอบความถูกต้องในหน้า <strong>งวดหวย</strong> ก่อนลบถาวร
                                            </p>
                                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                                                <button
                                                    type="button"
                                                    className={`filter-btn ${!selectedDealer.allow_permanent_round_delete ? 'active' : ''}`}
                                                    style={{ flex: '1 1 180px' }}
                                                    onClick={() => {
                                                        if (selectedDealer.allow_permanent_round_delete) {
                                                            toggleDealerPermanentDelete?.(selectedDealer, false)
                                                        }
                                                    }}
                                                >
                                                    <FiShield /> {!selectedDealer.allow_permanent_round_delete ? '✓ ' : ''}ไม่อนุญาต (ซ่อนเก็บไว้ตรวจ)
                                                </button>
                                                <button
                                                    type="button"
                                                    className={`filter-btn ${selectedDealer.allow_permanent_round_delete ? 'active' : ''}`}
                                                    style={{ flex: '1 1 180px' }}
                                                    onClick={() => {
                                                        if (!selectedDealer.allow_permanent_round_delete) {
                                                            toggleDealerPermanentDelete?.(selectedDealer, true)
                                                        }
                                                    }}
                                                >
                                                    <FiTrash2 /> {selectedDealer.allow_permanent_round_delete ? '✓ ' : ''}อนุญาตให้ลบถาวรทันที
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                )
                            })()}
                        </div>
                        <div className="modal-footer">
                            <button type="button" className="btn" onClick={() => setShowDealerModal(false)}>ปิด</button>
                            <button
                                type="button"
                                className={`btn ${selectedDealer.is_active === false ? 'btn-success' : 'btn-danger'}`}
                                onClick={() => {
                                    toggleDealerStatus(selectedDealer, selectedDealer.is_active === false)
                                    setShowDealerModal(false)
                                }}
                            >
                                <FiPower /> {selectedDealer.is_active === false ? 'เปิดใช้งาน' : 'ปิดใช้งาน'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Change Password Modal */}
            <ChangePasswordModal
                isOpen={showPasswordModal}
                onClose={() => setShowPasswordModal(false)}
            />
        </>
    )
}
