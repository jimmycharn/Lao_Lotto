export const DEFAULT_SUPABASE_LIMITS = {
    dbLimitMb: 500,
    storageLimitMb: 1024
}

export const SUPABASE_TIER_PRESETS = [
    { id: 'free', label: 'Free (DB 500 MB / Storage 1 GB)', dbLimitMb: 500, storageLimitMb: 1024 },
    { id: 'pro', label: 'Pro (DB 8 GB / Storage 100 GB)', dbLimitMb: 8192, storageLimitMb: 102400 }
]

const MB_IN_BYTES = 1024 * 1024

export function parseSupabaseLimits(settings = {}) {
    const dbRaw = Number(settings?.supabase_db_limit_mb)
    const storageRaw = Number(settings?.supabase_storage_limit_mb)
    return {
        dbLimitMb: Number.isFinite(dbRaw) && dbRaw > 0 ? dbRaw : DEFAULT_SUPABASE_LIMITS.dbLimitMb,
        storageLimitMb: Number.isFinite(storageRaw) && storageRaw > 0 ? storageRaw : DEFAULT_SUPABASE_LIMITS.storageLimitMb
    }
}

export function formatBytes(bytes) {
    const val = Number(bytes || 0)
    if (!Number.isFinite(val) || val <= 0) return '0 B'
    if (val < 1024) return `${Math.round(val)} B`
    if (val < 1024 * 1024) return `${(val / 1024).toFixed(1)} KB`
    if (val < 1024 * 1024 * 1024) return `${(val / (1024 * 1024)).toFixed(2)} MB`
    return `${(val / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export function calcUsagePercent(usedBytes, limitMb) {
    const limitBytes = Number(limitMb || 0) * MB_IN_BYTES
    if (!Number.isFinite(limitBytes) || limitBytes <= 0) return 0
    return Math.round(((Number(usedBytes || 0) / limitBytes) * 100) * 10) / 10
}

export function calcRemainingBytes(usedBytes, limitMb) {
    const limitBytes = Number(limitMb || 0) * MB_IN_BYTES
    if (!Number.isFinite(limitBytes) || limitBytes <= 0) return 0
    return Math.max(0, limitBytes - Number(usedBytes || 0))
}

export function getHealthLevel(percent) {
    const val = Number(percent || 0)
    if (val >= 85) return 'critical'
    if (val >= 70) return 'warning'
    return 'ok'
}

export function getCacheHealthLevel(hitRatio) {
    const val = Number(hitRatio ?? 100)
    if (val < 95) return 'critical'
    if (val < 99) return 'warning'
    return 'ok'
}

export function evaluateSystemHealthAlerts(healthData, limits = DEFAULT_SUPABASE_LIMITS) {
    if (!healthData) return []
    const alerts = []

    const dbBytes = Number(healthData.database?.size_bytes || 0)
    const dbPct = calcUsagePercent(dbBytes, limits.dbLimitMb)
    const dbLevel = getHealthLevel(dbPct)
    if (dbLevel !== 'ok') {
        alerts.push({
            id: 'db_size',
            severity: dbLevel,
            title: dbLevel === 'critical' ? 'ขนาด Database ใกล้เต็มวิกฤติ' : 'ขนาด Database สูงกว่า 70%',
            detail: `ใช้ไปแล้ว ${formatBytes(dbBytes)} จาก ${formatBytes(limits.dbLimitMb * MB_IN_BYTES)} (${dbPct}%) — ควรลบงวดเก่าที่ประกาศผลแล้วหรืออัปเกรดแพ็กเกจ`
        })
    }

    if (healthData.storage?.available !== false) {
        const storageBytes = Number(healthData.storage?.size_bytes || 0)
        const storagePct = calcUsagePercent(storageBytes, limits.storageLimitMb)
        const storageLevel = getHealthLevel(storagePct)
        if (storageLevel !== 'ok') {
            alerts.push({
                id: 'storage_size',
                severity: storageLevel,
                title: storageLevel === 'critical' ? 'พื้นที่ Storage ใกล้เต็มวิกฤติ' : 'พื้นที่ Storage สูงกว่า 70%',
                detail: `ใช้ไปแล้ว ${formatBytes(storageBytes)} จาก ${formatBytes(limits.storageLimitMb * MB_IN_BYTES)} (${storagePct}%)`
            })
        }
    }

    const totalConn = Number(healthData.connections?.total || 0)
    const maxConn = Number(healthData.connections?.max || 0)
    if (maxConn > 0) {
        const connPct = Math.round(((totalConn / maxConn) * 100) * 10) / 10
        const connLevel = getHealthLevel(connPct)
        if (connLevel !== 'ok') {
            alerts.push({
                id: 'connections',
                severity: connLevel,
                title: connLevel === 'critical' ? 'การเชื่อมต่อ DB ใกล้เต็ม' : 'การเชื่อมต่อ DB สูงกว่า 70%',
                detail: `กำลังเชื่อมต่อ ${totalConn} / ${maxConn} (${connPct}%)`
            })
        }
    }

    const cacheRatio = Number(healthData.cache?.hit_ratio ?? 100)
    const cacheLevel = getCacheHealthLevel(cacheRatio)
    if (cacheLevel !== 'ok') {
        alerts.push({
            id: 'cache_hit',
            severity: cacheLevel,
            title: cacheLevel === 'critical' ? 'Cache Hit Ratio ต่ำมาก' : 'Cache Hit Ratio ต่ำกว่าเกณฑ์แนะนำ',
            detail: `อยู่ที่ ${cacheRatio}% (ควร ≥ 99%) — RAM อาจเริ่มไม่พอสำหรับขนาดข้อมูลปัจจุบัน`
        })
    }

    const vacuumTables = Number(healthData.database?.tables_needing_vacuum || 0)
    if (vacuumTables > 0) {
        alerts.push({
            id: 'vacuum',
            severity: 'warning',
            title: `มี ${vacuumTables} ตารางที่มี Dead Rows สูง`,
            detail: 'ควรตรวจสอบ Autovacuum หรือรัน VACUUM เพื่อลดขนาดตารางที่บวม'
        })
    }

    return alerts
}
