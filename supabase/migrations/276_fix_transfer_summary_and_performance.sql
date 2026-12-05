-- Migration: 276_fix_transfer_summary_and_performance.sql
-- Description:
-- 1. Add partial/covering indexes on submissions, bet_transfers, and credit_transactions so superadmin_get_dealer_rounds runs reliably fast without hitting statement_timeout on refresh.
-- 2. Upgrade calculate_round_transfers_summary to evaluate ALL bet types (including 3_tod, 3_bottom, 3_front, 3_back, 2_front, 2_center/2_spread, 2_run, pak_top/pak_bottom, position digits, 4_float, 5_float, 4_set) with fallback payouts matching RoundAccordionItem.jsx / DEFAULT_PAYOUTS, and exclude status='returned'.
-- 3. Update superadmin_get_dealer_rounds so calculate_round_transfers_summary only executes on rounds that actually have bet_transfers.

-- 1. Performance indexes for fast round & credit aggregation
CREATE INDEX IF NOT EXISTS idx_submissions_round_active
    ON public.submissions (round_id)
    WHERE COALESCE(is_deleted, FALSE) = FALSE;

CREATE INDEX IF NOT EXISTS idx_bet_transfers_round_status
    ON public.bet_transfers (round_id, status);

CREATE INDEX IF NOT EXISTS idx_credit_transactions_round_ref
    ON public.credit_transactions (reference_id, transaction_type)
    WHERE reference_type = 'round' AND reference_id IS NOT NULL;

-- 2. Helper for 4_set highest-prize calculation on external transfers
CREATE OR REPLACE FUNCTION public.calc_4set_transfer_prize(
    p_num TEXT,
    p_win4 TEXT,
    p_prizes JSONB DEFAULT NULL
)
RETURNS NUMERIC
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
    v_best NUMERIC := 0;
    v_cand NUMERIC := 0;
    v_bet_last3 TEXT;
    v_win_last3 TEXT;
BEGIN
    IF p_num IS NULL OR p_win4 IS NULL OR length(p_num) <> 4 OR length(p_win4) <> 4 THEN
        RETURN 0;
    END IF;

    -- 1. 4 ตัวตรงชุด
    IF p_num = p_win4 THEN
        v_cand := COALESCE((p_prizes ->> '4_straight_set')::NUMERIC, 100000);
        IF v_cand > v_best THEN v_best := v_cand; END IF;
    END IF;

    -- 2. 4 ตัวโต๊ดชุด
    IF p_num <> p_win4 AND public.sort_digits(p_num) = public.sort_digits(p_win4) THEN
        v_cand := COALESCE((p_prizes ->> '4_tod_set')::NUMERIC, 4000);
        IF v_cand > v_best THEN v_best := v_cand; END IF;
    END IF;

    -- 3. 3 ตัวตรงชุด
    v_bet_last3 := substring(p_num from 2 for 3);
    v_win_last3 := substring(p_win4 from 2 for 3);
    IF v_bet_last3 = v_win_last3 THEN
        v_cand := COALESCE((p_prizes ->> '3_straight_set')::NUMERIC, 30000);
        IF v_cand > v_best THEN v_best := v_cand; END IF;
    END IF;

    -- 4. 3 ตัวโต๊ดชุด
    IF v_bet_last3 <> v_win_last3 AND public.sort_digits(v_bet_last3) = public.sort_digits(v_win_last3) THEN
        v_cand := COALESCE((p_prizes ->> '3_tod_set')::NUMERIC, 3000);
        IF v_cand > v_best THEN v_best := v_cand; END IF;
    END IF;

    -- 5. 2 ตัวหน้าชุด
    IF left(p_num, 2) = left(p_win4, 2) THEN
        v_cand := COALESCE((p_prizes ->> '2_front_set')::NUMERIC, 1000);
        IF v_cand > v_best THEN v_best := v_cand; END IF;
    END IF;

    -- 6. 2 ตัวหลังชุด
    IF right(p_num, 2) = right(p_win4, 2) THEN
        v_cand := COALESCE((p_prizes ->> '2_back_set')::NUMERIC, 1000);
        IF v_cand > v_best THEN v_best := v_cand; END IF;
    END IF;

    RETURN v_best;
END;
$$;

-- 3. Upgraded calculate_round_transfers_summary matching Dealer UI RoundAccordionItem.jsx & DEFAULT_PAYOUTS
CREATE OR REPLACE FUNCTION public.calculate_round_transfers_summary(
    p_round_id UUID,
    OUT out_transferred_amt NUMERIC,
    OUT out_upstream_comm NUMERIC,
    OUT out_upstream_win NUMERIC
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
    v_lottery_type TEXT;
    v_is_announced BOOLEAN;
    v_winning_numbers JSONB;
    v_dealer_id UUID;
    v_lottery_key TEXT;
    v_default_4set_price NUMERIC := 120.0;
    v_6_top TEXT;
    v_4_set TEXT;
    v_3_top TEXT;
    v_3_top_sorted TEXT;
    v_2_top TEXT;
    v_2_bottom TEXT;
    v_3_bottom TEXT[];
BEGIN
    out_transferred_amt := 0;
    out_upstream_comm := 0;
    out_upstream_win := 0;

    SELECT
        dealer_id,
        lottery_type,
        COALESCE(is_result_announced, FALSE),
        winning_numbers,
        COALESCE((set_prices ->> '4_top')::NUMERIC, 120.0)
    INTO
        v_dealer_id,
        v_lottery_type,
        v_is_announced,
        v_winning_numbers,
        v_default_4set_price
    FROM public.lottery_rounds
    WHERE id = p_round_id;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    IF v_lottery_type IN ('lao', 'hanoi') THEN
        v_lottery_key := 'lao';
    ELSIF v_lottery_type = 'stock' THEN
        v_lottery_key := 'stock';
    ELSE
        v_lottery_key := 'thai';
    END IF;

    IF v_is_announced AND v_winning_numbers IS NOT NULL THEN
        IF v_lottery_type = 'thai' THEN
            v_6_top := NULLIF(TRIM(v_winning_numbers ->> '6_top'), '');
            v_3_top := COALESCE(
                NULLIF(TRIM(v_winning_numbers ->> '3_top'), ''),
                CASE WHEN length(v_6_top) >= 3 THEN right(v_6_top, 3) ELSE NULL END
            );
            v_2_top := COALESCE(
                NULLIF(TRIM(v_winning_numbers ->> '2_top'), ''),
                CASE WHEN length(v_6_top) >= 2 THEN right(v_6_top, 2) ELSE NULL END
            );
            v_2_bottom := NULLIF(TRIM(v_winning_numbers ->> '2_bottom'), '');
            IF jsonb_typeof(v_winning_numbers -> '3_bottom') = 'array' THEN
                SELECT ARRAY(
                    SELECT jsonb_array_elements_text(v_winning_numbers -> '3_bottom')
                ) INTO v_3_bottom;
            END IF;
        ELSIF v_lottery_type IN ('lao', 'hanoi') THEN
            v_4_set := NULLIF(TRIM(v_winning_numbers ->> '4_set'), '');
            v_3_top := COALESCE(
                NULLIF(TRIM(v_winning_numbers ->> '3_top'), ''),
                CASE WHEN length(v_4_set) >= 3 THEN right(v_4_set, 3) ELSE NULL END
            );
            v_2_top := COALESCE(
                NULLIF(TRIM(v_winning_numbers ->> '2_top'), ''),
                CASE WHEN length(v_4_set) >= 2 THEN right(v_4_set, 2) ELSE NULL END
            );
            IF v_lottery_type = 'lao' THEN
                v_2_bottom := COALESCE(
                    NULLIF(TRIM(v_winning_numbers ->> '2_bottom'), ''),
                    CASE WHEN length(v_4_set) >= 2 THEN left(v_4_set, 2) ELSE NULL END
                );
            ELSE
                v_2_bottom := NULLIF(TRIM(v_winning_numbers ->> '2_bottom'), '');
            END IF;
        ELSE
            v_3_top := NULLIF(TRIM(v_winning_numbers ->> '3_top'), '');
            v_2_top := NULLIF(TRIM(v_winning_numbers ->> '2_top'), '');
            v_2_bottom := NULLIF(TRIM(v_winning_numbers ->> '2_bottom'), '');
        END IF;

        IF v_3_top IS NOT NULL THEN
            v_3_top_sorted := public.sort_digits(v_3_top);
        END IF;
    END IF;

    SELECT
        COALESCE(SUM(t.amount), 0),
        ROUND(COALESCE(SUM(
            CASE
                WHEN t.bet_type = '4_set' THEN
                    FLOOR(COALESCE(t.amount, 0) / COALESCE(
                        (sett.lottery_settings -> v_lottery_key -> '4_set' ->> 'setPrice')::NUMERIC,
                        v_default_4set_price
                    ))
                    * COALESCE(
                        (sett.lottery_settings -> v_lottery_key -> '4_set' ->> 'commission')::NUMERIC,
                        25.0
                    )
                ELSE
                    COALESCE(t.amount, 0) * (
                        COALESCE(
                            (sett.lottery_settings -> v_lottery_key -> (
                                CASE
                                    WHEN v_lottery_key = 'lao' AND t.bet_type IN ('3_top', '3_straight') THEN '3_straight'
                                    WHEN v_lottery_key = 'lao' AND t.bet_type IN ('3_tod', '3_tod_single') THEN '3_tod_single'
                                    WHEN t.bet_type IN ('front_top_1', 'middle_top_1', 'back_top_1') THEN 'pak_top'
                                    WHEN t.bet_type IN ('front_bottom_1', 'back_bottom_1') THEN 'pak_bottom'
                                    WHEN t.bet_type IN ('2_spread', '2_tang') THEN '2_center'
                                    WHEN t.bet_type IN ('2_teng', '2_have') THEN '2_run'
                                    WHEN t.bet_type = '2_back' THEN '2_top'
                                    WHEN t.bet_type = '2_front_single' THEN '2_front'
                                    ELSE t.bet_type
                                END
                            ) ->> 'commission')::NUMERIC,
                            CASE
                                WHEN v_lottery_key = 'lao' THEN
                                    CASE
                                        WHEN t.bet_type IN ('run_top', 'run_bottom') THEN 10.0
                                        WHEN t.bet_type IN ('4_top', '4_set') THEN 25.0
                                        ELSE 20.0
                                    END
                                ELSE
                                    CASE
                                        WHEN t.bet_type IN ('run_top', 'run_bottom') THEN 10.0
                                        WHEN t.bet_type = '3_top' THEN 30.0
                                        ELSE 15.0
                                    END
                            END
                        ) / 100.0
                    )
            END
        ), 0)),
        ROUND(COALESCE(SUM(
            CASE
                WHEN t.target_submission_id IS NOT NULL THEN
                    CASE
                        WHEN target_sub.is_winner = TRUE THEN
                            CASE
                                WHEN target_sub.bet_type = '4_set' THEN
                                    COALESCE(target_sub.prize_amount, 0) * GREATEST(1, FLOOR(COALESCE(target_sub.amount, 0) / v_default_4set_price))
                                ELSE
                                    COALESCE(target_sub.prize_amount, 0)
                            END
                        ELSE 0
                    END
                WHEN v_is_announced = TRUE AND v_winning_numbers IS NOT NULL THEN
                    CASE
                        WHEN t.bet_type = '4_set' AND v_4_set IS NOT NULL AND length(t.numbers) = 4 THEN
                            public.calc_4set_transfer_prize(
                                t.numbers,
                                v_4_set,
                                sett.lottery_settings -> v_lottery_key -> '4_set' -> 'prizes'
                            ) * GREATEST(1, FLOOR(COALESCE(t.amount, 0) / COALESCE(
                                (sett.lottery_settings -> v_lottery_key -> '4_set' ->> 'setPrice')::NUMERIC,
                                v_default_4set_price
                            )))
                        WHEN (
                            (t.bet_type = 'run_top' AND v_3_top IS NOT NULL AND length(t.numbers) = 1 AND position(t.numbers in v_3_top) > 0)
                            OR (t.bet_type = 'run_bottom' AND v_2_bottom IS NOT NULL AND length(t.numbers) = 1 AND position(t.numbers in v_2_bottom) > 0)
                            OR (t.bet_type = 'front_top_1' AND v_3_top IS NOT NULL AND length(v_3_top) = 3 AND length(t.numbers) = 1 AND t.numbers = substring(v_3_top from 1 for 1))
                            OR (t.bet_type = 'middle_top_1' AND v_3_top IS NOT NULL AND length(v_3_top) = 3 AND length(t.numbers) = 1 AND t.numbers = substring(v_3_top from 2 for 1))
                            OR (t.bet_type = 'back_top_1' AND v_3_top IS NOT NULL AND length(v_3_top) = 3 AND length(t.numbers) = 1 AND t.numbers = substring(v_3_top from 3 for 1))
                            OR (t.bet_type = 'front_bottom_1' AND v_2_bottom IS NOT NULL AND length(v_2_bottom) = 2 AND length(t.numbers) = 1 AND t.numbers = substring(v_2_bottom from 1 for 1))
                            OR (t.bet_type = 'back_bottom_1' AND v_2_bottom IS NOT NULL AND length(v_2_bottom) = 2 AND length(t.numbers) = 1 AND t.numbers = substring(v_2_bottom from 2 for 1))
                            OR (t.bet_type = 'pak_top' AND v_3_top IS NOT NULL AND length(v_3_top) = 3 AND length(t.numbers) = 1 AND position(t.numbers in v_3_top) > 0)
                            OR (t.bet_type = 'pak_bottom' AND v_2_bottom IS NOT NULL AND length(v_2_bottom) = 2 AND length(t.numbers) = 1 AND position(t.numbers in v_2_bottom) > 0)
                            OR (t.bet_type = '2_bottom' AND v_2_bottom IS NOT NULL AND length(t.numbers) = 2 AND t.numbers = v_2_bottom)
                            OR (t.bet_type IN ('2_top', '2_back') AND v_2_top IS NOT NULL AND length(t.numbers) = 2 AND t.numbers = v_2_top)
                            OR (t.bet_type IN ('2_front', '2_front_single') AND v_3_top IS NOT NULL AND length(v_3_top) = 3 AND length(t.numbers) = 2 AND t.numbers = left(v_3_top, 2))
                            OR (t.bet_type IN ('2_center', '2_spread', '2_tang') AND v_3_top IS NOT NULL AND length(v_3_top) = 3 AND length(t.numbers) = 2 AND t.numbers = (substring(v_3_top from 1 for 1) || substring(v_3_top from 3 for 1)))
                            OR (t.bet_type IN ('2_run', '2_teng', '2_have') AND v_3_top IS NOT NULL AND length(t.numbers) = 2 AND position(substring(t.numbers from 1 for 1) in v_3_top) > 0 AND position(substring(t.numbers from 2 for 1) in v_3_top) > 0)
                            OR (t.bet_type IN ('3_top', '3_straight') AND v_3_top IS NOT NULL AND length(t.numbers) = 3 AND t.numbers = v_3_top)
                            OR (t.bet_type IN ('3_tod', '3_tod_single') AND v_3_top_sorted IS NOT NULL AND length(t.numbers) = 3 AND public.sort_digits(t.numbers) = v_3_top_sorted)
                            OR (t.bet_type = '3_bottom' AND v_3_bottom IS NOT NULL AND length(t.numbers) = 3 AND t.numbers = ANY(v_3_bottom))
                            OR (t.bet_type = '3_front' AND v_6_top IS NOT NULL AND length(v_6_top) >= 3 AND length(t.numbers) = 3 AND t.numbers = left(v_6_top, 3))
                            OR (t.bet_type = '3_back' AND v_6_top IS NOT NULL AND length(v_6_top) >= 6 AND length(t.numbers) = 3 AND t.numbers = substring(v_6_top from 4 for 3))
                            OR (t.bet_type = '4_float' AND v_3_top IS NOT NULL AND length(v_3_top) = 3 AND length(t.numbers) = 4 AND public.check_float_digits(v_3_top, t.numbers))
                            OR (t.bet_type = '5_float' AND v_3_top IS NOT NULL AND length(v_3_top) = 3 AND length(t.numbers) = 5 AND public.check_float_digits(v_3_top, t.numbers))
                        ) THEN
                            COALESCE(t.amount, 0) * COALESCE(
                                (sett.lottery_settings -> v_lottery_key -> (
                                    CASE
                                        WHEN v_lottery_key = 'lao' AND t.bet_type IN ('3_top', '3_straight') THEN '3_straight'
                                        WHEN v_lottery_key = 'lao' AND t.bet_type IN ('3_tod', '3_tod_single') THEN '3_tod_single'
                                        WHEN t.bet_type IN ('front_top_1', 'middle_top_1', 'back_top_1') THEN 'pak_top'
                                        WHEN t.bet_type IN ('front_bottom_1', 'back_bottom_1') THEN 'pak_bottom'
                                        WHEN t.bet_type IN ('2_spread', '2_tang') THEN '2_center'
                                        WHEN t.bet_type IN ('2_teng', '2_have') THEN '2_run'
                                        WHEN t.bet_type = '2_back' THEN '2_top'
                                        WHEN t.bet_type = '2_front_single' THEN '2_front'
                                        ELSE t.bet_type
                                    END
                                ) ->> 'payout')::NUMERIC,
                                CASE t.bet_type
                                    WHEN 'run_top' THEN 3.0
                                    WHEN 'run_bottom' THEN 4.0
                                    WHEN 'pak_top' THEN 8.0
                                    WHEN 'front_top_1' THEN 8.0
                                    WHEN 'middle_top_1' THEN 8.0
                                    WHEN 'back_top_1' THEN 8.0
                                    WHEN 'pak_bottom' THEN 6.0
                                    WHEN 'front_bottom_1' THEN 6.0
                                    WHEN 'back_bottom_1' THEN 6.0
                                    WHEN '2_top' THEN 65.0
                                    WHEN '2_back' THEN 65.0
                                    WHEN '2_bottom' THEN 65.0
                                    WHEN '2_front' THEN 65.0
                                    WHEN '2_front_single' THEN 65.0
                                    WHEN '2_center' THEN 65.0
                                    WHEN '2_spread' THEN 65.0
                                    WHEN '2_tang' THEN 65.0
                                    WHEN '2_run' THEN 10.0
                                    WHEN '2_teng' THEN 10.0
                                    WHEN '2_have' THEN 10.0
                                    WHEN '3_top' THEN 550.0
                                    WHEN '3_straight' THEN 550.0
                                    WHEN '3_tod' THEN 100.0
                                    WHEN '3_tod_single' THEN 100.0
                                    WHEN '3_bottom' THEN 135.0
                                    WHEN '3_front' THEN 100.0
                                    WHEN '3_back' THEN 135.0
                                    WHEN '4_float' THEN 20.0
                                    WHEN '5_float' THEN 10.0
                                    ELSE 1.0
                                END
                            )
                        ELSE 0
                    END
                ELSE 0
            END
        ), 0))
    INTO
        out_transferred_amt,
        out_upstream_comm,
        out_upstream_win
    FROM public.bet_transfers t
    LEFT JOIN LATERAL (
        SELECT COALESCE(
            (
                SELECT us_inner.lottery_settings
                FROM public.user_settings us_inner
                WHERE us_inner.user_id = v_dealer_id
                  AND us_inner.dealer_id = t.upstream_dealer_id
                LIMIT 1
            ),
            (
                SELECT duc_inner.lottery_settings
                FROM public.dealer_upstream_connections duc_inner
                WHERE duc_inner.dealer_id = v_dealer_id
                  AND (
                      (t.upstream_dealer_id IS NOT NULL AND duc_inner.upstream_dealer_id = t.upstream_dealer_id)
                      OR (TRIM(duc_inner.upstream_name) = TRIM(t.target_dealer_name))
                  )
                ORDER BY duc_inner.updated_at DESC NULLS LAST
                LIMIT 1
            )
        ) AS lottery_settings
    ) sett ON TRUE
    LEFT JOIN LATERAL (
        SELECT sub_inner.is_winner, sub_inner.prize_amount, sub_inner.bet_type, sub_inner.amount
        FROM public.submissions sub_inner
        WHERE sub_inner.id = t.target_submission_id
          AND COALESCE(sub_inner.is_deleted, FALSE) = FALSE
        LIMIT 1
    ) target_sub ON (t.target_submission_id IS NOT NULL)
    WHERE t.round_id = p_round_id
      AND COALESCE(t.status, '') != 'returned';

    out_transferred_amt := COALESCE(out_transferred_amt, 0);
    out_upstream_comm := COALESCE(out_upstream_comm, 0);
    out_upstream_win := COALESCE(out_upstream_win, 0);
END;
$$;

-- 4. Speed up superadmin_get_dealer_rounds by skipping calculate_round_transfers_summary on rounds with 0 transfers
DROP FUNCTION IF EXISTS public.superadmin_get_dealer_rounds(UUID);

CREATE OR REPLACE FUNCTION public.superadmin_get_dealer_rounds(p_dealer_id UUID DEFAULT NULL)
RETURNS TABLE (
    id UUID,
    dealer_id UUID,
    dealer_name TEXT,
    dealer_email TEXT,
    lottery_type TEXT,
    lottery_name TEXT,
    round_date DATE,
    open_time TIMESTAMPTZ,
    close_time TIMESTAMPTZ,
    status TEXT,
    is_result_announced BOOLEAN,
    winning_numbers JSONB,
    submission_count BIGINT,
    total_amount NUMERIC,
    is_archived BOOLEAN,
    created_at TIMESTAMPTZ,
    total_commission NUMERIC,
    total_payout NUMERIC,
    transferred_amount NUMERIC,
    upstream_commission NUMERIC,
    upstream_winnings NUMERIC,
    net_profit NUMERIC,
    dealer_deleted_at TIMESTAMPTZ,
    dealer_deleted_by UUID,
    initial_winning_numbers JSONB,
    result_edit_count INT,
    last_result_edited_at TIMESTAMPTZ,
    charged_credit_amount NUMERIC,
    allow_permanent_round_delete BOOLEAN,
    audit_locked_at TIMESTAMPTZ,
    audit_locked_by UUID,
    audit_lock_reason TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE profiles.id = auth.uid() AND profiles.role IN ('admin', 'superadmin')
    ) THEN
        RAISE EXCEPTION 'Unauthorized: Only superadmins can access dealer rounds overview';
    END IF;

    RETURN QUERY
    SELECT
        lr.id,
        lr.dealer_id,
        COALESCE(p.full_name, 'ไม่ระบุชื่อ') AS dealer_name,
        COALESCE(p.email, '') AS dealer_email,
        lr.lottery_type,
        COALESCE(lr.lottery_name, lr.lottery_type) AS lottery_name,
        lr.round_date,
        lr.open_time,
        lr.close_time,
        CASE
            WHEN lr.status = 'announced' OR COALESCE(lr.is_result_announced, FALSE) = TRUE THEN 'announced'
            WHEN lr.status = 'closed' OR (lr.close_time IS NOT NULL AND lr.close_time < NOW()) THEN 'closed'
            ELSE 'open'
        END AS status,
        COALESCE(lr.is_result_announced, FALSE) AS is_result_announced,
        COALESCE(lr.winning_numbers, '{}'::jsonb) AS winning_numbers,
        COALESCE(s.sub_count, 0::BIGINT) AS submission_count,
        COALESCE(s.total_amt, 0::NUMERIC) AS total_amount,
        EXISTS(SELECT 1 FROM public.round_history rh_check WHERE rh_check.round_id = lr.id) AS is_archived,
        lr.created_at,
        COALESCE(s.total_comm, rh.total_commission, 0::NUMERIC) AS total_commission,
        COALESCE(s.total_payout, rh.total_payout, 0::NUMERIC) AS total_payout,
        COALESCE(bt.out_transferred_amt, rh.transferred_amount, 0::NUMERIC) AS transferred_amount,
        COALESCE(bt.out_upstream_comm, rh.upstream_commission, 0::NUMERIC) AS upstream_commission,
        COALESCE(bt.out_upstream_win, rh.upstream_winnings, 0::NUMERIC) AS upstream_winnings,
        CASE
            WHEN s.sub_count IS NOT NULL AND s.sub_count > 0 THEN
                (COALESCE(s.total_amt, 0::NUMERIC) - COALESCE(s.total_comm, 0::NUMERIC) - COALESCE(s.total_payout, 0::NUMERIC))
                + (-COALESCE(bt.out_transferred_amt, 0::NUMERIC) + COALESCE(bt.out_upstream_comm, 0::NUMERIC) + COALESCE(bt.out_upstream_win, 0::NUMERIC))
            ELSE
                COALESCE(rh.profit, 0::NUMERIC)
        END AS net_profit,
        lr.dealer_deleted_at,
        lr.dealer_deleted_by,
        lr.initial_winning_numbers,
        COALESCE(lr.result_edit_count, 0) AS result_edit_count,
        lr.last_result_edited_at,
        CASE
            WHEN COALESCE(lr.charged_credit_amount, 0::NUMERIC) > 0 THEN lr.charged_credit_amount
            ELSE COALESCE(ct.net_charged, 0::NUMERIC)
        END AS charged_credit_amount,
        COALESCE(p.allow_permanent_round_delete, FALSE) AS allow_permanent_round_delete,
        lr.audit_locked_at,
        lr.audit_locked_by,
        lr.audit_lock_reason
    FROM public.lottery_rounds lr
    JOIN public.profiles p ON p.id = lr.dealer_id
    LEFT JOIN (
        SELECT
            submissions.round_id,
            COUNT(submissions.id) AS sub_count,
            SUM(CASE WHEN COALESCE(submissions.is_deleted, FALSE) = FALSE THEN submissions.amount ELSE 0 END) AS total_amt,
            SUM(CASE WHEN COALESCE(submissions.is_deleted, FALSE) = FALSE THEN COALESCE(submissions.commission_amount, 0) ELSE 0 END) AS total_comm,
            SUM(
                CASE
                    WHEN COALESCE(submissions.is_deleted, FALSE) = FALSE AND submissions.is_winner = TRUE THEN
                        CASE
                            WHEN submissions.bet_type = '4_set' THEN
                                COALESCE(submissions.prize_amount, 0) * GREATEST(1, FLOOR(COALESCE(submissions.amount, 0) / 120.0))
                            ELSE
                                COALESCE(submissions.prize_amount, 0)
                        END
                    ELSE 0
                END
            ) AS total_payout
        FROM public.submissions
        GROUP BY submissions.round_id
    ) s ON s.round_id = lr.id
    LEFT JOIN LATERAL (
        SELECT trs.*
        FROM public.calculate_round_transfers_summary(lr.id) trs
        WHERE EXISTS (
            SELECT 1 FROM public.bet_transfers bt_check
            WHERE bt_check.round_id = lr.id
        )
    ) bt ON TRUE
    LEFT JOIN (
        SELECT
            reference_id,
            ROUND(GREATEST(0, COALESCE(SUM(
                CASE
                    WHEN transaction_type = 'deduction' THEN ABS(amount)
                    WHEN transaction_type = 'refund' THEN -ABS(amount)
                    ELSE 0
                END
            ), 0)), 2) AS net_charged
        FROM public.credit_transactions
        WHERE reference_type = 'round'
          AND reference_id IS NOT NULL
          AND transaction_type IN ('deduction', 'refund')
        GROUP BY reference_id
    ) ct ON ct.reference_id = lr.id
    LEFT JOIN public.round_history rh ON rh.round_id = lr.id
    WHERE (p_dealer_id IS NULL OR lr.dealer_id = p_dealer_id)
    ORDER BY lr.close_time DESC, lr.round_date DESC, lr.created_at DESC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.superadmin_get_dealer_rounds(UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
