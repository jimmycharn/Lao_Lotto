import { formatBytes } from '../../utils/systemHealthHelper'

const formatShortThaiDate = (dateStr) => {
    if (!dateStr) return ''
    const d = new Date(dateStr)
    if (Number.isNaN(d.getTime())) return String(dateStr)
    return d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short' })
}

/**
 * Lightweight responsive SVG line/area chart for daily DB/Storage/Submissions snapshots.
 */
export function GrowthLineChart({
    snapshots = [],
    metricKey = 'db_size_bytes',
    limitBytes = null,
    isBytes = true,
    color = '#38ef7d'
}) {
    if (!Array.isArray(snapshots) || snapshots.length === 0) {
        return <div className="empty-state">ยังไม่มีข้อมูล Snapshot รายวัน</div>
    }

    const width = 620
    const height = 180
    const pad = { top: 18, right: 16, bottom: 28, left: 56 }
    const plotW = width - pad.left - pad.right
    const plotH = height - pad.top - pad.bottom

    const values = snapshots.map(s => Number(s?.[metricKey] || 0))
    const rawMax = Math.max(...values, 1)
    const warnLine = limitBytes ? limitBytes * 0.7 : null
    const critLine = limitBytes ? limitBytes * 0.85 : null

    // Include 85% threshold line in Y-scale only if usage is already >= 40% of quota so small usage stays readable
    const showThreshold = Boolean(limitBytes && rawMax >= limitBytes * 0.35)
    const yMax = showThreshold ? Math.max(rawMax * 1.15, limitBytes * 0.92) : rawMax * 1.2
    const yMin = 0

    const xAt = (i) =>
        snapshots.length === 1
            ? pad.left + plotW / 2
            : pad.left + (i / (snapshots.length - 1)) * plotW
    const yAt = (val) =>
        pad.top + plotH - ((val - yMin) / Math.max(1, yMax - yMin)) * plotH

    const linePoints = snapshots.map((s, i) => `${xAt(i).toFixed(1)},${yAt(values[i]).toFixed(1)}`).join(' ')
    const areaPoints =
        snapshots.length > 1
            ? `${xAt(0).toFixed(1)},${(pad.top + plotH).toFixed(1)} ${linePoints} ${xAt(snapshots.length - 1).toFixed(1)},${(pad.top + plotH).toFixed(1)}`
            : ''

    const formatY = (v) => (isBytes ? formatBytes(v) : Math.round(v).toLocaleString('th-TH'))
    const firstDate = formatShortThaiDate(snapshots[0]?.snapshot_date)
    const midDate = snapshots.length >= 3 ? formatShortThaiDate(snapshots[Math.floor(snapshots.length / 2)]?.snapshot_date) : ''
    const lastDate = formatShortThaiDate(snapshots[snapshots.length - 1]?.snapshot_date)

    return (
        <div className="sa-svg-chart-wrap">
            <svg viewBox={`0 0 ${width} ${height}`} className="sa-svg-chart" role="img" aria-label="กราฟแนวโน้มการใช้งาน">
                {/* Horizontal gridlines */}
                {[0, 0.5, 1].map((frac) => {
                    const y = pad.top + plotH * (1 - frac)
                    const labelVal = yMin + (yMax - yMin) * frac
                    return (
                        <g key={frac}>
                            <line
                                x1={pad.left}
                                y1={y}
                                x2={width - pad.right}
                                y2={y}
                                className="sa-chart-grid"
                            />
                            <text x={pad.left - 8} y={y + 4} textAnchor="end" className="sa-chart-axis-text">
                                {formatY(labelVal)}
                            </text>
                        </g>
                    )
                })}

                {/* Warning (70%) & Critical (85%) reference lines */}
                {showThreshold && warnLine <= yMax && (
                    <g>
                        <line
                            x1={pad.left}
                            y1={yAt(warnLine)}
                            x2={width - pad.right}
                            y2={yAt(warnLine)}
                            stroke="#f59e0b"
                            strokeDasharray="4 4"
                            strokeWidth="1.2"
                            opacity="0.75"
                        />
                        <text x={width - pad.right} y={yAt(warnLine) - 4} textAnchor="end" fill="#f59e0b" fontSize="10">
                            70%
                        </text>
                    </g>
                )}
                {showThreshold && critLine <= yMax && (
                    <g>
                        <line
                            x1={pad.left}
                            y1={yAt(critLine)}
                            x2={width - pad.right}
                            y2={yAt(critLine)}
                            stroke="#f5576c"
                            strokeDasharray="4 4"
                            strokeWidth="1.2"
                            opacity="0.85"
                        />
                        <text x={width - pad.right} y={yAt(critLine) - 4} textAnchor="end" fill="#f5576c" fontSize="10">
                            85%
                        </text>
                    </g>
                )}

                {/* Area fill */}
                {areaPoints && (
                    <polygon points={areaPoints} fill={color} fillOpacity="0.14" />
                )}

                {/* Line */}
                {snapshots.length > 1 && (
                    <polyline
                        fill="none"
                        stroke={color}
                        strokeWidth="2.4"
                        strokeLinejoin="round"
                        strokeLinecap="round"
                        points={linePoints}
                    />
                )}

                {/* Data points with native tooltips */}
                {snapshots.map((s, i) => (
                    <circle
                        key={s.snapshot_date || i}
                        cx={xAt(i)}
                        cy={yAt(values[i])}
                        r={snapshots.length <= 15 ? 3.8 : 2.6}
                        fill={color}
                        className="sa-chart-dot"
                    >
                        <title>{`${formatShortThaiDate(s.snapshot_date)}: ${formatY(values[i])}`}</title>
                    </circle>
                ))}

                {/* X-axis dates */}
                <text x={pad.left} y={height - 6} textAnchor="start" className="sa-chart-axis-text">
                    {firstDate}
                </text>
                {midDate && (
                    <text x={pad.left + plotW / 2} y={height - 6} textAnchor="middle" className="sa-chart-axis-text">
                        {midDate}
                    </text>
                )}
                {snapshots.length > 1 && (
                    <text x={width - pad.right} y={height - 6} textAnchor="end" className="sa-chart-axis-text">
                        {lastDate}
                    </text>
                )}
            </svg>
        </div>
    )
}

/**
 * Lightweight responsive SVG bar chart for last 14 days submission volume.
 */
export function DailySubmissionsBarChart({ dailySubmissions = [] }) {
    if (!Array.isArray(dailySubmissions) || dailySubmissions.length === 0) {
        return <div className="empty-state">ยังไม่มีข้อมูลโพยใน 14 วันที่ผ่านมา</div>
    }

    const width = 620
    const height = 170
    const pad = { top: 18, right: 12, bottom: 30, left: 48 }
    const plotW = width - pad.left - pad.right
    const plotH = height - pad.top - pad.bottom

    const counts = dailySubmissions.map(d => Number(d.submission_count || 0))
    const maxCount = Math.max(...counts, 1)
    const yMax = Math.ceil(maxCount * 1.15)
    const barGap = 6
    const barW = Math.max(8, (plotW - barGap * (dailySubmissions.length - 1)) / dailySubmissions.length)

    return (
        <div className="sa-svg-chart-wrap">
            <svg viewBox={`0 0 ${width} ${height}`} className="sa-svg-chart" role="img" aria-label="กราฟจำนวนโพยรายวัน 14 วันล่าสุด">
                {[0, 0.5, 1].map((frac) => {
                    const y = pad.top + plotH * (1 - frac)
                    const labelVal = Math.round(yMax * frac)
                    return (
                        <g key={frac}>
                            <line x1={pad.left} y1={y} x2={width - pad.right} y2={y} className="sa-chart-grid" />
                            <text x={pad.left - 8} y={y + 4} textAnchor="end" className="sa-chart-axis-text">
                                {labelVal.toLocaleString('th-TH')}
                            </text>
                        </g>
                    )
                })}

                {dailySubmissions.map((d, i) => {
                    const cnt = Number(d.submission_count || 0)
                    const barH = (cnt / Math.max(1, yMax)) * plotH
                    const x = pad.left + i * (barW + barGap)
                    const y = pad.top + plotH - barH
                    const isPeak = cnt > 0 && cnt === maxCount
                    const showLabel = i === 0 || i === dailySubmissions.length - 1 || i % 3 === 0

                    return (
                        <g key={d.day || i}>
                            <rect
                                x={x}
                                y={y}
                                width={barW}
                                height={Math.max(barH, cnt > 0 ? 2 : 0)}
                                rx="4"
                                fill={isPeak ? '#f59e0b' : '#60a5fa'}
                                opacity={cnt > 0 ? 0.9 : 0.2}
                            >
                                <title>{`${formatShortThaiDate(d.day)}: ${cnt.toLocaleString('th-TH')} โพย (ยอดแทง ฿${Number(d.total_amount || 0).toLocaleString('th-TH')})`}</title>
                            </rect>
                            {showLabel && (
                                <text
                                    x={x + barW / 2}
                                    y={height - 8}
                                    textAnchor="middle"
                                    className="sa-chart-axis-text"
                                >
                                    {formatShortThaiDate(d.day)}
                                </text>
                            )}
                        </g>
                    )
                })}
            </svg>
        </div>
    )
}
