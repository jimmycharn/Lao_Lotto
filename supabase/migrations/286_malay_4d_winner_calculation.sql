-- ==============================================================================
-- Migration 286: Malaysia 4D Cumulative Multi-Hit Winner Calculation RPC
-- ==============================================================================
-- Handles all 3 Malay providers (malay_magnum, malay_toto, malay_damacai)
-- sharing user_settings.lottery_settings -> 'malay'.
--
-- Supports:
--   - 4_a1 / 4_b1 / 4_c1 (single prize match)
--   - 4_small (cumulative across Prize 1, 2, 3)
--   - 4_big (cumulative across all 23 prizes: A, B, C, 10 Special, 10 Consolation,
--            including duplicate draws in the 23-prize result)
--   - 3_top, 3_tod, 2_top, 2_bottom, run_top, run_bottom (derived from A & B)
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.calculate_malay_round_winners(p_round_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_round public.lottery_rounds%ROWTYPE;
  v_is_admin BOOLEAN := FALSE;
  v_sub RECORD;
  v_win_count INTEGER := 0;

  v_p1 TEXT;
  v_p2 TEXT;
  v_p3 TEXT;
  v_special TEXT[];
  v_consolation TEXT[];
  v_3_top TEXT;
  v_3_top_sorted TEXT;
  v_2_top TEXT;
  v_2_bottom TEXT;

  v_malay_cfg JSONB;
  v_bt_cfg JSONB;
  v_num TEXT;
  v_amt NUMERIC;
  v_explicit_rate NUMERIC;
  v_base_a NUMERIC;
  v_base_b NUMERIC;
  v_base_c NUMERIC;
  v_base_spec NUMERIC;
  v_base_cons NUMERIC;
  v_scale NUMERIC;
  v_prize NUMERIC;
  v_sp TEXT;
  v_cs TEXT;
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

  v_p1 := NULLIF(TRIM(COALESCE(v_round.winning_numbers->>'prize_1', '')), '');
  v_p2 := NULLIF(TRIM(COALESCE(v_round.winning_numbers->>'prize_2', '')), '');
  v_p3 := NULLIF(TRIM(COALESCE(v_round.winning_numbers->>'prize_3', '')), '');

  IF jsonb_typeof(v_round.winning_numbers->'special') = 'array' THEN
    SELECT ARRAY(SELECT TRIM(x) FROM jsonb_array_elements_text(v_round.winning_numbers->'special') AS x WHERE TRIM(x) <> '')
    INTO v_special;
  ELSE
    v_special := ARRAY[]::TEXT[];
  END IF;

  IF jsonb_typeof(v_round.winning_numbers->'consolation') = 'array' THEN
    SELECT ARRAY(SELECT TRIM(x) FROM jsonb_array_elements_text(v_round.winning_numbers->'consolation') AS x WHERE TRIM(x) <> '')
    INTO v_consolation;
  ELSE
    v_consolation := ARRAY[]::TEXT[];
  END IF;

  v_3_top := COALESCE(
    NULLIF(TRIM(COALESCE(v_round.winning_numbers->>'3_top', '')), ''),
    CASE WHEN length(v_p1) = 4 THEN substring(v_p1 from 2 for 3) ELSE NULL END
  );
  v_2_top := COALESCE(
    NULLIF(TRIM(COALESCE(v_round.winning_numbers->>'2_top', '')), ''),
    CASE WHEN length(v_p1) = 4 THEN substring(v_p1 from 3 for 2) ELSE NULL END
  );
  v_2_bottom := COALESCE(
    NULLIF(TRIM(COALESCE(v_round.winning_numbers->>'2_bottom', '')), ''),
    CASE WHEN length(v_p2) = 4 THEN substring(v_p2 from 3 for 2) ELSE NULL END
  );

  IF v_3_top IS NOT NULL THEN
    SELECT string_agg(ch, '' ORDER BY ch) INTO v_3_top_sorted
    FROM unnest(string_to_array(v_3_top, NULL)) AS ch;
  END IF;

  -- Reset existing winners for this round
  UPDATE public.submissions
  SET is_winner = FALSE, prize_amount = 0
  WHERE round_id = p_round_id
    AND COALESCE(is_deleted, FALSE) = FALSE
    AND (is_winner = TRUE OR COALESCE(prize_amount, 0) <> 0);

  FOR v_sub IN
    SELECT s.*, us.lottery_settings
    FROM public.submissions s
    LEFT JOIN public.user_settings us
      ON us.user_id = s.user_id AND us.dealer_id = v_round.dealer_id
    WHERE s.round_id = p_round_id
      AND COALESCE(s.is_deleted, FALSE) = FALSE
  LOOP
    v_num := TRIM(COALESCE(v_sub.numbers, ''));
    v_amt := COALESCE(v_sub.amount, 0);
    v_prize := 0;

    IF v_num = '' OR v_amt <= 0 THEN
      CONTINUE;
    END IF;

    v_malay_cfg := COALESCE(v_sub.lottery_settings->'malay', '{}'::jsonb);
    v_bt_cfg := COALESCE(v_malay_cfg->v_sub.bet_type, '{}'::jsonb);
    v_explicit_rate := CASE WHEN COALESCE(v_sub.payout_rate, 0) > 0 THEN v_sub.payout_rate ELSE NULL END;

    -- 1. Single-prize 4D (A1 / B1 / C1)
    IF v_sub.bet_type = '4_a1' AND v_p1 IS NOT NULL AND v_num = v_p1 THEN
      v_prize := v_amt * COALESCE(v_explicit_rate, NULLIF((v_bt_cfg->>'payout')::NUMERIC, 0), 4500);
    ELSIF v_sub.bet_type = '4_b1' AND v_p2 IS NOT NULL AND v_num = v_p2 THEN
      v_prize := v_amt * COALESCE(v_explicit_rate, NULLIF((v_bt_cfg->>'payout')::NUMERIC, 0), 4500);
    ELSIF v_sub.bet_type = '4_c1' AND v_p3 IS NOT NULL AND v_num = v_p3 THEN
      v_prize := v_amt * COALESCE(v_explicit_rate, NULLIF((v_bt_cfg->>'payout')::NUMERIC, 0), 4500);

    -- 2. 4 ตัวเล็ก (ล) — cumulative across A, B, C
    ELSIF v_sub.bet_type = '4_small' THEN
      v_base_a := COALESCE(NULLIF((v_bt_cfg->>'payout_a')::NUMERIC, 0), NULLIF((v_bt_cfg->>'payout')::NUMERIC, 0), 3000);
      v_base_b := COALESCE(NULLIF((v_bt_cfg->>'payout_b')::NUMERIC, 0), 2000);
      v_base_c := COALESCE(NULLIF((v_bt_cfg->>'payout_c')::NUMERIC, 0), 1000);
      v_scale := CASE WHEN v_explicit_rate IS NOT NULL AND v_base_a > 0 THEN v_explicit_rate / v_base_a ELSE 1 END;

      IF v_p1 IS NOT NULL AND v_num = v_p1 THEN v_prize := v_prize + (v_amt * v_base_a * v_scale); END IF;
      IF v_p2 IS NOT NULL AND v_num = v_p2 THEN v_prize := v_prize + (v_amt * v_base_b * v_scale); END IF;
      IF v_p3 IS NOT NULL AND v_num = v_p3 THEN v_prize := v_prize + (v_amt * v_base_c * v_scale); END IF;

    -- 3. 4 ตัวใหญ่ (ญ) — cumulative across ALL 23 prizes
    ELSIF v_sub.bet_type = '4_big' THEN
      v_base_a := COALESCE(NULLIF((v_bt_cfg->>'payout_a')::NUMERIC, 0), NULLIF((v_bt_cfg->>'payout')::NUMERIC, 0), 2000);
      v_base_b := COALESCE(NULLIF((v_bt_cfg->>'payout_b')::NUMERIC, 0), 1000);
      v_base_c := COALESCE(NULLIF((v_bt_cfg->>'payout_c')::NUMERIC, 0), 500);
      v_base_spec := COALESCE(NULLIF((v_bt_cfg->>'payout_special')::NUMERIC, 0), 250);
      v_base_cons := COALESCE(NULLIF((v_bt_cfg->>'payout_consolation')::NUMERIC, 0), 75);
      v_scale := CASE WHEN v_explicit_rate IS NOT NULL AND v_base_a > 0 THEN v_explicit_rate / v_base_a ELSE 1 END;

      IF v_p1 IS NOT NULL AND v_num = v_p1 THEN v_prize := v_prize + (v_amt * v_base_a * v_scale); END IF;
      IF v_p2 IS NOT NULL AND v_num = v_p2 THEN v_prize := v_prize + (v_amt * v_base_b * v_scale); END IF;
      IF v_p3 IS NOT NULL AND v_num = v_p3 THEN v_prize := v_prize + (v_amt * v_base_c * v_scale); END IF;

      FOREACH v_sp IN ARRAY COALESCE(v_special, ARRAY[]::TEXT[]) LOOP
        IF v_num = v_sp THEN
          v_prize := v_prize + (v_amt * v_base_spec * v_scale);
        END IF;
      END LOOP;

      FOREACH v_cs IN ARRAY COALESCE(v_consolation, ARRAY[]::TEXT[]) LOOP
        IF v_num = v_cs THEN
          v_prize := v_prize + (v_amt * v_base_cons * v_scale);
        END IF;
      END LOOP;

    -- 4. Lao/Thai-style 3D / 2D / 1D / Float (no 3_bottom)
    ELSIF v_sub.bet_type IN ('3_top', '3_straight') AND v_3_top IS NOT NULL AND v_num = v_3_top THEN
      v_prize := v_amt * COALESCE(v_explicit_rate, NULLIF((v_bt_cfg->>'payout')::NUMERIC, 0), 550);
    ELSIF v_sub.bet_type IN ('3_tod', '3_tod_single') AND v_3_top_sorted IS NOT NULL AND length(v_num) = 3 THEN
      IF (SELECT string_agg(ch, '' ORDER BY ch) FROM unnest(string_to_array(v_num, NULL)) AS ch) = v_3_top_sorted THEN
        v_prize := v_amt * COALESCE(v_explicit_rate, NULLIF((v_bt_cfg->>'payout')::NUMERIC, 0), 100);
      END IF;
    ELSIF v_sub.bet_type IN ('2_top', '2_back') AND v_2_top IS NOT NULL AND v_num = v_2_top THEN
      v_prize := v_amt * COALESCE(v_explicit_rate, NULLIF((v_bt_cfg->>'payout')::NUMERIC, 0), 70);
    ELSIF v_sub.bet_type IN ('2_front', '2_front_single') AND v_3_top IS NOT NULL AND length(v_3_top) = 3 AND v_num = substring(v_3_top from 1 for 2) THEN
      v_prize := v_amt * COALESCE(v_explicit_rate, NULLIF((COALESCE(v_malay_cfg->'2_front', '{}'::jsonb)->>'payout')::NUMERIC, 0), 70);
    ELSIF v_sub.bet_type IN ('2_center', '2_spread', '2_tang') AND v_3_top IS NOT NULL AND length(v_3_top) = 3 AND v_num = (substring(v_3_top from 1 for 1) || substring(v_3_top from 3 for 1)) THEN
      v_prize := v_amt * COALESCE(v_explicit_rate, NULLIF((COALESCE(v_malay_cfg->'2_center', '{}'::jsonb)->>'payout')::NUMERIC, 0), 70);
    ELSIF v_sub.bet_type IN ('2_run', '2_teng', '2_have') AND v_3_top IS NOT NULL AND length(v_3_top) = 3 AND length(v_num) = 2 THEN
      IF (
        (substring(v_num from 1 for 1) = substring(v_num from 2 for 1) AND (length(v_3_top) - length(replace(v_3_top, substring(v_num from 1 for 1), ''))) >= 2)
        OR (substring(v_num from 1 for 1) <> substring(v_num from 2 for 1) AND position(substring(v_num from 1 for 1) IN v_3_top) > 0 AND position(substring(v_num from 2 for 1) IN v_3_top) > 0)
      ) THEN
        v_prize := v_amt * COALESCE(v_explicit_rate, NULLIF((COALESCE(v_malay_cfg->'2_run', '{}'::jsonb)->>'payout')::NUMERIC, 0), 10);
      END IF;
    ELSIF v_sub.bet_type = '2_bottom' AND v_2_bottom IS NOT NULL AND v_num = v_2_bottom THEN
      v_prize := v_amt * COALESCE(v_explicit_rate, NULLIF((v_bt_cfg->>'payout')::NUMERIC, 0), 70);
    ELSIF v_sub.bet_type = 'run_top' AND v_3_top IS NOT NULL AND length(v_num) = 1 AND position(v_num IN v_3_top) > 0 THEN
      v_prize := v_amt * COALESCE(v_explicit_rate, NULLIF((v_bt_cfg->>'payout')::NUMERIC, 0), 3.2);
    ELSIF v_sub.bet_type = 'run_bottom' AND v_2_bottom IS NOT NULL AND length(v_num) = 1 AND position(v_num IN v_2_bottom) > 0 THEN
      v_prize := v_amt * COALESCE(v_explicit_rate, NULLIF((v_bt_cfg->>'payout')::NUMERIC, 0), 4.2);
    ELSIF v_sub.bet_type = 'front_top_1' AND v_3_top IS NOT NULL AND length(v_3_top) = 3 AND v_num = substring(v_3_top from 1 for 1) THEN
      v_prize := v_amt * COALESCE(v_explicit_rate, NULLIF((COALESCE(v_malay_cfg->'pak_top', '{}'::jsonb)->>'payout')::NUMERIC, 0), 8);
    ELSIF v_sub.bet_type = 'middle_top_1' AND v_3_top IS NOT NULL AND length(v_3_top) = 3 AND v_num = substring(v_3_top from 2 for 1) THEN
      v_prize := v_amt * COALESCE(v_explicit_rate, NULLIF((COALESCE(v_malay_cfg->'pak_top', '{}'::jsonb)->>'payout')::NUMERIC, 0), 8);
    ELSIF v_sub.bet_type IN ('back_top_1', 'pak_top') AND v_3_top IS NOT NULL AND length(v_3_top) = 3 AND v_num = substring(v_3_top from 3 for 1) THEN
      v_prize := v_amt * COALESCE(v_explicit_rate, NULLIF((COALESCE(v_malay_cfg->'pak_top', '{}'::jsonb)->>'payout')::NUMERIC, 0), 8);
    ELSIF v_sub.bet_type = 'front_bottom_1' AND v_2_bottom IS NOT NULL AND length(v_2_bottom) = 2 AND v_num = substring(v_2_bottom from 1 for 1) THEN
      v_prize := v_amt * COALESCE(v_explicit_rate, NULLIF((COALESCE(v_malay_cfg->'pak_bottom', '{}'::jsonb)->>'payout')::NUMERIC, 0), 6);
    ELSIF v_sub.bet_type IN ('back_bottom_1', 'pak_bottom') AND v_2_bottom IS NOT NULL AND length(v_2_bottom) = 2 AND v_num = substring(v_2_bottom from 2 for 1) THEN
      v_prize := v_amt * COALESCE(v_explicit_rate, NULLIF((COALESCE(v_malay_cfg->'pak_bottom', '{}'::jsonb)->>'payout')::NUMERIC, 0), 6);
    ELSIF v_sub.bet_type = '4_float' AND v_3_top IS NOT NULL AND length(v_3_top) = 3 AND length(v_num) = 4 AND public.check_float_digits(v_3_top, v_num) THEN
      v_prize := v_amt * COALESCE(v_explicit_rate, NULLIF((v_bt_cfg->>'payout')::NUMERIC, 0), 20);
    ELSIF v_sub.bet_type = '5_float' AND v_3_top IS NOT NULL AND length(v_3_top) = 3 AND length(v_num) = 5 AND public.check_float_digits(v_3_top, v_num) THEN
      v_prize := v_amt * COALESCE(v_explicit_rate, NULLIF((v_bt_cfg->>'payout')::NUMERIC, 0), 10);
    END IF;

    IF v_prize > 0 THEN
      UPDATE public.submissions
      SET is_winner = TRUE, prize_amount = v_prize
      WHERE id = v_sub.id;
      v_win_count := v_win_count + 1;
    END IF;
  END LOOP;

  RETURN v_win_count;
END;
$$;

GRANT EXECUTE ON FUNCTION public.calculate_malay_round_winners(UUID) TO authenticated;
NOTIFY pgrst, 'reload schema';
