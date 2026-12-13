-- ==============================================================================
-- Migration 288: Update get_round_header_summary RPC for Malaysia 4D ('malay')
-- ==============================================================================
-- Maps malay_magnum, malay_toto, malay_damacai, malay -> lottery_settings->'malay'
-- so collapsed round cards compute accurate commission & payout totals.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.get_round_header_summary(p_round_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_round public.lottery_rounds%ROWTYPE;
  v_is_admin BOOLEAN := FALSE;
  v_lottery_key TEXT;
  v_default_set_price NUMERIC := 120.0;
  v_is_announced BOOLEAN := FALSE;
  v_total_rows INT := 0;
  v_active_count INT := 0;
  v_total_bet NUMERIC := 0;
  v_total_commission NUMERIC := 0;
  v_total_win NUMERIC := 0;
BEGIN
  SELECT * INTO v_round FROM public.lottery_rounds WHERE id = p_round_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'round_id', p_round_id,
      'total_rows', 0,
      'active_count', 0,
      'total_bet', 0,
      'total_commission', 0,
      'total_win', 0
    );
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

  v_lottery_key := CASE
    WHEN v_round.lottery_type = 'thai' THEN 'thai'
    WHEN v_round.lottery_type IN ('lao', 'hanoi') THEN 'lao'
    WHEN v_round.lottery_type = 'stock' THEN 'stock'
    WHEN v_round.lottery_type IN ('malay_magnum', 'malay_toto', 'malay_damacai', 'malay') THEN 'malay'
    ELSE 'thai'
  END;

  v_default_set_price := COALESCE(NULLIF((v_round.set_prices->>'4_top')::NUMERIC, 0), 120.0);
  v_is_announced := (v_round.is_result_announced = TRUE AND v_round.winning_numbers IS NOT NULL);

  SELECT
    COUNT(*)::INT,
    COUNT(*) FILTER (WHERE COALESCE(s.is_deleted, FALSE) = FALSE)::INT,
    COALESCE(SUM(CASE WHEN COALESCE(s.is_deleted, FALSE) = FALSE THEN COALESCE(s.amount, 0) ELSE 0 END), 0),
    COALESCE(SUM(
      CASE
        WHEN COALESCE(s.is_deleted, FALSE) = FALSE THEN
          CASE
            WHEN s.bet_type IN ('4_set', '4_top') THEN
              CASE
                WHEN COALESCE((cfg.bt_json->>'isSet')::BOOLEAN, FALSE) = TRUE
                  AND (cfg.bt_json->>'commission') IS NOT NULL
                THEN
                  FLOOR(COALESCE(s.amount, 0) / COALESCE(NULLIF((cfg.bt_json->>'setPrice')::NUMERIC, 0), v_default_set_price))
                  * (cfg.bt_json->>'commission')::NUMERIC
                ELSE
                  FLOOR(COALESCE(s.amount, 0) / v_default_set_price) * 25.0
              END
            WHEN (cfg.bt_json->>'commission') IS NOT NULL THEN
              CASE
                WHEN COALESCE((cfg.bt_json->>'isFixed')::BOOLEAN, FALSE) = TRUE
                THEN (cfg.bt_json->>'commission')::NUMERIC
                ELSE COALESCE(s.amount, 0) * ((cfg.bt_json->>'commission')::NUMERIC / 100.0)
              END
            ELSE
              COALESCE(s.amount, 0) * (
                CASE
                  WHEN v_lottery_key = 'lao' THEN
                    CASE
                      WHEN cfg.normalized_bt IN ('run_top', 'run_bottom') THEN 10.0
                      WHEN cfg.normalized_bt IN ('4_top', '4_set') THEN 25.0
                      ELSE 20.0
                    END
                  WHEN v_lottery_key = 'malay' THEN
                    CASE
                      WHEN cfg.normalized_bt IN ('run_top', 'run_bottom') THEN 10.0
                      WHEN cfg.normalized_bt IN ('4_a1', '4_b1', '4_c1', '4_small', '4_big') THEN 15.0
                      ELSE 20.0
                    END
                  ELSE
                    CASE
                      WHEN cfg.normalized_bt IN ('run_top', 'run_bottom') THEN 10.0
                      WHEN cfg.normalized_bt IN ('3_top', '3_straight') THEN 30.0
                      ELSE 15.0
                    END
                END / 100.0
              )
          END
        ELSE 0
      END
    ), 0),
    COALESCE(SUM(
      CASE
        WHEN COALESCE(s.is_deleted, FALSE) = FALSE AND v_is_announced AND s.is_winner = TRUE THEN
          CASE
            WHEN s.bet_type = '4_set'
            THEN COALESCE(s.prize_amount, 0) * GREATEST(1, FLOOR(COALESCE(s.amount, 0) / v_default_set_price))
            ELSE COALESCE(s.prize_amount, 0)
          END
        ELSE 0
      END
    ), 0)
  INTO v_total_rows, v_active_count, v_total_bet, v_total_commission, v_total_win
  FROM public.submissions s
  LEFT JOIN public.user_settings us
    ON us.user_id = s.user_id AND us.dealer_id = v_round.dealer_id
  CROSS JOIN LATERAL (
    SELECT
      normalized_bt,
      CASE
        WHEN v_lottery_key = 'lao' AND mapped_bt = '3_top' THEN '3_straight'
        WHEN v_lottery_key = 'lao' AND mapped_bt = '3_tod' THEN '3_tod_single'
        ELSE mapped_bt
      END AS settings_key,
      (us.lottery_settings -> v_lottery_key -> (
        CASE
          WHEN v_lottery_key = 'lao' AND mapped_bt = '3_top' THEN '3_straight'
          WHEN v_lottery_key = 'lao' AND mapped_bt = '3_tod' THEN '3_tod_single'
          ELSE mapped_bt
        END
      )) AS bt_json
    FROM (
      SELECT
        normalized_bt,
        CASE normalized_bt
          WHEN 'front_top_1' THEN 'pak_top'
          WHEN 'middle_top_1' THEN 'pak_top'
          WHEN 'back_top_1' THEN 'pak_top'
          WHEN 'front_bottom_1' THEN 'pak_bottom'
          WHEN 'back_bottom_1' THEN 'pak_bottom'
          ELSE normalized_bt
        END AS mapped_bt
      FROM (
        SELECT CASE s.bet_type
          WHEN '2_spread' THEN '2_center'
          WHEN '2_tang' THEN '2_center'
          WHEN '2_teng' THEN '2_run'
          WHEN '2_have' THEN '2_run'
          WHEN '2_back' THEN '2_top'
          WHEN '2_front_single' THEN '2_front'
          ELSE s.bet_type
        END AS normalized_bt
      ) norm
    ) mp
  ) cfg
  WHERE s.round_id = p_round_id;

  RETURN jsonb_build_object(
    'round_id', p_round_id,
    'total_rows', v_total_rows,
    'active_count', v_active_count,
    'total_bet', ROUND(v_total_bet),
    'total_commission', ROUND(v_total_commission),
    'total_win', ROUND(v_total_win)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_round_header_summary(UUID) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
