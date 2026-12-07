import React, { useState } from 'react'
import {
    FiBarChart2,
    FiCheckCircle,
    FiCheckSquare,
    FiChevronDown,
    FiChevronUp,
    FiCopy,
    FiRotateCcw,
    FiSend
} from 'react-icons/fi'
import { BET_TYPES, BET_TYPES_BY_LOTTERY } from '../../constants/lotteryTypes'
import {
    calculateRemainingItemTransfer,
    getRemainingBetTypeDisplay
} from '../../utils/layoffTodConverter'

const is3DigitBetType = (bt) =>
    ['3_top', '3_straight', '3_tod', '3_tod_single', '3_front', '3_bottom', '3_set'].includes(bt)

const is2DigitBetType = (bt) =>
    ['2_top', '2_bottom', '2_front', '2_center', '2_spread', '2_run', '2_teng', '2_tang', '2_have'].includes(bt)

const isRunBetType = (bt) =>
    ['run_top', 'run_bottom', '1_top', '1_bottom', 'pak_top', 'pak_bottom', 'front_top_1', 'middle_top_1', 'back_top_1'].includes(bt)

export default function RemainingLayoffPanel({
    round,
    items = [],
    hasAnyBaseItems = false,
    hasAny3Tod = false,
    isAuditLocked = false,
    selectedItems = {},
    onSelectedItemsChange,
    retainByType = {},
    onRetainByTypeChange,
    retainModeByType = {},
    onRetainModeByTypeChange,
    percentRounding = 'floor',
    onPercentRoundingChange,
    maxCapByType = {},
    onMaxCapByTypeChange,
    isConvertTodToTop = false,
    onToggleConvertTodToTop,
    calculatedTransferItems = [],
    totalTransferAmount = 0,
    sortBy = 'number',
    sortOrder = 'asc',
    onToggleSort,
    onCopyItems,
    onOpenGraphLayoff,
    onOpenTransferModal
}) {
    const [isSettingsOpen, setIsSettingsOpen] = useState(true)
    const currency = round?.currency_symbol || '฿'
    const totalRemaining = items.reduce((sum, item) => sum + (Number(item.remainingAmount) || 0), 0)
    const filteredSelectedItems = items.filter(item => selectedItems[`${item.bet_type}|${item.numbers}`])
    const filteredSelectedCount = filteredSelectedItems.length

    const betTypeStats = {}
    items.forEach(item => {
        const bt = item.bet_type
        if (!betTypeStats[bt]) {
            betTypeStats[bt] = {
                bet_type: bt,
                label: BET_TYPES_BY_LOTTERY[round?.lottery_type]?.[bt]?.label || BET_TYPES[bt] || bt,
                count: 0,
                amount: 0,
                selectedCount: 0,
                isSetBased: Boolean(item.isSetBased)
            }
        }
        betTypeStats[bt].count += 1
        betTypeStats[bt].amount += Number(item.remainingAmount) || 0
        if (selectedItems[`${item.bet_type}|${item.numbers}`]) {
            betTypeStats[bt].selectedCount += 1
        }
    })
    const betTypeList = Object.values(betTypeStats)

    const items3Digit = items.filter(item => is3DigitBetType(item.bet_type))
    const items2Digit = items.filter(item => is2DigitBetType(item.bet_type))
    const itemsRun = items.filter(item => isRunBetType(item.bet_type))

    const all3Selected = items3Digit.length > 0 && items3Digit.every(item => selectedItems[`${item.bet_type}|${item.numbers}`])
    const all2Selected = items2Digit.length > 0 && items2Digit.every(item => selectedItems[`${item.bet_type}|${item.numbers}`])
    const allRunSelected = itemsRun.length > 0 && itemsRun.every(item => selectedItems[`${item.bet_type}|${item.numbers}`])
    const allSelected = items.length > 0 && items.every(item => selectedItems[`${item.bet_type}|${item.numbers}`])

    const toggleItem = (item) => {
        const key = `${item.bet_type}|${item.numbers}`
        onSelectedItemsChange(prev => ({ ...prev, [key]: !prev[key] }))
    }

    const toggleGroup = (groupItems, isAllSelected) => {
        const next = { ...selectedItems }
        if (isAllSelected) {
            groupItems.forEach(item => {
                delete next[`${item.bet_type}|${item.numbers}`]
            })
        } else {
            groupItems.forEach(item => {
                next[`${item.bet_type}|${item.numbers}`] = true
            })
        }
        onSelectedItemsChange(next)
    }

    const toggleSingleType = (bt, isAllSelected) => {
        const typeItems = items.filter(item => item.bet_type === bt)
        toggleGroup(typeItems, isAllSelected)
    }

    return (
        <div className="inline-tab-content">
            {items.length === 0 ? (
                <div className="empty-state" style={{ padding: '2rem', textAlign: 'center' }}>
                    <FiCheckCircle style={{ fontSize: '2rem', color: 'var(--color-success)', marginBottom: '0.5rem' }} />
                    <p style={{ color: 'var(--color-text-muted)' }}>
                        {!hasAnyBaseItems ? 'ตีออกหมดแล้ว ไม่มียอดที่เหลือ' : 'ไม่พบรายการที่ค้นหา'}
                    </p>
                </div>
            ) : (
                <>
                    {/* Header Summary & Action Buttons */}
                    <div className="inline-summary" style={{ marginBottom: '0.85rem' }}>
                        <div className="summary-item">
                            <span className="label">ยอดที่เหลือ</span>
                            <span className="value text-warning">
                                {currency}{(totalRemaining || 0).toLocaleString()}
                            </span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
                            <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => {
                                    const itemsToCopy = filteredSelectedCount > 0 ? filteredSelectedItems : items
                                    const copyTotal = itemsToCopy.reduce((sum, i) => sum + (Number(i.remainingAmount) || 0), 0)
                                    onCopyItems(itemsToCopy, copyTotal)
                                }}
                                title="คัดลอกยอดที่เหลือ"
                                style={{ padding: '0.2rem 0.5rem', fontSize: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}
                            >
                                <FiCopy size={12} /> คัดลอก ({filteredSelectedCount > 0 ? filteredSelectedCount : items.length})
                            </button>
                            {(hasAny3Tod || isConvertTodToTop) && (
                                <button
                                    type="button"
                                    className="btn btn-sm"
                                    onClick={onToggleConvertTodToTop}
                                    title={`สลับโหมดแปลง 3 ตัวโต๊ดเป็น 3 ตัว${round?.lottery_type === 'thai' ? 'บน' : 'ตรง'}`}
                                    style={{
                                        padding: '0.2rem 0.55rem',
                                        fontSize: '0.75rem',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '0.35rem',
                                        background: isConvertTodToTop ? 'rgba(245, 158, 11, 0.22)' : 'var(--color-surface-light, rgba(255,255,255,0.06))',
                                        border: `1px solid ${isConvertTodToTop ? 'var(--color-warning, #f59e0b)' : 'var(--color-border)'}`,
                                        color: isConvertTodToTop ? '#fbbf24' : 'var(--color-text-main)',
                                        borderRadius: '6px',
                                        cursor: 'pointer',
                                        fontWeight: isConvertTodToTop ? 600 : 400
                                    }}
                                >
                                    <FiRotateCcw size={12} style={{ transform: isConvertTodToTop ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }} />
                                    <span>แปลงโต๊ดเป็น{round?.lottery_type === 'thai' ? 'บน' : 'ตรง'}: {isConvertTodToTop ? 'เปิด (ON)' : 'ปิด (OFF)'}</span>
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Quick Bet Type Selection + Retain (฿ / %) & Split Cap Settings */}
                    {betTypeList.length > 0 && (
                        <div style={{
                            background: 'var(--color-surface, #1e293b)',
                            border: '1px solid var(--color-border, #334155)',
                            borderRadius: '10px',
                            padding: '0.75rem 0.9rem',
                            marginBottom: '0.85rem',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '0.55rem'
                        }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.45rem' }}>
                                <span style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--color-text-main)', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                    <FiCheckSquare style={{ color: 'var(--color-warning, #f59e0b)' }} /> เลือกตามประเภทเลข:
                                </span>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                                    {items3Digit.length > 0 && (
                                        <button
                                            type="button"
                                            className="btn btn-sm"
                                            onClick={() => toggleGroup(items3Digit, all3Selected)}
                                            style={{
                                                padding: '0.2rem 0.5rem',
                                                fontSize: '0.74rem',
                                                background: all3Selected ? 'rgba(245, 158, 11, 0.22)' : 'var(--color-surface-light, rgba(255,255,255,0.06))',
                                                border: `1px solid ${all3Selected ? 'var(--color-warning, #f59e0b)' : 'var(--color-border)'}`,
                                                color: all3Selected ? '#fbbf24' : 'var(--color-text-main)',
                                                borderRadius: '6px',
                                                cursor: 'pointer',
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '0.3rem',
                                                fontWeight: all3Selected ? 600 : 400
                                            }}
                                        >
                                            <span>🎯 3 ตัวทั้งหมด</span>
                                            <span style={{ opacity: 0.8, fontSize: '0.7rem' }}>({items3Digit.length})</span>
                                        </button>
                                    )}
                                    {items2Digit.length > 0 && (
                                        <button
                                            type="button"
                                            className="btn btn-sm"
                                            onClick={() => toggleGroup(items2Digit, all2Selected)}
                                            style={{
                                                padding: '0.2rem 0.5rem',
                                                fontSize: '0.74rem',
                                                background: all2Selected ? 'rgba(245, 158, 11, 0.22)' : 'var(--color-surface-light, rgba(255,255,255,0.06))',
                                                border: `1px solid ${all2Selected ? 'var(--color-warning, #f59e0b)' : 'var(--color-border)'}`,
                                                color: all2Selected ? '#fbbf24' : 'var(--color-text-main)',
                                                borderRadius: '6px',
                                                cursor: 'pointer',
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '0.3rem',
                                                fontWeight: all2Selected ? 600 : 400
                                            }}
                                        >
                                            <span>🎯 2 ตัวทั้งหมด</span>
                                            <span style={{ opacity: 0.8, fontSize: '0.7rem' }}>({items2Digit.length})</span>
                                        </button>
                                    )}
                                    {itemsRun.length > 0 && (
                                        <button
                                            type="button"
                                            className="btn btn-sm"
                                            onClick={() => toggleGroup(itemsRun, allRunSelected)}
                                            style={{
                                                padding: '0.2rem 0.5rem',
                                                fontSize: '0.74rem',
                                                background: allRunSelected ? 'rgba(245, 158, 11, 0.22)' : 'var(--color-surface-light, rgba(255,255,255,0.06))',
                                                border: `1px solid ${allRunSelected ? 'var(--color-warning, #f59e0b)' : 'var(--color-border)'}`,
                                                color: allRunSelected ? '#fbbf24' : 'var(--color-text-main)',
                                                borderRadius: '6px',
                                                cursor: 'pointer',
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '0.3rem',
                                                fontWeight: allRunSelected ? 600 : 400
                                            }}
                                        >
                                            <span>🎯 เลขวิ่ง</span>
                                            <span style={{ opacity: 0.8, fontSize: '0.7rem' }}>({itemsRun.length})</span>
                                        </button>
                                    )}
                                    {filteredSelectedCount > 0 && (
                                        <button
                                            type="button"
                                            className="btn btn-sm"
                                            onClick={() => onSelectedItemsChange({})}
                                            style={{
                                                padding: '0.2rem 0.45rem',
                                                fontSize: '0.72rem',
                                                background: 'transparent',
                                                border: '1px solid var(--color-border)',
                                                color: 'var(--color-text-muted)',
                                                borderRadius: '6px',
                                                cursor: 'pointer'
                                            }}
                                        >
                                            ล้างที่เลือก
                                        </button>
                                    )}
                                </div>
                            </div>

                            {/* Individual Bet Type Chips */}
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                                {betTypeList.map(bt => {
                                    const isAll = bt.selectedCount === bt.count && bt.count > 0
                                    const isPartial = bt.selectedCount > 0 && bt.selectedCount < bt.count
                                    return (
                                        <button
                                            key={bt.bet_type}
                                            type="button"
                                            onClick={() => toggleSingleType(bt.bet_type, isAll)}
                                            style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '0.35rem',
                                                padding: '0.3rem 0.6rem',
                                                borderRadius: '20px',
                                                fontSize: '0.78rem',
                                                cursor: 'pointer',
                                                transition: 'all 0.15s ease',
                                                background: isAll
                                                    ? 'rgba(245, 158, 11, 0.22)'
                                                    : isPartial
                                                        ? 'rgba(245, 158, 11, 0.08)'
                                                        : 'rgba(255, 255, 255, 0.04)',
                                                border: isAll
                                                    ? '1px solid var(--color-warning, #f59e0b)'
                                                    : isPartial
                                                        ? '1px dashed var(--color-warning, #f59e0b)'
                                                        : '1px solid var(--color-border, #334155)',
                                                color: (isAll || isPartial) ? '#fbbf24' : 'var(--color-text-main)',
                                                fontWeight: isAll ? 600 : 400
                                            }}
                                            title={`คลิกเพื่อ${isAll ? 'ยกเลิก' : 'เลือก'}เลข ${bt.label} ทั้งหมด`}
                                        >
                                            <span style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                width: '13px',
                                                height: '13px',
                                                borderRadius: '50%',
                                                background: isAll ? 'var(--color-warning, #f59e0b)' : 'transparent',
                                                color: isAll ? '#1e293b' : 'inherit',
                                                fontSize: '0.62rem',
                                                fontWeight: 'bold',
                                                border: isAll ? 'none' : '1px solid currentColor'
                                            }}>
                                                {isAll ? '✓' : isPartial ? '–' : ''}
                                            </span>
                                            <span>{bt.label}</span>
                                            <span style={{ fontSize: '0.72rem', opacity: 0.85 }}>
                                                {isPartial ? `(${bt.selectedCount}/${bt.count})` : `(${bt.count})`}
                                            </span>
                                        </button>
                                    )
                                })}
                            </div>

                            {/* Retain (฿ / %) & Split Cap Settings per Bet Type */}
                            <div style={{
                                marginTop: '0.45rem',
                                paddingTop: '0.65rem',
                                borderTop: '1px solid rgba(255, 255, 255, 0.08)',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '0.5rem'
                            }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.4rem' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                                        <span style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--color-text-main)' }}>
                                            🛡️ ตั้งค่ายอดเก็บ ({currency} / %) & 📤 แบ่งตีออกไม่เกินตัวละ (แยกตามประเภทเลข):
                                        </span>
                                        <span style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)' }}>
                                            (เก็บ = สำรองไว้ไม่ตี | ตีไม่เกิน = เพดานตีออก/ครั้ง)
                                        </span>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                                        <button
                                            type="button"
                                            onClick={() => setIsSettingsOpen(prev => !prev)}
                                            style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '0.2rem',
                                                background: isSettingsOpen ? 'rgba(255, 255, 255, 0.05)' : 'rgba(245, 158, 11, 0.14)',
                                                border: `1px solid ${isSettingsOpen ? 'var(--color-border)' : 'rgba(245, 158, 11, 0.45)'}`,
                                                color: isSettingsOpen ? 'var(--color-text-muted)' : '#fbbf24',
                                                borderRadius: '5px',
                                                padding: '0.15rem 0.5rem',
                                                fontSize: '0.72rem',
                                                fontWeight: 500,
                                                cursor: 'pointer'
                                            }}
                                            aria-expanded={isSettingsOpen}
                                        >
                                            <span>{isSettingsOpen ? 'พับตั้งค่า' : 'เปิดตั้งค่า'}</span>
                                            {isSettingsOpen ? <FiChevronUp size={13} /> : <FiChevronDown size={13} />}
                                        </button>

                                        {betTypeList.some(bt => !bt.isSetBased && retainModeByType[bt.bet_type] === 'percent') && typeof onPercentRoundingChange === 'function' && (
                                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                                                <span style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)' }}>เศษ %:</span>
                                                <div style={{
                                                    display: 'inline-flex',
                                                    borderRadius: '5px',
                                                    border: '1px solid var(--color-border)',
                                                    overflow: 'hidden',
                                                    background: 'var(--color-surface, #0f172a)'
                                                }}>
                                                    <button
                                                        type="button"
                                                        onClick={() => onPercentRoundingChange('ceil')}
                                                        title="ปัดเศษยอดตีออกขึ้นเป็นจำนวนเต็ม"
                                                        style={{
                                                            padding: '0.15rem 0.45rem',
                                                            fontSize: '0.71rem',
                                                            fontWeight: percentRounding === 'ceil' ? 600 : 400,
                                                            border: 'none',
                                                            cursor: 'pointer',
                                                            background: percentRounding === 'ceil' ? 'rgba(56, 189, 248, 0.22)' : 'transparent',
                                                            color: percentRounding === 'ceil' ? '#38bdf8' : 'var(--color-text-muted)'
                                                        }}
                                                    >
                                                        ปัดขึ้น
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => onPercentRoundingChange('floor')}
                                                        title="ปัดเศษยอดตีออกลงเป็นจำนวนเต็ม"
                                                        style={{
                                                            padding: '0.15rem 0.45rem',
                                                            fontSize: '0.71rem',
                                                            fontWeight: percentRounding === 'floor' ? 600 : 400,
                                                            border: 'none',
                                                            borderLeft: '1px solid var(--color-border)',
                                                            cursor: 'pointer',
                                                            background: percentRounding === 'floor' ? 'rgba(245, 158, 11, 0.22)' : 'transparent',
                                                            color: percentRounding === 'floor' ? '#fbbf24' : 'var(--color-text-muted)'
                                                        }}
                                                    >
                                                        ปัดลง
                                                    </button>
                                                </div>
                                            </div>
                                        )}

                                        {Object.values(retainByType).some(v => v !== '' && v !== undefined && v !== null) && (
                                            <button
                                                type="button"
                                                onClick={() => onRetainByTypeChange({})}
                                                style={{
                                                    background: 'transparent',
                                                    border: '1px solid var(--color-border)',
                                                    color: 'var(--color-text-muted)',
                                                    borderRadius: '4px',
                                                    padding: '0.15rem 0.5rem',
                                                    fontSize: '0.72rem',
                                                    cursor: 'pointer'
                                                }}
                                            >
                                                ล้างยอดเก็บ
                                            </button>
                                        )}
                                        {Object.values(maxCapByType).some(v => v !== '' && v !== undefined && v !== null) && (
                                            <button
                                                type="button"
                                                onClick={() => onMaxCapByTypeChange({})}
                                                style={{
                                                    background: 'transparent',
                                                    border: '1px solid var(--color-border)',
                                                    color: 'var(--color-text-muted)',
                                                    borderRadius: '4px',
                                                    padding: '0.15rem 0.5rem',
                                                    fontSize: '0.72rem',
                                                    cursor: 'pointer'
                                                }}
                                            >
                                                ล้างยอดตีไม่เกิน
                                            </button>
                                        )}
                                    </div>
                                </div>

                                {isSettingsOpen ? (
                                    <div style={{
                                        display: 'grid',
                                        gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
                                        gap: '0.5rem'
                                    }}>
                                        {betTypeList.map(bt => {
                                            const retainVal = retainByType[bt.bet_type] ?? ''
                                            const retainMode = retainModeByType[bt.bet_type] === 'percent' ? 'percent' : 'amount'
                                            const hasRetain = retainVal !== '' && !isNaN(Number(retainVal)) && Number(retainVal) >= 0
                                            const capVal = maxCapByType[bt.bet_type] ?? ''
                                            const hasCap = capVal !== '' && !isNaN(Number(capVal)) && Number(capVal) > 0
                                            const isConfigured = hasRetain || hasCap
                                            const unitLabel = bt.isSetBased ? 'ชุด' : currency

                                            return (
                                                <div
                                                    key={`retain-${bt.bet_type}`}
                                                    style={{
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'space-between',
                                                        padding: '0.45rem 0.65rem',
                                                        background: isConfigured ? 'rgba(245, 158, 11, 0.1)' : 'rgba(0, 0, 0, 0.25)',
                                                        border: `1px solid ${isConfigured ? 'rgba(245, 158, 11, 0.4)' : 'var(--color-border, #334155)'}`,
                                                        borderRadius: '6px',
                                                        gap: '0.5rem'
                                                    }}
                                                >
                                                    <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 }}>
                                                        <span style={{ fontSize: '0.78rem', fontWeight: 600, color: isConfigured ? '#fbbf24' : 'var(--color-text-main)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                            {bt.label}
                                                        </span>
                                                        <span style={{ fontSize: '0.68rem', color: 'var(--color-text-muted)' }}>
                                                            {bt.count} รายการ{' '}
                                                            {hasRetain
                                                                ? (bt.isSetBased
                                                                    ? `(เก็บ ${Math.floor(Number(retainVal)).toLocaleString()} ชุด)`
                                                                    : (retainMode === 'percent'
                                                                        ? `(เก็บ ${Math.min(100, Math.max(0, Number(retainVal)))}%)`
                                                                        : `(เก็บ ${currency}${Number(retainVal).toLocaleString()})`))
                                                                : ''}
                                                            {hasCap
                                                                ? (bt.isSetBased
                                                                    ? ` (ตีไม่เกิน ${Math.floor(Number(capVal)).toLocaleString()} ชุด)`
                                                                    : ` (ตีไม่เกิน ${currency}${Number(capVal).toLocaleString()})`)
                                                                : ''}
                                                            {!isConfigured ? '(ออกหมด)' : ''}
                                                        </span>
                                                    </div>

                                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.28rem', alignItems: 'flex-end' }}>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                                                            <span style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)', minWidth: '30px', textAlign: 'right' }}>เก็บ:</span>
                                                            {!bt.isSetBased && (
                                                                <div style={{
                                                                    display: 'inline-flex',
                                                                    borderRadius: '4px',
                                                                    border: '1px solid var(--color-border)',
                                                                    overflow: 'hidden',
                                                                    background: 'var(--color-surface, #0f172a)'
                                                                }}>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => onRetainModeByTypeChange(prev => ({ ...prev, [bt.bet_type]: 'amount' }))}
                                                                        title="เก็บเป็นจำนวนเงิน"
                                                                        style={{
                                                                            padding: '0.15rem 0.35rem',
                                                                            fontSize: '0.68rem',
                                                                            fontWeight: retainMode === 'amount' ? 700 : 400,
                                                                            border: 'none',
                                                                            cursor: 'pointer',
                                                                            background: retainMode === 'amount' ? 'rgba(245, 158, 11, 0.25)' : 'transparent',
                                                                            color: retainMode === 'amount' ? '#fbbf24' : 'var(--color-text-muted)'
                                                                        }}
                                                                    >
                                                                        {currency}
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => onRetainModeByTypeChange(prev => ({ ...prev, [bt.bet_type]: 'percent' }))}
                                                                        title="เก็บเป็นเปอร์เซ็นต์ (%)"
                                                                        style={{
                                                                            padding: '0.15rem 0.35rem',
                                                                            fontSize: '0.68rem',
                                                                            fontWeight: retainMode === 'percent' ? 700 : 400,
                                                                            border: 'none',
                                                                            borderLeft: '1px solid var(--color-border)',
                                                                            cursor: 'pointer',
                                                                            background: retainMode === 'percent' ? 'rgba(16, 185, 129, 0.25)' : 'transparent',
                                                                            color: retainMode === 'percent' ? '#34d399' : 'var(--color-text-muted)'
                                                                        }}
                                                                    >
                                                                        %
                                                                    </button>
                                                                </div>
                                                            )}
                                                            <div style={{ position: 'relative', width: '74px' }}>
                                                                <input
                                                                    type="number"
                                                                    min="0"
                                                                    step={bt.isSetBased ? '1' : undefined}
                                                                    max={!bt.isSetBased && retainMode === 'percent' ? '100' : undefined}
                                                                    placeholder="ออกหมด"
                                                                    value={retainVal}
                                                                    onChange={(e) => {
                                                                        const val = e.target.value
                                                                        onRetainByTypeChange(prev => ({
                                                                            ...prev,
                                                                            [bt.bet_type]: val
                                                                        }))
                                                                    }}
                                                                    style={{
                                                                        width: '100%',
                                                                        padding: bt.isSetBased ? '0.2rem 1.65rem 0.2rem 0.35rem' : '0.2rem 1.1rem 0.2rem 0.35rem',
                                                                        fontSize: '0.75rem',
                                                                        fontWeight: 600,
                                                                        borderRadius: '4px',
                                                                        border: '1px solid var(--color-border)',
                                                                        background: 'var(--color-surface, #0f172a)',
                                                                        color: hasRetain ? (!bt.isSetBased && retainMode === 'percent' ? '#34d399' : '#fbbf24') : 'var(--color-text-main)',
                                                                        textAlign: 'right'
                                                                    }}
                                                                />
                                                                <span style={{
                                                                    position: 'absolute',
                                                                    right: '0.28rem',
                                                                    top: '50%',
                                                                    transform: 'translateY(-50%)',
                                                                    fontSize: '0.68rem',
                                                                    color: 'var(--color-text-muted)',
                                                                    pointerEvents: 'none'
                                                                }}>
                                                                    {bt.isSetBased ? 'ชุด' : (retainMode === 'percent' ? '%' : unitLabel)}
                                                                </span>
                                                            </div>
                                                        </div>

                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                                                            <span style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)', minWidth: '46px', textAlign: 'right' }}>ตีไม่เกิน:</span>
                                                            <div style={{ position: 'relative', width: '74px' }}>
                                                                <input
                                                                    type="number"
                                                                    min="1"
                                                                    step={bt.isSetBased ? '1' : undefined}
                                                                    placeholder="ไม่จำกัด"
                                                                    value={capVal}
                                                                    onChange={(e) => {
                                                                        const val = e.target.value
                                                                        onMaxCapByTypeChange(prev => ({
                                                                            ...prev,
                                                                            [bt.bet_type]: val
                                                                        }))
                                                                    }}
                                                                    style={{
                                                                        width: '100%',
                                                                        padding: bt.isSetBased ? '0.2rem 1.65rem 0.2rem 0.35rem' : '0.2rem 1.1rem 0.2rem 0.35rem',
                                                                        fontSize: '0.75rem',
                                                                        fontWeight: 600,
                                                                        borderRadius: '4px',
                                                                        border: '1px solid var(--color-border)',
                                                                        background: 'var(--color-surface, #0f172a)',
                                                                        color: hasCap ? '#38bdf8' : 'var(--color-text-main)',
                                                                        textAlign: 'right'
                                                                    }}
                                                                />
                                                                <span style={{
                                                                    position: 'absolute',
                                                                    right: '0.28rem',
                                                                    top: '50%',
                                                                    transform: 'translateY(-50%)',
                                                                    fontSize: '0.68rem',
                                                                    color: 'var(--color-text-muted)',
                                                                    pointerEvents: 'none'
                                                                }}>
                                                                    {unitLabel}
                                                                </span>
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>
                                            )
                                        })}
                                    </div>
                                ) : (
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', fontSize: '0.74rem', color: 'var(--color-text-muted)' }}>
                                        {betTypeList.map(bt => {
                                            const rVal = retainByType[bt.bet_type] ?? ''
                                            const rMode = retainModeByType[bt.bet_type] === 'percent' ? 'percent' : 'amount'
                                            const hasR = rVal !== '' && !isNaN(Number(rVal)) && Number(rVal) >= 0
                                            const cVal = maxCapByType[bt.bet_type] ?? ''
                                            const hasC = cVal !== '' && !isNaN(Number(cVal)) && Number(cVal) > 0
                                            if (!hasR && !hasC) return null
                                            return (
                                                <span
                                                    key={`rem-summary-${bt.bet_type}`}
                                                    style={{
                                                        padding: '0.15rem 0.5rem',
                                                        borderRadius: '6px',
                                                        background: 'rgba(245, 158, 11, 0.12)',
                                                        border: '1px solid rgba(245, 158, 11, 0.35)',
                                                        color: '#fbbf24'
                                                    }}
                                                >
                                                    {bt.label}:
                                                    {hasR ? (bt.isSetBased ? ` เก็บ ${Math.floor(Number(rVal))} ชุด` : (rMode === 'percent' ? ` เก็บ ${Math.min(100, Math.max(0, Number(rVal)))}%` : ` เก็บ ${currency}${Number(rVal).toLocaleString()}`)) : ''}
                                                    {hasC ? (bt.isSetBased ? ` · ไม่เกิน ${Math.floor(Number(cVal))} ชุด` : ` · ไม่เกิน ${currency}${Number(cVal).toLocaleString()}`) : ''}
                                                </span>
                                            )
                                        })}
                                        {!betTypeList.some(bt => {
                                            const rVal = retainByType[bt.bet_type] ?? ''
                                            const cVal = maxCapByType[bt.bet_type] ?? ''
                                            return (rVal !== '' && !isNaN(Number(rVal)) && Number(rVal) >= 0) || (cVal !== '' && !isNaN(Number(cVal)) && Number(cVal) > 0)
                                        }) && (
                                            <span>ยังไม่ได้ตั้งค่ายอดเก็บ (ตีออกหมดทุกประเภท) — กด &quot;เปิดตั้งค่า&quot; เพื่อปรับ</span>
                                        )}
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Bulk Actions Bar with ตัดจากกราฟ & ตีออก Buttons */}
                    <div className="bulk-actions" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.85rem', padding: '0.75rem 1rem', background: 'var(--color-surface)', borderRadius: '8px', flexWrap: 'wrap', gap: '0.5rem' }}>
                        <label className="checkbox-container" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                            <input
                                type="checkbox"
                                checked={allSelected}
                                onChange={() => toggleGroup(items, allSelected)}
                                style={{ width: '18px', height: '18px', accentColor: 'var(--color-primary)' }}
                            />
                            <span style={{ fontWeight: 600 }}>เลือกทั้งหมด ({items.length})</span>
                        </label>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                            {filteredSelectedCount > 0 && (
                                <span style={{ fontSize: '0.82rem', color: 'var(--color-text-muted)' }}>
                                    เลือก {filteredSelectedCount} รายการ
                                    {calculatedTransferItems.length > 0 ? (
                                        <span> (ยอดตีออก {calculatedTransferItems.length} รายการ: <strong style={{ color: 'var(--color-warning)' }}>{currency}{totalTransferAmount.toLocaleString()}</strong>)</span>
                                    ) : (
                                        <span style={{ color: '#ef4444' }}> (ไม่มียอดเกินที่ตั้งเก็บไว้)</span>
                                    )}
                                </span>
                            )}
                            {!isAuditLocked && (
                                <>
                                    <button
                                        type="button"
                                        className="btn btn-outline"
                                        onClick={(e) => {
                                            e.stopPropagation()
                                            onOpenGraphLayoff()
                                        }}
                                        title="เปิดดูกราฟและตัดยอดที่เหลือ"
                                        style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', padding: '0.35rem 0.75rem', borderRadius: '6px' }}
                                    >
                                        <FiBarChart2 /> ตัดจากกราฟ
                                    </button>
                                    <button
                                        type="button"
                                        className="btn btn-warning"
                                        onClick={(e) => { e.stopPropagation(); onOpenTransferModal() }}
                                        disabled={filteredSelectedCount === 0 || calculatedTransferItems.length === 0}
                                        style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontWeight: 600 }}
                                    >
                                        <FiSend /> ตีออก ({calculatedTransferItems.length})
                                    </button>
                                </>
                            )}
                        </div>
                    </div>

                    {/* Remaining items table */}
                    <div className="inline-table-wrap">
                        <table className="inline-table remaining-table">
                            <thead>
                                <tr>
                                    <th style={{ width: '36px', textAlign: 'center' }}></th>
                                    <th
                                        onClick={() => onToggleSort('number')}
                                        style={{ cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' }}
                                        title="คลิกเพื่อเรียงตามเลข (น้อยไปมาก / มากไปน้อย)"
                                    >
                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', color: sortBy === 'number' ? 'var(--color-warning)' : 'inherit', fontWeight: sortBy === 'number' ? 700 : 600 }}>
                                            เลข {sortBy === 'number' ? (sortOrder === 'asc' ? '↑' : '↓') : <span style={{ opacity: 0.35 }}>↕</span>}
                                        </span>
                                    </th>
                                    <th style={{ whiteSpace: 'nowrap' }}>ประเภท</th>
                                    <th
                                        onClick={() => onToggleSort('total')}
                                        style={{ textAlign: 'right', cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' }}
                                        title="คลิกเพื่อเรียงตามยอดรวม (มากไปน้อย / น้อยไปมาก)"
                                    >
                                        <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: '0.25rem', color: sortBy === 'total' ? 'var(--color-warning)' : 'inherit', fontWeight: sortBy === 'total' ? 700 : 600 }}>
                                            ยอดรวม {sortBy === 'total' ? (sortOrder === 'asc' ? '↑' : '↓') : <span style={{ opacity: 0.35 }}>↕</span>}
                                        </span>
                                    </th>
                                    <th
                                        onClick={() => onToggleSort('remaining')}
                                        style={{ textAlign: 'right', cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' }}
                                        title="คลิกเพื่อเรียงตามยอดเหลือ (มากไปน้อย / น้อยไปมาก)"
                                    >
                                        <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: '0.25rem', color: sortBy === 'remaining' ? 'var(--color-warning)' : 'inherit', fontWeight: sortBy === 'remaining' ? 700 : 600 }}>
                                            เหลือ {sortBy === 'remaining' ? (sortOrder === 'asc' ? '↑' : '↓') : <span style={{ opacity: 0.35 }}>↕</span>}
                                        </span>
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {items.map((item, idx) => {
                                    const isSelected = !!selectedItems[`${item.bet_type}|${item.numbers}`]
                                    const retainVal = retainByType[item.bet_type]
                                    const retainMode = retainModeByType[item.bet_type] === 'percent' ? 'percent' : 'amount'
                                    const capVal = maxCapByType[item.bet_type]
                                    const { transferAmount, transferSets, remainingSets, hasRetain, hasCap } = calculateRemainingItemTransfer(item, retainVal, capVal, retainMode, percentRounding)

                                    return (
                                        <tr
                                            key={`${item.numbers}-${item.bet_type}-${idx}`}
                                            className={`remaining-table-row ${isSelected ? 'selected' : ''}`}
                                            onClick={() => toggleItem(item)}
                                            style={{
                                                cursor: 'pointer',
                                                background: isSelected ? 'rgba(255, 193, 7, 0.15)' : undefined,
                                                transition: 'background 0.15s ease'
                                            }}
                                        >
                                            <td style={{ textAlign: 'center', width: '36px' }} onClick={(e) => e.stopPropagation()}>
                                                <input
                                                    type="checkbox"
                                                    checked={isSelected}
                                                    onChange={() => toggleItem(item)}
                                                    style={{ width: '16px', height: '16px', accentColor: 'var(--color-warning)', cursor: 'pointer' }}
                                                />
                                            </td>
                                            <td className="number-cell" style={{ whiteSpace: 'nowrap' }}>
                                                <div className="number-value" style={{ fontFamily: "'Monaco', 'Menlo', monospace", color: 'var(--color-primary)', fontWeight: 600, letterSpacing: '0.05em' }}>
                                                    {item.numbers}
                                                </div>
                                            </td>
                                            <td>
                                                <div style={{ fontSize: '0.85rem', color: 'var(--color-text)', fontWeight: 500 }}>
                                                    {item.display_bet_type || getRemainingBetTypeDisplay(item.bet_type, round?.lottery_type)}
                                                </div>
                                            </td>
                                            <td style={{ color: 'var(--color-text-muted)', textAlign: 'right', whiteSpace: 'nowrap' }}>
                                                {currency}{(Number(item.totalAmount) || 0).toLocaleString()}
                                            </td>
                                            <td style={{ fontWeight: 600, color: 'var(--color-warning)', textAlign: 'right', whiteSpace: 'nowrap' }}>
                                                <div>
                                                    {currency}{(Number(item.remainingAmount) || 0).toLocaleString()}
                                                    {item.isSetBased && <small style={{ marginLeft: '0.25rem', opacity: 0.8 }}>({remainingSets} ชุด)</small>}
                                                </div>
                                                {(hasRetain || hasCap) && (
                                                    <div style={{ fontSize: '0.7rem', fontWeight: 400, color: transferAmount > 0 ? '#38bdf8' : 'var(--color-text-muted)', marginTop: '0.1rem' }}>
                                                        {transferAmount > 0
                                                            ? (item.isSetBased ? `ตีออก ${currency}${transferAmount.toLocaleString()} (${transferSets} ชุด)` : `ตีออก ${currency}${transferAmount.toLocaleString()}`)
                                                            : 'เก็บหมด'}
                                                    </div>
                                                )}
                                            </td>
                                        </tr>
                                    )
                                })}
                            </tbody>
                        </table>
                    </div>

                    {/* Sticky Bottom Action Bar when items are selected */}
                    {filteredSelectedCount > 0 && !isAuditLocked && (
                        <div className="dealer-sticky-layoff-bar">
                            <div className="dealer-sticky-layoff-info">
                                <span>เลือก <strong>{filteredSelectedCount}</strong> รายการ</span>
                                {calculatedTransferItems.length > 0 ? (
                                    <span className="dealer-sticky-layoff-amount">
                                        ตีออก {calculatedTransferItems.length} รายการ: <strong>{currency}{totalTransferAmount.toLocaleString()}</strong>
                                    </span>
                                ) : (
                                    <span style={{ color: '#ef4444' }}>ไม่มียอดเกินที่ตั้งเก็บไว้</span>
                                )}
                            </div>
                            <div className="dealer-sticky-layoff-actions">
                                <button
                                    type="button"
                                    className="btn btn-outline btn-sm"
                                    onClick={() => onSelectedItemsChange({})}
                                >
                                    ล้าง
                                </button>
                                <button
                                    type="button"
                                    className="btn btn-warning btn-sm"
                                    onClick={(e) => { e.stopPropagation(); onOpenTransferModal() }}
                                    disabled={calculatedTransferItems.length === 0}
                                    style={{ fontWeight: 600 }}
                                >
                                    <FiSend /> ตีออก ({calculatedTransferItems.length})
                                </button>
                            </div>
                        </div>
                    )}
                </>
            )}
        </div>
    )
}
