import React from 'react'

const BET_TYPE_DIGIT_ORDER = [
    // 1 digit
    'run_top', '1_top',
    'run_bottom', '1_bottom',
    'pak_top', 'front_top_1', 'middle_top_1', 'back_top_1',
    'pak_bottom', 'front_bottom_1', 'back_bottom_1',
    // 2 digit
    '2_top', '2_front', '2_center', '2_spread', '2_run', '2_bottom',
    '2_teng', '2_tang', '2_have',
    // 3 digit
    '3_top', '3_straight', '3_tod', '3_tod_single', '3_front', '3_bottom', '3_set',
    // 4 digit
    '4_float', '4_set', '4_top',
    // 5 digit
    '5_float'
]

export function getBetTypeSortRank(betType) {
    const idx = BET_TYPE_DIGIT_ORDER.indexOf(betType)
    return idx === -1 ? 999 : idx
}

export function sortBetTypesByDigit(list = []) {
    return [...list].sort((a, b) => {
        const typeA = typeof a === 'string' ? a : a?.bet_type
        const typeB = typeof b === 'string' ? b : b?.bet_type
        const rankDiff = getBetTypeSortRank(typeA) - getBetTypeSortRank(typeB)
        if (rankDiff !== 0) return rankDiff
        const labelA = typeof a === 'string' ? a : (a?.label || typeA || '')
        const labelB = typeof b === 'string' ? b : (b?.label || typeB || '')
        return labelA.localeCompare(labelB, 'th')
    })
}

/**
 * Compact bet-type selector for layoff panels (Remaining / Excess / Total).
 * Keeps all bet types hidden inside a dropdown by default to avoid screen clutter,
 * and renders pill chips only for bet types that currently have selected items.
 */
export default function BetTypeSelectDropdown({ betTypeList = [], onToggleSingleType }) {
    if (!betTypeList || betTypeList.length === 0) return null

    const sortedBetTypeList = sortBetTypesByDigit(betTypeList)
    const selectedTypes = sortedBetTypeList.filter(bt => bt.selectedCount > 0)

    const handleSelectChange = (e) => {
        const chosenType = e.target.value
        if (!chosenType) return
        const bt = sortedBetTypeList.find(item => item.bet_type === chosenType)
        if (!bt) return
        const isAll = bt.selectedCount === bt.count && bt.count > 0
        onToggleSingleType(bt.bet_type, isAll)
    }

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                <select
                    value=""
                    onChange={handleSelectChange}
                    aria-label="เลือกประเภทเลข"
                    style={{
                        flex: '1 1 220px',
                        maxWidth: '340px',
                        padding: '0.38rem 0.65rem',
                        borderRadius: '8px',
                        fontSize: '0.8rem',
                        background: 'var(--color-surface-light, rgba(255,255,255,0.06))',
                        border: '1px solid var(--color-border, #334155)',
                        color: 'var(--color-text-main)',
                        cursor: 'pointer'
                    }}
                >
                    <option value="">
                        {selectedTypes.length > 0
                            ? `เลือกประเภทเลขเพิ่ม... (เลือกอยู่ ${selectedTypes.length}/${sortedBetTypeList.length} ประเภท)`
                            : `เลือกประเภทเลข... (${sortedBetTypeList.length} ประเภท)`}
                    </option>
                    {sortedBetTypeList.map(bt => {
                        const isAll = bt.selectedCount === bt.count && bt.count > 0
                        const isPartial = bt.selectedCount > 0 && bt.selectedCount < bt.count
                        const prefix = isAll ? '✓ ' : isPartial ? '◐ ' : ''
                        const countText = isPartial ? `${bt.selectedCount}/${bt.count}` : `${bt.count}`
                        return (
                            <option
                                key={bt.bet_type}
                                value={bt.bet_type}
                                style={{ background: '#0f172a', color: '#f8fafc' }}
                            >
                                {prefix}{bt.label} ({countText}){isAll ? ' — เลือกแล้ว' : ''}
                            </option>
                        )
                    })}
                </select>
            </div>

            {selectedTypes.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                    {selectedTypes.map(bt => {
                        const isAll = bt.selectedCount === bt.count && bt.count > 0
                        const isPartial = bt.selectedCount > 0 && bt.selectedCount < bt.count
                        return (
                            <span
                                key={bt.bet_type}
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '0.35rem',
                                    padding: '0.26rem 0.55rem',
                                    borderRadius: '20px',
                                    fontSize: '0.78rem',
                                    transition: 'all 0.15s ease',
                                    background: isAll
                                        ? 'rgba(245, 158, 11, 0.22)'
                                        : 'rgba(245, 158, 11, 0.1)',
                                    border: isAll
                                        ? '1px solid var(--color-warning, #f59e0b)'
                                        : '1px dashed var(--color-warning, #f59e0b)',
                                    color: '#fbbf24',
                                    fontWeight: isAll ? 600 : 500
                                }}
                            >
                                <button
                                    type="button"
                                    onClick={() => onToggleSingleType(bt.bet_type, isAll)}
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '0.3rem',
                                        background: 'transparent',
                                        border: 'none',
                                        padding: 0,
                                        color: 'inherit',
                                        font: 'inherit',
                                        cursor: 'pointer'
                                    }}
                                    title={isAll ? `คลิกเพื่อยกเลิก ${bt.label}` : `คลิกเพื่อเลือก ${bt.label} ทั้งหมด`}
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
                                        {isAll ? '✓' : '–'}
                                    </span>
                                    <span>{bt.label}</span>
                                    <span style={{ fontSize: '0.72rem', opacity: 0.85 }}>
                                        {isPartial ? `(${bt.selectedCount}/${bt.count})` : `(${bt.count})`}
                                    </span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => onToggleSingleType(bt.bet_type, true)}
                                    aria-label={`ยกเลิกการเลือก ${bt.label}`}
                                    title={`ยกเลิกการเลือก ${bt.label}`}
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        background: 'rgba(0, 0, 0, 0.2)',
                                        border: 'none',
                                        borderRadius: '50%',
                                        width: '16px',
                                        height: '16px',
                                        padding: 0,
                                        color: '#fbbf24',
                                        fontSize: '0.72rem',
                                        lineHeight: 1,
                                        cursor: 'pointer'
                                    }}
                                >
                                    ×
                                </button>
                            </span>
                        )
                    })}
                </div>
            )}
        </div>
    )
}
