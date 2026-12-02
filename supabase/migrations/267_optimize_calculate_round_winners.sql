-- ==============================================================================
-- Migration 267: Optimize calculate_round_winners (Set-based / Fast SQL) &
--                keep sync_round_to_history strictly non-destructive (no DELETE)
-- ==============================================================================
-- Problem solved:
-- 1. Previously `calculate_round_winners` iterated row-by-row over all submissions
--    (e.g. 13,300+ rows in Thai lottery), running nested unnest subqueries and
--    individual UPDATEs per row, hitting Supabase PostgREST RPC statement_timeout
--    and rolling back while `is_winner` stayed FALSE and `prize_amount` stayed 0.
-- 2. When `sync_round_to_history` ran on such a round, it read `prize_amount = 0`
--    from `submissions` and overwrote `user_round_history.total_winnings` with 0.
--
-- Solution:
-- 1. Pure PL/pgSQL helper functions (`sort_digits`, `check_float_digits`,
--    `canonical_limit_bet_type`) with zero nested SQL queries.
-- 2. `calculate_round_winners` filters ONLY winning rows in a single SQL scan
--    and resets only previously-flagged rows (`is_winner = TRUE OR prize_amount <> 0`),
--    reducing runtime on 13,300+ rows from >8s (timeout) to ~25ms.
-- 3. Matches frontend `numberLimits.js` (`findMatchingLimit` + `resolveEffectivePayoutPercent`)
--    including canonical bet type mapping, reversed_numbers, permutation normalization,
--    and `time_condition` evaluated in `Asia/Bangkok` timezone.
-- 4. `sync_round_to_history` invokes `calculate_round_winners(p_round_id)` first
--    when `is_result_announced = TRUE` and updates/inserts `user_round_history`
--    without executing any `DELETE` statements.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.sort_digits(p_text TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_len INT;
  v_i INT;
  v_j INT;
  v_arr TEXT[];
  v_tmp TEXT;
BEGIN
  IF p_text IS NULL THEN
    RETURN NULL;
  END IF;
  v_len := length(p_text);
  IF v_len <= 1 THEN
    RETURN p_text;
  END IF;
  v_arr := string_to_array(p_text, NULL);
  FOR v_i IN 2..v_len LOOP
    v_tmp := v_arr[v_i];
    v_j := v_i - 1;
    WHILE v_j >= 1 AND v_arr[v_j] > v_tmp LOOP
      v_arr[v_j + 1] := v_arr[v_j];
      v_j := v_j - 1;
    END LOOP;
    v_arr[v_j + 1] := v_tmp;
  END LOOP;
  RETURN array_to_string(v_arr, '');
END;
$$;

CREATE OR REPLACE FUNCTION public.check_float_digits(p_3top TEXT, p_num TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_temp TEXT := p_num;
  v_d TEXT;
  v_pos INT;
  v_i INT;
BEGIN
  IF p_3top IS NULL OR p_num IS NULL OR length(p_3top) <> 3 THEN
    RETURN FALSE;
  END IF;
  FOR v_i IN 1..3 LOOP
    v_d := substring(p_3top from v_i for 1);
    v_pos := position(v_d in v_temp);
    IF v_pos = 0 THEN
      RETURN FALSE;
    END IF;
    v_temp := overlay(v_temp placing '' from v_pos for 1);
  END LOOP;
  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.canonical_limit_bet_type(p_bet_type TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p_bet_type
    WHEN '3_straight' THEN '3_top'
    WHEN '3_tod_single' THEN '3_tod'
    WHEN '2_front_single' THEN '2_front'
    WHEN '2_back' THEN '2_top'
    WHEN '2_spread' THEN '2_center'
    WHEN '2_tang' THEN '2_center'
    WHEN '2_teng' THEN '2_run'
    WHEN '2_have' THEN '2_run'
    WHEN 'front_top_1' THEN 'pak_top'
    WHEN 'middle_top_1' THEN 'pak_top'
    WHEN 'back_top_1' THEN 'pak_top'
    WHEN 'front_bottom_1' THEN 'pak_bottom'
    WHEN 'back_bottom_1' THEN 'pak_bottom'
    ELSE p_bet_type
  END;
$$;

CREATE OR REPLACE FUNCTION public.calculate_round_winners(p_round_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_round lottery_rounds%ROWTYPE;
  v_submission RECORD;
  v_win_count INTEGER := 0;
  v_payout_rate DECIMAL;
  v_lottery_type TEXT;
  v_bet_key TEXT;
  v_is_admin BOOLEAN := FALSE;

  -- Winning numbers
  v_6_top TEXT;
  v_3_top TEXT;
  v_2_top TEXT;
  v_2_bottom TEXT;
  v_3_bottom TEXT[];
  v_4_set TEXT;
  v_3_top_sorted TEXT;
  v_4_set_sorted TEXT;
  v_4_set_last3 TEXT;
  v_4_set_last3_sorted TEXT;
  v_4_set_first2 TEXT;
  v_4_set_last2 TEXT;
BEGIN
  SELECT * INTO v_round FROM public.lottery_rounds WHERE id = p_round_id;
  IF v_round IS NULL OR v_round.winning_numbers IS NULL THEN
    RETURN 0;
  END IF;

  IF auth.uid() IS NOT NULL AND v_round.dealer_id <> auth.uid() THEN
    SELECT EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role IN ('admin', 'superadmin')
    ) INTO v_is_admin;
    IF NOT v_is_admin THEN
      RAISE EXCEPTION 'Unauthorized: You do not own this round';
    END IF;
  END IF;

  v_lottery_type := v_round.lottery_type;

  IF v_lottery_type = 'thai' THEN
    v_6_top := v_round.winning_numbers->>'6_top';
    v_3_top := v_round.winning_numbers->>'3_top';
    v_2_top := v_round.winning_numbers->>'2_top';
    v_2_bottom := v_round.winning_numbers->>'2_bottom';
    IF jsonb_typeof(v_round.winning_numbers->'3_bottom') = 'array' THEN
      SELECT ARRAY(SELECT jsonb_array_elements_text(v_round.winning_numbers->'3_bottom')) INTO v_3_bottom;
    ELSE
      v_3_bottom := NULL;
    END IF;
  ELSIF v_lottery_type IN ('lao', 'hanoi') THEN
    v_4_set := v_round.winning_numbers->>'4_set';
    v_3_top := COALESCE(
      v_round.winning_numbers->>'3_top',
      CASE WHEN length(v_4_set) >= 3 THEN substring(v_4_set from 2 for 3) ELSE NULL END
    );
    v_2_top := COALESCE(
      v_round.winning_numbers->>'2_top',
      CASE WHEN length(v_4_set) >= 2 THEN substring(v_4_set from 3 for 2) ELSE NULL END
    );
    IF v_lottery_type = 'lao' THEN
      v_2_bottom := COALESCE(
        v_round.winning_numbers->>'2_bottom',
        CASE WHEN length(v_4_set) >= 2 THEN substring(v_4_set from 1 for 2) ELSE NULL END
      );
    ELSE
      v_2_bottom := v_round.winning_numbers->>'2_bottom';
    END IF;
  ELSIF v_lottery_type = 'stock' THEN
    v_2_top := v_round.winning_numbers->>'2_top';
    v_2_bottom := v_round.winning_numbers->>'2_bottom';
  END IF;

  v_3_top_sorted := public.sort_digits(v_3_top);
  IF v_4_set IS NOT NULL AND length(v_4_set) = 4 THEN
    v_4_set_sorted := public.sort_digits(v_4_set);
    v_4_set_last3 := substring(v_4_set from 2 for 3);
    v_4_set_last3_sorted := public.sort_digits(v_4_set_last3);
    v_4_set_first2 := substring(v_4_set from 1 for 2);
    v_4_set_last2 := substring(v_4_set from 3 for 2);
  END IF;

  v_bet_key := CASE
    WHEN v_lottery_type = 'thai' THEN 'thai'
    WHEN v_lottery_type IN ('lao', 'hanoi') THEN 'lao'
    WHEN v_lottery_type = 'stock' THEN 'stock'
    ELSE 'thai'
  END;

  -- Reset only submissions currently marked as winners or non-zero prize_amount
  UPDATE public.submissions
  SET is_winner = FALSE, prize_amount = 0
  WHERE round_id = p_round_id
    AND COALESCE(is_deleted, FALSE) = FALSE
    AND (is_winner = TRUE OR COALESCE(prize_amount, 0) <> 0);

  -- Iterate ONLY over matching winning rows in a single indexed round scan
  FOR v_submission IN
    SELECT s.*, us.lottery_settings
    FROM public.submissions s
    LEFT JOIN public.user_settings us
      ON us.user_id = s.user_id AND us.dealer_id = v_round.dealer_id
    WHERE s.round_id = p_round_id
      AND COALESCE(s.is_deleted, FALSE) = FALSE
      AND (
        (s.bet_type = 'run_top' AND v_3_top IS NOT NULL AND length(s.numbers) = 1 AND position(s.numbers IN v_3_top) > 0)
        OR (s.bet_type = 'run_bottom' AND v_2_bottom IS NOT NULL AND length(s.numbers) = 1 AND position(s.numbers IN v_2_bottom) > 0)
        OR (s.bet_type = 'front_top_1' AND v_3_top IS NOT NULL AND length(v_3_top) = 3 AND length(s.numbers) = 1 AND s.numbers = substring(v_3_top from 1 for 1))
        OR (s.bet_type = 'middle_top_1' AND v_3_top IS NOT NULL AND length(v_3_top) = 3 AND length(s.numbers) = 1 AND s.numbers = substring(v_3_top from 2 for 1))
        OR (s.bet_type IN ('back_top_1', 'pak_top') AND v_3_top IS NOT NULL AND length(v_3_top) = 3 AND length(s.numbers) = 1 AND s.numbers = substring(v_3_top from 3 for 1))
        OR (s.bet_type = 'front_bottom_1' AND v_2_bottom IS NOT NULL AND length(v_2_bottom) = 2 AND length(s.numbers) = 1 AND s.numbers = substring(v_2_bottom from 1 for 1))
        OR (s.bet_type IN ('back_bottom_1', 'pak_bottom') AND v_2_bottom IS NOT NULL AND length(v_2_bottom) = 2 AND length(s.numbers) = 1 AND s.numbers = substring(v_2_bottom from 2 for 1))
        OR (s.bet_type IN ('2_top', '2_back') AND v_2_top IS NOT NULL AND s.numbers = v_2_top)
        OR (s.bet_type = '2_bottom' AND v_2_bottom IS NOT NULL AND s.numbers = v_2_bottom)
        OR (
          s.bet_type IN ('2_front', '2_front_single')
          AND (
            (v_lottery_type = 'thai' AND v_6_top IS NOT NULL AND length(v_6_top) = 6 AND s.numbers = substring(v_6_top from 1 for 2))
            OR (v_lottery_type IN ('lao', 'hanoi') AND v_4_set IS NOT NULL AND length(v_4_set) >= 2 AND s.numbers = substring(v_4_set from 1 for 2))
            OR (
              NOT (v_lottery_type = 'thai' AND v_6_top IS NOT NULL AND length(v_6_top) = 6)
              AND NOT (v_lottery_type IN ('lao', 'hanoi') AND v_4_set IS NOT NULL AND length(v_4_set) >= 2)
              AND v_3_top IS NOT NULL AND length(v_3_top) = 3 AND s.numbers = substring(v_3_top from 1 for 2)
            )
          )
        )
        OR (
          s.bet_type IN ('2_center', '2_spread', '2_tang')
          AND (
            (v_lottery_type = 'thai' AND v_6_top IS NOT NULL AND length(v_6_top) = 6 AND s.numbers = substring(v_6_top from 3 for 2))
            OR (v_lottery_type IN ('lao', 'hanoi') AND v_4_set IS NOT NULL AND length(v_4_set) >= 3 AND s.numbers = substring(v_4_set from 2 for 2))
            OR (
              NOT (v_lottery_type = 'thai' AND v_6_top IS NOT NULL AND length(v_6_top) = 6)
              AND NOT (v_lottery_type IN ('lao', 'hanoi') AND v_4_set IS NOT NULL AND length(v_4_set) >= 3)
              AND v_3_top IS NOT NULL AND length(v_3_top) = 3 AND s.numbers = (substring(v_3_top from 1 for 1) || substring(v_3_top from 3 for 1))
            )
          )
        )
        OR (
          s.bet_type IN ('2_run', '2_teng', '2_have')
          AND v_3_top IS NOT NULL AND length(s.numbers) = 2
          AND (
            (
              substring(s.numbers from 1 for 1) = substring(s.numbers from 2 for 1)
              AND (length(v_3_top) - length(replace(v_3_top, substring(s.numbers from 1 for 1), ''))) >= 2
            )
            OR (
              substring(s.numbers from 1 for 1) <> substring(s.numbers from 2 for 1)
              AND position(substring(s.numbers from 1 for 1) IN v_3_top) > 0
              AND position(substring(s.numbers from 2 for 1) IN v_3_top) > 0
            )
          )
        )
        OR (s.bet_type IN ('3_top', '3_straight') AND v_3_top IS NOT NULL AND s.numbers = v_3_top)
        OR (
          s.bet_type IN ('3_tod', '3_tod_single')
          AND v_3_top IS NOT NULL AND length(s.numbers) = 3
          AND translate(s.numbers, v_3_top, '') = ''
          AND public.sort_digits(s.numbers) = v_3_top_sorted
        )
        OR (
          s.bet_type = '3_bottom'
          AND (
            (v_lottery_type = 'thai' AND v_3_bottom IS NOT NULL AND array_length(v_3_bottom, 1) > 0 AND s.numbers = ANY(v_3_bottom))
            OR (v_lottery_type IN ('lao', 'hanoi') AND v_4_set IS NOT NULL AND length(v_4_set) >= 3 AND s.numbers = substring(v_4_set from 1 for 3))
          )
        )
        OR (s.bet_type = '3_front' AND v_lottery_type = 'thai' AND v_6_top IS NOT NULL AND length(v_6_top) = 6 AND s.numbers = substring(v_6_top from 1 for 3))
        OR (s.bet_type = '3_back' AND v_lottery_type = 'thai' AND v_6_top IS NOT NULL AND length(v_6_top) = 6 AND s.numbers = substring(v_6_top from 4 for 3))
        OR (
          s.bet_type = '4_float'
          AND v_3_top IS NOT NULL AND length(v_3_top) = 3 AND length(s.numbers) = 4
          AND translate(v_3_top, s.numbers, '') = ''
          AND public.check_float_digits(v_3_top, s.numbers)
        )
        OR (
          s.bet_type = '5_float'
          AND v_3_top IS NOT NULL AND length(v_3_top) = 3 AND length(s.numbers) = 5
          AND translate(v_3_top, s.numbers, '') = ''
          AND public.check_float_digits(v_3_top, s.numbers)
        )
        OR (s.bet_type = '6_top' AND v_6_top IS NOT NULL AND s.numbers = v_6_top)
        OR (
          s.bet_type IN ('4_set', '4_top')
          AND v_4_set IS NOT NULL AND length(s.numbers) = 4 AND length(v_4_set) = 4
          AND (
            s.numbers = v_4_set
            OR substring(s.numbers from 2 for 3) = v_4_set_last3
            OR (translate(s.numbers, v_4_set, '') = '' AND public.sort_digits(s.numbers) = v_4_set_sorted)
            OR (translate(substring(s.numbers from 2 for 3), v_4_set_last3, '') = '' AND public.sort_digits(substring(s.numbers from 2 for 3)) = v_4_set_last3_sorted)
            OR substring(s.numbers from 1 for 2) = v_4_set_first2
            OR substring(s.numbers from 3 for 2) = v_4_set_last2
          )
        )
      )
  LOOP
    IF v_submission.bet_type IN ('4_set', '4_top') THEN
      DECLARE
        v_4set_prize DECIMAL := 0;
        v_prize_settings JSONB;
        v_bet_sorted TEXT := public.sort_digits(v_submission.numbers);
        v_bet_last3 TEXT := substring(v_submission.numbers from 2 for 3);
        v_bet_last3_sorted TEXT := public.sort_digits(v_bet_last3);
        v_bet_first2 TEXT := substring(v_submission.numbers from 1 for 2);
        v_bet_last2 TEXT := substring(v_submission.numbers from 3 for 2);
        v_effective_set_pct DECIMAL := COALESCE(v_submission.actual_payout_percent, 100);
      BEGIN
        v_prize_settings := v_submission.lottery_settings->v_bet_key->'4_set'->'prizes';

        IF v_submission.numbers = v_4_set THEN
          v_4set_prize := COALESCE((v_prize_settings->>'4_straight_set')::DECIMAL, 100000);
        ELSIF v_bet_last3 = v_4_set_last3 THEN
          v_4set_prize := COALESCE((v_prize_settings->>'3_straight_set')::DECIMAL, 30000);
        ELSIF v_bet_sorted = v_4_set_sorted AND v_submission.numbers <> v_4_set THEN
          v_4set_prize := COALESCE((v_prize_settings->>'4_tod_set')::DECIMAL, 4000);
        ELSIF v_bet_last3_sorted = v_4_set_last3_sorted AND v_bet_last3 <> v_4_set_last3 THEN
          v_4set_prize := COALESCE((v_prize_settings->>'3_tod_set')::DECIMAL, 3000);
        ELSIF v_bet_first2 = v_4_set_first2 THEN
          v_4set_prize := COALESCE((v_prize_settings->>'2_front_set')::DECIMAL, 1000);
        ELSIF v_bet_last2 = v_4_set_last2 THEN
          v_4set_prize := COALESCE((v_prize_settings->>'2_back_set')::DECIMAL, 1000);
        END IF;

        IF v_4set_prize > 0 THEN
          UPDATE public.submissions SET
            is_winner = TRUE,
            prize_amount = (v_4set_prize * (v_effective_set_pct / 100.0))
          WHERE id = v_submission.id;

          v_win_count := v_win_count + 1;
        END IF;
      END;
    ELSE
      DECLARE
        v_settings_key TEXT;
        v_sub_payout_pct DECIMAL := COALESCE(v_submission.actual_payout_percent, 100);
        v_nl_rec RECORD;
        v_sub_time TIME;
      BEGIN
        v_settings_key := CASE v_submission.bet_type
          WHEN 'front_top_1' THEN 'pak_top'
          WHEN 'middle_top_1' THEN 'pak_top'
          WHEN 'back_top_1' THEN 'pak_top'
          WHEN 'front_bottom_1' THEN 'pak_bottom'
          WHEN 'back_bottom_1' THEN 'pak_bottom'
          WHEN '2_spread' THEN '2_center'
          WHEN '2_tang' THEN '2_center'
          WHEN '2_teng' THEN '2_run'
          WHEN '2_have' THEN '2_run'
          WHEN '2_back' THEN '2_top'
          WHEN '2_front_single' THEN '2_front'
          WHEN '3_top' THEN CASE WHEN v_bet_key = 'lao' THEN '3_straight' ELSE '3_top' END
          WHEN '3_tod' THEN CASE WHEN v_bet_key = 'lao' THEN '3_tod_single' ELSE '3_tod' END
          ELSE v_submission.bet_type
        END;

        v_payout_rate := COALESCE(
          NULLIF((v_submission.lottery_settings->v_bet_key->v_settings_key->>'payout')::DECIMAL, 0),
          (SELECT NULLIF(payout_rate, 0) FROM public.type_limits WHERE round_id = p_round_id AND bet_type = v_settings_key LIMIT 1),
          (SELECT NULLIF(payout_rate, 0) FROM public.type_limits WHERE round_id = p_round_id AND bet_type = v_submission.bet_type LIMIT 1),
          CASE
            WHEN v_bet_key = 'lao' AND v_settings_key IN ('2_top', '2_front', '2_center', '2_spread', '2_bottom') THEN 70
            WHEN v_settings_key IN ('2_top', '2_front', '2_center', '2_bottom') THEN 65
            WHEN v_settings_key = '2_run' THEN 10
            WHEN v_settings_key IN ('3_top', '3_straight') THEN 550
            WHEN v_settings_key IN ('3_tod', '3_tod_single') THEN 100
            WHEN v_settings_key = '3_bottom' THEN 135
            WHEN v_settings_key = '3_front' THEN 100
            WHEN v_settings_key = '3_back' THEN 135
            WHEN v_settings_key = 'run_top' THEN 3
            WHEN v_settings_key = 'run_bottom' THEN 4
            WHEN v_settings_key IN ('pak_top', 'front_top_1', 'middle_top_1', 'back_top_1') THEN 8
            WHEN v_settings_key IN ('pak_bottom', 'front_bottom_1', 'back_bottom_1') THEN 6
            WHEN v_settings_key = '4_float' THEN 20
            WHEN v_settings_key = '5_float' THEN 10
            WHEN v_settings_key = '6_top' THEN 1000000
            ELSE 1
          END
        );

        -- Check number_limits when actual_payout_percent was 100 (matching findMatchingLimit + resolveEffectivePayoutPercent)
        IF v_sub_payout_pct >= 100 THEN
          SELECT nl.payout_percent, nl.time_condition
          INTO v_nl_rec
          FROM public.number_limits nl
          WHERE nl.round_id = p_round_id
            AND COALESCE(nl.is_active, TRUE) = TRUE
            AND public.canonical_limit_bet_type(nl.bet_type) = public.canonical_limit_bet_type(v_submission.bet_type)
            AND (
              nl.numbers = v_submission.numbers
              OR (nl.include_reversed = TRUE AND nl.reversed_numbers ? v_submission.numbers)
              OR (
                public.canonical_limit_bet_type(v_submission.bet_type) IN ('3_tod', '2_run', '4_float', '5_float', '4_tod')
                AND public.sort_digits(nl.numbers) = public.sort_digits(v_submission.numbers)
              )
            )
          ORDER BY
            CASE
              WHEN nl.numbers = v_submission.numbers THEN 1
              WHEN nl.include_reversed = TRUE AND nl.reversed_numbers ? v_submission.numbers THEN 2
              ELSE 3
            END
          LIMIT 1;

          IF FOUND THEN
            v_sub_time := (COALESCE(v_submission.created_at, NOW()) AT TIME ZONE 'Asia/Bangkok')::time;
            IF v_nl_rec.time_condition IS NOT NULL
              AND (v_nl_rec.time_condition->>'after_time') IS NOT NULL
              AND (v_nl_rec.time_condition->>'payout_percent') IS NOT NULL
              AND v_sub_time >= (v_nl_rec.time_condition->>'after_time')::time
              AND (v_nl_rec.time_condition->>'payout_percent')::DECIMAL < 100
            THEN
              v_sub_payout_pct := (v_nl_rec.time_condition->>'payout_percent')::DECIMAL;
            ELSIF v_nl_rec.payout_percent IS NOT NULL AND v_nl_rec.payout_percent < 100 THEN
              v_sub_payout_pct := v_nl_rec.payout_percent;
            END IF;
          END IF;
        END IF;

        UPDATE public.submissions SET
          is_winner = TRUE,
          prize_amount = (v_submission.amount * v_payout_rate * (v_sub_payout_pct / 100.0))
        WHERE id = v_submission.id;

        v_win_count := v_win_count + 1;
      END;
    END IF;
  END LOOP;

  RETURN v_win_count;
END;
$$;

-- Update sync_round_to_history to recalculate winners first if announced,
-- compute 4_set winnings consistently for user_round_history, and NEVER run DELETE
CREATE OR REPLACE FUNCTION public.sync_round_to_history(
    p_round_id UUID,
    p_dealer_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
    v_caller_id UUID;
    v_round RECORD;
    v_is_admin BOOLEAN := FALSE;
    v_sub_count INT := 0;
    v_total_amt NUMERIC := 0;
    v_total_comm NUMERIC := 0;
    v_total_payout NUMERIC := 0;
    v_transferred_amt NUMERIC := 0;
    v_transferred_entries INT := 0;
    v_upstream_comm NUMERIC := 0;
    v_upstream_winnings NUMERIC := 0;
    v_profit NUMERIC := 0;
    v_members_synced INT := 0;
    v_round_history_id UUID;
    v_round_close_date DATE;
    v_set_price NUMERIC := 120.0;
BEGIN
    v_caller_id := COALESCE(auth.uid(), p_dealer_id);
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Not authenticated';
    END IF;

    SELECT * INTO v_round FROM public.lottery_rounds WHERE id = p_round_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', false,
            'message', 'Round not found'
        );
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = v_caller_id AND role IN ('admin', 'superadmin')
    ) INTO v_is_admin;

    IF v_round.dealer_id != v_caller_id AND NOT v_is_admin THEN
        RAISE EXCEPTION 'Unauthorized: You do not own this round';
    END IF;

    -- Recalculate winners atomically before syncing when results are already announced
    IF v_round.is_result_announced = TRUE AND v_round.winning_numbers IS NOT NULL THEN
        PERFORM public.calculate_round_winners(p_round_id);
    END IF;

    v_round_close_date := COALESCE((v_round.close_time AT TIME ZONE 'Asia/Bangkok')::date, v_round.round_date);
    v_set_price := COALESCE(NULLIF((v_round.set_prices->>'4_top')::NUMERIC, 0), 120.0);

    -- Calculate submissions totals (active, non-deleted)
    SELECT
        COUNT(*),
        COALESCE(SUM(amount), 0),
        COALESCE(SUM(commission_amount), 0),
        COALESCE(SUM(
            CASE
                WHEN is_winner = TRUE THEN
                    CASE
                        WHEN bet_type = '4_set' THEN prize_amount * GREATEST(1, FLOOR(COALESCE(amount, 0) / v_set_price))
                        ELSE prize_amount
                    END
                ELSE 0
            END
        ), 0)
    INTO v_sub_count, v_total_amt, v_total_comm, v_total_payout
    FROM public.submissions
    WHERE round_id = p_round_id
      AND COALESCE(is_deleted, FALSE) = FALSE;

    -- Calculate transfer totals
    SELECT COUNT(*) INTO v_transferred_entries
    FROM public.bet_transfers
    WHERE round_id = p_round_id;

    BEGIN
        SELECT out_transferred_amt, out_upstream_comm, out_upstream_win
        INTO v_transferred_amt, v_upstream_comm, v_upstream_winnings
        FROM public.calculate_round_transfers_summary(p_round_id);
    EXCEPTION WHEN OTHERS THEN
        v_transferred_amt := 0;
        v_upstream_comm := 0;
        v_upstream_winnings := 0;
    END;

    v_profit := (v_total_amt - v_total_comm - v_total_payout) + (-v_transferred_amt + v_upstream_comm + v_upstream_winnings);

    -- Upsert round_history
    SELECT id INTO v_round_history_id
    FROM public.round_history
    WHERE round_id = p_round_id
       OR (dealer_id = v_round.dealer_id AND lottery_type = v_round.lottery_type AND round_date = v_round_close_date)
    LIMIT 1;

    IF v_round_history_id IS NOT NULL THEN
        UPDATE public.round_history SET
            round_id = p_round_id,
            lottery_type = v_round.lottery_type,
            lottery_name = COALESCE(v_round.lottery_name, v_round.lottery_type),
            round_date = v_round_close_date,
            open_time = v_round.open_time,
            close_time = v_round.close_time,
            total_entries = v_sub_count,
            total_amount = v_total_amt,
            total_commission = v_total_comm,
            total_payout = v_total_payout,
            transferred_amount = v_transferred_amt,
            transferred_entries = v_transferred_entries,
            upstream_commission = v_upstream_comm,
            upstream_winnings = v_upstream_winnings,
            profit = v_profit,
            winning_numbers = v_round.winning_numbers,
            deleted_at = NULL
        WHERE id = v_round_history_id;
    ELSE
        INSERT INTO public.round_history (
            dealer_id, round_id, lottery_type, lottery_name, round_date,
            open_time, close_time, total_entries, total_amount, total_commission,
            total_payout, transferred_amount, transferred_entries, upstream_commission,
            upstream_winnings, profit, winning_numbers
        ) VALUES (
            v_round.dealer_id, p_round_id, v_round.lottery_type,
            COALESCE(v_round.lottery_name, v_round.lottery_type),
            v_round_close_date, v_round.open_time, v_round.close_time,
            v_sub_count, v_total_amt, v_total_comm, v_total_payout,
            v_transferred_amt, v_transferred_entries, v_upstream_comm,
            v_upstream_winnings, v_profit, v_round.winning_numbers
        ) RETURNING id INTO v_round_history_id;
    END IF;

    -- Non-destructive sync of user_round_history (UPDATE existing rows in place, INSERT missing rows)
    WITH per_user_agg AS (
        SELECT
            s.user_id,
            COUNT(s.id)::INT AS total_entries,
            COALESCE(SUM(s.amount), 0) AS total_amount,
            COALESCE(SUM(s.commission_amount), 0) AS total_commission,
            COALESCE(SUM(
                CASE
                    WHEN s.is_winner = TRUE THEN
                        CASE
                            WHEN s.bet_type = '4_set' THEN s.prize_amount * GREATEST(1, FLOOR(COALESCE(s.amount, 0) / v_set_price))
                            ELSE s.prize_amount
                        END
                    ELSE 0
                END
            ), 0) AS total_winnings
        FROM public.submissions s
        WHERE s.round_id = p_round_id
          AND COALESCE(s.is_deleted, FALSE) = FALSE
        GROUP BY s.user_id
    )
    UPDATE public.user_round_history urh
    SET
        round_id = p_round_id,
        lottery_type = v_round.lottery_type,
        lottery_name = COALESCE(v_round.lottery_name, v_round.lottery_type),
        round_date = v_round_close_date,
        open_time = v_round.open_time,
        close_time = v_round.close_time,
        total_entries = COALESCE(agg.total_entries, 0),
        total_amount = COALESCE(agg.total_amount, 0),
        total_commission = COALESCE(agg.total_commission, 0),
        total_winnings = COALESCE(agg.total_winnings, 0),
        profit_loss = COALESCE(agg.total_winnings, 0) + COALESCE(agg.total_commission, 0) - COALESCE(agg.total_amount, 0),
        winning_numbers = v_round.winning_numbers
    FROM per_user_agg agg
    WHERE urh.user_id = agg.user_id
      AND (
        urh.round_id = p_round_id
        OR (
          urh.round_id IS NULL
          AND urh.dealer_id = v_round.dealer_id
          AND urh.lottery_type = v_round.lottery_type
          AND urh.round_date = v_round_close_date
        )
      );

    -- Zero out any stale user_round_history rows for this round whose submissions were all soft-deleted (no DELETE)
    UPDATE public.user_round_history urh
    SET
        total_entries = 0,
        total_amount = 0,
        total_commission = 0,
        total_winnings = 0,
        profit_loss = 0,
        winning_numbers = v_round.winning_numbers
    WHERE urh.round_id = p_round_id
      AND NOT EXISTS (
        SELECT 1
        FROM public.submissions s
        WHERE s.round_id = p_round_id
          AND s.user_id = urh.user_id
          AND COALESCE(s.is_deleted, FALSE) = FALSE
      );

    INSERT INTO public.user_round_history (
        user_id, dealer_id, round_id, lottery_type, lottery_name, round_date,
        open_time, close_time, total_entries, total_amount, total_commission,
        total_winnings, profit_loss, winning_numbers
    )
    SELECT
        s.user_id,
        v_round.dealer_id,
        p_round_id,
        v_round.lottery_type,
        COALESCE(v_round.lottery_name, v_round.lottery_type),
        v_round_close_date,
        v_round.open_time,
        v_round.close_time,
        COUNT(s.id),
        COALESCE(SUM(s.amount), 0),
        COALESCE(SUM(s.commission_amount), 0),
        COALESCE(SUM(
            CASE
                WHEN s.is_winner = TRUE THEN
                    CASE
                        WHEN s.bet_type = '4_set' THEN s.prize_amount * GREATEST(1, FLOOR(COALESCE(s.amount, 0) / v_set_price))
                        ELSE s.prize_amount
                    END
                ELSE 0
            END
        ), 0),
        COALESCE(SUM(
            CASE
                WHEN s.is_winner = TRUE THEN
                    CASE
                        WHEN s.bet_type = '4_set' THEN s.prize_amount * GREATEST(1, FLOOR(COALESCE(s.amount, 0) / v_set_price))
                        ELSE s.prize_amount
                    END
                ELSE 0
            END
        ), 0) + COALESCE(SUM(s.commission_amount), 0) - COALESCE(SUM(s.amount), 0),
        v_round.winning_numbers
    FROM public.submissions s
    WHERE s.round_id = p_round_id
      AND COALESCE(s.is_deleted, FALSE) = FALSE
      AND NOT EXISTS (
        SELECT 1
        FROM public.user_round_history urh
        WHERE urh.user_id = s.user_id
          AND urh.round_id = p_round_id
      )
    GROUP BY s.user_id;

    SELECT COUNT(DISTINCT user_id) INTO v_members_synced
    FROM public.user_round_history
    WHERE round_id = p_round_id;

    RETURN jsonb_build_object(
        'success', true,
        'round_id', p_round_id,
        'total_amount', v_total_amt,
        'total_commission', v_total_comm,
        'total_payout', v_total_payout,
        'profit', v_profit,
        'members_synced', v_members_synced,
        'message', 'Synchronized round to history successfully'
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.calculate_round_winners(UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_round_to_history(UUID, UUID) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';

-- Restore/recalculate the 2026-12-01 Thai lottery round & history cleanly without deleting any rows
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.lottery_rounds
    WHERE id = '6fba186e-35b9-493d-bd83-effaab2ccc24'
      AND is_result_announced = TRUE
  ) THEN
    PERFORM public.sync_round_to_history(
      '6fba186e-35b9-493d-bd83-effaab2ccc24'::UUID,
      'b35b3ade-7a2f-4e37-b1cd-8a9c522a68e7'::UUID
    );
  END IF;
END $$;
