-- Migration: 289_add_bet_transfers_indexes.sql
-- Description:
-- Add missing indexes on public.bet_transfers to reduce full table scans
-- flagged by superadmin_get_system_health (seq_scan_heavy_tables):
-- 1. target_submission_id (used when returning/canceling linked transfers)
-- 2. (target_round_id, bet_type, numbers) WHERE status = 'active' (fallback lookup on return)
-- 3. (round_id, created_at DESC) (covers ordered round transfer fetches)

CREATE INDEX IF NOT EXISTS idx_bet_transfers_target_submission
    ON public.bet_transfers (target_submission_id)
    WHERE target_submission_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_bet_transfers_target_round_lookup
    ON public.bet_transfers (target_round_id, bet_type, numbers)
    WHERE status = 'active' AND target_round_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_bet_transfers_round_created
    ON public.bet_transfers (round_id, created_at DESC);
