import React, { useState } from 'react'
import {
    FiBarChart2,
    FiCheck,
    FiCheckSquare,
    FiChevronDown,
    FiChevronUp,
    FiCopy,
    FiRotateCcw,
    FiSave,
    FiSend
} from 'react-icons/fi'
import { BET_TYPES, BET_TYPES_BY_LOTTERY } from '../../constants/lotteryTypes'
import { calculateExcessItemTransfer } from '../../utils/layoffTodConverter'
import BetTypeSelectDropdown from './BetTypeSelectDropdown'

const is3DigitBetType = (bt) =>
    ['3_top', '3_straight', '3_tod', '3_tod_single', '3_front', '3_bottom', '3_set'].includes(bt)

const is2DigitBetType = (bt) =>
    ['2_top', '2_bottom', '2_front', '2_center', '2_spread', '2_run', '2_teng', '2_tang', '2_have'].includes(bt)

const isRunBetType = (bt) =>
    ['run_top', 'run_bottom', '1_top', '1_bottom', 'pak_top', 'pak_bottom', 'front_top_1', 'middle_top_1', 'back_top_1'].includes(bt)

export default function ExcessLayoffPanel({
    round,
    items = [],
    hasAnyActiveExcess = false,
    hasAny3Tod = false,
    isAuditLocked = false,
    selectedItems = {},
    onSelectedItemsChange,
    maxCapByType = {},
    onMaxCapByTypeChange,
    typeLimits = {},
    savedTypeLimits = {},
    availableBetTypes = [],
    savingTypeLimits = false,
    onTypeLimitChange,
    onSaveTypeLimits,
    onResetTypeLimits,
    isConvertTodToTop = false,
    onToggleConvertTodToTop,
    calculatedTransferItems = [],
    sortBy = 'number',
    sortOrder = 'asc',
    onToggleSort,
    onCopyItems,
    onOpenGraphLayoff,
    onOpenTransferModal
}) {
    const [isCapOpen, setIsCapOpen] = useState(false)
    const currency = round?.currency_symbol || '฿'
    const setPrice = round?.set_prices?.['4_top'] || 120
    const isSetBasedLottery = ['lao', 'hanoi'].includes(round?.lottery_type)

    const filteredSelectedCount = items.filter(item => selectedItems[`${item.bet_type}|${item.numbers}`]).length
    const filteredSelectedAmount = items
        .filter(item => selectedItems[`${item.bet_type}|${item.numbers}`])
        .reduce((sum, item) => {
            const capVal = maxCapByType[item.bet_type]
            const { transferAmount } = calculateExcessItemTransfer(item, capVal)
            return sum + (item.isSetBased ? transferAmount * setPrice : transferAmount)
        }, 0)

    const betTypeStats = {}
    items.forEach(item => {
        const bt = item.bet_type
        if (!betTypeStats[bt]) {
            betTypeStats[bt] = {
                bet_type: bt,
                label: BET_TYPES_BY_LOTTERY[round.lottery_type]?.[bt]?.label || BET_TYPES[bt] || bt,
                count: 0,
                amount: 0,
                selectedCount: 0,
                isSetBased: item.isSetBased,
                excessSets: 0
            }
        }
        const excessAmt = item.isSetBased ? item.excess * setPrice : item.excess
        betTypeStats[bt].count += 1
        betTypeStats[bt].amount += excessAmt
        if (item.isSetBased) betTypeStats[bt].excessSets += item.excess
        if (selectedItems[`${item.bet_type}|${item.numbers}`]) {
            betTypeStats[bt].selectedCount += 1
        }
    })
    const betTypeList = Object.values(betTypeStats)

    // Combine all bet types present in the round's submissions + any currently in excess
    const settingsBetTypes = (() => {
        const seen = new Set()
        const list = []
        const addType = (bt) => {
            if (!bt || seen.has(bt)) return
            seen.add(bt)
            const stat = betTypeStats[bt]
            list.push({
                bet_type: bt,
                label: stat?.label || BET_TYPES_BY_LOTTERY[round?.lottery_type]?.[bt]?.label || BET_TYPES[bt] || bt,
                excessCount: stat?.count || 0,
                isSetBased: stat ? stat.isSetBased : (isSetBasedLottery && ['4_set', '4_top', '3_set'].includes(bt))
            })
        }
        // Show currently exceeding types first, then remaining bet types in this round
        betTypeList.forEach(bt => addType(bt.bet_type))
        availableBetTypes.forEach(bt => addType(bt))
        return list
    })()

    const normalizeLimitStr = (v) => (v === undefined || v === null || v === '') ? '' : String(v)
    const hasUnsavedTypeLimits = settingsBetTypes.some(
        bt => normalizeLimitStr(typeLimits[bt.bet_type]) !== normalizeLimitStr(savedTypeLimits[bt.bet_type])
    )

    const renderTypeLimitAndCapSettings = () => {
        if (settingsBetTypes.length === 0) return null
        return (
            <div style={{
                marginTop: items.length > 0 ? '0.45rem' : 0,
                paddingTop: items.length > 0 ? '0.65rem' : 0,
                borderTop: items.length > 0 ? '1px solid rgba(255, 255, 255, 0.08)' : 'none',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.5rem'
            }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.4rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--color-text-main)' }}>
                            🛡️ ค่าอั้น (รับไม่เกิน) & 📤 แบ่งตีออกไม่เกิน (แยกตามประเภทเลข):
                        </span>
                        <span style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)' }}>
                            (แก้ค่าอั้นแล้วคำนวณทันที • กดบันทึกเพื่ออัปเดตลงงวด)
                        </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <button
                            type="button"
                            onClick={() => setIsCapOpen(prev => !prev)}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '0.2rem',
                                background: isCapOpen ? 'rgba(255, 255, 255, 0.05)' : 'rgba(245, 158, 11, 0.14)',
                                border: `1px solid ${isCapOpen ? 'var(--color-border)' : 'rgba(245, 158, 11, 0.45)'}`,
                                color: isCapOpen ? 'var(--color-text-muted)' : '#fbbf24',
                                borderRadius: '5px',
                                padding: '0.18rem 0.55rem',
                                fontSize: '0.72rem',
                                fontWeight: 500,
                                cursor: 'pointer'
                            }}
                            aria-expanded={isCapOpen}
                        >
                            <span>{isCapOpen ? 'พับตั้งค่า' : 'เปิดตั้งค่า'}</span>
                            {isCapOpen ? <FiChevronUp size={13} /> : <FiChevronDown size={13} />}
                        </button>
                        {!isAuditLocked && hasUnsavedTypeLimits && onSaveTypeLimits && (
                            <>
                                <button
                                    type="button"
                                    onClick={onSaveTypeLimits}
                                    disabled={savingTypeLimits}
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '0.3rem',
                                        background: 'var(--color-warning, #f59e0b)',
                                        border: '1px solid var(--color-warning, #f59e0b)',
                                        color: '#111827',
                                        borderRadius: '5px',
                                        padding: '0.2rem 0.6rem',
                                        fontSize: '0.74rem',
                                        fontWeight: 700,
                                        cursor: savingTypeLimits ? 'not-allowed' : 'pointer',
                                        opacity: savingTypeLimits ? 0.7 : 1
                                    }}
                                >
                                    <FiSave size={12} /> {savingTypeLimits ? 'กำลังบันทึก...' : 'บันทึกค่าอั้น'}
                                </button>
                                {onResetTypeLimits && (
                                    <button
                                        type="button"
                                        onClick={onResetTypeLimits}
                                        disabled={savingTypeLimits}
                                        style={{
                                            background: 'transparent',
                                            border: '1px solid var(--color-border)',
                                            color: 'var(--color-text-muted)',
                                            borderRadius: '5px',
                                            padding: '0.18rem 0.5rem',
                                            fontSize: '0.72rem',
                                            cursor: savingTypeLimits ? 'not-allowed' : 'pointer'
                                        }}
                                    >
                                        คืนค่าเดิม
                                    </button>
                                )}
                            </>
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

                {isCapOpen ? (
                    <div style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
                        gap: '0.55rem'
                    }}>
                        {settingsBetTypes.map(bt => {
                            const limitVal = typeLimits[bt.bet_type] ?? ''
                            const savedVal = savedTypeLimits[bt.bet_type] ?? ''
                            const isLimitDirty = normalizeLimitStr(limitVal) !== normalizeLimitStr(savedVal)
                            const capVal = maxCapByType[bt.bet_type] ?? ''
                            const hasCap = capVal !== '' && !isNaN(Number(capVal)) && Number(capVal) > 0
                            const unitLabel = bt.isSetBased ? 'ชุด' : currency
                            const isHighlighted = isLimitDirty || hasCap || bt.excessCount > 0

                            return (
                                <div
                                    key={`excess-setting-${bt.bet_type}`}
                                    style={{
                                        display: 'flex',
                                        flexDirection: 'column',
                                        padding: '0.65rem 0.75rem',
                                        background: isLimitDirty
                                            ? 'rgba(245, 158, 11, 0.14)'
                                            : hasCap
                                                ? 'rgba(56, 189, 248, 0.1)'
                                                : 'rgba(0, 0, 0, 0.25)',
                                        border: `1px solid ${isLimitDirty
                                            ? 'rgba(245, 158, 11, 0.55)'
                                            : hasCap
                                                ? 'rgba(56, 189, 248, 0.4)'
                                                : 'var(--color-border, #334155)'}`,
                                        borderRadius: '8px',
                                        gap: '0.5rem'
                                    }}
                                >
                                    <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                                        <span style={{ fontSize: '0.84rem', fontWeight: 600, color: isHighlighted ? '#fbbf24' : 'var(--color-text-main)' }}>
                                            {bt.label}
                                        </span>
                                        <span style={{ fontSize: '0.72rem', color: bt.excessCount > 0 ? '#fbbf24' : 'var(--color-text-muted)' }}>
                                            {bt.excessCount > 0 ? `เกิน ${bt.excessCount} รายการ` : 'ยังไม่เกิน'}
                                            {isLimitDirty ? ' • ยังไม่บันทึก' : ''}
                                        </span>
                                    </div>

                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', minWidth: 0 }}>
                                            <span style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)' }}>ค่าอั้น (รับไม่เกิน)</span>
                                            <div style={{ position: 'relative', width: '100%' }}>
                                                <input
                                                    type="number"
                                                    min="0"
                                                    step={bt.isSetBased ? '1' : undefined}
                                                    placeholder="ไม่จำกัด"
                                                    value={limitVal}
                                                    disabled={isAuditLocked || savingTypeLimits || !onTypeLimitChange}
                                                    onChange={(e) => {
                                                        if (onTypeLimitChange) {
                                                            onTypeLimitChange(bt.bet_type, e.target.value)
                                                        }
                                                    }}
                                                    style={{
                                                        width: '100%',
                                                        height: '36px',
                                                        padding: bt.isSetBased ? '0.35rem 1.85rem 0.35rem 0.5rem' : '0.35rem 1.4rem 0.35rem 0.5rem',
                                                        fontSize: '0.82rem',
                                                        fontWeight: 600,
                                                        borderRadius: '6px',
                                                        border: `1px solid ${isLimitDirty ? 'rgba(245, 158, 11, 0.7)' : 'var(--color-border)'}`,
                                                        background: 'var(--color-surface, #0f172a)',
                                                        color: isLimitDirty ? '#fbbf24' : 'var(--color-text-main)',
                                                        textAlign: 'right',
                                                        boxSizing: 'border-box',
                                                        opacity: isAuditLocked ? 0.65 : 1
                                                    }}
                                                />
                                                <span style={{
                                                    position: 'absolute',
                                                    right: '0.45rem',
                                                    top: '50%',
                                                    transform: 'translateY(-50%)',
                                                    fontSize: '0.72rem',
                                                    color: 'var(--color-text-muted)',
                                                    pointerEvents: 'none'
                                                }}>
                                                    {unitLabel}
                                                </span>
                                            </div>
                                        </div>

                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', minWidth: 0 }}>
                                            <span style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)' }}>ตีไม่เกิน</span>
                                            <div style={{ position: 'relative', width: '100%' }}>
                                                <input
                                                    type="number"
                                                    min="1"
                                                    step={bt.isSetBased ? '1' : undefined}
                                                    placeholder="ไม่จำกัด"
                                                    value={capVal}
                                                    disabled={isAuditLocked}
                                                    onChange={(e) => {
                                                        const val = e.target.value
                                                        onMaxCapByTypeChange(prev => ({
                                                            ...prev,
                                                            [bt.bet_type]: val
                                                        }))
                                                    }}
                                                    style={{
                                                        width: '100%',
                                                        height: '36px',
                                                        padding: bt.isSetBased ? '0.35rem 1.85rem 0.35rem 0.5rem' : '0.35rem 1.4rem 0.35rem 0.5rem',
                                                        fontSize: '0.82rem',
                                                        fontWeight: 600,
                                                        borderRadius: '6px',
                                                        border: '1px solid var(--color-border)',
                                                        background: 'var(--color-surface, #0f172a)',
                                                        color: hasCap ? '#38bdf8' : 'var(--color-text-main)',
                                                        textAlign: 'right',
                                                        boxSizing: 'border-box',
                                                        opacity: isAuditLocked ? 0.65 : 1
                                                    }}
                                                />
                                                <span style={{
                                                    position: 'absolute',
                                                    right: '0.45rem',
                                                    top: '50%',
                                                    transform: 'translateY(-50%)',
                                                    fontSize: '0.72rem',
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
                        {settingsBetTypes.map(bt => {
                            const lim = typeLimits[bt.bet_type]
                            const hasLim = lim !== '' && lim !== undefined && lim !== null && !isNaN(Number(lim))
                            const cVal = maxCapByType[bt.bet_type]
                            const hasCap = cVal !== '' && cVal !== undefined && cVal !== null && Number(cVal) > 0
                            const unit = bt.isSetBased ? 'ชุด' : currency
                            return (
                                <span
                                    key={`excess-chip-${bt.bet_type}`}
                                    style={{
                                        padding: '0.15rem 0.45rem',
                                        borderRadius: '4px',
                                        background: bt.excessCount > 0 ? 'rgba(245, 158, 11, 0.14)' : 'rgba(255, 255, 255, 0.04)',
                                        border: `1px solid ${bt.excessCount > 0 ? 'rgba(245, 158, 11, 0.35)' : 'var(--color-border)'}`,
                                        color: bt.excessCount > 0 ? '#fbbf24' : 'var(--color-text-muted)'
                                    }}
                                >
                                    {bt.label}: อั้น {hasLim ? (bt.isSetBased ? `${Number(lim).toLocaleString()} ชุด` : `${unit}${Number(lim).toLocaleString()}`) : 'ไม่จำกัด'}
                                    {hasCap ? ` • ตีไม่เกิน ${bt.isSetBased ? `${Number(cVal).toLocaleString()} ชุด` : `${unit}${Number(cVal).toLocaleString()}`}` : ''}
                                </span>
                            )
                        })}
                    </div>
                )}
            </div>
        )
    }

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
                <>
                    {settingsBetTypes.length > 0 && (
                        <div style={{
                            background: 'var(--color-surface, #1e293b)',
                            border: '1px solid var(--color-border, #334155)',
                            borderRadius: '10px',
                            padding: '0.75rem 0.9rem',
                            marginBottom: '0.85rem'
                        }}>
                            {renderTypeLimitAndCapSettings()}
                        </div>
                    )}
                    <div className="empty-state" style={{ padding: '2rem', textAlign: 'center' }}>
                        <FiCheck style={{ fontSize: '2rem', color: 'var(--color-success)', marginBottom: '0.5rem' }} />
                        <p style={{ color: 'var(--color-text-muted)' }}>
                            {!hasAnyActiveExcess ? 'ไม่มียอดเกิน' : 'ไม่พบรายการที่ค้นหา'}
                        </p>
                    </div>
                </>
            ) : (
                <>
                    <div className="inline-summary" style={{ marginBottom: '1rem' }}>
                        <div className="summary-item">
                            <span className="label">ยอดเกินรวม</span>
                            <span className="value text-warning">
                                {items.some(i => i.isSetBased)
                                    ? `${items.reduce((sum, i) => sum + (i.isSetBased ? i.excess : 0), 0)} ชุด`
                                    : `${currency}${items.reduce((sum, i) => sum + (i.excess || 0), 0).toLocaleString()}`}
                            </span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
                            <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => onCopyItems(items)}
                                title="คัดลอกยอดเกิน"
                                style={{ padding: '0.2rem 0.5rem', fontSize: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}
                            >
                                <FiCopy size={12} /> คัดลอก ({items.length})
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

                    {/* Quick Bet Type Selection + Split Cap Settings */}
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
                                    <FiCheckSquare style={{ color: 'var(--color-warning, #f59e0b)' }} /> เลือกตีออกตามประเภทเลข:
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

                            {/* Individual Bet Type Dropdown + Selected Chips */}
                            <BetTypeSelectDropdown
                                betTypeList={betTypeList}
                                onToggleSingleType={toggleSingleType}
                            />

                            {/* Type Limits (อั้น) & Split Cap Settings */}
                            {renderTypeLimitAndCapSettings()}
                        </div>
                    )}

                    <div className="bulk-actions" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem', padding: '0.75rem', background: 'var(--color-surface)', borderRadius: '8px', flexWrap: 'wrap', gap: '0.5rem' }}>
                        <label className="checkbox-container" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                            <input
                                type="checkbox"
                                checked={allSelected}
                                onChange={() => toggleGroup(items, allSelected)}
                                style={{ width: '18px', height: '18px', accentColor: 'var(--color-primary)' }}
                            />
                            <span>เลือกทั้งหมด ({items.length})</span>
                        </label>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                            {filteredSelectedCount > 0 && (
                                <span style={{ fontSize: '0.82rem', color: 'var(--color-warning)', fontWeight: 600 }}>
                                    {currency}{filteredSelectedAmount.toLocaleString()}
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
                                        title="เปิดดูกราฟและตัดยอดเกิน"
                                        style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', padding: '0.35rem 0.75rem', borderRadius: '6px' }}
                                    >
                                        <FiBarChart2 /> ตัดจากกราฟ
                                    </button>
                                    <button
                                        type="button"
                                        className="btn btn-warning"
                                        onClick={(e) => { e.stopPropagation(); onOpenTransferModal() }}
                                        disabled={filteredSelectedCount === 0 || calculatedTransferItems.length === 0}
                                    >
                                        <FiSend /> ตีออก ({calculatedTransferItems.length})
                                    </button>
                                </>
                            )}
                        </div>
                    </div>

                    {/* Excess items table */}
                    <div className="inline-table-wrap">
                        <table className="inline-table excess-table">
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
                                        onClick={() => onToggleSort('excess')}
                                        style={{ textAlign: 'right', cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' }}
                                        title="คลิกเพื่อเรียงตามจำนวนเงินเกิน (มากไปน้อย / น้อยไปมาก)"
                                    >
                                        <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: '0.25rem', color: sortBy === 'excess' ? 'var(--color-warning)' : 'inherit', fontWeight: sortBy === 'excess' ? 700 : 600 }}>
                                            จำนวน {sortBy === 'excess' ? (sortOrder === 'asc' ? '↑' : '↓') : <span style={{ opacity: 0.35 }}>↕</span>}
                                        </span>
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {items.map((item, idx) => {
                                    const isSelected = !!selectedItems[`${item.bet_type}|${item.numbers}`]
                                    const capVal = maxCapByType[item.bet_type]
                                    const { transferAmount, hasCap } = calculateExcessItemTransfer(item, capVal)
                                    const transferTotal = item.isSetBased ? transferAmount * setPrice : transferAmount
                                    const excessTotal = item.isSetBased ? item.excess * setPrice : item.excess

                                    return (
                                        <tr
                                            key={`${item.numbers}-${item.bet_type}-${idx}`}
                                            className={`excess-table-row ${isSelected ? 'selected' : ''}`}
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
                                                    {item.displayNumbers || item.numbers}
                                                </div>
                                            </td>
                                            <td>
                                                <div style={{ fontWeight: 500, fontSize: '0.85rem', color: 'var(--color-text)' }}>
                                                    {BET_TYPES_BY_LOTTERY[round.lottery_type]?.[item.bet_type]?.label || BET_TYPES[item.bet_type] || item.bet_type}
                                                </div>
                                                <div style={{ fontSize: '0.74rem', color: 'var(--color-text-muted)', marginTop: '0.1rem', lineHeight: '1.25' }}>
                                                    {item.isConvertedFromTod && !item.isMergedWithTod ? (
                                                        <>ยอดโต๊ดเดิม: {currency}{(item.originalTodExcess || 0).toLocaleString()} • แตก {item.convertedPermutationsCount || 6} ชุด</>
                                                    ) : item.isAIRecommended && item.limitType === 'ai' ? (
                                                        <>ยอดปัจจุบัน: {currency}{(item.total || 0).toLocaleString()} → เก็บไว้: {currency}{(item.limit || 0).toLocaleString()}</>
                                                    ) : (
                                                        <>ยอด: {currency}{(item.total || 0).toLocaleString()}{item.isSetBased && ` (${item.setCount} ชุด)`} • {item.limitType === 'blocked' ? '🔴 ปิด' : 'อั้น'}: {item.isSetBased ? `${item.limit || 0} ชุด` : `${currency}${(item.limit || 0).toLocaleString()}`}{item.isNumberLimit && item.payoutPercent < 100 ? ` • จ่าย ${item.payoutPercent}%` : ''}</>
                                                    )}
                                                </div>
                                                {item.isMergedWithTod && (
                                                    <div style={{ fontSize: '0.72rem', color: '#fbbf24', marginTop: '0.15rem', fontWeight: 500 }}>
                                                        (ตรงเดิม {currency}{(item.originalTopExcess || 0).toLocaleString()} + แปลงจากโต๊ด {currency}{(item.convertedTodExcess || 0).toLocaleString()})
                                                    </div>
                                                )}
                                                {item.isConvertedFromTod && !item.isMergedWithTod && (
                                                    <div style={{ fontSize: '0.72rem', color: '#38bdf8', marginTop: '0.15rem', fontWeight: 500 }}>
                                                        💫 แตกจากโต๊ด {item.originalTodNumbers}
                                                    </div>
                                                )}
                                            </td>
                                            <td style={{ textAlign: 'right', fontWeight: 600, color: 'var(--color-warning)', whiteSpace: 'nowrap' }}>
                                                {item.isAIRecommended && <div style={{ fontSize: '0.65rem', color: 'var(--color-text-muted)', marginBottom: '0.1rem' }}>ตีออก</div>}
                                                <div style={{ color: hasCap && transferAmount < item.excess ? '#38bdf8' : 'var(--color-warning)' }}>
                                                    {currency}{(transferTotal || 0).toLocaleString()}
                                                </div>
                                                {hasCap && transferAmount < item.excess && (
                                                    <div style={{ fontSize: '0.68rem', fontWeight: 400, color: 'var(--color-text-muted)' }}>
                                                        (เกินจริง {currency}{excessTotal.toLocaleString()})
                                                    </div>
                                                )}
                                                {item.isSetBased && <div style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)' }}>({transferAmount} ชุด)</div>}
                                            </td>
                                        </tr>
                                    )
                                })}
                            </tbody>
                        </table>
                    </div>

                    {/* Sticky Bottom Action Bar for Excess Tab */}
                    {filteredSelectedCount > 0 && !isAuditLocked && (
                        <div className="dealer-sticky-layoff-bar">
                            <div className="dealer-sticky-layoff-info">
                                <span>เลือก <strong>{filteredSelectedCount}</strong> รายการ</span>
                                {calculatedTransferItems.length > 0 && (
                                    <span className="dealer-sticky-layoff-amount">
                                        ตีออก {calculatedTransferItems.length} รายการ: <strong>{currency}{filteredSelectedAmount.toLocaleString()}</strong>
                                    </span>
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
