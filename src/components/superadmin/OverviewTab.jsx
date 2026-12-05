import {
    FiUsers,
    FiPackage,
    FiDollarSign,
    FiTrendingUp,
    FiTrendingDown,
    FiAlertCircle,
    FiClock,
    FiShare2,
    FiPlus,
    FiCpu,
    FiCheckCircle,
    FiArrowRight,
    FiCreditCard
} from 'react-icons/fi'

export default function OverviewTab({
    stats,
    topupRequests,
    payments,
    criticalHealthAlerts = [],
    formatCurrency,
    formatDate,
    getStatusBadge,
    onNavigate,
    onQuickTopup,
    onOpenInvite,
    onSelectSlip
}) {
    const pendingTopups = topupRequests.filter(r => r.status === 'pending')
    const pendingTopupCount = pendingTopups.length

    const hasPendingWork =
        criticalHealthAlerts.length > 0 ||
        pendingTopupCount > 0 ||
        stats.pendingPayments > 0 ||
        stats.pendingReferralWithdrawals > 0 ||
        stats.expiringSubscriptions > 0

    // Merge latest payments + topups into a clean unified activity stream
    const recentActivities = [
        ...topupRequests.slice(0, 6).map(r => ({
            id: `topup-${r.id}`,
            type: 'topup',
            title: r.dealer?.full_name || r.dealer?.email || 'ไม่ทราบชื่อ',
            subtitle: 'คำขอเติมเครดิต',
            amount: r.amount || 0,
            status: r.status === 'approved' ? 'confirmed' : r.status,
            created_at: r.created_at,
            slipUrl: r.slip_image_url
        })),
        ...payments.slice(0, 6).map(p => ({
            id: `pay-${p.id}`,
            type: 'payment',
            title: p.profiles?.full_name || p.profiles?.email || 'ไม่ทราบชื่อ',
            subtitle: p.invoices?.invoice_number ? `ชำระบิล ${p.invoices.invoice_number}` : 'ชำระเงินด้วยตนเอง',
            amount: p.amount || 0,
            status: p.status,
            created_at: p.created_at,
            slipUrl: p.payment_proof_url
        }))
    ]
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
        .slice(0, 6)

    return (
        <div className="sa-section-stack">
            {/* Quick Actions Bar */}
            <div className="sa-quick-actions">
                <button className="btn btn-primary btn-sm" onClick={onQuickTopup}>
                    <FiPlus /> เติมเครดิตเจ้ามือ
                </button>
                <button className="btn btn-secondary btn-sm" onClick={onOpenInvite}>
                    <FiShare2 /> เชิญเจ้ามือ (QR)
                </button>
                <button className="btn btn-secondary btn-sm" onClick={() => onNavigate('aiCrawler')}>
                    <FiCpu /> ผลรางวัล AI
                </button>
            </div>

            {/* Stats Grid */}
            <div className="stats-grid">
                <div className="stat-card">
                    <div className="stat-icon dealers">
                        <FiUsers />
                    </div>
                    <div className="stat-content">
                        <div className="stat-label">เจ้ามือทั้งหมด</div>
                        <div className="stat-value">{stats.totalDealers}</div>
                        <div className="stat-sub">
                            <span className="active">{stats.activeDealers} ใช้งาน</span>
                        </div>
                    </div>
                </div>

                <div className="stat-card">
                    <div className="stat-icon users">
                        <FiUsers />
                    </div>
                    <div className="stat-content">
                        <div className="stat-label">ลูกค้าทั้งหมด</div>
                        <div className="stat-value">{stats.totalUsers}</div>
                    </div>
                </div>

                <div className="stat-card">
                    <div className="stat-icon subscriptions">
                        <FiPackage />
                    </div>
                    <div className="stat-content">
                        <div className="stat-label">Subscription ใช้งาน</div>
                        <div className="stat-value">{stats.activeSubscriptions}</div>
                    </div>
                </div>

                <div className="stat-card">
                    <div className="stat-icon revenue">
                        <FiDollarSign />
                    </div>
                    <div className="stat-content">
                        <div className="stat-label">รายได้เดือนนี้</div>
                        <div className="stat-value">{formatCurrency(stats.thisMonthRevenue)}</div>
                        <div className="stat-sub">
                            {stats.thisMonthRevenue >= stats.lastMonthRevenue ? (
                                <span className="trend-up">
                                    <FiTrendingUp />
                                    {stats.lastMonthRevenue > 0
                                        ? `+${((stats.thisMonthRevenue / stats.lastMonthRevenue - 1) * 100).toFixed(0)}%`
                                        : 'ใหม่'}
                                </span>
                            ) : (
                                <span className="trend-down">
                                    <FiTrendingDown />
                                    {((stats.thisMonthRevenue / stats.lastMonthRevenue - 1) * 100).toFixed(0)}%
                                </span>
                            )}
                        </div>
                    </div>
                </div>
            </div>

            {/* Action Inbox */}
            <div className="card">
                <div className="card-header">
                    <h3><FiAlertCircle /> งานรอดำเนินการ</h3>
                </div>
                <div className="card-body">
                    {!hasPendingWork ? (
                        <div className="sa-all-clear">
                            <FiCheckCircle />
                            <span>ไม่มีงานค้างรอดำเนินการ ระบบเรียบร้อยดี</span>
                        </div>
                    ) : (
                        <div className="alerts-section" style={{ marginBottom: 0 }}>
                            {criticalHealthAlerts.length > 0 && (
                                <div className="alert alert-danger">
                                    <FiAlertCircle />
                                    <span>
                                        พบสถานะระบบระดับวิกฤติ <strong>{criticalHealthAlerts.length}</strong> รายการ ({criticalHealthAlerts.map(a => a.title).join(', ')})
                                    </span>
                                    <button
                                        className="btn btn-sm btn-danger"
                                        onClick={() => onNavigate('systemHealth')}
                                    >
                                        ตรวจสอบสถานะ <FiArrowRight />
                                    </button>
                                </div>
                            )}

                            {pendingTopupCount > 0 && (
                                <div className="alert alert-warning">
                                    <FiCreditCard />
                                    <span>
                                        มีคำขอเติมเครดิตรอตรวจสอบ <strong>{pendingTopupCount}</strong> รายการ
                                    </span>
                                    <button
                                        className="btn btn-sm btn-primary"
                                        onClick={() => onNavigate('finance', { financeSubTab: 'pending' })}
                                    >
                                        ตรวจสอบ <FiArrowRight />
                                    </button>
                                </div>
                            )}

                            {stats.pendingPayments > 0 && (
                                <div className="alert alert-warning">
                                    <FiDollarSign />
                                    <span>
                                        มีการชำระเงินด้วยตนเองรอยืนยัน <strong>{stats.pendingPayments}</strong> รายการ
                                    </span>
                                    <button
                                        className="btn btn-sm btn-primary"
                                        onClick={() => onNavigate('finance', { financeSubTab: 'pending' })}
                                    >
                                        ดูรายการ <FiArrowRight />
                                    </button>
                                </div>
                            )}

                            {stats.pendingReferralWithdrawals > 0 && (
                                <div className="alert alert-warning">
                                    <FiShare2 />
                                    <span>
                                        มีคำขอถอนเงินแนะนำเจ้ามือรอดำเนินการ <strong>{stats.pendingReferralWithdrawals}</strong> รายการ
                                    </span>
                                    <button
                                        className="btn btn-sm btn-primary"
                                        onClick={() => onNavigate('referrals')}
                                    >
                                        จัดการ <FiArrowRight />
                                    </button>
                                </div>
                            )}

                            {stats.expiringSubscriptions > 0 && (
                                <div className="alert alert-info">
                                    <FiClock />
                                    <span>
                                        มี Subscription จะหมดอายุภายใน 7 วัน <strong>{stats.expiringSubscriptions}</strong> รายการ
                                    </span>
                                    <button
                                        className="btn btn-sm"
                                        onClick={() => onNavigate('dealers', { dealerFilter: 'expiring' })}
                                    >
                                        ดูรายชื่อ <FiArrowRight />
                                    </button>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </div>

            {/* Unified Recent Activity */}
            <div className="recent-section">
                <div className="sa-section-title-row">
                    <h3>ความเคลื่อนไหวล่าสุด</h3>
                    <button
                        className="btn btn-sm"
                        onClick={() => onNavigate('finance', { financeSubTab: 'ledger' })}
                    >
                        ดูทั้งหมด <FiArrowRight />
                    </button>
                </div>
                <div className="recent-list">
                    {recentActivities.map(item => (
                        <div key={item.id} className="recent-item">
                            <div className="recent-info">
                                <div className="sa-activity-main">
                                    <span className="recent-name">{item.title}</span>
                                    <span className="sa-activity-sub">{item.subtitle}</span>
                                </div>
                                <span className="recent-amount">{formatCurrency(item.amount)}</span>
                            </div>
                            <div className="recent-meta">
                                <span>{formatDate(item.created_at)}</span>
                                {getStatusBadge(item.status)}
                                {item.slipUrl && (
                                    <button
                                        type="button"
                                        className="btn btn-sm"
                                        onClick={() => onSelectSlip(item.slipUrl)}
                                    >
                                        สลิป
                                    </button>
                                )}
                            </div>
                        </div>
                    ))}
                    {recentActivities.length === 0 && (
                        <div className="empty-state">ยังไม่มีรายการความเคลื่อนไหว</div>
                    )}
                </div>
            </div>
        </div>
    )
}
