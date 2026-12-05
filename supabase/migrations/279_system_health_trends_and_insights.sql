-- =============================================
-- Migration 279: System Health Trends, Reclaimable Space & Performance Insights
-- =============================================
-- Adds:
--   1. public.system_health_snapshots (daily snapshot history up to 90 days)
--   2. public.record_system_health_snapshot() helper + optional daily pg_cron job
--   3. Upgrades public.superadmin_get_system_health() to also return:
--      - snapshots (last 60 days for trend chart & days-until-full forecast)
--      - daily_submissions (last 14 days volume bar chart, works on Day 1)
--      - reclaimable (old announced rounds, soft-deleted rounds, old storage files)
--      - performance (slow queries, locks, seq-scan heavy tables)
-- =============================================

-- 1. Daily snapshot table (kept tiny: 1 row per day, pruned > 90 days)
CREATE TABLE IF NOT EXISTS public.system_health_snapshots (
    snapshot_date DATE PRIMARY KEY,
    db_size_bytes BIGINT NOT NULL DEFAULT 0,
    storage_size_bytes BIGINT NOT NULL DEFAULT 0,
    storage_files BIGINT NOT NULL DEFAULT 0,
    total_live_rows BIGINT NOT NULL DEFAULT 0,
    submissions_count BIGINT NOT NULL DEFAULT 0,
    active_connections INT NOT NULL DEFAULT 0,
    cache_hit_ratio NUMERIC(5,2) NOT NULL DEFAULT 100,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.system_health_snapshots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Superadmins can view system health snapshots" ON public.system_health_snapshots;
CREATE POLICY "Superadmins can view system health snapshots"
    ON public.system_health_snapshots FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM public.profiles
            WHERE profiles.id = auth.uid()
              AND profiles.role IN ('superadmin', 'admin')
        )
    );

-- 2. Internal helper to record today's snapshot (callable from RPC or pg_cron)
CREATE OR REPLACE FUNCTION public.record_system_health_snapshot()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_today DATE := (NOW() AT TIME ZONE 'Asia/Bangkok')::DATE;
    v_db_size_bytes BIGINT := 0;
    v_storage_bytes BIGINT := 0;
    v_storage_files BIGINT := 0;
    v_total_live_rows BIGINT := 0;
    v_submissions_count BIGINT := 0;
    v_active_conn INT := 0;
    v_blks_hit BIGINT := 0;
    v_blks_read BIGINT := 0;
    v_cache_ratio NUMERIC(5,2) := 100;
BEGIN
    SELECT pg_database_size(current_database()) INTO v_db_size_bytes;

    SELECT COALESCE(SUM(n_live_tup), 0)
    INTO v_total_live_rows
    FROM pg_stat_user_tables
    WHERE schemaname = 'public';

    SELECT COALESCE(n_live_tup, 0)
    INTO v_submissions_count
    FROM pg_stat_user_tables
    WHERE schemaname = 'public' AND relname = 'submissions'
    LIMIT 1;

    SELECT COUNT(*) FILTER (WHERE state = 'active')::INT
    INTO v_active_conn
    FROM pg_stat_activity
    WHERE datname = current_database();

    SELECT COALESCE(blks_hit, 0), COALESCE(blks_read, 0)
    INTO v_blks_hit, v_blks_read
    FROM pg_stat_database
    WHERE datname = current_database();

    IF (v_blks_hit + v_blks_read) > 0 THEN
        v_cache_ratio := ROUND((v_blks_hit::NUMERIC / (v_blks_hit + v_blks_read)) * 100, 2);
    END IF;

    BEGIN
        SELECT
            COALESCE(SUM(
                CASE
                    WHEN (metadata->>'size') ~ '^[0-9]+$' THEN (metadata->>'size')::BIGINT
                    ELSE 0
                END
            ), 0),
            COUNT(*)::BIGINT
        INTO v_storage_bytes, v_storage_files
        FROM storage.objects;
    EXCEPTION WHEN OTHERS THEN
        v_storage_bytes := 0;
        v_storage_files := 0;
    END;

    INSERT INTO public.system_health_snapshots (
        snapshot_date,
        db_size_bytes,
        storage_size_bytes,
        storage_files,
        total_live_rows,
        submissions_count,
        active_connections,
        cache_hit_ratio,
        updated_at
    ) VALUES (
        v_today,
        v_db_size_bytes,
        v_storage_bytes,
        v_storage_files,
        v_total_live_rows,
        COALESCE(v_submissions_count, 0),
        COALESCE(v_active_conn, 0),
        v_cache_ratio,
        NOW()
    )
    ON CONFLICT (snapshot_date) DO UPDATE SET
        db_size_bytes = EXCLUDED.db_size_bytes,
        storage_size_bytes = EXCLUDED.storage_size_bytes,
        storage_files = EXCLUDED.storage_files,
        total_live_rows = EXCLUDED.total_live_rows,
        submissions_count = EXCLUDED.submissions_count,
        active_connections = EXCLUDED.active_connections,
        cache_hit_ratio = EXCLUDED.cache_hit_ratio,
        updated_at = NOW();

    -- Keep snapshots bounded to last 90 days
    DELETE FROM public.system_health_snapshots
    WHERE snapshot_date < v_today - INTERVAL '90 days';
END;
$$;

-- Optionally schedule daily snapshot at 00:05 Bangkok time (17:05 UTC) if pg_cron is installed
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        PERFORM cron.unschedule('daily-system-health-snapshot');
    END IF;
EXCEPTION WHEN OTHERS THEN
    NULL;
END $$;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        PERFORM cron.schedule(
            'daily-system-health-snapshot',
            '5 17 * * *',
            'SELECT public.record_system_health_snapshot();'
        );
    END IF;
EXCEPTION WHEN OTHERS THEN
    NULL;
END $$;

-- 3. Upgraded SuperAdmin system health RPC
CREATE OR REPLACE FUNCTION public.superadmin_get_system_health()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_db_size_bytes BIGINT := 0;
    v_max_connections INT := 0;
    v_total_connections INT := 0;
    v_active_connections INT := 0;
    v_idle_connections INT := 0;
    v_blks_hit BIGINT := 0;
    v_blks_read BIGINT := 0;
    v_cache_hit_ratio NUMERIC := 100;
    v_total_live_rows BIGINT := 0;
    v_total_dead_rows BIGINT := 0;
    v_tables_needing_vacuum INT := 0;
    v_top_tables JSONB := '[]'::jsonb;
    v_storage_available BOOLEAN := TRUE;
    v_storage_total_bytes BIGINT := 0;
    v_storage_total_files BIGINT := 0;
    v_storage_buckets JSONB := '[]'::jsonb;
    v_old_storage_files_30d BIGINT := 0;
    v_old_storage_bytes_30d BIGINT := 0;
    v_old_storage_files_90d BIGINT := 0;
    v_old_storage_bytes_90d BIGINT := 0;
    v_snapshots JSONB := '[]'::jsonb;
    v_daily_submissions JSONB := '[]'::jsonb;
    v_announced_rounds_old_7d INT := 0;
    v_announced_rounds_old_30d INT := 0;
    v_announced_old_subs_7d BIGINT := 0;
    v_announced_old_subs_30d BIGINT := 0;
    v_soft_deleted_rounds INT := 0;
    v_soft_deleted_subs BIGINT := 0;
    v_avg_sub_row_bytes BIGINT := 0;
    v_slow_queries_count INT := 0;
    v_waiting_locks_count INT := 0;
    v_slow_queries JSONB := '[]'::jsonb;
    v_seq_scan_tables JSONB := '[]'::jsonb;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE profiles.id = auth.uid()
          AND profiles.role IN ('superadmin', 'admin')
    ) THEN
        RAISE EXCEPTION 'Unauthorized: Only superadmins can view system health metrics';
    END IF;

    -- Record/refresh today's snapshot automatically when SuperAdmin views health
    BEGIN
        PERFORM public.record_system_health_snapshot();
    EXCEPTION WHEN OTHERS THEN
        NULL;
    END;

    -- 1. Database size
    SELECT pg_database_size(current_database()) INTO v_db_size_bytes;

    -- 2. Connections & slow queries / locks
    SELECT COALESCE(current_setting('max_connections')::INT, 0) INTO v_max_connections;

    SELECT
        COUNT(*)::INT,
        COUNT(*) FILTER (WHERE state = 'active')::INT,
        COUNT(*) FILTER (WHERE state = 'idle')::INT,
        COUNT(*) FILTER (
            WHERE state = 'active'
              AND backend_type = 'client backend'
              AND pid <> pg_backend_pid()
              AND query_start IS NOT NULL
              AND (NOW() - query_start) > INTERVAL '5 seconds'
              AND COALESCE(usename, '') NOT IN (
                  'supabase_admin',
                  'supabase_realtime_admin',
                  'supabase_replication_admin',
                  'supabase_auth_admin',
                  'supabase_storage_admin',
                  'supabase_read_only_user'
              )
              AND COALESCE(application_name, '') NOT ILIKE 'realtime%'
              AND COALESCE(query, '') NOT ILIKE '%realtime.list_changes%'
              AND COALESCE(query, '') NOT ILIKE 'LISTEN %'
        )::INT,
        COUNT(*) FILTER (
            WHERE state = 'active'
              AND backend_type = 'client backend'
              AND pid <> pg_backend_pid()
              AND wait_event_type = 'Lock'
              AND COALESCE(usename, '') NOT IN (
                  'supabase_admin',
                  'supabase_realtime_admin',
                  'supabase_replication_admin'
              )
        )::INT
    INTO
        v_total_connections,
        v_active_connections,
        v_idle_connections,
        v_slow_queries_count,
        v_waiting_locks_count
    FROM pg_stat_activity
    WHERE datname = current_database();

    -- Capture details of genuine slow app queries (> 5s) excluding Supabase internal workers
    SELECT COALESCE(jsonb_agg(q_data), '[]'::jsonb)
    INTO v_slow_queries
    FROM (
        SELECT jsonb_build_object(
            'duration_sec', ROUND(EXTRACT(EPOCH FROM (NOW() - query_start))::NUMERIC, 1),
            'usename', COALESCE(usename, '-'),
            'application_name', COALESCE(NULLIF(application_name, ''), '-'),
            'wait_event_type', COALESCE(wait_event_type, '-'),
            'query_snippet', LEFT(REGEXP_REPLACE(COALESCE(query, ''), '\s+', ' ', 'g'), 140)
        ) AS q_data
        FROM pg_stat_activity
        WHERE datname = current_database()
          AND state = 'active'
          AND backend_type = 'client backend'
          AND pid <> pg_backend_pid()
          AND query_start IS NOT NULL
          AND (NOW() - query_start) > INTERVAL '5 seconds'
          AND COALESCE(usename, '') NOT IN (
              'supabase_admin',
              'supabase_realtime_admin',
              'supabase_replication_admin',
              'supabase_auth_admin',
              'supabase_storage_admin',
              'supabase_read_only_user'
          )
          AND COALESCE(application_name, '') NOT ILIKE 'realtime%'
          AND COALESCE(query, '') NOT ILIKE '%realtime.list_changes%'
          AND COALESCE(query, '') NOT ILIKE 'LISTEN %'
        ORDER BY (NOW() - query_start) DESC
        LIMIT 5
    ) q;

    -- 3. Cache hit ratio
    SELECT COALESCE(blks_hit, 0), COALESCE(blks_read, 0)
    INTO v_blks_hit, v_blks_read
    FROM pg_stat_database
    WHERE datname = current_database();

    IF (v_blks_hit + v_blks_read) > 0 THEN
        v_cache_hit_ratio := ROUND((v_blks_hit::NUMERIC / (v_blks_hit + v_blks_read)) * 100, 2);
    ELSE
        v_cache_hit_ratio := 100;
    END IF;

    -- 4. Table stats & vacuum indicators
    SELECT
        COALESCE(SUM(n_live_tup), 0),
        COALESCE(SUM(n_dead_tup), 0),
        COUNT(*) FILTER (
            WHERE n_dead_tup >= 5000
              AND (n_live_tup + n_dead_tup) > 0
              AND (n_dead_tup::NUMERIC / (n_live_tup + n_dead_tup)) >= 0.20
        )::INT
    INTO v_total_live_rows, v_total_dead_rows, v_tables_needing_vacuum
    FROM pg_stat_user_tables
    WHERE schemaname = 'public';

    -- Average bytes per submission row (for reclaimable DB size estimation)
    SELECT
        CASE
            WHEN COALESCE(n_live_tup, 0) > 0 THEN (pg_total_relation_size(relid) / n_live_tup)::BIGINT
            ELSE 0
        END
    INTO v_avg_sub_row_bytes
    FROM pg_stat_user_tables
    WHERE schemaname = 'public' AND relname = 'submissions'
    LIMIT 1;

    -- 5. Top 12 tables by size
    SELECT COALESCE(jsonb_agg(row_data), '[]'::jsonb)
    INTO v_top_tables
    FROM (
        SELECT jsonb_build_object(
            'table_name', relname,
            'total_bytes', pg_total_relation_size(relid),
            'table_bytes', pg_relation_size(relid),
            'index_bytes', pg_indexes_size(relid),
            'live_rows', COALESCE(n_live_tup, 0),
            'dead_rows', COALESCE(n_dead_tup, 0),
            'dead_ratio_pct', CASE
                WHEN (COALESCE(n_live_tup, 0) + COALESCE(n_dead_tup, 0)) > 0
                THEN ROUND((COALESCE(n_dead_tup, 0)::NUMERIC / (COALESCE(n_live_tup, 0) + COALESCE(n_dead_tup, 0))) * 100, 1)
                ELSE 0
            END,
            'last_autovacuum', last_autovacuum
        ) AS row_data
        FROM pg_stat_user_tables
        WHERE schemaname = 'public'
        ORDER BY pg_total_relation_size(relid) DESC
        LIMIT 12
    ) t;

    -- 6. Seq-scan heavy tables (potential missing index)
    SELECT COALESCE(jsonb_agg(s_data), '[]'::jsonb)
    INTO v_seq_scan_tables
    FROM (
        SELECT jsonb_build_object(
            'table_name', relname,
            'live_rows', COALESCE(n_live_tup, 0),
            'seq_scan', COALESCE(seq_scan, 0),
            'idx_scan', COALESCE(idx_scan, 0),
            'seq_pct', CASE
                WHEN (COALESCE(seq_scan, 0) + COALESCE(idx_scan, 0)) > 0
                THEN ROUND((COALESCE(seq_scan, 0)::NUMERIC / (COALESCE(seq_scan, 0) + COALESCE(idx_scan, 0))) * 100, 1)
                ELSE 0
            END
        ) AS s_data
        FROM pg_stat_user_tables
        WHERE schemaname = 'public'
          AND COALESCE(n_live_tup, 0) >= 1000
          AND COALESCE(seq_scan, 0) >= 50
          AND COALESCE(seq_scan, 0) > COALESCE(idx_scan, 0) * 2
        ORDER BY COALESCE(seq_scan, 0) * COALESCE(n_live_tup, 0) DESC
        LIMIT 5
    ) s;

    -- 7. Storage usage + old files age breakdown
    BEGIN
        SELECT
            COALESCE(SUM(CASE WHEN (metadata->>'size') ~ '^[0-9]+$' THEN (metadata->>'size')::BIGINT ELSE 0 END), 0),
            COUNT(*)::BIGINT,
            COUNT(*) FILTER (WHERE created_at < NOW() - INTERVAL '30 days')::BIGINT,
            COALESCE(SUM(CASE WHEN created_at < NOW() - INTERVAL '30 days' AND (metadata->>'size') ~ '^[0-9]+$' THEN (metadata->>'size')::BIGINT ELSE 0 END), 0),
            COUNT(*) FILTER (WHERE created_at < NOW() - INTERVAL '90 days')::BIGINT,
            COALESCE(SUM(CASE WHEN created_at < NOW() - INTERVAL '90 days' AND (metadata->>'size') ~ '^[0-9]+$' THEN (metadata->>'size')::BIGINT ELSE 0 END), 0)
        INTO
            v_storage_total_bytes,
            v_storage_total_files,
            v_old_storage_files_30d,
            v_old_storage_bytes_30d,
            v_old_storage_files_90d,
            v_old_storage_bytes_90d
        FROM storage.objects;

        SELECT COALESCE(jsonb_agg(b_data), '[]'::jsonb)
        INTO v_storage_buckets
        FROM (
            SELECT jsonb_build_object(
                'bucket_id', COALESCE(bucket_id, 'unknown'),
                'file_count', COUNT(*)::BIGINT,
                'size_bytes', COALESCE(SUM(
                    CASE
                        WHEN (metadata->>'size') ~ '^[0-9]+$' THEN (metadata->>'size')::BIGINT
                        ELSE 0
                    END
                ), 0)
            ) AS b_data
            FROM storage.objects
            GROUP BY bucket_id
            ORDER BY COALESCE(SUM(
                CASE
                    WHEN (metadata->>'size') ~ '^[0-9]+$' THEN (metadata->>'size')::BIGINT
                    ELSE 0
                END
            ), 0) DESC
        ) b;
    EXCEPTION WHEN OTHERS THEN
        v_storage_available := FALSE;
        v_storage_total_bytes := 0;
        v_storage_total_files := 0;
        v_storage_buckets := '[]'::jsonb;
    END;

    -- 8. Reclaimable space from old announced & soft-deleted rounds
    SELECT
        COUNT(*) FILTER (
            WHERE (status = 'announced' OR is_result_announced = TRUE)
              AND dealer_deleted_at IS NULL
              AND COALESCE(close_time, created_at) < NOW() - INTERVAL '7 days'
        )::INT,
        COUNT(*) FILTER (
            WHERE (status = 'announced' OR is_result_announced = TRUE)
              AND dealer_deleted_at IS NULL
              AND COALESCE(close_time, created_at) < NOW() - INTERVAL '30 days'
        )::INT,
        COUNT(*) FILTER (WHERE dealer_deleted_at IS NOT NULL)::INT
    INTO v_announced_rounds_old_7d, v_announced_rounds_old_30d, v_soft_deleted_rounds
    FROM public.lottery_rounds;

    SELECT
        COUNT(*) FILTER (
            WHERE (lr.status = 'announced' OR lr.is_result_announced = TRUE)
              AND lr.dealer_deleted_at IS NULL
              AND COALESCE(lr.close_time, lr.created_at) < NOW() - INTERVAL '7 days'
        )::BIGINT,
        COUNT(*) FILTER (
            WHERE (lr.status = 'announced' OR lr.is_result_announced = TRUE)
              AND lr.dealer_deleted_at IS NULL
              AND COALESCE(lr.close_time, lr.created_at) < NOW() - INTERVAL '30 days'
        )::BIGINT,
        COUNT(*) FILTER (WHERE lr.dealer_deleted_at IS NOT NULL)::BIGINT
    INTO v_announced_old_subs_7d, v_announced_old_subs_30d, v_soft_deleted_subs
    FROM public.submissions s
    JOIN public.lottery_rounds lr ON lr.id = s.round_id;

    -- 9. Last 60 days snapshots for trend & forecast
    SELECT COALESCE(jsonb_agg(snap_data), '[]'::jsonb)
    INTO v_snapshots
    FROM (
        SELECT jsonb_build_object(
            'snapshot_date', snapshot_date,
            'db_size_bytes', db_size_bytes,
            'storage_size_bytes', storage_size_bytes,
            'storage_files', storage_files,
            'total_live_rows', total_live_rows,
            'submissions_count', submissions_count,
            'active_connections', active_connections,
            'cache_hit_ratio', cache_hit_ratio
        ) AS snap_data
        FROM public.system_health_snapshots
        WHERE snapshot_date >= ((NOW() AT TIME ZONE 'Asia/Bangkok')::DATE - INTERVAL '60 days')
        ORDER BY snapshot_date ASC
    ) sn;

    -- 10. Last 14 days daily submission volume (immediate trend chart on Day 1)
    SELECT COALESCE(jsonb_agg(day_data), '[]'::jsonb)
    INTO v_daily_submissions
    FROM (
        WITH days AS (
            SELECT generate_series(
                ((NOW() AT TIME ZONE 'Asia/Bangkok')::DATE - INTERVAL '13 days')::DATE,
                (NOW() AT TIME ZONE 'Asia/Bangkok')::DATE,
                INTERVAL '1 day'
            )::DATE AS day
        ),
        agg AS (
            SELECT
                (created_at AT TIME ZONE 'Asia/Bangkok')::DATE AS day,
                COUNT(*)::BIGINT AS submission_count,
                COALESCE(SUM(CASE WHEN COALESCE(is_deleted, FALSE) = FALSE THEN amount ELSE 0 END), 0) AS total_amount
            FROM public.submissions
            WHERE created_at >= (((NOW() AT TIME ZONE 'Asia/Bangkok')::DATE - INTERVAL '13 days')::TIMESTAMP AT TIME ZONE 'Asia/Bangkok')
            GROUP BY 1
        )
        SELECT jsonb_build_object(
            'day', d.day,
            'submission_count', COALESCE(a.submission_count, 0),
            'total_amount', COALESCE(a.total_amount, 0)
        ) AS day_data
        FROM days d
        LEFT JOIN agg a ON a.day = d.day
        ORDER BY d.day ASC
    ) ds;

    RETURN jsonb_build_object(
        'checked_at', NOW(),
        'database', jsonb_build_object(
            'size_bytes', v_db_size_bytes,
            'total_live_rows', v_total_live_rows,
            'total_dead_rows', v_total_dead_rows,
            'tables_needing_vacuum', v_tables_needing_vacuum
        ),
        'storage', jsonb_build_object(
            'available', v_storage_available,
            'size_bytes', v_storage_total_bytes,
            'total_files', v_storage_total_files,
            'buckets', v_storage_buckets
        ),
        'connections', jsonb_build_object(
            'total', v_total_connections,
            'active', v_active_connections,
            'idle', v_idle_connections,
            'max', v_max_connections
        ),
        'cache', jsonb_build_object(
            'hit_ratio', v_cache_hit_ratio,
            'blks_hit', v_blks_hit,
            'blks_read', v_blks_read
        ),
        'top_tables', v_top_tables,
        'snapshots', v_snapshots,
        'daily_submissions', v_daily_submissions,
        'reclaimable', jsonb_build_object(
            'announced_rounds_old_7d', v_announced_rounds_old_7d,
            'announced_rounds_old_30d', v_announced_rounds_old_30d,
            'announced_old_submissions_7d', v_announced_old_subs_7d,
            'announced_old_submissions_30d', v_announced_old_subs_30d,
            'soft_deleted_rounds', v_soft_deleted_rounds,
            'soft_deleted_submissions', v_soft_deleted_subs,
            'avg_submission_row_bytes', COALESCE(v_avg_sub_row_bytes, 0),
            'old_storage_files_30d', v_old_storage_files_30d,
            'old_storage_bytes_30d', v_old_storage_bytes_30d,
            'old_storage_files_90d', v_old_storage_files_90d,
            'old_storage_bytes_90d', v_old_storage_bytes_90d
        ),
        'performance', jsonb_build_object(
            'slow_queries_count', v_slow_queries_count,
            'waiting_locks_count', v_waiting_locks_count,
            'slow_queries', v_slow_queries,
            'seq_scan_heavy_tables', v_seq_scan_tables
        )
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.superadmin_get_system_health() TO authenticated;
