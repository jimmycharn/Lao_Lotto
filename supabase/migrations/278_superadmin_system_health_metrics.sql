-- =============================================
-- Migration 278: SuperAdmin System Health Metrics RPC (Phase 1 - Direct DB)
-- =============================================
-- Read-only SECURITY DEFINER RPC that returns:
--   - Database size (pg_database_size)
--   - Top tables by total size, live rows, dead rows, last autovacuum
--   - Storage usage aggregated from storage.objects by bucket
--   - Active/idle/total connections vs max_connections
--   - Postgres buffer cache hit ratio
-- Authorized strictly for superadmin / admin profiles.
-- =============================================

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
BEGIN
    -- Verify superadmin / admin role
    IF NOT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE profiles.id = auth.uid()
          AND profiles.role IN ('superadmin', 'admin')
    ) THEN
        RAISE EXCEPTION 'Unauthorized: Only superadmins can view system health metrics';
    END IF;

    -- 1. Total database size
    SELECT pg_database_size(current_database()) INTO v_db_size_bytes;

    -- 2. Connections vs max_connections
    SELECT COALESCE(current_setting('max_connections')::INT, 0) INTO v_max_connections;

    SELECT
        COUNT(*)::INT,
        COUNT(*) FILTER (WHERE state = 'active')::INT,
        COUNT(*) FILTER (WHERE state = 'idle')::INT
    INTO v_total_connections, v_active_connections, v_idle_connections
    FROM pg_stat_activity
    WHERE datname = current_database();

    -- 3. Cache hit ratio
    SELECT
        COALESCE(blks_hit, 0),
        COALESCE(blks_read, 0)
    INTO v_blks_hit, v_blks_read
    FROM pg_stat_database
    WHERE datname = current_database();

    IF (v_blks_hit + v_blks_read) > 0 THEN
        v_cache_hit_ratio := ROUND((v_blks_hit::NUMERIC / (v_blks_hit + v_blks_read)) * 100, 2);
    ELSE
        v_cache_hit_ratio := 100;
    END IF;

    -- 4. Table row totals & vacuum indicators (public schema)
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

    -- 5. Top 12 tables in public schema by total size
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

    -- 6. Storage usage (safe fallback if storage schema is unavailable)
    BEGIN
        SELECT
            COALESCE(SUM(
                CASE
                    WHEN (metadata->>'size') ~ '^[0-9]+$' THEN (metadata->>'size')::BIGINT
                    ELSE 0
                END
            ), 0),
            COUNT(*)::BIGINT
        INTO v_storage_total_bytes, v_storage_total_files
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
        'top_tables', v_top_tables
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.superadmin_get_system_health() TO authenticated;
