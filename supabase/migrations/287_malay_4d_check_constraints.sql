-- ==============================================================================
-- Migration 287: Update CHECK constraints for Malaysia 4D lottery_types & bet_types
-- ==============================================================================
-- Adds:
--   - lottery_type: 'malay_magnum', 'malay_toto', 'malay_damacai', 'malay'
--   - bet_type: '4_a1', '4_b1', '4_c1', '4_small', '4_big'
-- across lottery_rounds, submissions, type_limits, number_limits, bet_transfers.
-- ==============================================================================

-- 1. lottery_rounds.lottery_type
ALTER TABLE public.lottery_rounds DROP CONSTRAINT IF EXISTS lottery_rounds_lottery_type_check;
ALTER TABLE public.lottery_rounds ADD CONSTRAINT lottery_rounds_lottery_type_check
CHECK (lottery_type IN (
    'thai', 'lao', 'hanoi', 'yeekee', 'stock',
    'malay_magnum', 'malay_toto', 'malay_damacai', 'malay',
    'other'
));

-- 2. submissions.bet_type
ALTER TABLE public.submissions DROP CONSTRAINT IF EXISTS submissions_bet_type_check;
ALTER TABLE public.submissions ADD CONSTRAINT submissions_bet_type_check CHECK (bet_type IN (
    -- 1 Digit
    'run_top', 'run_bottom',
    'front_top_1', 'middle_top_1', 'back_top_1',
    'front_bottom_1', 'back_bottom_1',
    'pak_top', 'pak_bottom',
    -- 2 Digits
    '2_top', '2_bottom', '2_front', '2_back', '2_spread', '2_have', '2_run', '2_center', '2_front_single',
    '2_tang', '2_teng',
    -- 2 Digits Reversed
    '2_top_rev', '2_front_rev', '2_spread_rev', '2_bottom_rev', '2_tang_rev', '2_teng_rev',
    -- 3 Digits
    '3_top', '3_tod', '3_front', '3_back', '3_bottom', '3_straight', '3_tod_single',
    '3_set', '3_straight_set', '3_tod_set',
    -- 4 Digits (including Malaysia 4D)
    '4_top', '4_tod', '4_set', '4_float', '4_run',
    '4_a1', '4_b1', '4_c1', '4_small', '4_big',
    -- 5 Digits
    '5_float', '5_run',
    -- 6 Digits
    '6_top'
));

-- 3. type_limits.bet_type
ALTER TABLE public.type_limits DROP CONSTRAINT IF EXISTS type_limits_bet_type_check;
ALTER TABLE public.type_limits ADD CONSTRAINT type_limits_bet_type_check CHECK (bet_type IN (
    -- 1 Digit
    'run_top', 'run_bottom',
    'front_top_1', 'middle_top_1', 'back_top_1',
    'front_bottom_1', 'back_bottom_1',
    'pak_top', 'pak_bottom',
    -- 2 Digits
    '2_top', '2_bottom', '2_front', '2_back', '2_spread', '2_have', '2_run', '2_center', '2_front_single',
    '2_tang', '2_teng',
    -- 2 Digits Reversed
    '2_top_rev', '2_front_rev', '2_spread_rev', '2_bottom_rev', '2_tang_rev', '2_teng_rev',
    -- 3 Digits
    '3_top', '3_tod', '3_front', '3_back', '3_bottom', '3_straight', '3_tod_single',
    '3_set', '3_straight_set', '3_tod_set',
    -- 4 Digits (including Malaysia 4D)
    '4_top', '4_tod', '4_set', '4_float', '4_run',
    '4_a1', '4_b1', '4_c1', '4_small', '4_big',
    -- 5 Digits
    '5_float', '5_run',
    -- 6 Digits
    '6_top'
));

-- 4. number_limits.bet_type
ALTER TABLE public.number_limits DROP CONSTRAINT IF EXISTS number_limits_bet_type_check;
ALTER TABLE public.number_limits ADD CONSTRAINT number_limits_bet_type_check CHECK (bet_type IN (
    -- 1 Digit
    'run_top', 'run_bottom',
    'front_top_1', 'middle_top_1', 'back_top_1',
    'front_bottom_1', 'back_bottom_1',
    'pak_top', 'pak_bottom',
    -- 2 Digits
    '2_top', '2_bottom', '2_front', '2_back', '2_spread', '2_have', '2_run', '2_center', '2_front_single',
    '2_tang', '2_teng',
    -- 2 Digits Reversed
    '2_top_rev', '2_front_rev', '2_spread_rev', '2_bottom_rev', '2_tang_rev', '2_teng_rev',
    -- 3 Digits
    '3_top', '3_tod', '3_front', '3_back', '3_bottom', '3_straight', '3_tod_single',
    '3_set', '3_straight_set', '3_tod_set',
    -- 4 Digits (including Malaysia 4D)
    '4_top', '4_tod', '4_set', '4_float', '4_run',
    '4_a1', '4_b1', '4_c1', '4_small', '4_big',
    -- 5 Digits
    '5_float', '5_run',
    -- 6 Digits
    '6_top'
));

-- 5. bet_transfers.bet_type (if exists)
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'bet_transfers') THEN
        ALTER TABLE public.bet_transfers DROP CONSTRAINT IF EXISTS bet_transfers_bet_type_check;
        ALTER TABLE public.bet_transfers ADD CONSTRAINT bet_transfers_bet_type_check CHECK (bet_type IN (
            -- 1 Digit
            'run_top', 'run_bottom',
            'front_top_1', 'middle_top_1', 'back_top_1',
            'front_bottom_1', 'back_bottom_1',
            'pak_top', 'pak_bottom',
            -- 2 Digits
            '2_top', '2_bottom', '2_front', '2_back', '2_spread', '2_have', '2_run', '2_center', '2_front_single',
            '2_tang', '2_teng',
            -- 2 Digits Reversed
            '2_top_rev', '2_front_rev', '2_spread_rev', '2_bottom_rev', '2_tang_rev', '2_teng_rev',
            -- 3 Digits
            '3_top', '3_tod', '3_front', '3_back', '3_bottom', '3_straight', '3_tod_single',
            '3_set', '3_straight_set', '3_tod_set',
            -- 4 Digits (including Malaysia 4D)
            '4_top', '4_tod', '4_set', '4_float', '4_run',
            '4_a1', '4_b1', '4_c1', '4_small', '4_big',
            -- 5 Digits
            '5_float', '5_run',
            -- 6 Digits
            '6_top'
        ));
    END IF;
END $$;

NOTIFY pgrst, 'reload schema';
