import { Fragment, useMemo, useState } from 'react'
import {
    FiSearch,
    FiShare2,
    FiPackage,
    FiPower,
    FiPlus,
    FiMinus,
    FiSettings,
    FiX,
    FiChevronDown,
    FiChevronUp,
    FiArrowUp,
    FiArrowDown
} from 'react-icons/fi'
import {
    buildDealerRevenueMap,
    sortDealers,
    formatCompactBaht
} from '../../utils/dealerRevenueHelper'

const PERIOD_OPTIONS = [
    { value: 'all', label: 'ทั้งหมด' },
    { value: 'this_month', label: 'เดือนนี้' },
    { value: '30d', label: '30 วัน' }
]

const SORT_OPTIONS = [
    { value: 'revenue_desc', label: 'รายได้มาก → น้อย' },
    { value: 'revenue_asc', label: 'รายได้น้อย → มาก' },
    { value: 'credit_desc', label: 'เครดิตมาก → น้อย' },
    { value: 'name_asc', label: 'ชื่อ ก–ฮ' }
]

export default function DealersTab({
    dealers,
    dealerCredits,
    creditTransactions = [],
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
    const [revenuePeriod, setRevenuePeriod] = useState('all')
    const [sortBy, setSortBy] = useState('revenue_desc')
    const [expandedDealerId, setExpandedDealerId] = useState(null)

    const nowDate = useMemo(() => new Date(renderNow), [renderNow])
    const sevenDaysLater = useMemo(() => new Date(renderNow + 7 * 24 * 60 * 60 * 1000), [renderNow])

    const creditByDealerId = useMemo(
        () => new Map(dealerCredits.map(c => [c.dealer_id, c])),
        [dealerCredits]
    )

    const { byDealer: revenueByDealer, grandTotalRevenue } = useMemo(
        () => buildDealerRevenueMap(creditTransactions, { period: revenuePeriod, now: nowDate }),
        [creditTransactions, revenuePeriod, nowDate]
    )

    const filteredDealers = useMemo(() => {
        const filtered = dealers.filter(d => {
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

        return sortDealers(filtered, { sortBy, revenueByDealer, creditByDealerId })
    }, [dealers, searchTerm, filterStatus, sevenDaysLater, sortBy, revenueByDealer, creditByDealerId])

    const handleToggleRevenueSort = () => {
        setSortBy(prev => (prev === 'revenue_desc' ? 'revenue_asc' : 'revenue_desc'))
    }

    const periodLabel = PERIOD_OPTIONS.find(p => p.value === revenuePeriod)?.label || 'ทั้งหมด'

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

            {/* Revenue Period + Sort Controls */}
            <div className="sa-dealers-controls">
                <div className="sa-period-group" role="group" aria-label="ช่วงเวลารายได้ให้ระบบ">
                    <span className="sa-control-label">ช่วงรายได้:</span>
                    <div className="sa-period-pills">
                        {PERIOD_OPTIONS.map(opt => (
                            <button
                                key={opt.value}
                                type="button"
                                className={`sa-period-pill ${revenuePeriod === opt.value ? 'active' : ''}`}
                                onClick={() => setRevenuePeriod(opt.value)}
                            >
                                {opt.label}
                            </button>
                        ))}
                    </div>
                    <span className="sa-period-total" title="รายได้ค่าธรรมเนียมสุทธิรวมทุกเจ้ามือในช่วงเวลาที่เลือก">
                        รวม <strong>฿{grandTotalRevenue.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                    </span>
                </div>

                <div className="sa-sort-group">
                    <label className="sa-control-label" htmlFor="sa-dealer-sort-select">เรียงตาม:</label>
                    <div className="sa-select-wrap">
                        <select
                            id="sa-dealer-sort-select"
                            value={sortBy}
                            onChange={(e) => setSortBy(e.target.value)}
                        >
                            {SORT_OPTIONS.map(opt => (
                                <option key={opt.value} value={opt.value}>{opt.label}</option>
                            ))}
                        </select>
                    </div>
                </div>
            </div>

            {/* Unified Dealers + Revenue + Credit + Package Table */}
            <div className="data-table-container sa-table-region" tabIndex={0} role="region" aria-label="รายชื่อเจ้ามือ รายได้ให้ระบบ และยอดเครดิต">
                <table className="data-table sa-responsive-table">
                    <thead>
                        <tr>
                            <th>เจ้ามือ</th>
                            <th>
                                <button
                                    type="button"
                                    className={`sa-th-sort-btn ${sortBy === 'revenue_desc' || sortBy === 'revenue_asc' ? 'active' : ''}`}
                                    onClick={handleToggleRevenueSort}
                                    title="คลิกเพื่อสลับเรียงลำดับรายได้มาก–น้อย"
                                >
                                    <span>รายได้ให้ระบบ</span>
                                    {sortBy === 'revenue_asc' ? <FiArrowUp size={13} /> : <FiArrowDown size={13} />}
                                </button>
                            </th>
                            <th>เครดิตคงเหลือ</th>
                            <th>แพ็คเกจ</th>
                            <th>สถานะ / หมดอายุ</th>
                        </tr>
                    </thead>
                    <tbody>
                        {filteredDealers.map((dealer, index) => {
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

                            const revInfo = revenueByDealer.get(dealer.id) || {
                                totalRevenue: 0,
                                roundCount: 0,
                                systemSharePct: 0,
                                byType: []
                            }
                            const hasRevenue = revInfo.totalRevenue > 0
                            const hasBreakdown = revInfo.byType.length > 0
                            const isExpanded = expandedDealerId === dealer.id
                            const showTopRank = sortBy === 'revenue_desc' && hasRevenue && index < 3

                            return (
                                <Fragment key={dealer.id}>
                                    <tr className={`${dealer.is_active === false ? 'inactive-dealer' : ''} ${isExpanded ? 'sa-row-expanded' : ''}`}>
                                        <td data-label="เจ้ามือ" className="sa-primary-cell">
                                            <div className="dealer-info">
                                                <div className="sa-dealer-name-row">
                                                    {showTopRank && (
                                                        <span className={`sa-rank-badge sa-rank-${index + 1}`}>
                                                            #{index + 1}
                                                        </span>
                                                    )}
                                                    <span className="dealer-name">{dealer.full_name || 'ไม่มีชื่อ'}</span>
                                                </div>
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

                                        <td data-label="รายได้ให้ระบบ" className="sa-revenue-td">
                                            <div className="sa-revenue-cell">
                                                <div className="sa-revenue-main">
                                                    <strong className={`sa-revenue-amount ${hasRevenue ? 'positive' : 'zero'}`}>
                                                        ฿{revInfo.totalRevenue.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                    </strong>
                                                    {hasRevenue && revInfo.systemSharePct > 0 && (
                                                        <span className="sa-revenue-share" title="สัดส่วนรายได้จากเจ้ามือรายนี้เทียบกับรายได้รวมทั้งระบบ">
                                                            {revInfo.systemSharePct}%
                                                        </span>
                                                    )}
                                                </div>

                                                {hasBreakdown ? (
                                                    <>
                                                        <div className="sa-revenue-chips">
                                                            {revInfo.byType.slice(0, 3).map(t => (
                                                                <span key={t.type} className="sa-revenue-chip">
                                                                    {t.shortLabel} {formatCompactBaht(t.revenue)}
                                                                </span>
                                                            ))}
                                                            {revInfo.byType.length > 3 && (
                                                                <span className="sa-revenue-chip sa-revenue-chip-more">
                                                                    +{revInfo.byType.length - 3}
                                                                </span>
                                                            )}
                                                        </div>
                                                        <button
                                                            type="button"
                                                            className={`sa-revenue-toggle-btn ${isExpanded ? 'open' : ''}`}
                                                            onClick={() => setExpandedDealerId(isExpanded ? null : dealer.id)}
                                                            aria-expanded={isExpanded}
                                                        >
                                                            <span>{isExpanded ? 'ซ่อนรายละเอียด' : 'ดูแยกประเภท'}</span>
                                                            {isExpanded ? <FiChevronUp size={13} /> : <FiChevronDown size={13} />}
                                                        </button>
                                                    </>
                                                ) : (
                                                    <small className="text-muted">ยังไม่มีรายได้ในช่วงนี้</small>
                                                )}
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

                                    {isExpanded && hasBreakdown && (
                                        <tr className="sa-revenue-detail-row">
                                            <td colSpan={5}>
                                                <div className="sa-revenue-detail-panel">
                                                    <div className="sa-revenue-detail-header">
                                                        <span>
                                                            รายได้แยกตามประเภทหวย ({periodLabel})
                                                            {revInfo.roundCount > 0 ? ` · ${revInfo.roundCount} งวด` : ''}
                                                        </span>
                                                        <strong>
                                                            รวม ฿{revInfo.totalRevenue.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                        </strong>
                                                    </div>

                                                    <div className="sa-revenue-breakdown-grid">
                                                        {revInfo.byType.map(item => (
                                                            <div key={item.type} className="sa-rev-type-card">
                                                                <div className="sa-rev-type-top">
                                                                    <span className="sa-rev-type-name">
                                                                        {item.fullLabel}
                                                                        {item.roundCount > 0 && (
                                                                            <small className="sa-rev-type-rounds"> ({item.roundCount} งวด)</small>
                                                                        )}
                                                                    </span>
                                                                    <span className="sa-rev-type-amount">
                                                                        ฿{item.revenue.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                                    </span>
                                                                </div>
                                                                <div className="sa-rev-bar-row">
                                                                    <div className="sa-rev-bar-track">
                                                                        <div
                                                                            className="sa-rev-bar-fill"
                                                                            style={{ width: `${Math.min(100, Math.max(2, item.sharePct))}%` }}
                                                                        />
                                                                    </div>
                                                                    <span className="sa-rev-type-pct">{item.sharePct}%</span>
                                                                </div>
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                            </td>
                                        </tr>
                                    )}
                                </Fragment>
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
