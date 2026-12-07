-- ==============================================================================
-- Migration 283: Automation Monthly Range Picker & Multi-Slot (Multiple Rounds/Day)
-- ==============================================================================
-- 1. dealer_automation_jobs:
--    - close_day TEXT: explicit closing calendar day for Monthly Range Picker
--      (e.g. '16', '1', 'last'). Supports cross-month wrap (e.g. 'last' -> '1').
--    - round_slots JSONB: array of sequential time slots per day for multi-round
--      lotteries like stock lottery (e.g. 4 rounds/day).
--      Format: [{ "slot": 1, "name": "รอบเช้า", "open_time": "08:00", "close_time": "10:00" }, ...]
-- 2. lottery_rounds:
--    - session_number INTEGER: 1-based slot number when created by multi-slot job
--      (NULL for normal single-round lotteries).
-- 3. central_lottery_results & central_ai_search_jobs:
--    - session_number INTEGER NOT NULL DEFAULT 0 so multiple sessions on the
--      same (lottery_type, round_date) do not collide on UNIQUE constraints.
-- ==============================================================================

-- 1. dealer_automation_jobs columns
ALTER TABLE public.dealer_automation_jobs
    ADD COLUMN IF NOT EXISTS close_day TEXT DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS round_slots JSONB DEFAULT NULL;

COMMENT ON COLUMN public.dealer_automation_jobs.close_day IS
    'Explicit close calendar day for monthly range mode (1-31 or ''last''). NULL falls back to close_day_offset.';

COMMENT ON COLUMN public.dealer_automation_jobs.round_slots IS
    'Optional array of sequential same-day round slots: [{slot, name, open_time, close_time}]. NULL uses open_time/close_time as single round.';

-- 2. lottery_rounds session_number + index for fast per-slot dedup
ALTER TABLE public.lottery_rounds
    ADD COLUMN IF NOT EXISTS session_number INTEGER DEFAULT NULL;

COMMENT ON COLUMN public.lottery_rounds.session_number IS
    '1-based session/round number within the same day for multi-round lotteries (e.g. 1=morning, 2=noon, 3=afternoon, 4=evening). NULL for single-round lotteries.';

CREATE INDEX IF NOT EXISTS idx_lottery_rounds_job_date_session
    ON public.lottery_rounds (created_by_job_id, round_date, session_number)
    WHERE dealer_deleted_at IS NULL;

-- 3. central_lottery_results: add session_number and expand UNIQUE key
ALTER TABLE public.central_lottery_results
    ADD COLUMN IF NOT EXISTS session_number INTEGER NOT NULL DEFAULT 0;

ALTER TABLE public.central_lottery_results
    DROP CONSTRAINT IF EXISTS central_lottery_results_lottery_type_round_date_key;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'central_lottery_results_type_date_session_key'
          AND conrelid = 'public.central_lottery_results'::regclass
    ) THEN
        ALTER TABLE public.central_lottery_results
            ADD CONSTRAINT central_lottery_results_type_date_session_key
            UNIQUE (lottery_type, round_date, session_number);
    END IF;
END $$;

-- 4. central_ai_search_jobs: add session_number and expand UNIQUE key
ALTER TABLE public.central_ai_search_jobs
    ADD COLUMN IF NOT EXISTS session_number INTEGER NOT NULL DEFAULT 0;

ALTER TABLE public.central_ai_search_jobs
    DROP CONSTRAINT IF EXISTS central_ai_search_jobs_lottery_type_round_date_key;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'central_ai_search_jobs_type_date_session_key'
          AND conrelid = 'public.central_ai_search_jobs'::regclass
    ) THEN
        ALTER TABLE public.central_ai_search_jobs
            ADD CONSTRAINT central_ai_search_jobs_type_date_session_key
            UNIQUE (lottery_type, round_date, session_number);
    END IF;
END $$;

NOTIFY pgrst, 'reload schema';
