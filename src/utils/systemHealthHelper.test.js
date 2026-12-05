import { describe, it, expect } from 'vitest'
import {
    formatBytes,
    calcUsagePercent,
    calcRemainingBytes,
    getHealthLevel,
    getCacheHealthLevel,
    parseSupabaseLimits,
    evaluateSystemHealthAlerts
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
        expect(parseSupabaseLimits({})).toEqual({ dbLimitMb: 500, storageLimitMb: 1024 })
        expect(parseSupabaseLimits({ supabase_db_limit_mb: '8192', supabase_storage_limit_mb: '102400' })).toEqual({
            dbLimitMb: 8192,
            storageLimitMb: 102400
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
})
