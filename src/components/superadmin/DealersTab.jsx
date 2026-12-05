import { useState } from 'react'
import {
    FiSearch,
    FiShare2,
    FiPackage,
    FiPower,
    FiPlus,
    FiMinus,
    FiSettings,
    FiX
} from 'react-icons/fi'

export default function DealersTab({
    dealers,
    dealerCredits,
    searchTerm,
    onSearchChange,
    filterStatus,
    onFilterChange,
    onOpenInvite,
    onSelectDealer,
    onOpenAssignPackage,
    onOpenTopup,
    onOpenDeduct,
    onToggleDealerStatus,
    getBillingModelLabel,
    formatDate
}) {
    const [renderNow] = useState(() => Date.now())
    const nowDate = new Date(renderNow)
    const sevenDaysLater = new Date(renderNow + 7 * 24 * 60 * 60 * 1000)

    const creditByDealerId = new Map(dealerCredits.map(c => [c.dealer_id, c]))

    const filteredDealers = dealers.filter(d => {
        const matchSearch =
            searchTerm === '' ||
            d.full_name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
            d.email?.toLowerCase().includes(searchTerm.toLowerCase())

        const subscription = d.dealer_subscriptions?.[0]
        const isExpiring = (() => {
            if (!subscription?.expires_at) return false
            const expiresAt = new Date(subscription.expires_at)
            return expiresAt <= sevenDaysLater && ['active', 'trial'].includes(subscription.status)
        })()

        const matchFilter =
            filterStatus === 'all' ||
            (filterStatus === 'active' && d.is_active) ||
            (filterStatus === 'inactive' && !d.is_active) ||
            (filterStatus === 'trial' && d.subscription_status === 'trial') ||
            (filterStatus === 'expired' && d.subscription_status === 'expired') ||
            (filterStatus === 'expiring' && isExpiring)

        return matchSearch && matchFilter
    })

    return (
        <div className="sa-section-stack">
            {/* Compact Toolbar */}
            <div className="toolbar">
                <div className="search-box sa-search-flex">
                    <FiSearch />
                    <input
                        type="text"
                        placeholder="ค้นหาชื่อหรืออีเมลเจ้ามือ..."
                        value={searchTerm}
                        onChange={(e) => onSearchChange(e.target.value)}
                    />
                    {searchTerm && (
                        <button
                            type="button"
                            className="sa-clear-btn"
                            onClick={() => onSearchChange('')}
                            aria-label="ล้างคำค้นหา"
                        >
                            <FiX />
                        </button>
                    )}
                </div>

                <div className="sa-toolbar-right">
                    <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={onOpenInvite}
                    >
                        <FiShare2 /> เชิญเจ้ามือ (QR)
                    </button>
                </div>
            </div>

            {/* Filter Pills */}
            <div className="filter-buttons">
                {[
                    { value: 'all', label: `ทั้งหมด (${dealers.length})` },
                    { value: 'active', label: 'ใช้งาน' },
                    { value: 'inactive', label: 'ปิดใช้งาน' },
                    { value: 'trial', label: 'ทดลอง' },
                    { value: 'expiring', label: 'ใกล้หมดอายุ' },
                    { value: 'expired', label: 'หมดอายุ' }
                ].map(filter => (
                    <button
                        key={filter.value}
                        type="button"
                        className={`filter-btn ${filterStatus === filter.value ? 'active' : ''}`}
                        onClick={() => onFilterChange(filter.value)}
                    >
                        {filter.label}
                    </button>
                ))}
            </div>

            {/* Unified Dealers + Credit + Package Table (Desktop table / Mobile stacked cards) */}
            <div className="data-table-container sa-table-region" tabIndex={0} role="region" aria-label="รายชื่อเจ้ามือและยอดเครดิต">
                <table className="data-table sa-responsive-table">
                    <thead>
                        <tr>
                            <th>เจ้ามือ</th>
                            <th>เครดิตคงเหลือ</th>
                            <th>แพ็คเกจ</th>
                            <th>สถานะ / หมดอายุ</th>
                        </tr>
                    </thead>
                    <tbody>
                        {filteredDealers.map(dealer => {
                            const subscription = dealer.dealer_subscriptions?.[0]
                            const credit = creditByDealerId.get(dealer.id)
                            const bal = credit?.balance || 0
                            const pending = credit?.pending_deduction || 0
                            const debt = credit?.outstanding_debt || 0
                            const available = bal - pending
                            const threshold = credit?.warning_threshold ?? 1000

                            const creditColor =
                                available <= 0
                                    ? 'var(--color-danger, #f5576c)'
                                    : available <= threshold
                                        ? 'var(--color-warning, #ffc107)'
                                        : 'var(--color-success, #38ef7d)'

                            return (
                                <tr
                                    key={dealer.id}
                                    className={dealer.is_active === false ? 'inactive-dealer' : ''}
                                >
                                    <td data-label="เจ้ามือ" className="sa-primary-cell">
                                        <div className="dealer-info">
                                            <span className="dealer-name">{dealer.full_name || 'ไม่มีชื่อ'}</span>
                                            <span className="dealer-email">{dealer.email}</span>
                                            <div className="action-buttons sa-inline-actions">
                                                <button
                                                    type="button"
                                                    className="btn btn-icon btn-sm btn-success"
                                                    title="เติมเครดิต"
                                                    onClick={() => onOpenTopup(dealer.id)}
                                                >
                                                    <FiPlus />
                                                </button>
                                                <button
                                                    type="button"
                                                    className="btn btn-icon btn-sm btn-danger"
                                                    title="ลดเครดิต"
                                                    onClick={() => onOpenDeduct(dealer)}
                                                >
                                                    <FiMinus />
                                                </button>
                                                <button
                                                    type="button"
                                                    className="btn btn-icon btn-sm btn-primary"
                                                    title="กำหนดแพ็คเกจ"
                                                    onClick={() => onOpenAssignPackage(dealer, subscription)}
                                                >
                                                    <FiPackage />
                                                </button>
                                                <button
                                                    type="button"
                                                    className="btn btn-icon btn-sm"
                                                    title="ตั้งค่าเจ้ามือ"
                                                    onClick={() => onSelectDealer(dealer, subscription)}
                                                >
                                                    <FiSettings />
                                                </button>
                                                <button
                                                    type="button"
                                                    className={`btn btn-icon btn-sm sa-btn-push-right ${dealer.is_active === false ? 'btn-success' : 'btn-danger'}`}
                                                    title={dealer.is_active === false ? 'เปิดใช้งาน' : 'ปิดใช้งาน'}
                                                    onClick={() => onToggleDealerStatus(dealer, dealer.is_active === false)}
                                                >
                                                    <FiPower />
                                                </button>
                                            </div>
                                        </div>
                                    </td>

                                    <td data-label="เครดิตคงเหลือ">
                                        <div className="sa-credit-cell">
                                            <strong style={{ color: creditColor }}>
                                                ฿{available.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                                            </strong>
                                            {pending > 0 && (
                                                <small className="text-muted">
                                                    รอตัด ฿{pending.toLocaleString('th-TH', { minimumFractionDigits: 0 })}
                                                </small>
                                            )}
                                            {debt > 0 && (
                                                <small className="text-danger">
                                                    ค้างชำระ ฿{debt.toLocaleString('th-TH', { minimumFractionDigits: 0 })}
                                                </small>
                                            )}
                                        </div>
                                    </td>

                                    <td data-label="แพ็คเกจ">
                                        {subscription ? (
                                            <div className="sa-stack-cell">
                                                <span>{subscription.subscription_packages?.name || subscription.package_snapshot?.name || 'ไม่มีแพ็คเกจ'}</span>
                                                <small className="text-muted">
                                                    {getBillingModelLabel(subscription.billing_model)}
                                                </small>
                                            </div>
                                        ) : (
                                            <span className="text-muted">ไม่มีแพ็คเกจ</span>
                                        )}
                                    </td>

                                    <td data-label="สถานะ / หมดอายุ">
                                        <div className="sa-stack-cell">
                                            <div>
                                                <span className={`status-badge ${dealer.is_active === false ? 'badge-danger' : 'badge-success'}`}>
                                                    {dealer.is_active === false ? 'ปิดใช้งาน' : 'เปิดใช้งาน'}
                                                </span>
                                            </div>
                                            <div>
                                                <small
                                                    style={{
                                                        display: 'inline-block',
                                                        fontSize: '0.72rem',
                                                        padding: '2px 7px',
                                                        borderRadius: '999px',
                                                        background: dealer.allow_permanent_round_delete
                                                            ? 'rgba(245, 158, 11, 0.14)'
                                                            : 'rgba(16, 185, 129, 0.14)',
                                                        color: dealer.allow_permanent_round_delete ? '#f59e0b' : '#10b981',
                                                        border: dealer.allow_permanent_round_delete
                                                            ? '1px solid rgba(245, 158, 11, 0.35)'
                                                            : '1px solid rgba(16, 185, 129, 0.35)'
                                                    }}
                                                    title={dealer.allow_permanent_round_delete
                                                        ? 'เจ้ามือรายนี้สามารถลบงวดหวยถาวรได้ทันที'
                                                        : 'หากเจ้ามือลบงวด ระบบจะซ่อนไว้ให้ Super Admin ตรวจสอบก่อน'}
                                                >
                                                    {dealer.allow_permanent_round_delete ? 'ลบงวดถาวรได้' : 'ซ่อนงวดรอตรวจ'}
                                                </small>
                                            </div>
                                            <small
                                                className={
                                                    !subscription?.expires_at
                                                        ? 'text-muted'
                                                        : new Date(subscription.expires_at) < nowDate
                                                            ? 'text-danger'
                                                            : new Date(subscription.expires_at) < sevenDaysLater
                                                                ? 'text-warning'
                                                                : 'text-muted'
                                                }
                                            >
                                                {subscription?.expires_at ? `หมดอายุ ${formatDate(subscription.expires_at)}` : 'ไม่กำหนดวันหมดอายุ'}
                                            </small>
                                        </div>
                                    </td>
                                </tr>
                            )
                        })}
                    </tbody>
                </table>
                {filteredDealers.length === 0 && (
                    <div className="empty-state">ไม่พบเจ้ามือตามเงื่อนไข</div>
                )}
            </div>
        </div>
    )
}
