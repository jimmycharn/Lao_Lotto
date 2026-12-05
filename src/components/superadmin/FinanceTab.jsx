import { useState } from 'react'
import {
    FiSearch,
    FiX,
    FiClock,
    FiCreditCard,
    FiFileText,
    FiDollarSign,
    FiCheck,
    FiEye,
    FiImage,
    FiPlus,
    FiTrash2,
    FiCheckCircle,
    FiFilter
} from 'react-icons/fi'
import {
    groupCreditTransactions,
    calculateNetCreditRevenue,
    getTransactionLotteryType,
    getAvailableLotteryFilterTypes
} from '../../utils/creditTransactionDisplay'

export default function FinanceTab({
    financeSubTab,
    onFinanceSubTabChange,
    dealerSearch,
    onDealerSearchChange,
    topupRequests,
    payments,
    creditTransactions,
    creditDeductions,
    billingRecords,
    invoices,
    stats,
    filterStatus,
    onFilterStatusChange,
    onOpenTopupModal,
    onApproveTopup,
    onRejectTopup,
    onPaymentAction,
    onSelectSlip,
    onSelectInvoice,
    // Formatting helpers
    formatCurrency,
    formatDate,
    getStatusBadge,
    getLotteryTypeLabel,
    formatDeductionDescription,
    // Bulk select props
    topupSelectMode,
    topupSelectedIds,
    topupLongPressStart,
    topupLongPressMove,
    topupLongPressEnd,
    toggleTopupSelect,
    toggleTopupSelectAll,
    cancelTopupSelect,
    handleBulkDeleteTopupRequests,
    txSelectMode,
    txSelectedIds,
    txLongPressStart,
    txLongPressMove,
    txLongPressEnd,
    toggleTxSelect,
    toggleTxSelectAll,
    cancelTxSelect,
    handleBulkDeleteTransactions,
    paySelectMode,
    paySelectedIds,
    payLongPressStart,
    payLongPressMove,
    payLongPressEnd,
    togglePaySelect,
    togglePaySelectAll,
    cancelPaySelect,
    handleBulkDeletePayments,
    bulkDeleting
}) {
    const [ledgerView, setLedgerView] = useState('transactions') // 'transactions' | 'topups' | 'billing'
    const [txTypeFilter, setTxTypeFilter] = useState('all') // 'all' | 'topup' | 'deduction' | 'debt_recovery'
    const [lotteryTypeFilter, setLotteryTypeFilter] = useState('all')
    const [visibleLimit, setVisibleLimit] = useState(25)

    const searchLower = dealerSearch.toLowerCase().trim()

    const matchDealer = (dealerObj) => {
        if (!searchLower) return true
        return (
            (dealerObj?.full_name || '').toLowerCase().includes(searchLower) ||
            (dealerObj?.email || '').toLowerCase().includes(searchLower)
        )
    }

    const pendingTopups = topupRequests.filter(r => r.status === 'pending' && matchDealer(r.dealer))
    const pendingPaymentsList = payments.filter(p => p.status === 'pending' && matchDealer(p.profiles))
    const totalPendingBadge =
        topupRequests.filter(r => r.status === 'pending').length +
        (stats?.pendingPayments || 0)

    const processedTopups = topupRequests.filter(r => r.status !== 'pending' && matchDealer(r.dealer))

    // Map round info from creditDeductions onto creditTransactions for fallback display
    const deductionMap = new Map(creditDeductions.map(d => [d.id, d]))

    const groupedTransactions = groupCreditTransactions(creditTransactions)
    const dealerGroupedTransactions = groupedTransactions.filter(tx => matchDealer(tx.dealer))
    const availableLotteryTypes = getAvailableLotteryFilterTypes(dealerGroupedTransactions, deductionMap)
    const effectiveLotteryTypeFilter = availableLotteryTypes.some(t => t.type === lotteryTypeFilter)
        ? lotteryTypeFilter
        : 'all'

    const filteredTransactions = dealerGroupedTransactions.filter(tx => {
        if (txTypeFilter === 'topup') return !tx.isRoundGroup && tx.transaction_type === 'topup'
        if (txTypeFilter === 'deduction') {
            if (!tx.isRoundGroup && tx.transaction_type !== 'deduction') return false
        } else if (txTypeFilter === 'debt_recovery') {
            return !tx.isRoundGroup && tx.transaction_type === 'debt_recovery'
        }
        if (effectiveLotteryTypeFilter !== 'all') {
            const isDeduct = tx.isRoundGroup || tx.transaction_type === 'deduction'
            if (!isDeduct) return false
            return getTransactionLotteryType(tx, deductionMap) === effectiveLotteryTypeFilter
        }
        return true
    })

    const filteredBilling = billingRecords.filter(r => matchDealer(r.dealer))
    const filteredPayments = payments.filter(p => {
        if (!matchDealer(p.profiles)) return false
        if (filterStatus !== 'all' && p.status !== filterStatus) return false
        return true
    })
    const filteredInvoices = invoices.filter(inv => matchDealer(inv.profiles))

    // Revenue KPIs (net deductions minus refunds)
    const dealerFilteredRawTxs = creditTransactions.filter(tx => matchDealer(tx.dealer))
    const { total: totalCreditRevenue, thisMonth: thisMonthRevenue } = calculateNetCreditRevenue(dealerFilteredRawTxs)
    const totalBillingAmount = filteredBilling.reduce((sum, r) => sum + (r.amount || 0), 0)

    const formatBaht = (val) =>
        Math.abs(Number(val || 0)).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    const formatSignedProfit = (val) => {
        const num = Number(val || 0)
        const formatted = formatBaht(num)
        return num < 0 ? `-฿${formatted}` : `฿${formatted}`
    }
    const allFilteredTxIds = filteredTransactions.flatMap(t => t.txIds || [t.id])

    // Floating bulk delete bar helper
    const activeBulkBar = (() => {
        if (topupSelectMode) {
            return {
                count: topupSelectedIds.size,
                onCancel: cancelTopupSelect,
                onDelete: handleBulkDeleteTopupRequests
            }
        }
        if (txSelectMode) {
            return {
                count: txSelectedIds.size,
                onCancel: cancelTxSelect,
                onDelete: handleBulkDeleteTransactions
            }
        }
        if (paySelectMode) {
            return {
                count: paySelectedIds.size,
                onCancel: cancelPaySelect,
                onDelete: handleBulkDeletePayments
            }
        }
        return null
    })()

    return (
        <div className="sa-section-stack">
            {/* Top Search + Primary Action */}
            <div className="toolbar">
                <div className="search-box sa-search-flex">
                    <FiSearch />
                    <input
                        type="text"
                        placeholder="ค้นหาชื่อเจ้ามือ หรืออีเมล..."
                        value={dealerSearch}
                        onChange={(e) => onDealerSearchChange(e.target.value)}
                    />
                    {dealerSearch && (
                        <button
                            type="button"
                            className="sa-clear-btn"
                            onClick={() => onDealerSearchChange('')}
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
                        onClick={onOpenTopupModal}
                    >
                        <FiPlus /> เติมเครดิตเจ้ามือ
                    </button>
                </div>
            </div>

            {/* Sub-Tabs */}
            <div className="sa-subtabs" role="tablist" aria-label="หมวดย่อยการเงิน">
                <button
                    type="button"
                    role="tab"
                    aria-selected={financeSubTab === 'pending'}
                    className={`sa-subtab-btn ${financeSubTab === 'pending' ? 'active' : ''}`}
                    onClick={() => onFinanceSubTabChange('pending')}
                >
                    <FiClock /> รออนุมัติ
                    {totalPendingBadge > 0 && (
                        <span className="nav-badge">{totalPendingBadge}</span>
                    )}
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={financeSubTab === 'ledger'}
                    className={`sa-subtab-btn ${financeSubTab === 'ledger' ? 'active' : ''}`}
                    onClick={() => {
                        onFinanceSubTabChange('ledger')
                        setVisibleLimit(25)
                    }}
                >
                    <FiCreditCard /> เครดิต & ค่าธรรมเนียม
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={financeSubTab === 'invoices'}
                    className={`sa-subtab-btn ${financeSubTab === 'invoices' ? 'active' : ''}`}
                    onClick={() => {
                        onFinanceSubTabChange('invoices')
                        setVisibleLimit(25)
                    }}
                >
                    <FiFileText /> ใบแจ้งหนี้ & การชำระเงิน
                </button>
            </div>

            {/* SUB-TAB 1: PENDING APPROVALS */}
            {financeSubTab === 'pending' && (
                <div className="sa-section-stack">
                    {pendingTopups.length === 0 && pendingPaymentsList.length === 0 ? (
                        <div className="card">
                            <div className="card-body sa-all-clear">
                                <FiCheckCircle />
                                <span>ไม่มีคำขอเติมเครดิตหรือรายการชำระเงินรอตรวจสอบ</span>
                            </div>
                        </div>
                    ) : (
                        <>
                            {pendingTopups.length > 0 && (
                                <div className="card sa-pending-card">
                                    <div className="card-header">
                                        <h3><FiClock /> คำขอเติมเครดิต ({pendingTopups.length})</h3>
                                    </div>
                                    <div className="data-table-container sa-table-flat">
                                        <table className="data-table sa-responsive-table">
                                            <thead>
                                                <tr>
                                                    <th>วันที่</th>
                                                    <th>เจ้ามือ</th>
                                                    <th>จำนวนเงิน</th>
                                                    <th>สลิป</th>
                                                    <th>จัดการ</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {pendingTopups.map(req => (
                                                    <tr key={req.id}>
                                                        <td data-label="วันที่">
                                                            {new Date(req.created_at).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' })}
                                                        </td>
                                                        <td data-label="เจ้ามือ">
                                                            <div className="dealer-info">
                                                                <span className="dealer-name">{req.dealer?.full_name || 'ไม่ระบุ'}</span>
                                                                <span className="dealer-email">{req.dealer?.email}</span>
                                                            </div>
                                                        </td>
                                                        <td data-label="จำนวนเงิน">
                                                            <strong style={{ color: 'var(--color-success, #38ef7d)', fontSize: '1.05rem' }}>
                                                                ฿{(req.amount || 0).toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                                                            </strong>
                                                        </td>
                                                        <td data-label="สลิป">
                                                            {req.slip_image_url ? (
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-sm"
                                                                    onClick={() => onSelectSlip(req.slip_image_url)}
                                                                >
                                                                    <FiEye /> ดูสลิป
                                                                </button>
                                                            ) : (
                                                                <span className="text-muted">ไม่มีสลิป</span>
                                                            )}
                                                        </td>
                                                        <td data-label="จัดการ">
                                                            <div className="action-buttons">
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-sm btn-success"
                                                                    onClick={() => onApproveTopup(req.id)}
                                                                >
                                                                    <FiCheck /> อนุมัติ
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-sm btn-danger"
                                                                    onClick={() => onRejectTopup(req.id)}
                                                                >
                                                                    <FiX /> ปฏิเสธ
                                                                </button>
                                                            </div>
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            )}

                            {pendingPaymentsList.length > 0 && (
                                <div className="card sa-pending-card">
                                    <div className="card-header">
                                        <h3><FiDollarSign /> การชำระเงินด้วยตนเองรอตรวจ ({pendingPaymentsList.length})</h3>
                                    </div>
                                    <div className="data-table-container sa-table-flat">
                                        <table className="data-table sa-responsive-table">
                                            <thead>
                                                <tr>
                                                    <th>วันที่</th>
                                                    <th>เจ้ามือ</th>
                                                    <th>ใบแจ้งหนี้</th>
                                                    <th>ยอดเงิน</th>
                                                    <th>หลักฐาน</th>
                                                    <th>จัดการ</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {pendingPaymentsList.map(payment => (
                                                    <tr key={payment.id}>
                                                        <td data-label="วันที่">{formatDate(payment.created_at)}</td>
                                                        <td data-label="เจ้ามือ">
                                                            <div className="dealer-info">
                                                                <span className="dealer-name">{payment.profiles?.full_name || 'ไม่ทราบชื่อ'}</span>
                                                                <span className="dealer-email">{payment.profiles?.email}</span>
                                                            </div>
                                                        </td>
                                                        <td data-label="ใบแจ้งหนี้">{payment.invoices?.invoice_number || '-'}</td>
                                                        <td data-label="ยอดเงิน"><strong>{formatCurrency(payment.amount)}</strong></td>
                                                        <td data-label="หลักฐาน">
                                                            {payment.payment_proof_url ? (
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-sm"
                                                                    onClick={() => onSelectSlip(payment.payment_proof_url)}
                                                                >
                                                                    <FiImage /> ดูหลักฐาน
                                                                </button>
                                                            ) : (
                                                                <span className="text-muted">-</span>
                                                            )}
                                                        </td>
                                                        <td data-label="จัดการ">
                                                            <div className="action-buttons">
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-sm btn-success"
                                                                    onClick={() => onPaymentAction(payment, 'confirmed')}
                                                                >
                                                                    <FiCheck /> ยืนยัน
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-sm btn-danger"
                                                                    onClick={() => {
                                                                        const reason = prompt('เหตุผลในการปฏิเสธ:')
                                                                        if (reason) onPaymentAction(payment, 'rejected', reason)
                                                                    }}
                                                                >
                                                                    <FiX /> ปฏิเสธ
                                                                </button>
                                                            </div>
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            )}
                        </>
                    )}
                </div>
            )}

            {/* SUB-TAB 2: CREDIT LEDGER & BILLING */}
            {financeSubTab === 'ledger' && (
                <div className="sa-section-stack">
                    {/* Summary KPIs */}
                    <div className="stats-grid sa-stats-compact">
                        <div className="stat-card">
                            <div className="stat-icon" style={{ background: 'rgba(16, 185, 129, 0.2)' }}>
                                <FiDollarSign style={{ color: 'var(--color-success, #38ef7d)' }} />
                            </div>
                            <div className="stat-info">
                                <span className="stat-label">รายได้ตัดเครดิตเดือนนี้</span>
                                <span className="stat-value" style={{ color: 'var(--color-success, #38ef7d)' }}>
                                    ฿{thisMonthRevenue.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                                </span>
                            </div>
                        </div>
                        <div className="stat-card">
                            <div className="stat-icon" style={{ background: 'rgba(59, 130, 246, 0.2)' }}>
                                <FiCreditCard style={{ color: '#60a5fa' }} />
                            </div>
                            <div className="stat-info">
                                <span className="stat-label">รายได้ตัดเครดิตรวม</span>
                                <span className="stat-value">
                                    ฿{totalCreditRevenue.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                                </span>
                            </div>
                        </div>
                        <div className="stat-card">
                            <div className="stat-icon" style={{ background: 'rgba(245, 158, 11, 0.2)' }}>
                                <FiFileText style={{ color: 'var(--color-warning, #ffc107)' }} />
                            </div>
                            <div className="stat-info">
                                <span className="stat-label">บิลค่าธรรมเนียมรายงวด</span>
                                <span className="stat-value">
                                    ฿{totalBillingAmount.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                                </span>
                            </div>
                        </div>
                    </div>

                    {/* View Switcher */}
                    <div className="sa-toolbar-wrap">
                        <div className="filter-buttons">
                            <button
                                type="button"
                                className={`filter-btn ${ledgerView === 'transactions' ? 'active' : ''}`}
                                onClick={() => { setLedgerView('transactions'); setVisibleLimit(25) }}
                            >
                                รายการเครดิต ({filteredTransactions.length})
                            </button>
                            <button
                                type="button"
                                className={`filter-btn ${ledgerView === 'topups' ? 'active' : ''}`}
                                onClick={() => { setLedgerView('topups'); setVisibleLimit(25) }}
                            >
                                ประวัติเติมเครดิต ({processedTopups.length})
                            </button>
                            <button
                                type="button"
                                className={`filter-btn ${ledgerView === 'billing' ? 'active' : ''}`}
                                onClick={() => { setLedgerView('billing'); setVisibleLimit(25) }}
                            >
                                ค่าธรรมเนียมรายงวด ({filteredBilling.length})
                            </button>
                        </div>

                        {ledgerView === 'transactions' && (
                            <div className="sa-ledger-filters">
                                <div className="filter-buttons">
                                    {[
                                        { value: 'all', label: 'ทุกประเภท' },
                                        { value: 'topup', label: 'เติมเครดิต' },
                                        { value: 'deduction', label: 'หัก/ค่าธรรมเนียม' },
                                        { value: 'debt_recovery', label: 'หักหนี้ค้าง' }
                                    ].map(t => (
                                        <button
                                            key={t.value}
                                            type="button"
                                            className={`filter-btn ${txTypeFilter === t.value ? 'active' : ''}`}
                                            onClick={() => {
                                                setTxTypeFilter(t.value)
                                                if (t.value === 'topup' || t.value === 'debt_recovery') {
                                                    setLotteryTypeFilter('all')
                                                }
                                                setVisibleLimit(25)
                                            }}
                                        >
                                            {t.label}
                                        </button>
                                    ))}
                                </div>

                                {availableLotteryTypes.length > 0 && (txTypeFilter === 'all' || txTypeFilter === 'deduction') && (
                                    <div className="sa-select-wrap">
                                        <FiFilter />
                                        <select
                                            value={effectiveLotteryTypeFilter}
                                            onChange={(e) => {
                                                setLotteryTypeFilter(e.target.value)
                                                setVisibleLimit(25)
                                            }}
                                            aria-label="กรองตามประเภทหวย"
                                        >
                                            <option value="all">ทุกประเภทหวย</option>
                                            {availableLotteryTypes.map(item => (
                                                <option key={item.type} value={item.type}>
                                                    {item.label} ({item.count})
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    {/* Ledger View 1: Credit Transactions (Unified) */}
                    {ledgerView === 'transactions' && (
                        <>
                            <div className="sa-mobile-scroll-hint" aria-hidden="true">
                                ← เลื่อนซ้าย-ขวาเพื่อดูคอลัมน์ทั้งหมด →
                            </div>
                            <div className="data-table-container sa-table-region sa-table-scroll-mobile" tabIndex={0} role="region" aria-label="ประวัติรายการเครดิต">
                                <table className="data-table sa-scroll-table">
                                    <thead>
                                        <tr>
                                            {txSelectMode && (
                                                <th style={{ width: '40px', textAlign: 'center' }}>
                                                    <input
                                                        type="checkbox"
                                                        checked={allFilteredTxIds.length > 0 && allFilteredTxIds.every(id => txSelectedIds.has(id))}
                                                        onChange={() => toggleTxSelectAll(allFilteredTxIds)}
                                                    />
                                                </th>
                                            )}
                                            <th>วันที่</th>
                                            <th>เจ้ามือ</th>
                                            <th>ประเภท</th>
                                            <th>รายละเอียด / กำไร</th>
                                            <th>ค่าธรรมเนียมหัก</th>
                                            <th>คงเหลือ</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {filteredTransactions.slice(0, visibleLimit).map(trans => {
                                            const fallbackDed = !trans.isRoundGroup ? deductionMap.get(trans.id) : null
                                            const roundTypeKey = getTransactionLotteryType(trans, deductionMap)
                                            const roundType = roundTypeKey ? getLotteryTypeLabel(roundTypeKey) : null
                                            const isDeduct = trans.isRoundGroup || trans.transaction_type === 'deduction'
                                            const descText = isDeduct
                                                ? formatDeductionDescription(fallbackDed || trans)
                                                : (trans.description || '-')
                                            const typeLabel = roundType
                                                ? roundType
                                                : trans.transaction_type === 'topup'
                                                    ? 'เติมเครดิต'
                                                    : trans.transaction_type === 'debt_recovery'
                                                        ? 'หักหนี้ค้าง'
                                                        : trans.transaction_type === 'deduction'
                                                            ? 'หักเครดิต'
                                                            : trans.transaction_type === 'refund'
                                                                ? 'คืนเครดิต'
                                                                : trans.transaction_type
                                            const rowTxIds = trans.txIds || [trans.id]
                                            const isRowSelected = rowTxIds.length > 0 && rowTxIds.every(id => txSelectedIds.has(id))

                                            return (
                                                <tr
                                                    key={trans.id}
                                                    onTouchStart={(e) => txLongPressStart(rowTxIds, e)}
                                                    onTouchMove={txLongPressMove}
                                                    onTouchEnd={txLongPressEnd}
                                                    onMouseDown={() => !txSelectMode && txLongPressStart(rowTxIds, { touches: null })}
                                                    onMouseUp={txLongPressEnd}
                                                    onMouseLeave={txLongPressEnd}
                                                    className={isRowSelected ? 'row-selected' : ''}
                                                >
                                                    {txSelectMode && (
                                                        <td data-label="เลือก" style={{ textAlign: 'center' }}>
                                                            <input
                                                                type="checkbox"
                                                                checked={isRowSelected}
                                                                onChange={() => toggleTxSelect(rowTxIds)}
                                                            />
                                                        </td>
                                                    )}
                                                    <td data-label="วันที่">
                                                        {new Date(trans.created_at).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' })}
                                                    </td>
                                                    <td data-label="เจ้ามือ">
                                                        <div className="dealer-info">
                                                            <span className="dealer-name">{trans.dealer?.full_name || 'ไม่ระบุ'}</span>
                                                            {trans.performer?.full_name && (
                                                                <span className="dealer-email">โดย {trans.performer.full_name}</span>
                                                            )}
                                                        </div>
                                                    </td>
                                                    <td data-label="ประเภท">
                                                        <span className={`status-badge ${trans.transaction_type === 'topup' ? 'badge-success' : isDeduct ? 'badge-warning' : 'badge-info'}`}>
                                                            {typeLabel}
                                                        </span>
                                                    </td>
                                                    <td data-label="รายละเอียด / กำไร">
                                                        <div className="sa-stack-cell">
                                                            <span>{descText}</span>
                                                            {trans.initialProfit !== null && trans.initialProfit !== undefined && (
                                                                <small style={{ color: trans.initialProfit >= 0 ? 'var(--color-success, #38ef7d)' : 'var(--color-danger, #f5576c)' }}>
                                                                    กำไร: {formatSignedProfit(trans.initialProfit)}
                                                                </small>
                                                            )}
                                                            {trans.editedProfit !== null && trans.editedProfit !== undefined && (
                                                                <small style={{ color: 'var(--color-warning, #f59e0b)' }}>
                                                                    แก้ไขกำไร: {formatSignedProfit(trans.editedProfit)}
                                                                </small>
                                                            )}
                                                        </div>
                                                    </td>
                                                    <td data-label="ค่าธรรมเนียมหัก">
                                                        {trans.isRoundGroup ? (
                                                            <div className="sa-stack-cell">
                                                                <strong style={{ color: trans.netFee > 0 ? 'var(--color-success, #38ef7d)' : 'var(--text-muted, #94a3b8)' }}>
                                                                    ฿{formatBaht(trans.netFee)}
                                                                </strong>
                                                                {trans.isFeeAdjusted && (
                                                                    <>
                                                                        <small className="text-muted">
                                                                            เดิม ฿{formatBaht(trans.initialFee)}
                                                                        </small>
                                                                        <small style={{ color: trans.feeDiff < 0 ? 'var(--color-danger, #f5576c)' : 'var(--color-success, #38ef7d)' }}>
                                                                            {trans.feeDiff < 0
                                                                                ? `คืน ฿${formatBaht(trans.feeDiff)}`
                                                                                : `หักเพิ่ม ฿${formatBaht(trans.feeDiff)}`}
                                                                        </small>
                                                                    </>
                                                                )}
                                                            </div>
                                                        ) : (
                                                            <strong style={{ color: trans.amount >= 0 ? 'var(--color-success, #38ef7d)' : 'var(--color-danger, #f5576c)' }}>
                                                                {trans.amount >= 0 ? '+' : ''}฿{(trans.amount || 0).toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                                                            </strong>
                                                        )}
                                                    </td>
                                                    <td data-label="คงเหลือ">
                                                        ฿{(trans.balance_after || 0).toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                                                    </td>
                                                </tr>
                                            )
                                        })}
                                    </tbody>
                                </table>
                                {filteredTransactions.length === 0 && (
                                    <div className="empty-state">ยังไม่มีประวัติรายการเครดิต</div>
                                )}
                            </div>
                            {filteredTransactions.length > visibleLimit && (
                                <div className="sa-load-more">
                                    <button
                                        type="button"
                                        className="btn btn-sm"
                                        onClick={() => setVisibleLimit(prev => prev + 25)}
                                    >
                                        แสดงเพิ่ม ({filteredTransactions.length - visibleLimit} รายการที่เหลือ)
                                    </button>
                                </div>
                            )}
                        </>
                    )}

                    {/* Ledger View 2: Processed Topup Requests */}
                    {ledgerView === 'topups' && (
                        <>
                            <div className="sa-mobile-scroll-hint" aria-hidden="true">
                                ← เลื่อนซ้าย-ขวาเพื่อดูคอลัมน์ทั้งหมด →
                            </div>
                            <div className="data-table-container sa-table-region sa-table-scroll-mobile" tabIndex={0} role="region" aria-label="ประวัติคำขอเติมเครดิต">
                                <table className="data-table sa-scroll-table">
                                    <thead>
                                        <tr>
                                            {topupSelectMode && (
                                                <th style={{ width: '40px', textAlign: 'center' }}>
                                                    <input
                                                        type="checkbox"
                                                        checked={topupSelectedIds.size === processedTopups.slice(0, visibleLimit).length && topupSelectedIds.size > 0}
                                                        onChange={() => toggleTopupSelectAll(processedTopups.slice(0, visibleLimit).map(r => r.id))}
                                                    />
                                                </th>
                                            )}
                                            <th>วันที่ขอ</th>
                                            <th>เจ้ามือ</th>
                                            <th>จำนวนเงิน</th>
                                            <th>สลิป</th>
                                            <th>สถานะ</th>
                                            <th>ผู้อนุมัติ</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {processedTopups.slice(0, visibleLimit).map(request => (
                                            <tr
                                                key={request.id}
                                                onTouchStart={(e) => topupLongPressStart(request.id, e)}
                                                onTouchMove={topupLongPressMove}
                                                onTouchEnd={topupLongPressEnd}
                                                onMouseDown={() => !topupSelectMode && topupLongPressStart(request.id, { touches: null })}
                                                onMouseUp={topupLongPressEnd}
                                                onMouseLeave={topupLongPressEnd}
                                                className={topupSelectedIds.has(request.id) ? 'row-selected' : ''}
                                            >
                                                {topupSelectMode && (
                                                    <td data-label="เลือก" style={{ textAlign: 'center' }}>
                                                        <input
                                                            type="checkbox"
                                                            checked={topupSelectedIds.has(request.id)}
                                                            onChange={() => toggleTopupSelect(request.id)}
                                                        />
                                                    </td>
                                                )}
                                                <td data-label="วันที่ขอ">
                                                    {new Date(request.created_at).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' })}
                                                </td>
                                                <td data-label="เจ้ามือ">
                                                    <div className="dealer-info">
                                                        <span className="dealer-name">{request.dealer?.full_name || 'ไม่ระบุ'}</span>
                                                        <span className="dealer-email">{request.dealer?.email}</span>
                                                    </div>
                                                </td>
                                                <td data-label="จำนวนเงิน">
                                                    <strong style={{ color: request.status === 'approved' ? 'var(--color-success, #38ef7d)' : 'inherit' }}>
                                                        ฿{(request.amount || 0).toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                                                    </strong>
                                                </td>
                                                <td data-label="สลิป">
                                                    {request.slip_image_url ? (
                                                        <button
                                                            type="button"
                                                            className="btn btn-sm"
                                                            onClick={() => onSelectSlip(request.slip_image_url)}
                                                        >
                                                            <FiEye /> ดูสลิป
                                                        </button>
                                                    ) : (
                                                        <span className="text-muted">-</span>
                                                    )}
                                                </td>
                                                <td data-label="สถานะ">
                                                    <div className="sa-stack-cell">
                                                        {getStatusBadge(request.status === 'approved' ? 'confirmed' : request.status)}
                                                        {request.rejection_reason && (
                                                            <small className="text-danger">{request.rejection_reason}</small>
                                                        )}
                                                    </div>
                                                </td>
                                                <td data-label="ผู้อนุมัติ">
                                                    <div className="sa-stack-cell">
                                                        <span>{request.verifier?.full_name || '-'}</span>
                                                        {request.verified_at && (
                                                            <small className="text-muted">{formatDate(request.verified_at)}</small>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                                {processedTopups.length === 0 && (
                                    <div className="empty-state">ยังไม่มีประวัติคำขอเติมเครดิต</div>
                                )}
                            </div>
                            {processedTopups.length > visibleLimit && (
                                <div className="sa-load-more">
                                    <button
                                        type="button"
                                        className="btn btn-sm"
                                        onClick={() => setVisibleLimit(prev => prev + 25)}
                                    >
                                        แสดงเพิ่ม ({processedTopups.length - visibleLimit} รายการที่เหลือ)
                                    </button>
                                </div>
                            )}
                        </>
                    )}

                    {/* Ledger View 3: Billing Records */}
                    {ledgerView === 'billing' && (
                        <>
                            <div className="sa-mobile-scroll-hint" aria-hidden="true">
                                ← เลื่อนซ้าย-ขวาเพื่อดูคอลัมน์ทั้งหมด →
                            </div>
                            <div className="data-table-container sa-table-region sa-table-scroll-mobile" tabIndex={0} role="region" aria-label="บิลค่าธรรมเนียมรายงวด">
                                <table className="data-table sa-scroll-table">
                                    <thead>
                                        <tr>
                                            <th>เจ้ามือ</th>
                                            <th>งวดหวย</th>
                                            <th>ยอดขาย / คิดค่าธรรมเนียม</th>
                                            <th>อัตรา</th>
                                            <th>ค่าธรรมเนียม</th>
                                            <th>สถานะ</th>
                                            <th>วันที่</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {filteredBilling.slice(0, visibleLimit).map(record => (
                                            <tr key={record.id}>
                                                <td data-label="เจ้ามือ">
                                                    <div className="dealer-info">
                                                        <span className="dealer-name">{record.dealer?.full_name || 'ไม่ทราบชื่อ'}</span>
                                                        <span className="dealer-email">{record.dealer?.email}</span>
                                                    </div>
                                                </td>
                                                <td data-label="งวดหวย">
                                                    {record.round ? (
                                                        <div className="sa-stack-cell">
                                                            <span>{getLotteryTypeLabel(record.round.lottery_type)}</span>
                                                            <small className="text-muted">
                                                                {record.round.round_date ? formatDate(record.round.round_date) : '-'}
                                                            </small>
                                                        </div>
                                                    ) : '-'}
                                                </td>
                                                <td data-label="ยอดขาย / คิดค่าธรรมเนียม">
                                                    <div className="sa-stack-cell">
                                                        <span>฿{(record.total_volume || 0).toLocaleString('th-TH', { minimumFractionDigits: 2 })}</span>
                                                        <small className="text-muted">
                                                            คิดจาก ฿{(record.chargeable_volume || 0).toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                                                        </small>
                                                    </div>
                                                </td>
                                                <td data-label="อัตรา">{record.percentage_rate}%</td>
                                                <td data-label="ค่าธรรมเนียม">
                                                    <strong style={{ color: 'var(--color-success, #38ef7d)' }}>
                                                        ฿{(record.amount || 0).toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                                                    </strong>
                                                </td>
                                                <td data-label="สถานะ">
                                                    <span className={`status-badge ${
                                                        record.status === 'paid' || record.status === 'deducted'
                                                            ? 'badge-success'
                                                            : record.status === 'pending'
                                                                ? 'badge-warning'
                                                                : 'badge-secondary'
                                                    }`}>
                                                        {record.status === 'pending' && 'รอชำระ'}
                                                        {record.status === 'paid' && 'ชำระแล้ว'}
                                                        {record.status === 'deducted' && 'หักเครดิตแล้ว'}
                                                        {record.status === 'cancelled' && 'ยกเลิก'}
                                                        {record.status === 'overdue' && 'เกินกำหนด'}
                                                    </span>
                                                </td>
                                                <td data-label="วันที่">{formatDate(record.created_at)}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                                {filteredBilling.length === 0 && (
                                    <div className="empty-state">ยังไม่มีรายการค่าธรรมเนียม</div>
                                )}
                            </div>
                            {filteredBilling.length > visibleLimit && (
                                <div className="sa-load-more">
                                    <button
                                        type="button"
                                        className="btn btn-sm"
                                        onClick={() => setVisibleLimit(prev => prev + 25)}
                                    >
                                        แสดงเพิ่ม ({filteredBilling.length - visibleLimit} รายการที่เหลือ)
                                    </button>
                                </div>
                            )}
                        </>
                    )}
                </div>
            )}

            {/* SUB-TAB 3: INVOICES & MANUAL PAYMENTS HISTORY */}
            {financeSubTab === 'invoices' && (
                <div className="sa-section-stack">
                    {/* Invoices */}
                    <div className="card">
                        <div className="card-header">
                            <h3><FiFileText /> ใบแจ้งหนี้ ({filteredInvoices.length})</h3>
                        </div>
                        <div className="data-table-container sa-table-flat">
                            <table className="data-table sa-responsive-table">
                                <thead>
                                    <tr>
                                        <th>เลขที่</th>
                                        <th>เจ้ามือ</th>
                                        <th>ยอดเงิน</th>
                                        <th>ครบกำหนด</th>
                                        <th>สถานะ</th>
                                        <th>ดู</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredInvoices.slice(0, visibleLimit).map(invoice => (
                                        <tr key={invoice.id}>
                                            <td data-label="เลขที่"><strong>{invoice.invoice_number}</strong></td>
                                            <td data-label="เจ้ามือ">
                                                <div className="dealer-info">
                                                    <span className="dealer-name">{invoice.profiles?.full_name || 'ไม่ทราบชื่อ'}</span>
                                                    <span className="dealer-email">{invoice.profiles?.email}</span>
                                                </div>
                                            </td>
                                            <td data-label="ยอดเงิน">{formatCurrency(invoice.total_amount)}</td>
                                            <td data-label="ครบกำหนด">
                                                <span className={invoice.status !== 'paid' && new Date(invoice.due_date) < new Date() ? 'text-danger' : ''}>
                                                    {formatDate(invoice.due_date)}
                                                </span>
                                            </td>
                                            <td data-label="สถานะ">{getStatusBadge(invoice.status)}</td>
                                            <td data-label="ดู">
                                                <button
                                                    type="button"
                                                    className="btn btn-icon btn-sm"
                                                    title="ดูรายละเอียดใบแจ้งหนี้"
                                                    onClick={() => onSelectInvoice(invoice)}
                                                >
                                                    <FiEye />
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                            {filteredInvoices.length === 0 && (
                                <div className="empty-state">ยังไม่มีใบแจ้งหนี้</div>
                            )}
                        </div>
                    </div>

                    {/* Manual Payments History */}
                    <div className="card">
                        <div className="card-header sa-card-header-wrap">
                            <h3><FiDollarSign /> ประวัติการชำระเงินด้วยตนเอง ({filteredPayments.length})</h3>
                            <div className="filter-buttons">
                                {[
                                    { value: 'all', label: 'ทั้งหมด' },
                                    { value: 'pending', label: 'รอยืนยัน' },
                                    { value: 'confirmed', label: 'ยืนยันแล้ว' },
                                    { value: 'rejected', label: 'ปฏิเสธ' }
                                ].map(filter => (
                                    <button
                                        key={filter.value}
                                        type="button"
                                        className={`filter-btn ${filterStatus === filter.value ? 'active' : ''}`}
                                        onClick={() => onFilterStatusChange(filter.value)}
                                    >
                                        {filter.label}
                                    </button>
                                ))}
                            </div>
                        </div>
                        <div className="data-table-container sa-table-flat">
                            <table className="data-table sa-responsive-table">
                                <thead>
                                    <tr>
                                        {paySelectMode && (
                                            <th style={{ width: '40px', textAlign: 'center' }}>
                                                <input
                                                    type="checkbox"
                                                    checked={paySelectedIds.size === filteredPayments.length && paySelectedIds.size > 0}
                                                    onChange={() => togglePaySelectAll(filteredPayments.map(p => p.id))}
                                                />
                                            </th>
                                        )}
                                        <th>เจ้ามือ</th>
                                        <th>ใบแจ้งหนี้</th>
                                        <th>ยอดเงิน</th>
                                        <th>วิธีชำระ</th>
                                        <th>วันที่</th>
                                        <th>สถานะ</th>
                                        <th>จัดการ</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredPayments.slice(0, visibleLimit).map(payment => (
                                        <tr
                                            key={payment.id}
                                            onTouchStart={(e) => payLongPressStart(payment.id, e)}
                                            onTouchMove={payLongPressMove}
                                            onTouchEnd={payLongPressEnd}
                                            onMouseDown={() => !paySelectMode && payLongPressStart(payment.id, { touches: null })}
                                            onMouseUp={payLongPressEnd}
                                            onMouseLeave={payLongPressEnd}
                                            className={paySelectedIds.has(payment.id) ? 'row-selected' : ''}
                                        >
                                            {paySelectMode && (
                                                <td data-label="เลือก" style={{ textAlign: 'center' }}>
                                                    <input
                                                        type="checkbox"
                                                        checked={paySelectedIds.has(payment.id)}
                                                        onChange={() => togglePaySelect(payment.id)}
                                                    />
                                                </td>
                                            )}
                                            <td data-label="เจ้ามือ">
                                                <div className="dealer-info">
                                                    <span className="dealer-name">{payment.profiles?.full_name || 'ไม่ทราบชื่อ'}</span>
                                                    <span className="dealer-email">{payment.profiles?.email}</span>
                                                </div>
                                            </td>
                                            <td data-label="ใบแจ้งหนี้">{payment.invoices?.invoice_number || '-'}</td>
                                            <td data-label="ยอดเงิน"><strong>{formatCurrency(payment.amount)}</strong></td>
                                            <td data-label="วิธีชำระ">{payment.payment_method || '-'}</td>
                                            <td data-label="วันที่">{formatDate(payment.created_at)}</td>
                                            <td data-label="สถานะ">{getStatusBadge(payment.status)}</td>
                                            <td data-label="จัดการ">
                                                <div className="action-buttons">
                                                    {payment.payment_proof_url && (
                                                        <button
                                                            type="button"
                                                            className="btn btn-icon btn-sm"
                                                            title="ดูหลักฐาน"
                                                            onClick={() => onSelectSlip(payment.payment_proof_url)}
                                                        >
                                                            <FiImage />
                                                        </button>
                                                    )}
                                                    {payment.status === 'pending' && (
                                                        <>
                                                            <button
                                                                type="button"
                                                                className="btn btn-icon btn-sm btn-success"
                                                                title="ยืนยัน"
                                                                onClick={() => onPaymentAction(payment, 'confirmed')}
                                                            >
                                                                <FiCheck />
                                                            </button>
                                                            <button
                                                                type="button"
                                                                className="btn btn-icon btn-sm btn-danger"
                                                                title="ปฏิเสธ"
                                                                onClick={() => {
                                                                    const reason = prompt('เหตุผลในการปฏิเสธ:')
                                                                    if (reason) onPaymentAction(payment, 'rejected', reason)
                                                                }}
                                                            >
                                                                <FiX />
                                                            </button>
                                                        </>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                            {filteredPayments.length === 0 && (
                                <div className="empty-state">ยังไม่มีการชำระเงิน</div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* Floating Bulk Action Bar */}
            {activeBulkBar && (
                <div className="bulk-select-floating-bar">
                    <button type="button" className="btn btn-sm btn-secondary" onClick={activeBulkBar.onCancel}>
                        <FiX /> ยกเลิก
                    </button>
                    <span className="bulk-select-count">
                        เลือก {activeBulkBar.count} รายการ
                    </span>
                    <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={activeBulkBar.onDelete}
                        disabled={activeBulkBar.count === 0 || bulkDeleting}
                    >
                        <FiTrash2 /> {bulkDeleting ? 'กำลังลบ...' : 'ลบ'}
                    </button>
                </div>
            )}
        </div>
    )
}
