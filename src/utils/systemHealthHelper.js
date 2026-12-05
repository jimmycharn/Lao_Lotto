export const DEFAULT_SUPABASE_LIMITS = {
    dbLimitMb: 500,
    storageLimitMb: 1024,
    egressLimitGb: 5,
    funcInvocationsLimit: 500000,
    mauLimit: 50000
}

export const SUPABASE_TIER_PRESETS = [
    {
        id: 'free',
        label: 'Free (DB 500 MB / Storage 1 GB / Egress 5 GB)',
        dbLimitMb: 500,
        storageLimitMb: 1024,
        egressLimitGb: 5,
        funcInvocationsLimit: 500000,
        mauLimit: 50000
    },
    {
        id: 'pro',
        label: 'Pro (DB 8 GB / Storage 100 GB / Egress 250 GB)',
        dbLimitMb: 8192,
        storageLimitMb: 102400,
        egressLimitGb: 250,
        funcInvocationsLimit: 2000000,
        mauLimit: 100000
    }
]

const MB_IN_BYTES = 1024 * 1024

export function parseSupabaseLimits(settings = {}) {
    const dbRaw = Number(settings?.supabase_db_limit_mb)
    const storageRaw = Number(settings?.supabase_storage_limit_mb)
    const egressRaw = Number(settings?.supabase_egress_limit_gb)
    const funcRaw = Number(settings?.supabase_func_invocations_limit)
    const mauRaw = Number(settings?.supabase_mau_limit)
    return {
        dbLimitMb: Number.isFinite(dbRaw) && dbRaw > 0 ? dbRaw : DEFAULT_SUPABASE_LIMITS.dbLimitMb,
        storageLimitMb: Number.isFinite(storageRaw) && storageRaw > 0 ? storageRaw : DEFAULT_SUPABASE_LIMITS.storageLimitMb,
        egressLimitGb: Number.isFinite(egressRaw) && egressRaw > 0 ? egressRaw : DEFAULT_SUPABASE_LIMITS.egressLimitGb,
        funcInvocationsLimit: Number.isFinite(funcRaw) && funcRaw > 0 ? funcRaw : DEFAULT_SUPABASE_LIMITS.funcInvocationsLimit,
        mauLimit: Number.isFinite(mauRaw) && mauRaw > 0 ? mauRaw : DEFAULT_SUPABASE_LIMITS.mauLimit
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

    const slowQueries = Number(healthData.performance?.slow_queries_count || 0)
    const waitingLocks = Number(healthData.performance?.waiting_locks_count || 0)
    if (slowQueries > 0 || waitingLocks > 0) {
        alerts.push({
            id: 'slow_queries',
            severity: waitingLocks > 0 ? 'critical' : 'warning',
            title: waitingLocks > 0 ? 'พบ Query รอ Lock บนฐานข้อมูล' : 'พบ Query ทำงานนานเกิน 5 วินาที',
            detail: `Query ช้า ${slowQueries} รายการ • รอ Lock ${waitingLocks} รายการ`
        })
    }

    return alerts
}

/**
 * Compute linear daily growth rate & forecast days until 70% / 85% / 100% of quota
 * from chronological snapshots.
 */
export function calculateGrowthForecast(snapshots = [], metricKey = 'db_size_bytes', limitMb = 500) {
    if (!Array.isArray(snapshots) || snapshots.length < 2) {
        return {
            hasEnoughData: false,
            daysSpan: 0,
            dailyGrowthBytes: 0,
            trend: 'insufficient',
            daysToWarning: null,
            daysToCritical: null,
            daysToFull: null
        }
    }

    const sorted = [...snapshots].sort(
        (a, b) => new Date(a.snapshot_date).getTime() - new Date(b.snapshot_date).getTime()
    )
    const first = sorted[0]
    const last = sorted[sorted.length - 1]
    const msDiff = new Date(last.snapshot_date).getTime() - new Date(first.snapshot_date).getTime()
    const daysSpan = Math.max(1, Math.round(msDiff / (1000 * 60 * 60 * 24)))

    const firstVal = Number(first?.[metricKey] || 0)
    const lastVal = Number(last?.[metricKey] || 0)
    const dailyGrowthBytes = (lastVal - firstVal) / daysSpan

    if (dailyGrowthBytes <= 0) {
        return {
            hasEnoughData: true,
            daysSpan,
            dailyGrowthBytes,
            trend: dailyGrowthBytes < 0 ? 'shrinking' : 'stable',
            daysToWarning: null,
            daysToCritical: null,
            daysToFull: null
        }
    }

    const limitBytes = Number(limitMb || 0) * MB_IN_BYTES
    const calcDays = (targetBytes) => {
        if (limitBytes <= 0) return null
        if (lastVal >= targetBytes) return 0
        return Math.ceil((targetBytes - lastVal) / dailyGrowthBytes)
    }

    return {
        hasEnoughData: true,
        daysSpan,
        dailyGrowthBytes,
        trend: 'growing',
        daysToWarning: calcDays(limitBytes * 0.7),
        daysToCritical: calcDays(limitBytes * 0.85),
        daysToFull: calcDays(limitBytes)
    }
}

export function estimateReclaimableDbBytes(reclaimable = null) {
    if (!reclaimable) {
        return { announcedOld7dBytes: 0, announcedOld30dBytes: 0, softDeletedBytes: 0, totalReclaimableBytes: 0 }
    }
    const avgRow = Number(reclaimable.avg_submission_row_bytes || 0)
    const announcedOld7dBytes = Number(reclaimable.announced_old_submissions_7d || 0) * avgRow
    const announcedOld30dBytes = Number(reclaimable.announced_old_submissions_30d || 0) * avgRow
    const softDeletedBytes = Number(reclaimable.soft_deleted_submissions || 0) * avgRow
    return {
        announcedOld7dBytes,
        announcedOld30dBytes,
        softDeletedBytes,
        totalReclaimableBytes: announcedOld7dBytes + softDeletedBytes
    }
}

export function buildActionableRecommendations(healthData, limits = DEFAULT_SUPABASE_LIMITS) {
    if (!healthData) return []
    const recs = []
    const rec = healthData.reclaimable || {}
    const perf = healthData.performance || {}
    const est = estimateReclaimableDbBytes(rec)

    const softRounds = Number(rec.soft_deleted_rounds || 0)
    const softSubs = Number(rec.soft_deleted_submissions || 0)
    if (softRounds > 0) {
        recs.push({
            id: 'cleanup_soft_deleted',
            severity: softSubs >= 10000 ? 'warning' : 'info',
            title: `มีงวดที่เจ้ามือซ่อนไว้รอตรวจสอบ ${softRounds.toLocaleString('th-TH')} งวด`,
            detail: `ค้างโพยอยู่ ${softSubs.toLocaleString('th-TH')} รายการ (ประมาณ ${formatBytes(est.softDeletedBytes)}) — หากตรวจเรียบร้อยแล้วสามารถลบถาวรเพื่อคืนพื้นที่ DB`,
            actionLabel: 'ไปหน้าจัดการงวดหวย',
            targetTab: 'rounds'
        })
    }

    const old7dRounds = Number(rec.announced_rounds_old_7d || 0)
    const old7dSubs = Number(rec.announced_old_submissions_7d || 0)
    if (old7dRounds > 0) {
        recs.push({
            id: 'cleanup_old_announced',
            severity: old7dSubs >= 20000 ? 'warning' : 'info',
            title: `มีงวดประกาศผลแล้วเกิน 7 วันค้างอยู่ ${old7dRounds.toLocaleString('th-TH')} งวด`,
            detail: `มีโพยค้าง ${old7dSubs.toLocaleString('th-TH')} รายการ (ประมาณ ${formatBytes(est.announcedOld7dBytes)}) — สามารถกด "ลบงวด (สรุปบัญชี)" เพื่อเก็บประวัติและคืนพื้นที่`,
            actionLabel: 'ไปหน้าจัดการงวดหวย',
            targetTab: 'rounds'
        })
    }

    const oldStorage90dFiles = Number(rec.old_storage_files_90d || 0)
    const oldStorage90dBytes = Number(rec.old_storage_bytes_90d || 0)
    if (oldStorage90dFiles > 0 && oldStorage90dBytes >= 5 * MB_IN_BYTES) {
        recs.push({
            id: 'cleanup_old_storage',
            severity: oldStorage90dBytes >= 100 * MB_IN_BYTES ? 'warning' : 'info',
            title: `มีไฟล์ Storage อายุเกิน 90 วัน จำนวน ${oldStorage90dFiles.toLocaleString('th-TH')} ไฟล์`,
            detail: `ใช้พื้นที่อยู่ ${formatBytes(oldStorage90dBytes)} — หากตรวจสอบสลิปเก่าเรียบร้อยแล้วสามารถลบไฟล์เก่าเพื่อลดพื้นที่ Storage ได้`
        })
    }

    const dbForecast = calculateGrowthForecast(healthData.snapshots, 'db_size_bytes', limits.dbLimitMb)
    if (dbForecast.hasEnoughData && dbForecast.daysToCritical !== null && dbForecast.daysToCritical <= 30) {
        recs.push({
            id: 'db_forecast_upgrade',
            severity: dbForecast.daysToCritical <= 14 ? 'critical' : 'warning',
            title: `คาดว่า Database จะถึง 85% ภายใน ~${dbForecast.daysToCritical} วัน`,
            detail: `อัตราการโตเฉลี่ย +${formatBytes(dbForecast.dailyGrowthBytes)}/วัน — แนะนำล้างงวดเก่าที่ประกาศผลแล้วหรือวางแผนอัปเกรดเป็น Supabase Pro`
        })
    }

    const seqTables = Array.isArray(perf.seq_scan_heavy_tables) ? perf.seq_scan_heavy_tables : []
    if (seqTables.length > 0) {
        recs.push({
            id: 'seq_scan_index',
            severity: 'warning',
            title: `พบ ${seqTables.length} ตารางใหญ่ที่ถูก Full Table Scan บ่อย`,
            detail: `ตาราง: ${seqTables.map(t => t.table_name).join(', ')} — ควรพิจารณาเพิ่ม Index เพื่อลดภาระ CPU ช่วงคนแทงเยอะ`
        })
    }

    return recs
}

export function evaluatePlatformUsageAlerts(platformData, limits = DEFAULT_SUPABASE_LIMITS) {
    if (!platformData) return []
    const alerts = []

    const unhealthyServices = Array.isArray(platformData.services)
        ? platformData.services.filter(s => s && s.healthy === false)
        : []
    if (unhealthyServices.length > 0) {
        alerts.push({
            id: 'platform_services',
            severity: 'critical',
            title: `บริการ Supabase ผิดปกติ (${unhealthyServices.length} รายการ)`,
            detail: `Service ที่ไม่ปกติ: ${unhealthyServices.map(s => `${s.name} (${s.status})`).join(', ')}`
        })
    }

    const mauCount = Number(platformData.billing?.mau_billing ?? platformData.mau?.mau_this_month ?? 0)
    const mauLimit = Number(platformData.billing?.mau_limit || limits.mauLimit || DEFAULT_SUPABASE_LIMITS.mauLimit)
    if (mauLimit > 0 && mauCount > 0) {
        const mauPct = Math.round((mauCount / mauLimit) * 1000) / 10
        const mauLevel = getHealthLevel(mauPct)
        if (mauLevel !== 'ok') {
            alerts.push({
                id: 'platform_mau',
                severity: mauLevel,
                title: mauLevel === 'critical' ? 'MAU ใกล้เต็มโควตาวิกฤติ' : 'MAU สูงกว่า 70%',
                detail: `ผู้ใช้งานรายเดือน ${mauCount.toLocaleString('th-TH')} / ${mauLimit.toLocaleString('th-TH')} (${mauPct}%)`
            })
        }
    }

    const egressGb = platformData.billing?.egress_gb
    const egressLimitGb = Number(platformData.billing?.egress_limit_gb || limits.egressLimitGb || DEFAULT_SUPABASE_LIMITS.egressLimitGb)
    if (egressGb !== undefined && egressGb !== null && egressLimitGb > 0) {
        const egressPct = Math.round((Number(egressGb) / egressLimitGb) * 1000) / 10
        const egressLevel = getHealthLevel(egressPct)
        if (egressLevel !== 'ok') {
            alerts.push({
                id: 'platform_egress',
                severity: egressLevel,
                title: egressLevel === 'critical' ? 'Egress ใกล้เต็มโควตาวิกฤติ' : 'Egress สูงกว่า 70%',
                detail: `ส่งข้อมูลออก ${Number(egressGb).toFixed(2)} GB / ${egressLimitGb} GB (${egressPct}%)`
            })
        }
    }

    const funcInv = platformData.billing?.func_invocations
    const funcLimit = Number(platformData.billing?.func_invocations_limit || limits.funcInvocationsLimit || DEFAULT_SUPABASE_LIMITS.funcInvocationsLimit)
    if (funcInv !== undefined && funcInv !== null && funcLimit > 0) {
        const funcPct = Math.round((Number(funcInv) / funcLimit) * 1000) / 10
        const funcLevel = getHealthLevel(funcPct)
        if (funcLevel !== 'ok') {
            alerts.push({
                id: 'platform_func_invocations',
                severity: funcLevel,
                title: funcLevel === 'critical' ? 'Edge Function Invocations ใกล้เต็มวิกฤติ' : 'Edge Function Invocations สูงกว่า 70%',
                detail: `เรียกใช้งานแล้ว ${Number(funcInv).toLocaleString('th-TH')} / ${funcLimit.toLocaleString('th-TH')} ครั้ง (${funcPct}%)`
            })
        }
    }

    return alerts
}

