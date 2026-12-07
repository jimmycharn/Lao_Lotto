import React from 'react'
import { FiPlus, FiChevronLeft, FiCalendar, FiClock } from 'react-icons/fi'
import { LOTTERY_TYPES } from '../../constants/lotteryTypes'

/**
 * RoundMasterSidebar
 * Desktop Master-Detail sidebar shown alongside the focused round workspace (>= 1024px).
 * Allows switching between open/closed rounds in a single click without leaving the workspace.
 */
export default function RoundMasterSidebar({
    openRounds = [],
    closedRounds = [],
    roundsTab = 'open',
    onRoundsTabChange,
    activeRoundId,
    onSelectRound,
    onCreateRound,
    onCollapseSidebar,
    headerSummaryCache = {},
    formatDate,
    formatTime
}) {
    const list = roundsTab === 'open' ? openRounds : closedRounds

    const getLotteryName = (round) => {
        if (round.lottery_name) return round.lottery_name
        const meta = LOTTERY_TYPES[round.lottery_type]
        if (typeof meta === 'string') return meta
        return meta?.name || round.lottery_type || 'หวย'
    }

    return (
        <aside className="dealer-master-sidebar" aria-label="รายชื่องวดหวย">
            <div className="dealer-master-header">
                <span className="dealer-master-title">งวดหวย</span>
                <div className="dealer-master-header-actions">
                    <button
                        type="button"
                        className="btn btn-primary btn-xs dealer-master-create-btn"
                        onClick={onCreateRound}
                        title="สร้างงวดใหม่"
                    >
                        <FiPlus size={13} /> สร้างงวด
                    </button>
                    <button
                        type="button"
                        className="dealer-master-collapse-btn"
                        onClick={onCollapseSidebar}
                        title="ซ่อนแถบรายชื่องวด"
                        aria-label="ซ่อนแถบรายชื่องวด"
                    >
                        <FiChevronLeft size={15} />
                    </button>
                </div>
            </div>

            <div className="dealer-master-tabs" role="tablist">
                <button
                    type="button"
                    role="tab"
                    aria-selected={roundsTab === 'open'}
                    className={`dealer-master-tab ${roundsTab === 'open' ? 'active' : ''}`}
                    onClick={() => onRoundsTabChange('open')}
                >
                    เปิดอยู่ ({openRounds.length})
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={roundsTab === 'closed'}
                    className={`dealer-master-tab ${roundsTab === 'closed' ? 'active' : ''}`}
                    onClick={() => onRoundsTabChange('closed')}
                >
                    ปิดแล้ว ({closedRounds.length})
                </button>
            </div>

            <div className="dealer-master-list">
                {list.length === 0 ? (
                    <div className="dealer-master-empty">
                        {roundsTab === 'open' ? 'ไม่มีงวดที่เปิดอยู่' : 'ไม่มีงวดที่ปิดแล้ว'}
                    </div>
                ) : (
                    list.map(round => {
                        const isActive = round.id === activeRoundId
                        const cached = headerSummaryCache[round.id]
                        const currency = round.currency_symbol || '฿'
                        const isAnnounced = Boolean(round.is_result_announced)

                        return (
                            <button
                                key={round.id}
                                type="button"
                                className={`dealer-master-item ${isActive ? 'active' : ''} ${round.lottery_type || ''}`}
                                onClick={() => onSelectRound(round.id)}
                                aria-current={isActive ? 'true' : undefined}
                            >
                                <div className="dealer-master-item-top">
                                    <span className="dealer-master-item-name">
                                        {round.is_test_round ? '🧪 ' : ''}{getLotteryName(round)}
                                    </span>
                                    {isAnnounced ? (
                                        <span className="dealer-master-dot announced" title="ประกาศผลแล้ว" />
                                    ) : roundsTab === 'open' ? (
                                        round.is_active === true ? (
                                            <span className="dealer-master-dot open" title="กำลังเปิดรับ" />
                                        ) : (
                                            <span className="dealer-master-dot paused" title="ยังไม่เปิดรับ (ปิดปุ่มอยู่)" />
                                        )
                                    ) : (
                                        <span className="dealer-master-dot closed" title="ปิดรับแล้ว" />
                                    )}
                                </div>

                                <div className="dealer-master-item-meta">
                                    <span>
                                        <FiCalendar size={11} /> {formatDate(round.close_time || round.round_date)}
                                    </span>
                                    {round.close_time && (
                                        <span>
                                            <FiClock size={11} /> {formatTime(round.close_time)}
                                        </span>
                                    )}
                                </div>

                                {cached && cached.loaded && (
                                    <div className="dealer-master-item-stats">
                                        <span>{cached.activeCount?.toLocaleString() || 0} รายการ</span>
                                        <strong>{currency}{Math.round(cached.totalBet || 0).toLocaleString()}</strong>
                                    </div>
                                )}
                            </button>
                        )
                    })
                )}
            </div>
        </aside>
    )
}
