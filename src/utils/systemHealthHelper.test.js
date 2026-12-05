import { describe, it, expect } from 'vitest'
import {
    formatBytes,
    calcUsagePercent,
    calcRemainingBytes,
    getHealthLevel,
    getCacheHealthLevel,
    parseSupabaseLimits,
    evaluateSystemHealthAlerts,
    calculateGrowthForecast,
    estimateReclaimableDbBytes,
    buildActionableRecommendations,
    evaluatePlatformUsageAlerts
} from './systemHealthHelper'

describe('systemHealthHelper', () => {
    it('formats byte values cleanly across B, KB, MB, GB', () => {
        expect(formatBytes(0)).toBe('0 B')
        expect(formatBytes(512)).toBe('512 B')
        expect(formatBytes(2048)).toBe('2.0 KB')
        expect(formatBytes(50 * 1024 * 1024)).toBe('50.00 MB')
        expect(formatBytes(1.5 * 1024 * 1024 * 1024)).toBe('1.50 GB')
    })

    it('computes usage percent, remaining bytes, and threshold levels accurately', () => {
        expect(calcUsagePercent(250 * 1024 * 1024, 500)).toBe(50)
        expect(calcRemainingBytes(400 * 1024 * 1024, 500)).toBe(100 * 1024 * 1024)
        expect(calcRemainingBytes(600 * 1024 * 1024, 500)).toBe(0)

        expect(getHealthLevel(69.9)).toBe('ok')
        expect(getHealthLevel(70)).toBe('warning')
        expect(getHealthLevel(84.9)).toBe('warning')
        expect(getHealthLevel(85)).toBe('critical')

        expect(getCacheHealthLevel(99.5)).toBe('ok')
        expect(getCacheHealthLevel(97)).toBe('warning')
        expect(getCacheHealthLevel(92)).toBe('critical')
    })

    it('falls back to default Free tier limits when settings are invalid or empty', () => {
        expect(parseSupabaseLimits({})).toEqual({
            dbLimitMb: 500,
            storageLimitMb: 1024,
            egressLimitGb: 5,
            funcInvocationsLimit: 500000,
            mauLimit: 50000
        })
        expect(parseSupabaseLimits({
            supabase_db_limit_mb: '8192',
            supabase_storage_limit_mb: '102400',
            supabase_egress_limit_gb: '250',
            supabase_func_invocations_limit: '2000000',
            supabase_mau_limit: '100000'
        })).toEqual({
            dbLimitMb: 8192,
            storageLimitMb: 102400,
            egressLimitGb: 250,
            funcInvocationsLimit: 2000000,
            mauLimit: 100000
        })
    })

    it('generates critical and warning alerts when thresholds are exceeded', () => {
        const health = {
            database: {
                size_bytes: 450 * 1024 * 1024, // 90% of 500MB -> critical
                tables_needing_vacuum: 1
            },
            storage: {
                available: true,
                size_bytes: 768 * 1024 * 1024 // 75% of 1024MB -> warning
            },
            connections: {
                total: 52,
                max: 60 // 86.7% -> critical
            },
            cache: {
                hit_ratio: 94.2 // < 95% -> critical
            }
        }

        const alerts = evaluateSystemHealthAlerts(health, { dbLimitMb: 500, storageLimitMb: 1024 })
        expect(alerts.map(a => `${a.id}:${a.severity}`)).toEqual([
            'db_size:critical',
            'storage_size:warning',
            'connections:critical',
            'cache_hit:critical',
            'vacuum:warning'
        ])
    })

    it('returns no alerts when all metrics are healthy', () => {
        const health = {
            database: { size_bytes: 100 * 1024 * 1024, tables_needing_vacuum: 0 },
            storage: { available: true, size_bytes: 50 * 1024 * 1024 },
            connections: { total: 8, max: 60 },
            cache: { hit_ratio: 99.8 }
        }
        expect(evaluateSystemHealthAlerts(health, { dbLimitMb: 500, storageLimitMb: 1024 })).toEqual([])
    })

    it('calculates growth forecast and days until warning/critical/full', () => {
        const MB = 1024 * 1024
        const snapshots = [
            { snapshot_date: '2026-11-25', db_size_bytes: 200 * MB },
            { snapshot_date: '2026-12-05', db_size_bytes: 300 * MB } // +10 MB/day over 10 days
        ]
        const forecast = calculateGrowthForecast(snapshots, 'db_size_bytes', 500)
        expect(forecast.hasEnoughData).toBe(true)
        expect(forecast.daysSpan).toBe(10)
        expect(forecast.dailyGrowthBytes).toBe(10 * MB)
        expect(forecast.trend).toBe('growing')
        // 70% = 350MB -> 5 days; 85% = 425MB -> 13 days; 100% = 500MB -> 20 days
        expect(forecast.daysToWarning).toBe(5)
        expect(forecast.daysToCritical).toBe(13)
        expect(forecast.daysToFull).toBe(20)
    })

    it('handles insufficient snapshots or flat/shrinking trend gracefully', () => {
        expect(calculateGrowthForecast([{ snapshot_date: '2026-12-05', db_size_bytes: 100 }]).hasEnoughData).toBe(false)
        const shrinking = calculateGrowthForecast(
            [
                { snapshot_date: '2026-12-01', db_size_bytes: 200 },
                { snapshot_date: '2026-12-05', db_size_bytes: 150 }
            ],
            'db_size_bytes',
            500
        )
        expect(shrinking.trend).toBe('shrinking')
        expect(shrinking.daysToFull).toBeNull()
    })

    it('estimates reclaimable DB space and builds actionable recommendations', () => {
        const MB = 1024 * 1024
        const health = {
            snapshots: [
                { snapshot_date: '2026-11-25', db_size_bytes: 250 * MB },
                { snapshot_date: '2026-12-05', db_size_bytes: 350 * MB }
            ],
            reclaimable: {
                announced_rounds_old_7d: 5,
                announced_old_submissions_7d: 25000,
                soft_deleted_rounds: 2,
                soft_deleted_submissions: 12000,
                avg_submission_row_bytes: 1024,
                old_storage_files_90d: 40,
                old_storage_bytes_90d: 25 * MB
            },
            performance: {
                slow_queries_count: 0,
                waiting_locks_count: 0,
                seq_scan_heavy_tables: [{ table_name: 'submissions', live_rows: 50000, seq_scan: 200, idx_scan: 10, seq_pct: 95.2 }]
            }
        }
        const est = estimateReclaimableDbBytes(health.reclaimable)
        expect(est.totalReclaimableBytes).toBe(37000 * 1024)

        const recs = buildActionableRecommendations(health, { dbLimitMb: 500, storageLimitMb: 1024 })
        expect(recs.map(r => r.id)).toEqual([
            'cleanup_soft_deleted',
            'cleanup_old_announced',
            'cleanup_old_storage',
            'db_forecast_upgrade',
            'seq_scan_index'
        ])
    })

    it('evaluates Phase 2 platform alerts for unhealthy services, egress, invocations, and MAU', () => {
        const platform = {
            services: [
                { name: 'db', status: 'ACTIVE_HEALTHY', healthy: true },
                { name: 'realtime', status: 'UNHEALTHY', healthy: false }
            ],
            mau: { mau_this_month: 38000 },
            billing: {
                egress_gb: 4.5,
                func_invocations: 440000
            }
        }
        const alerts = evaluatePlatformUsageAlerts(platform, {
            egressLimitGb: 5,
            funcInvocationsLimit: 500000,
            mauLimit: 50000
        })
        expect(alerts.map(a => `${a.id}:${a.severity}`)).toEqual([
            'platform_services:critical',
            'platform_mau:warning',
            'platform_egress:critical',
            'platform_func_invocations:critical'
        ])
    })
})
