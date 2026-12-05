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
    FiInfo
} from 'react-icons/fi'
import {
    SUPABASE_TIER_PRESETS,
    parseSupabaseLimits,
    formatBytes,
    calcUsagePercent,
    calcRemainingBytes,
    getHealthLevel,
    getCacheHealthLevel,
    evaluateSystemHealthAlerts
} from '../../utils/systemHealthHelper'

const MB_IN_BYTES = 1024 * 1024

export default function SystemHealthTab({
    healthData,
    loading,
    error,
    onRefresh,
    settings,
    onSaveQuotas
}) {
    const limits = parseSupabaseLimits(settings)
    const [showQuotaEditor, setShowQuotaEditor] = useState(false)
    const [dbLimitInput, setDbLimitInput] = useState(String(limits.dbLimitMb))
    const [storageLimitInput, setStorageLimitInput] = useState(String(limits.storageLimitMb))
    const [savingQuotas, setSavingQuotas] = useState(false)

    useEffect(() => {
        setDbLimitInput(String(limits.dbLimitMb))
        setStorageLimitInput(String(limits.storageLimitMb))
    }, [limits.dbLimitMb, limits.storageLimitMb])

    const handleSaveQuotaSubmit = async (e) => {
        e.preventDefault()
        const nextDb = Math.max(10, Math.round(Number(dbLimitInput) || limits.dbLimitMb))
        const nextStorage = Math.max(10, Math.round(Number(storageLimitInput) || limits.storageLimitMb))
        setSavingQuotas(true)
        try {
            await onSaveQuotas(nextDb, nextStorage)
            setShowQuotaEditor(false)
        } finally {
            setSavingQuotas(false)
        }
    }

    const alerts = evaluateSystemHealthAlerts(healthData, limits)
    const criticalAlerts = alerts.filter(a => a.severity === 'critical')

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
    const isRpcMissing = Boolean(error && /superadmin_get_system_health|function.*does not exist|42883/i.test(error))

    return (
        <div className="sa-section-stack">
            {/* Top Toolbar */}
            <div className="sa-toolbar-wrap">
                <div className="sa-health-meta">
                    <span>
                        อัปเดตล่าสุด:{' '}
                        <strong>
                            {healthData?.checked_at
                                ? new Date(healthData.checked_at).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'medium' })
                                : '-'}
                        </strong>
                    </span>
                    <span className="sa-health-quota-pill">
                        โควตาปัจจุบัน: DB {formatBytes(limits.dbLimitMb * MB_IN_BYTES)} • Storage {formatBytes(limits.storageLimitMb * MB_IN_BYTES)}
                    </span>
                </div>

                <div className="sa-toolbar-right">
                    <button
                        type="button"
                        className={`btn btn-sm ${showQuotaEditor ? 'btn-primary' : 'btn-secondary'}`}
                        onClick={() => setShowQuotaEditor(prev => !prev)}
                    >
                        <FiSliders /> ตั้งค่าโควตา
                    </button>
                    <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={onRefresh}
                        disabled={loading}
                    >
                        <FiRefreshCw className={loading ? 'spin' : ''} /> {loading ? 'กำลังโหลด...' : 'ตรวจสอบใหม่'}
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
                                <strong>{isRpcMissing ? 'ยังไม่ได้รัน Migration 278 ในฐานข้อมูล' : 'ไม่สามารถดึงสถานะระบบได้'}</strong>
                                <p>
                                    {isRpcMissing
                                        ? 'กรุณานำไฟล์ supabase/migrations/278_superadmin_system_health_metrics.sql ไปรันใน Supabase SQL Editor แล้วกด "ตรวจสอบใหม่"'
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
                        {/* Database Size */}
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

                        {/* Storage Size */}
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

                        {/* Connections */}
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

                        {/* Cache Hit Ratio */}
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

                    {/* Phase 2 Note */}
                    <div className="sa-health-phase2-note">
                        <FiInfo />
                        <span>
                            เฟส 1 แสดงข้อมูลจากฐานข้อมูล Postgres และ Storage โดยตรง — ค่า Egress, MAU และจำนวนเรียก Edge Function จะรองรับในเฟส 2 (ผ่าน Supabase Management API)
                        </span>
                    </div>
                </>
            )}
        </div>
    )
}
