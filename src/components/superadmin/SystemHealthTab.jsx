import { useState, useEffect } from 'react'
import {
    FiDatabase,
    FiHardDrive,
    FiActivity,
    FiZap,
    FiRefreshCw,
    FiAlertTriangle,
    FiCheckCircle,
    FiSliders,
    FiSave,
    FiInfo,
    FiTrendingUp,
    FiTrash2,
    FiBarChart2,
    FiArrowRight,
    FiCpu,
    FiCloud,
    FiUsers,
    FiGlobe,
    FiServer,
    FiExternalLink
} from 'react-icons/fi'
import {
    SUPABASE_TIER_PRESETS,
    parseSupabaseLimits,
    formatBytes,
    calcUsagePercent,
    calcRemainingBytes,
    getHealthLevel,
    getCacheHealthLevel,
    evaluateSystemHealthAlerts,
    evaluatePlatformUsageAlerts,
    calculateGrowthForecast,
    estimateReclaimableDbBytes,
    buildActionableRecommendations
} from '../../utils/systemHealthHelper'
import { GrowthLineChart, DailySubmissionsBarChart } from './HealthTrendChart'

const MB_IN_BYTES = 1024 * 1024

export default function SystemHealthTab({
    healthData,
    loading,
    error,
    platformData,
    loadingPlatform,
    platformError,
    onRefresh,
    settings,
    onSaveQuotas,
    onNavigate
}) {
    const limits = parseSupabaseLimits(settings)
    const [showQuotaEditor, setShowQuotaEditor] = useState(false)
    const [dbLimitInput, setDbLimitInput] = useState(String(limits.dbLimitMb))
    const [storageLimitInput, setStorageLimitInput] = useState(String(limits.storageLimitMb))
    const [egressLimitInput, setEgressLimitInput] = useState(String(limits.egressLimitGb))
    const [funcLimitInput, setFuncLimitInput] = useState(String(limits.funcInvocationsLimit))
    const [mauLimitInput, setMauLimitInput] = useState(String(limits.mauLimit))
    const [savingQuotas, setSavingQuotas] = useState(false)
    const [trendMetric, setTrendMetric] = useState('db_size_bytes') // 'db_size_bytes' | 'storage_size_bytes' | 'submissions_count'

    useEffect(() => {
        setDbLimitInput(String(limits.dbLimitMb))
        setStorageLimitInput(String(limits.storageLimitMb))
        setEgressLimitInput(String(limits.egressLimitGb))
        setFuncLimitInput(String(limits.funcInvocationsLimit))
        setMauLimitInput(String(limits.mauLimit))
    }, [limits.dbLimitMb, limits.storageLimitMb, limits.egressLimitGb, limits.funcInvocationsLimit, limits.mauLimit])

    const handleSaveQuotaSubmit = async (e) => {
        e.preventDefault()
        setSavingQuotas(true)
        try {
            await onSaveQuotas({
                dbLimitMb: Math.max(10, Math.round(Number(dbLimitInput) || limits.dbLimitMb)),
                storageLimitMb: Math.max(10, Math.round(Number(storageLimitInput) || limits.storageLimitMb)),
                egressLimitGb: Math.max(1, Math.round(Number(egressLimitInput) || limits.egressLimitGb)),
                funcInvocationsLimit: Math.max(1000, Math.round(Number(funcLimitInput) || limits.funcInvocationsLimit)),
                mauLimit: Math.max(100, Math.round(Number(mauLimitInput) || limits.mauLimit))
            })
            setShowQuotaEditor(false)
        } finally {
            setSavingQuotas(false)
        }
    }

    const alerts = [
        ...evaluateSystemHealthAlerts(healthData, limits),
        ...evaluatePlatformUsageAlerts(platformData, limits)
    ]
    const criticalAlerts = alerts.filter(a => a.severity === 'critical')
    const recommendations = buildActionableRecommendations(healthData, limits)

    const dbBytes = Number(healthData?.database?.size_bytes || 0)
    const dbPct = calcUsagePercent(dbBytes, limits.dbLimitMb)
    const dbRemaining = calcRemainingBytes(dbBytes, limits.dbLimitMb)
    const dbLevel = getHealthLevel(dbPct)

    const storageAvailable = healthData?.storage?.available !== false
    const storageBytes = Number(healthData?.storage?.size_bytes || 0)
    const storageFiles = Number(healthData?.storage?.total_files || 0)
    const storagePct = calcUsagePercent(storageBytes, limits.storageLimitMb)
    const storageRemaining = calcRemainingBytes(storageBytes, limits.storageLimitMb)
    const storageLevel = getHealthLevel(storagePct)

    const totalConn = Number(healthData?.connections?.total || 0)
    const activeConn = Number(healthData?.connections?.active || 0)
    const idleConn = Number(healthData?.connections?.idle || 0)
    const maxConn = Number(healthData?.connections?.max || 0)
    const connPct = maxConn > 0 ? Math.round(((totalConn / maxConn) * 100) * 10) / 10 : 0
    const connLevel = getHealthLevel(connPct)

    const cacheRatio = Number(healthData?.cache?.hit_ratio ?? 100)
    const cacheLevel = getCacheHealthLevel(cacheRatio)

    const topTables = Array.isArray(healthData?.top_tables) ? healthData.top_tables : []
    const buckets = Array.isArray(healthData?.storage?.buckets) ? healthData.storage.buckets : []
    const snapshots = Array.isArray(healthData?.snapshots) ? healthData.snapshots : []
    const dailySubmissions = Array.isArray(healthData?.daily_submissions) ? healthData.daily_submissions : []
    const reclaimable = healthData?.reclaimable || null
    const reclaimableEst = estimateReclaimableDbBytes(reclaimable)
    const performance = healthData?.performance || null
    const seqScanTables = Array.isArray(performance?.seq_scan_heavy_tables) ? performance.seq_scan_heavy_tables : []
    const slowQueriesList = Array.isArray(performance?.slow_queries) ? performance.slow_queries : []

    const hasMigration279 = Boolean(healthData?.reclaimable || healthData?.snapshots || healthData?.daily_submissions)
    const isRpcMissing = Boolean(error && /superadmin_get_system_health|function.*does not exist|42883/i.test(error))

    // Growth forecast for the selected trend metric
    const activeForecast =
        trendMetric === 'db_size_bytes'
            ? calculateGrowthForecast(snapshots, 'db_size_bytes', limits.dbLimitMb)
            : trendMetric === 'storage_size_bytes'
                ? calculateGrowthForecast(snapshots, 'storage_size_bytes', limits.storageLimitMb)
                : calculateGrowthForecast(snapshots, 'submissions_count', 0)

    const total14dSubmissions = dailySubmissions.reduce((sum, d) => sum + Number(d.submission_count || 0), 0)
    const peak14dDay = dailySubmissions.reduce(
        (best, d) => (Number(d.submission_count || 0) > Number(best?.submission_count || 0) ? d : best),
        null
    )

    return (
        <div className="sa-section-stack sa-health-root">
            {/* Top Toolbar */}
            <div className="sa-health-topbar">
                <div className="sa-health-meta">
                    <span className="sa-health-updated">
                        อัปเดต{' '}
                        <strong>
                            {healthData?.checked_at
                                ? new Date(healthData.checked_at).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' })
                                : '-'}
                        </strong>
                    </span>
                    <span className="sa-health-quota-pill">
                        DB {formatBytes(limits.dbLimitMb * MB_IN_BYTES)} • Storage {formatBytes(limits.storageLimitMb * MB_IN_BYTES)}
                    </span>
                </div>

                <div className="sa-health-topbar-actions">
                    <button
                        type="button"
                        className={`btn btn-sm ${showQuotaEditor ? 'btn-primary' : 'btn-secondary'}`}
                        onClick={() => setShowQuotaEditor(prev => !prev)}
                    >
                        <FiSliders /> โควตา
                    </button>
                    <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={onRefresh}
                        disabled={loading || loadingPlatform}
                    >
                        <FiRefreshCw className={loading || loadingPlatform ? 'spin' : ''} /> {loading || loadingPlatform ? 'โหลด...' : 'รีเฟรช'}
                    </button>
                </div>
            </div>

            {/* Quota Editor Panel */}
            {showQuotaEditor && (
                <div className="card sa-quota-panel">
                    <div className="card-header">
                        <h3><FiSliders /> ตั้งค่าโควตาแพ็กเกจ Supabase</h3>
                    </div>
                    <div className="card-body">
                        <div className="sa-quota-presets">
                            {SUPABASE_TIER_PRESETS.map(preset => (
                                <button
                                    key={preset.id}
                                    type="button"
                                    className="btn btn-sm btn-secondary"
                                    onClick={() => {
                                        setDbLimitInput(String(preset.dbLimitMb))
                                        setStorageLimitInput(String(preset.storageLimitMb))
                                        setEgressLimitInput(String(preset.egressLimitGb))
                                        setFuncLimitInput(String(preset.funcInvocationsLimit))
                                        setMauLimitInput(String(preset.mauLimit))
                                    }}
                                >
                                    {preset.label}
                                </button>
                            ))}
                        </div>
                        <form className="sa-quota-form" onSubmit={handleSaveQuotaSubmit}>
                            <div className="sa-quota-field">
                                <label htmlFor="sa-db-limit">โควตา Database (MB)</label>
                                <input
                                    id="sa-db-limit"
                                    type="number"
                                    min="10"
                                    step="1"
                                    value={dbLimitInput}
                                    onChange={(e) => setDbLimitInput(e.target.value)}
                                />
                                <small className="text-muted">= {formatBytes((Number(dbLimitInput) || 0) * MB_IN_BYTES)}</small>
                            </div>
                            <div className="sa-quota-field">
                                <label htmlFor="sa-storage-limit">โควตา Storage (MB)</label>
                                <input
                                    id="sa-storage-limit"
                                    type="number"
                                    min="10"
                                    step="1"
                                    value={storageLimitInput}
                                    onChange={(e) => setStorageLimitInput(e.target.value)}
                                />
                                <small className="text-muted">= {formatBytes((Number(storageLimitInput) || 0) * MB_IN_BYTES)}</small>
                            </div>
                            <div className="sa-quota-field">
                                <label htmlFor="sa-egress-limit">โควตา Egress (GB/เดือน)</label>
                                <input
                                    id="sa-egress-limit"
                                    type="number"
                                    min="1"
                                    step="1"
                                    value={egressLimitInput}
                                    onChange={(e) => setEgressLimitInput(e.target.value)}
                                />
                                <small className="text-muted">Free: 5 GB • Pro: 250 GB</small>
                            </div>
                            <div className="sa-quota-field">
                                <label htmlFor="sa-func-limit">Edge Function (ครั้ง/เดือน)</label>
                                <input
                                    id="sa-func-limit"
                                    type="number"
                                    min="1000"
                                    step="1000"
                                    value={funcLimitInput}
                                    onChange={(e) => setFuncLimitInput(e.target.value)}
                                />
                                <small className="text-muted">Free: 500,000 • Pro: 2,000,000</small>
                            </div>
                            <div className="sa-quota-field">
                                <label htmlFor="sa-mau-limit">โควตา MAU (คน/เดือน)</label>
                                <input
                                    id="sa-mau-limit"
                                    type="number"
                                    min="100"
                                    step="100"
                                    value={mauLimitInput}
                                    onChange={(e) => setMauLimitInput(e.target.value)}
                                />
                                <small className="text-muted">Free: 50,000 • Pro: 100,000</small>
                            </div>
                            <div className="sa-quota-actions">
                                <button type="submit" className="btn btn-sm btn-primary" disabled={savingQuotas}>
                                    <FiSave /> {savingQuotas ? 'กำลังบันทึก...' : 'บันทึกโควตา'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Error / Missing Migration State */}
            {error && (
                <div className="card sa-health-error-card">
                    <div className="card-body">
                        <div className="sa-health-alert-item critical">
                            <FiAlertTriangle />
                            <div>
                                <strong>{isRpcMissing ? 'ยังไม่ได้รัน Migration 278/279 ในฐานข้อมูล' : 'ไม่สามารถดึงสถานะระบบได้'}</strong>
                                <p>
                                    {isRpcMissing
                                        ? 'กรุณานำไฟล์ supabase/migrations/279_system_health_trends_and_insights.sql ไปรันใน Supabase SQL Editor แล้วกด "ตรวจสอบใหม่"'
                                        : error}
                                </p>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Loading State (initial) */}
            {loading && !healthData && !error && (
                <div className="loading-state">
                    <div className="spinner"></div>
                    <p>กำลังตรวจสอบสถานะฐานข้อมูลและ Storage...</p>
                </div>
            )}

            {healthData && (
                <>
                    {/* Notice if DB still has Migration 278 (not yet upgraded to 279) */}
                    {!hasMigration279 && (
                        <div className="sa-health-phase2-note">
                            <FiInfo />
                            <span>
                                รันไฟล์ <strong>supabase/migrations/279_system_health_trends_and_insights.sql</strong> ใน Supabase SQL Editor เพื่อเปิดใช้งานกราฟแนวโน้ม, คาดการณ์วันเต็ม, พื้นที่เรียกคืนได้ และสถานะ Index/Query
                            </span>
                        </div>
                    )}

                    {/* Overall Health Banner */}
                    {alerts.length === 0 ? (
                        <div className="card">
                            <div className="card-body sa-all-clear">
                                <FiCheckCircle />
                                <span>สถานะระบบปกติ — ทรัพยากรฐานข้อมูลและ Storage อยู่ในเกณฑ์ปลอดภัย (ทุกค่า &lt; 70%)</span>
                            </div>
                        </div>
                    ) : (
                        <div className="card sa-health-alerts-card">
                            <div className="card-header">
                                <h3>
                                    <FiAlertTriangle /> แจ้งเตือนสถานะระบบ ({alerts.length} รายการ
                                    {criticalAlerts.length > 0 ? ` • วิกฤติ ${criticalAlerts.length}` : ''})
                                </h3>
                            </div>
                            <div className="card-body sa-health-alert-list">
                                {alerts.map(alert => (
                                    <div key={alert.id} className={`sa-health-alert-item ${alert.severity}`}>
                                        <FiAlertTriangle />
                                        <div>
                                            <strong>{alert.title}</strong>
                                            <p>{alert.detail}</p>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* 4 Primary Health Metric Cards */}
                    <div className="sa-health-grid">
                        <div className={`card sa-health-card level-${dbLevel}`}>
                            <div className="sa-health-card-head">
                                <span className="sa-health-card-title">
                                    <FiDatabase /> ขนาด Database
                                </span>
                                <span className={`sa-health-badge ${dbLevel}`}>{dbPct}%</span>
                            </div>
                            <div className="sa-health-card-value">{formatBytes(dbBytes)}</div>
                            <div className="sa-health-card-sub">
                                โควตา {formatBytes(limits.dbLimitMb * MB_IN_BYTES)} • เหลือ {formatBytes(dbRemaining)}
                            </div>
                            <div className="sa-health-bar" role="progressbar" aria-valuenow={Math.min(100, dbPct)} aria-valuemin={0} aria-valuemax={100}>
                                <div className={`sa-health-fill ${dbLevel}`} style={{ width: `${Math.min(100, dbPct)}%` }} />
                            </div>
                            <div className="sa-health-card-foot">
                                แถวข้อมูลรวม {(healthData.database?.total_live_rows || 0).toLocaleString('th-TH')} แถว
                            </div>
                        </div>

                        <div className={`card sa-health-card level-${storageAvailable ? storageLevel : 'ok'}`}>
                            <div className="sa-health-card-head">
                                <span className="sa-health-card-title">
                                    <FiHardDrive /> พื้นที่ Storage
                                </span>
                                <span className={`sa-health-badge ${storageAvailable ? storageLevel : 'ok'}`}>
                                    {storageAvailable ? `${storagePct}%` : 'N/A'}
                                </span>
                            </div>
                            <div className="sa-health-card-value">
                                {storageAvailable ? formatBytes(storageBytes) : 'ไม่สามารถอ่านได้'}
                            </div>
                            <div className="sa-health-card-sub">
                                {storageAvailable
                                    ? `โควตา ${formatBytes(limits.storageLimitMb * MB_IN_BYTES)} • เหลือ ${formatBytes(storageRemaining)}`
                                    : 'ไม่สามารถเข้าถึง storage.objects ได้'}
                            </div>
                            <div className="sa-health-bar" role="progressbar" aria-valuenow={Math.min(100, storagePct)} aria-valuemin={0} aria-valuemax={100}>
                                <div className={`sa-health-fill ${storageLevel}`} style={{ width: `${Math.min(100, storageAvailable ? storagePct : 0)}%` }} />
                            </div>
                            <div className="sa-health-card-foot">
                                ทั้งหมด {storageFiles.toLocaleString('th-TH')} ไฟล์ ({buckets.length} bucket)
                            </div>
                        </div>

                        <div className={`card sa-health-card level-${connLevel}`}>
                            <div className="sa-health-card-head">
                                <span className="sa-health-card-title">
                                    <FiActivity /> การเชื่อมต่อ DB
                                </span>
                                <span className={`sa-health-badge ${connLevel}`}>{connPct}%</span>
                            </div>
                            <div className="sa-health-card-value">
                                {totalConn} <small>/ {maxConn || '-'}</small>
                            </div>
                            <div className="sa-health-card-sub">
                                Active {activeConn} • Idle {idleConn}
                            </div>
                            <div className="sa-health-bar" role="progressbar" aria-valuenow={Math.min(100, connPct)} aria-valuemin={0} aria-valuemax={100}>
                                <div className={`sa-health-fill ${connLevel}`} style={{ width: `${Math.min(100, connPct)}%` }} />
                            </div>
                            <div className="sa-health-card-foot">
                                เหลือรองรับได้อีก {Math.max(0, maxConn - totalConn)} connections
                            </div>
                        </div>

                        <div className={`card sa-health-card level-${cacheLevel}`}>
                            <div className="sa-health-card-head">
                                <span className="sa-health-card-title">
                                    <FiZap /> Cache Hit Ratio
                                </span>
                                <span className={`sa-health-badge ${cacheLevel}`}>
                                    {cacheLevel === 'ok' ? 'ปกติ' : cacheLevel === 'warning' ? 'เฝ้าระวัง' : 'วิกฤติ'}
                                </span>
                            </div>
                            <div className="sa-health-card-value">{cacheRatio.toFixed(2)}%</div>
                            <div className="sa-health-card-sub">
                                ค่าแนะนำ ≥ 99% (วัดประสิทธิภาพ RAM)
                            </div>
                            <div className="sa-health-bar" role="progressbar" aria-valuenow={Math.min(100, cacheRatio)} aria-valuemin={0} aria-valuemax={100}>
                                <div className={`sa-health-fill ${cacheLevel}`} style={{ width: `${Math.min(100, cacheRatio)}%` }} />
                            </div>
                            <div className="sa-health-card-foot">
                                Dead rows รวม {(healthData.database?.total_dead_rows || 0).toLocaleString('th-TH')} แถว
                            </div>
                        </div>
                    </div>

                    {/* Charts Section: Growth Trend + Daily Submissions */}
                    {hasMigration279 && (
                        <div className="sa-health-charts-grid">
                            {/* Growth Trend & Forecast */}
                            <div className="card">
                                <div className="card-header sa-card-header-wrap">
                                    <h3><FiTrendingUp /> แนวโน้มการเติบโต & คาดการณ์วันเต็ม</h3>
                                    <div className="filter-buttons">
                                        {[
                                            { value: 'db_size_bytes', label: 'Database' },
                                            { value: 'storage_size_bytes', label: 'Storage' },
                                            { value: 'submissions_count', label: 'โพยสะสม' }
                                        ].map(opt => (
                                            <button
                                                key={opt.value}
                                                type="button"
                                                className={`filter-btn ${trendMetric === opt.value ? 'active' : ''}`}
                                                onClick={() => setTrendMetric(opt.value)}
                                            >
                                                {opt.label}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                                <div className="card-body">
                                    <GrowthLineChart
                                        snapshots={snapshots}
                                        metricKey={trendMetric}
                                        limitBytes={
                                            trendMetric === 'db_size_bytes'
                                                ? limits.dbLimitMb * MB_IN_BYTES
                                                : trendMetric === 'storage_size_bytes'
                                                    ? limits.storageLimitMb * MB_IN_BYTES
                                                    : null
                                        }
                                        isBytes={trendMetric !== 'submissions_count'}
                                        color={
                                            trendMetric === 'db_size_bytes'
                                                ? '#38ef7d'
                                                : trendMetric === 'storage_size_bytes'
                                                    ? '#60a5fa'
                                                    : '#f59e0b'
                                        }
                                    />

                                    <div className="sa-forecast-strip">
                                        {!activeForecast.hasEnoughData ? (
                                            <span className="text-muted">
                                                เริ่มเก็บ Snapshot วันแรกแล้ว ({snapshots.length} วัน) — ระบบจะคำนวณอัตราการโตและคาดการณ์วันเต็มอัตโนมัติเมื่อมีข้อมูลตั้งแต่ 2 วันขึ้นไป
                                            </span>
                                        ) : activeForecast.trend === 'growing' ? (
                                            <>
                                                <div className="sa-forecast-pill">
                                                    <span>อัตราการโตเฉลี่ย ({activeForecast.daysSpan} วัน):</span>
                                                    <strong>
                                                        +{trendMetric === 'submissions_count'
                                                            ? `${Math.round(activeForecast.dailyGrowthBytes).toLocaleString('th-TH')} โพย/วัน`
                                                            : `${formatBytes(activeForecast.dailyGrowthBytes)}/วัน`}
                                                    </strong>
                                                </div>
                                                {activeForecast.daysToCritical !== null && (
                                                    <div className={`sa-forecast-pill ${activeForecast.daysToCritical <= 30 ? 'warn' : ''}`}>
                                                        <span>คาดว่าจะแตะ 85%:</span>
                                                        <strong>
                                                            {activeForecast.daysToCritical === 0 ? 'เกิน 85% แล้ว' : `~${activeForecast.daysToCritical} วัน`}
                                                        </strong>
                                                    </div>
                                                )}
                                                {activeForecast.daysToFull !== null && (
                                                    <div className={`sa-forecast-pill ${activeForecast.daysToFull <= 30 ? 'crit' : ''}`}>
                                                        <span>คาดว่าจะเต็ม 100%:</span>
                                                        <strong>
                                                            {activeForecast.daysToFull === 0 ? 'เต็มโควตาแล้ว' : `~${activeForecast.daysToFull} วัน`}
                                                        </strong>
                                                    </div>
                                                )}
                                            </>
                                        ) : (
                                            <div className="sa-forecast-pill ok">
                                                <span>แนวโน้ม ({activeForecast.daysSpan} วัน):</span>
                                                <strong>{activeForecast.trend === 'shrinking' ? 'พื้นที่ลดลง (ดี)' : 'คงที่'}</strong>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>

                            {/* Daily Submissions Bar Chart (14 days) */}
                            <div className="card">
                                <div className="card-header sa-card-header-wrap">
                                    <h3><FiBarChart2 /> ปริมาณโพยรายวัน (14 วันล่าสุด)</h3>
                                    <span className="sa-health-quota-pill">
                                        รวม {total14dSubmissions.toLocaleString('th-TH')} โพย
                                        {peak14dDay && Number(peak14dDay.submission_count || 0) > 0
                                            ? ` • สูงสุด ${Number(peak14dDay.submission_count).toLocaleString('th-TH')}/วัน`
                                            : ''}
                                    </span>
                                </div>
                                <div className="card-body">
                                    <DailySubmissionsBarChart dailySubmissions={dailySubmissions} />
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Reclaimable Space & Actionable Recommendations */}
                    {reclaimable && (
                        <div className="card">
                            <div className="card-header sa-card-header-wrap">
                                <h3><FiTrash2 /> พื้นที่ที่เรียกคืนได้ & คำแนะนำการเตรียมความพร้อม</h3>
                                {onNavigate && (
                                    <button
                                        type="button"
                                        className="btn btn-sm btn-secondary"
                                        onClick={() => onNavigate('rounds')}
                                    >
                                        จัดการงวดหวย <FiArrowRight />
                                    </button>
                                )}
                            </div>
                            <div className="card-body sa-section-stack">
                                <div className="sa-reclaim-grid">
                                    <div className="sa-reclaim-box">
                                        <span className="sa-reclaim-label">งวดประกาศผลแล้วค้าง (&gt; 7 วัน)</span>
                                        <strong className="sa-reclaim-value">
                                            {Number(reclaimable.announced_rounds_old_7d || 0).toLocaleString('th-TH')} งวด
                                        </strong>
                                        <small className="text-muted">
                                            {Number(reclaimable.announced_old_submissions_7d || 0).toLocaleString('th-TH')} โพย
                                            {' • '}ประมาณ {formatBytes(reclaimableEst.announcedOld7dBytes)}
                                            {Number(reclaimable.announced_rounds_old_30d || 0) > 0
                                                ? ` (เกิน 30 วัน: ${reclaimable.announced_rounds_old_30d} งวด)`
                                                : ''}
                                        </small>
                                    </div>

                                    <div className="sa-reclaim-box">
                                        <span className="sa-reclaim-label">งวดที่เจ้ามือซ่อนไว้ (Soft Delete)</span>
                                        <strong className="sa-reclaim-value">
                                            {Number(reclaimable.soft_deleted_rounds || 0).toLocaleString('th-TH')} งวด
                                        </strong>
                                        <small className="text-muted">
                                            {Number(reclaimable.soft_deleted_submissions || 0).toLocaleString('th-TH')} โพย
                                            {' • '}ประมาณ {formatBytes(reclaimableEst.softDeletedBytes)}
                                        </small>
                                    </div>

                                    <div className="sa-reclaim-box">
                                        <span className="sa-reclaim-label">ไฟล์ Storage เก่า (&gt; 30 / &gt; 90 วัน)</span>
                                        <strong className="sa-reclaim-value">
                                            {formatBytes(reclaimable.old_storage_bytes_30d || 0)}
                                        </strong>
                                        <small className="text-muted">
                                            &gt; 30 วัน: {Number(reclaimable.old_storage_files_30d || 0).toLocaleString('th-TH')} ไฟล์
                                            {' • '}&gt; 90 วัน: {Number(reclaimable.old_storage_files_90d || 0).toLocaleString('th-TH')} ไฟล์ ({formatBytes(reclaimable.old_storage_bytes_90d || 0)})
                                        </small>
                                    </div>
                                </div>

                                {recommendations.length > 0 && (
                                    <div className="sa-health-alert-list">
                                        {recommendations.map(rec => (
                                            <div key={rec.id} className={`sa-health-alert-item ${rec.severity === 'critical' ? 'critical' : rec.severity === 'warning' ? 'warning' : 'info'}`}>
                                                <FiInfo />
                                                <div style={{ flex: 1 }}>
                                                    <strong>{rec.title}</strong>
                                                    <p>{rec.detail}</p>
                                                </div>
                                                {rec.targetTab && onNavigate && (
                                                    <button
                                                        type="button"
                                                        className="btn btn-sm btn-secondary"
                                                        onClick={() => onNavigate(rec.targetTab)}
                                                    >
                                                        {rec.actionLabel} <FiArrowRight />
                                                    </button>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Query & Index Performance Health */}
                    {performance && (
                        <div className="card">
                            <div className="card-header sa-card-header-wrap">
                                <h3><FiCpu /> สุขภาพประสิทธิภาพ Query & Index</h3>
                                <div className="sa-health-meta">
                                    <span className={`sa-health-badge ${Number(performance.slow_queries_count || 0) > 0 ? 'warning' : 'ok'}`}>
                                        Query ช้า (&gt;5 วิ): {Number(performance.slow_queries_count || 0)}
                                    </span>
                                    <span className={`sa-health-badge ${Number(performance.waiting_locks_count || 0) > 0 ? 'critical' : 'ok'}`}>
                                        รอ Lock: {Number(performance.waiting_locks_count || 0)}
                                    </span>
                                </div>
                            </div>
                            <div className="card-body" style={{ padding: seqScanTables.length > 0 || slowQueriesList.length > 0 ? 0 : undefined }}>
                                {slowQueriesList.length > 0 && (
                                    <div className="data-table-container sa-table-flat sa-table-region sa-table-scroll-mobile" tabIndex={0} role="region" aria-label="รายการ Query ที่ทำงานช้า">
                                        <table className="data-table sa-scroll-table">
                                            <thead>
                                                <tr>
                                                    <th>เวลา (วินาที)</th>
                                                    <th>Role / App</th>
                                                    <th>Wait Event</th>
                                                    <th>คำสั่ง (ย่อ)</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {slowQueriesList.map((q, idx) => (
                                                    <tr key={idx}>
                                                        <td style={{ color: 'var(--color-warning, #f59e0b)', whiteSpace: 'nowrap' }}>
                                                            <strong>{Number(q.duration_sec || 0).toFixed(1)} วิ</strong>
                                                        </td>
                                                        <td style={{ whiteSpace: 'nowrap' }}>
                                                            {q.usename} {q.application_name && q.application_name !== '-' ? `(${q.application_name})` : ''}
                                                        </td>
                                                        <td style={{ whiteSpace: 'nowrap' }}>{q.wait_event_type || '-'}</td>
                                                        <td><code style={{ fontSize: '0.78rem' }}>{q.query_snippet || '-'}</code></td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                )}

                                {seqScanTables.length === 0 && slowQueriesList.length === 0 ? (
                                    <div className="sa-all-clear">
                                        <FiCheckCircle />
                                        <span>ไม่พบ Query ช้าหรือตารางใหญ่ที่ถูก Full Table Scan ผิดปกติ — ระบบทำงานได้ดี</span>
                                    </div>
                                ) : seqScanTables.length > 0 ? (
                                    <div className="data-table-container sa-table-flat sa-table-region sa-table-scroll-mobile" tabIndex={0} role="region" aria-label="ตารางที่ถูก Full Table Scan บ่อย">
                                        <table className="data-table sa-scroll-table">
                                            <thead>
                                                <tr>
                                                    <th>ชื่อตาราง</th>
                                                    <th>จำนวนแถว</th>
                                                    <th>Seq Scan</th>
                                                    <th>Index Scan</th>
                                                    <th>สัดส่วน Seq Scan</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {seqScanTables.map(t => (
                                                    <tr key={t.table_name}>
                                                        <td><strong>{t.table_name}</strong></td>
                                                        <td>{Number(t.live_rows || 0).toLocaleString('th-TH')}</td>
                                                        <td style={{ color: 'var(--color-warning, #f59e0b)' }}>{Number(t.seq_scan || 0).toLocaleString('th-TH')}</td>
                                                        <td>{Number(t.idx_scan || 0).toLocaleString('th-TH')}</td>
                                                        <td><strong>{t.seq_pct}%</strong></td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                ) : null}
                            </div>
                        </div>
                    )}

                    {/* Top Tables by Size */}
                    <div className="card">
                        <div className="card-header">
                            <h3><FiDatabase /> ตารางที่ใช้พื้นที่มากที่สุด (Top {topTables.length})</h3>
                        </div>
                        <div className="card-body" style={{ padding: 0 }}>
                            <div className="sa-mobile-scroll-hint" style={{ padding: '0.5rem 0.75rem 0' }} aria-hidden="true">
                                ← เลื่อนซ้าย-ขวาเพื่อดูคอลัมน์ทั้งหมด →
                            </div>
                            <div className="data-table-container sa-table-flat sa-table-region sa-table-scroll-mobile" tabIndex={0} role="region" aria-label="ตารางที่ใช้พื้นที่มากที่สุด">
                                <table className="data-table sa-scroll-table">
                                    <thead>
                                        <tr>
                                            <th>ชื่อตาราง</th>
                                            <th>ขนาดรวม</th>
                                            <th>ข้อมูล / Index</th>
                                            <th>จำนวนแถว</th>
                                            <th>Dead Rows</th>
                                            <th>สัดส่วน DB</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {topTables.map(t => {
                                            const sharePct = dbBytes > 0 ? ((Number(t.total_bytes || 0) / dbBytes) * 100).toFixed(1) : '0.0'
                                            const highDead = Number(t.dead_rows || 0) >= 5000 && Number(t.dead_ratio_pct || 0) >= 20
                                            return (
                                                <tr key={t.table_name}>
                                                    <td><strong>{t.table_name}</strong></td>
                                                    <td><strong>{formatBytes(t.total_bytes)}</strong></td>
                                                    <td>
                                                        <small className="text-muted">
                                                            {formatBytes(t.table_bytes)} / {formatBytes(t.index_bytes)}
                                                        </small>
                                                    </td>
                                                    <td>{Number(t.live_rows || 0).toLocaleString('th-TH')}</td>
                                                    <td>
                                                        <span style={{ color: highDead ? 'var(--color-warning, #f59e0b)' : 'inherit' }}>
                                                            {Number(t.dead_rows || 0).toLocaleString('th-TH')}
                                                            {Number(t.dead_ratio_pct || 0) > 0 ? ` (${t.dead_ratio_pct}%)` : ''}
                                                        </span>
                                                    </td>
                                                    <td>{sharePct}%</td>
                                                </tr>
                                            )
                                        })}
                                    </tbody>
                                </table>
                                {topTables.length === 0 && (
                                    <div className="empty-state">ไม่พบข้อมูลตาราง</div>
                                )}
                            </div>
                        </div>
                    </div>

                    {/* Storage Buckets Breakdown */}
                    {storageAvailable && (
                        <div className="card">
                            <div className="card-header">
                                <h3><FiHardDrive /> การใช้พื้นที่ Storage แยกตาม Bucket ({buckets.length})</h3>
                            </div>
                            <div className="card-body" style={{ padding: 0 }}>
                                <div className="data-table-container sa-table-flat sa-table-region sa-table-scroll-mobile" tabIndex={0} role="region" aria-label="การใช้พื้นที่ Storage แยกตาม Bucket">
                                    <table className="data-table sa-scroll-table">
                                        <thead>
                                            <tr>
                                                <th>Bucket</th>
                                                <th>จำนวนไฟล์</th>
                                                <th>ขนาดรวม</th>
                                                <th>% ของโควตา Storage</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {buckets.map(b => (
                                                <tr key={b.bucket_id}>
                                                    <td><strong>{b.bucket_id}</strong></td>
                                                    <td>{Number(b.file_count || 0).toLocaleString('th-TH')} ไฟล์</td>
                                                    <td><strong>{formatBytes(b.size_bytes)}</strong></td>
                                                    <td>{calcUsagePercent(b.size_bytes, limits.storageLimitMb)}%</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                    {buckets.length === 0 && (
                                        <div className="empty-state">ยังไม่มีไฟล์ใน Storage</div>
                                    )}
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Phase 2: Supabase Platform & Management API Usage */}
                    <div className="card">
                        <div className="card-header sa-card-header-wrap">
                            <h3><FiCloud /> สถานะแพลตฟอร์ม & โควตา Supabase (เฟส 2)</h3>
                            {platformData?.dashboard_usage_url && (
                                <a
                                    href={platformData.dashboard_usage_url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="btn btn-sm btn-secondary"
                                >
                                    เปิดหน้า Billing จริง <FiExternalLink />
                                </a>
                            )}
                        </div>
                        <div className="card-body sa-section-stack">
                            {loadingPlatform && !platformData && (
                                <div className="text-muted" style={{ fontSize: '0.85rem' }}>
                                    กำลังดึงข้อมูลจาก Supabase Management API...
                                </div>
                            )}

                            {platformError && (
                                <div className="sa-health-alert-item info">
                                    <FiInfo />
                                    <div>
                                        <strong>ยังไม่ได้ Deploy Edge Function เฟส 2 (`superadmin-platform-usage`)</strong>
                                        <p>
                                            รัน <code>npm.cmd run deploy:platform-usage</code> และตั้ง Secret{' '}
                                            <code>npx.cmd supabase secrets set MGMT_API_TOKEN=sbp_...</code> ใน Terminal แล้วกดตรวจสอบใหม่
                                        </p>
                                    </div>
                                </div>
                            )}

                            {platformData && !platformData.configured && (
                                <div className="sa-health-alert-item warning">
                                    <FiAlertTriangle />
                                    <div>
                                        <strong>ยังไม่ได้ตั้งค่า MGMT_API_TOKEN</strong>
                                        <p>
                                            สร้าง Personal Access Token (<code>sbp_...</code>) จาก Supabase Account → Access Tokens แล้วรัน{' '}
                                            <code>npx.cmd supabase secrets set MGMT_API_TOKEN=sbp_...</code> เพื่อเปิดใช้งานข้อมูล API, Egress และสถานะ Service
                                        </p>
                                    </div>
                                </div>
                            )}

                            {platformData?.configured && platformData?.token_valid === false && (
                                <div className="sa-health-alert-item critical">
                                    <FiAlertTriangle />
                                    <div>
                                        <strong>MGMT_API_TOKEN ไม่ถูกต้องหรือหมดอายุ</strong>
                                        <p>กรุณาสร้าง Token ใหม่และอัปเดต Secret <code>MGMT_API_TOKEN</code> บน Supabase</p>
                                    </div>
                                </div>
                            )}

                            {/* Live Service Status Strip */}
                            {Array.isArray(platformData?.services) && platformData.services.length > 0 && (
                                <div className="sa-services-strip">
                                    {platformData.services.map(svc => (
                                        <span
                                            key={svc.name}
                                            className={`sa-service-pill ${svc.healthy ? 'ok' : 'critical'}`}
                                            title={svc.status}
                                        >
                                            <span className="sa-service-dot" />
                                            {svc.name.toUpperCase()}
                                        </span>
                                    ))}
                                    {platformData.project?.region && (
                                        <span className="sa-health-quota-pill">
                                            Region: {platformData.project.region}
                                        </span>
                                    )}
                                </div>
                            )}

                            {/* Platform Metric Cards */}
                            {platformData && (
                                <div className="sa-health-grid">
                                    {/* MAU */}
                                    {(() => {
                                        const mauVal = Number(platformData.billing?.mau_billing ?? platformData.mau?.mau_this_month ?? 0)
                                        const mauLim = Number(platformData.billing?.mau_limit || limits.mauLimit)
                                        const mauPct = mauLim > 0 ? Math.round((mauVal / mauLim) * 1000) / 10 : 0
                                        const mauLvl = getHealthLevel(mauPct)
                                        return (
                                            <div className={`card sa-health-card level-${mauLvl}`}>
                                                <div className="sa-health-card-head">
                                                    <span className="sa-health-card-title"><FiUsers /> MAU (เดือนนี้)</span>
                                                    <span className={`sa-health-badge ${mauLvl}`}>{mauPct}%</span>
                                                </div>
                                                <div className="sa-health-card-value">{mauVal.toLocaleString('th-TH')}</div>
                                                <div className="sa-health-card-sub">
                                                    โควตา {mauLim.toLocaleString('th-TH')} คน • ผู้ใช้ทั้งหมด {(platformData.mau?.total_users || 0).toLocaleString('th-TH')}
                                                </div>
                                                <div className="sa-health-bar">
                                                    <div className={`sa-health-fill ${mauLvl}`} style={{ width: `${Math.min(100, mauPct)}%` }} />
                                                </div>
                                                <div className="sa-health-card-foot">
                                                    Active 30 วันล่าสุด {(platformData.mau?.active_last_30d || 0).toLocaleString('th-TH')} คน
                                                </div>
                                            </div>
                                        )
                                    })()}

                                    {/* Egress */}
                                    {(() => {
                                        const egressVal = platformData.billing?.egress_gb
                                        const egressLim = Number(platformData.billing?.egress_limit_gb || limits.egressLimitGb)
                                        const hasEgress = egressVal !== undefined && egressVal !== null
                                        const egressPct = hasEgress && egressLim > 0 ? Math.round((Number(egressVal) / egressLim) * 1000) / 10 : 0
                                        const egressLvl = hasEgress ? getHealthLevel(egressPct) : 'ok'
                                        return (
                                            <div className={`card sa-health-card level-${egressLvl}`}>
                                                <div className="sa-health-card-head">
                                                    <span className="sa-health-card-title"><FiGlobe /> Egress</span>
                                                    <span className={`sa-health-badge ${egressLvl}`}>
                                                        {hasEgress ? `${egressPct}%` : 'Billing'}
                                                    </span>
                                                </div>
                                                <div className="sa-health-card-value">
                                                    {hasEgress ? `${Number(egressVal).toFixed(2)} GB` : '—'}
                                                </div>
                                                <div className="sa-health-card-sub">
                                                    {hasEgress
                                                        ? `โควตา ${egressLim} GB • เหลือ ${Math.max(0, egressLim - Number(egressVal)).toFixed(2)} GB`
                                                        : `โควตา ${egressLim} GB/เดือน`}
                                                </div>
                                                <div className="sa-health-bar">
                                                    <div className={`sa-health-fill ${egressLvl}`} style={{ width: `${Math.min(100, egressPct)}%` }} />
                                                </div>
                                                <div className="sa-health-card-foot">
                                                    {hasEgress
                                                        ? 'ข้อมูลจาก Billing API'
                                                        : 'เช็คยอดจริงที่ปุ่ม Billing'}
                                                </div>
                                            </div>
                                        )
                                    })()}

                                    {/* API Requests (7d) */}
                                    {platformData.api_counts_7d && (
                                        <div className="card sa-health-card level-ok">
                                            <div className="sa-health-card-head">
                                                <span className="sa-health-card-title"><FiServer /> API Requests (7 วัน)</span>
                                                <span className="sa-health-badge ok">
                                                    {platformData.api_counts_7d.available ? 'ออนไลน์' : 'N/A'}
                                                </span>
                                            </div>
                                            <div className="sa-health-card-value">
                                                {platformData.api_counts_7d.available
                                                    ? Number(platformData.api_counts_7d.total_requests || 0).toLocaleString('th-TH')
                                                    : '-'}
                                            </div>
                                            <div className="sa-health-card-sub">
                                                REST {Number(platformData.api_counts_7d.rest_requests || 0).toLocaleString('th-TH')}
                                                {' • '}Auth {Number(platformData.api_counts_7d.auth_requests || 0).toLocaleString('th-TH')}
                                            </div>
                                            <div className="sa-health-card-foot">
                                                Realtime {Number(platformData.api_counts_7d.realtime_requests || 0).toLocaleString('th-TH')}
                                                {' • '}Storage {Number(platformData.api_counts_7d.storage_requests || 0).toLocaleString('th-TH')}
                                            </div>
                                        </div>
                                    )}

                                    {/* Edge Functions */}
                                    {(() => {
                                        const fnList = Array.isArray(platformData.edge_functions) ? platformData.edge_functions : []
                                        const invVal = platformData.billing?.func_invocations
                                        const invLim = Number(platformData.billing?.func_invocations_limit || limits.funcInvocationsLimit)
                                        const hasInv = invVal !== undefined && invVal !== null
                                        const invPct = hasInv && invLim > 0 ? Math.round((Number(invVal) / invLim) * 1000) / 10 : 0
                                        const invLvl = hasInv ? getHealthLevel(invPct) : 'ok'
                                        return (
                                            <div className={`card sa-health-card level-${invLvl}`}>
                                                <div className="sa-health-card-head">
                                                    <span className="sa-health-card-title"><FiCpu /> Edge Functions</span>
                                                    <span className={`sa-health-badge ${invLvl}`}>
                                                        {hasInv ? `${invPct}%` : `${fnList.length} ฟังก์ชัน`}
                                                    </span>
                                                </div>
                                                <div className="sa-health-card-value">
                                                    {hasInv ? Number(invVal).toLocaleString('th-TH') : `${fnList.length} ตัว`}
                                                </div>
                                                <div className="sa-health-card-sub">
                                                    {hasInv
                                                        ? `โควตา ${invLim.toLocaleString('th-TH')} ครั้ง/เดือน`
                                                        : fnList.length > 0
                                                            ? `${fnList.filter(f => f.status === 'ACTIVE').length || fnList.length} พร้อมใช้งาน`
                                                            : 'ยังไม่มีข้อมูลฟังก์ชัน'}
                                                </div>
                                                {hasInv && (
                                                    <div className="sa-health-bar">
                                                        <div className={`sa-health-fill ${invLvl}`} style={{ width: `${Math.min(100, invPct)}%` }} />
                                                    </div>
                                                )}
                                                <div className="sa-health-card-foot sa-fn-chips">
                                                    {fnList.length > 0
                                                        ? fnList.map(f => (
                                                            <span key={f.slug} className="sa-fn-chip">
                                                                {f.slug} <em>v{f.version}</em>
                                                            </span>
                                                        ))
                                                        : 'ตั้ง MGMT_API_TOKEN เพื่อดูรายการ'}
                                                </div>
                                            </div>
                                        )
                                    })()}
                                </div>
                            )}
                        </div>
                    </div>
                </>
            )}
        </div>
    )
}
