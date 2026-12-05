-- Migration: 275_backfill_charged_credit_from_transactions.sql
-- Description:
-- 1. Backfill lottery_rounds.charged_credit_amount from net credit_transactions ('deduction' - 'refund')
--    for existing rounds created/billed before charged_credit_amount column existed or populated by RPCs that did not write it.
-- 2. Update superadmin_get_dealer_rounds & superadmin_recalculate_round_result_and_fee to fall back to credit_transactions
--    whenever lr.charged_credit_amount is 0 so previously deducted rounds never display 0 or get double-charged.

-- 1. Backfill existing rounds safely
UPDATE public.lottery_rounds lr
SET charged_credit_amount = ROUND(ct.net_charged, 2)
FROM (
    SELECT
        reference_id,
        GREATEST(0, COALESCE(SUM(
            CASE
                WHEN transaction_type = 'deduction' THEN ABS(amount)
                WHEN transaction_type = 'refund' THEN -ABS(amount)
                ELSE 0
            END
        ), 0)) AS net_charged
    FROM public.credit_transactions
    WHERE reference_type = 'round'
      AND reference_id IS NOT NULL
      AND transaction_type IN ('deduction', 'refund')
    GROUP BY reference_id
) ct
WHERE lr.id = ct.reference_id
  AND COALESCE(lr.charged_credit_amount, 0) = 0
  AND ct.net_charged > 0;

-- 2. Update superadmin_get_dealer_rounds with credit_transactions fallback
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
    LEFT JOIN LATERAL public.calculate_round_transfers_summary(lr.id) bt ON TRUE
    LEFT JOIN public.round_history rh ON rh.round_id = lr.id
    WHERE (p_dealer_id IS NULL OR lr.dealer_id = p_dealer_id)
    ORDER BY lr.close_time DESC, lr.round_date DESC, lr.created_at DESC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.superadmin_get_dealer_rounds(UUID) TO authenticated;

-- 3. Update superadmin_recalculate_round_result_and_fee to fall back to credit_transactions when charged_credit_amount is 0
DROP FUNCTION IF EXISTS public.superadmin_recalculate_round_result_and_fee(UUID, JSONB, BOOLEAN, BOOLEAN);

CREATE OR REPLACE FUNCTION public.superadmin_recalculate_round_result_and_fee(
    p_round_id UUID,
    p_winning_numbers JSONB DEFAULT NULL,
    p_recalculate_fee BOOLEAN DEFAULT TRUE,
    p_block_if_insufficient BOOLEAN DEFAULT TRUE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
    v_admin_id UUID := auth.uid();
    v_round RECORD;
    v_win_count INT := 0;
    v_total_amt NUMERIC := 0;
    v_total_comm NUMERIC := 0;
    v_total_payout NUMERIC := 0;
    v_transferred_amt NUMERIC := 0;
    v_upstream_comm NUMERIC := 0;
    v_upstream_win NUMERIC := 0;
    v_net_profit NUMERIC := 0;
    v_sub RECORD;
    v_billing_model TEXT;
    v_profit_rate NUMERIC := 0;
    v_percent_rate NUMERIC := 0;
    v_min_amt NUMERIC := 0;
    v_min_ded NUMERIC := 0;
    v_max_ded NUMERIC := 100000;
    v_expected_fee NUMERIC := 0;
    v_already_charged NUMERIC := 0;
    v_tx_charged NUMERIC := 0;
    v_diff NUMERIC := 0;
    v_credit RECORD;
    v_curr_balance NUMERIC := 0;
    v_curr_debt NUMERIC := 0;
    v_new_balance NUMERIC := 0;
    v_new_debt NUMERIC := 0;
    v_shortfall NUMERIC := 0;
    v_refund_amt NUMERIC := 0;
    v_debt_offset NUMERIC := 0;
    v_should_block BOOLEAN := FALSE;
    v_new_blocked BOOLEAN := FALSE;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE profiles.id = v_admin_id AND profiles.role IN ('admin', 'superadmin')
    ) THEN
        RAISE EXCEPTION 'Unauthorized: Only superadmins can recalculate rounds';
    END IF;

    SELECT * INTO v_round FROM public.lottery_rounds WHERE id = p_round_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Round not found';
    END IF;

    IF p_winning_numbers IS NOT NULL THEN
        UPDATE public.lottery_rounds
        SET
            winning_numbers = p_winning_numbers,
            is_result_announced = TRUE,
            status = 'announced',
            updated_at = NOW()
        WHERE id = p_round_id;

        SELECT * INTO v_round FROM public.lottery_rounds WHERE id = p_round_id;
    END IF;

    SELECT COALESCE(public.calculate_round_winners(p_round_id), 0) INTO v_win_count;

    SELECT
        COALESCE(SUM(amount), 0),
        COALESCE(SUM(commission_amount), 0),
        COALESCE(SUM(
            CASE
                WHEN is_winner = TRUE THEN
                    CASE
                        WHEN bet_type = '4_set' THEN COALESCE(prize_amount, 0) * GREATEST(1, FLOOR(COALESCE(amount, 0) / 120.0))
                        ELSE COALESCE(prize_amount, 0)
                    END
                ELSE 0
            END
        ), 0)
    INTO v_total_amt, v_total_comm, v_total_payout
    FROM public.submissions
    WHERE round_id = p_round_id
      AND COALESCE(is_deleted, FALSE) = FALSE;

    BEGIN
        SELECT out_transferred_amt, out_upstream_comm, out_upstream_win
        INTO v_transferred_amt, v_upstream_comm, v_upstream_win
        FROM public.calculate_round_transfers_summary(p_round_id);
    EXCEPTION WHEN OTHERS THEN
        v_transferred_amt := 0;
        v_upstream_comm := 0;
        v_upstream_win := 0;
    END;

    v_net_profit := (v_total_amt - v_total_comm - v_total_payout)
        + (-COALESCE(v_transferred_amt, 0) + COALESCE(v_upstream_comm, 0) + COALESCE(v_upstream_win, 0));

    IF EXISTS (SELECT 1 FROM public.round_history WHERE round_id = p_round_id) THEN
        UPDATE public.round_history
        SET
            total_amount = v_total_amt,
            total_commission = v_total_comm,
            total_payout = v_total_payout,
            transferred_amount = COALESCE(v_transferred_amt, 0),
            upstream_commission = COALESCE(v_upstream_comm, 0),
            upstream_winnings = COALESCE(v_upstream_win, 0),
            profit = v_net_profit,
            winning_numbers = v_round.winning_numbers
        WHERE round_id = p_round_id;

        UPDATE public.user_round_history urh
        SET
            total_winnings = agg.total_win,
            profit_loss = agg.total_win + agg.total_comm - agg.total_amt,
            winning_numbers = v_round.winning_numbers
        FROM (
            SELECT
                s.user_id,
                COALESCE(SUM(s.amount), 0) AS total_amt,
                COALESCE(SUM(s.commission_amount), 0) AS total_comm,
                COALESCE(SUM(CASE WHEN s.is_winner = TRUE THEN s.prize_amount ELSE 0 END), 0) AS total_win
            FROM public.submissions s
            WHERE s.round_id = p_round_id
              AND COALESCE(s.is_deleted, FALSE) = FALSE
            GROUP BY s.user_id
        ) agg
        WHERE urh.round_id = p_round_id
          AND urh.user_id = agg.user_id;
    END IF;

    v_already_charged := COALESCE(v_round.charged_credit_amount, 0);
    IF v_already_charged <= 0 THEN
        SELECT ROUND(GREATEST(0, COALESCE(SUM(
            CASE
                WHEN transaction_type = 'deduction' THEN ABS(amount)
                WHEN transaction_type = 'refund' THEN -ABS(amount)
                ELSE 0
            END
        ), 0)), 2)
        INTO v_tx_charged
        FROM public.credit_transactions
        WHERE reference_type = 'round'
          AND reference_id = p_round_id
          AND transaction_type IN ('deduction', 'refund');

        IF COALESCE(v_tx_charged, 0) > 0 THEN
            v_already_charged := v_tx_charged;
        END IF;
    END IF;

    IF p_recalculate_fee THEN
        SELECT
            COALESCE(sp.billing_model, ds.billing_model) AS billing_model,
            COALESCE(sp.profit_percentage_rate, 0) AS profit_rate,
            COALESCE(sp.percentage_rate, 0) AS percent_rate,
            COALESCE(sp.min_amount_before_charge, 0) AS min_amt,
            COALESCE(sp.min_deduction, 0) AS min_ded,
            COALESCE(sp.max_deduction, 100000) AS max_ded
        INTO v_sub
        FROM public.dealer_subscriptions ds
        LEFT JOIN public.subscription_packages sp ON sp.id = ds.package_id
        WHERE ds.dealer_id = v_round.dealer_id
          AND ds.status IN ('active', 'trial')
        ORDER BY ds.created_at DESC
        LIMIT 1;

        IF FOUND THEN
            v_billing_model := v_sub.billing_model;
            v_profit_rate := COALESCE(v_sub.profit_rate, 0);
            v_percent_rate := COALESCE(v_sub.percent_rate, 0);
            v_min_amt := COALESCE(v_sub.min_amt, 0);
            v_min_ded := COALESCE(v_sub.min_ded, 0);
            v_max_ded := COALESCE(v_sub.max_ded, 100000);

            IF v_billing_model = 'profit_percentage' THEN
                IF v_net_profit > 0 AND v_profit_rate > 0 THEN
                    v_expected_fee := ROUND(v_net_profit * (v_profit_rate / 100.0), 2);
                    IF v_expected_fee > 0 AND v_expected_fee < v_min_ded THEN
                        v_expected_fee := v_min_ded;
                    END IF;
                    IF v_expected_fee > v_max_ded THEN
                        v_expected_fee := v_max_ded;
                    END IF;
                ELSE
                    v_expected_fee := 0;
                END IF;
            ELSIF v_billing_model = 'percentage' THEN
                IF v_total_amt >= v_min_amt AND v_percent_rate > 0 THEN
                    v_expected_fee := ROUND(v_total_amt * (v_percent_rate / 100.0), 2);
                    IF v_expected_fee > 0 AND v_expected_fee < v_min_ded THEN
                        v_expected_fee := v_min_ded;
                    END IF;
                    IF v_expected_fee > v_max_ded THEN
                        v_expected_fee := v_max_ded;
                    END IF;
                ELSE
                    v_expected_fee := 0;
                END IF;
            ELSE
                v_expected_fee := v_already_charged;
            END IF;

            v_diff := ROUND(v_expected_fee - v_already_charged, 2);

            IF v_diff != 0 THEN
                SELECT balance, outstanding_debt, is_blocked, blocked_reason, blocked_at
                INTO v_credit
                FROM public.dealer_credits
                WHERE dealer_id = v_round.dealer_id
                FOR UPDATE;

                IF FOUND THEN
                    v_curr_balance := COALESCE(v_credit.balance, 0);
                    v_curr_debt := COALESCE(v_credit.outstanding_debt, 0);
                    v_new_blocked := COALESCE(v_credit.is_blocked, FALSE);

                    IF v_diff > 0 THEN
                        IF v_curr_balance >= v_diff THEN
                            v_new_balance := v_curr_balance - v_diff;
                            v_new_debt := v_curr_debt;
                            v_shortfall := 0;
                        ELSE
                            v_shortfall := ROUND(v_diff - GREATEST(v_curr_balance, 0), 2);
                            v_new_balance := CASE WHEN v_curr_balance > 0 THEN 0 ELSE v_curr_balance END;
                            v_new_debt := ROUND(v_curr_debt + v_shortfall, 2);
                            IF v_shortfall > 0 AND COALESCE(p_block_if_insufficient, TRUE) THEN
                                v_should_block := TRUE;
                                v_new_blocked := TRUE;
                            END IF;
                        END IF;
                    ELSE
                        v_refund_amt := ABS(v_diff);
                        v_debt_offset := LEAST(v_curr_debt, v_refund_amt);
                        v_new_debt := ROUND(v_curr_debt - v_debt_offset, 2);
                        v_new_balance := ROUND(v_curr_balance + (v_refund_amt - v_debt_offset), 2);

                        IF v_new_debt <= 0 AND v_credit.is_blocked = TRUE
                           AND v_credit.blocked_reason IN ('insufficient_credit', 'fee_adjustment_shortfall')
                           AND v_new_balance > 0 THEN
                            v_new_blocked := FALSE;
                        END IF;
                    END IF;

                    UPDATE public.dealer_credits
                    SET
                        balance = v_new_balance,
                        outstanding_debt = v_new_debt,
                        is_blocked = v_new_blocked,
                        blocked_reason = CASE
                            WHEN v_should_block THEN 'fee_adjustment_shortfall'
                            WHEN NOT v_new_blocked THEN NULL
                            ELSE blocked_reason
                        END,
                        blocked_at = CASE
                            WHEN v_should_block THEN NOW()
                            WHEN NOT v_new_blocked THEN NULL
                            ELSE blocked_at
                        END,
                        updated_at = NOW()
                    WHERE dealer_id = v_round.dealer_id;

                    INSERT INTO public.credit_transactions (
                        dealer_id,
                        transaction_type,
                        amount,
                        balance_after,
                        reference_type,
                        reference_id,
                        performed_by,
                        description,
                        metadata
                    ) VALUES (
                        v_round.dealer_id,
                        CASE WHEN v_diff > 0 THEN 'deduction' ELSE 'refund' END,
                        -v_diff,
                        v_new_balance,
                        'round',
                        p_round_id,
                        v_admin_id,
                        CASE
                            WHEN v_diff > 0 AND v_shortfall > 0 THEN
                                format('หักส่วนต่างค่าบริการหลังตรวจผล (เดิม ฿%s -> จริง ฿%s) - เครดิตไม่พอ ค้างชำระเพิ่ม ฿%s', v_already_charged, v_expected_fee, v_shortfall)
                            WHEN v_diff > 0 THEN
                                format('หักส่วนต่างค่าบริการหลังตรวจผล (เดิม ฿%s -> จริง ฿%s)', v_already_charged, v_expected_fee)
                            ELSE
                                format('คืนส่วนต่างค่าบริการหลังตรวจผล (เดิม ฿%s -> จริง ฿%s)', v_already_charged, v_expected_fee)
                        END,
                        jsonb_build_object(
                            'type', CASE WHEN v_billing_model = 'profit_percentage' THEN 'profit_percentage_deduction' ELSE 'percentage_adjustment' END,
                            'profit', v_net_profit,
                            'profitPercentageRate', v_profit_rate,
                            'adjusted_from', v_already_charged,
                            'expected_fee', v_expected_fee,
                            'fee_diff', v_diff,
                            'shortfall_added_to_debt', v_shortfall,
                            'outstanding_debt_after', v_new_debt,
                            'auto_blocked', v_should_block
                        )
                    );

                    UPDATE public.lottery_rounds
                    SET charged_credit_amount = v_expected_fee
                    WHERE id = p_round_id;

                    IF v_diff > 0 THEN
                        BEGIN
                            PERFORM public.process_dealer_referral_commission(
                                v_round.dealer_id,
                                p_round_id,
                                v_round.lottery_type,
                                v_diff
                            );
                        EXCEPTION WHEN OTHERS THEN
                            NULL;
                        END;
                    END IF;
                END IF;
            END IF;
        END IF;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'round_id', p_round_id,
        'win_count', v_win_count,
        'total_payout', v_total_payout,
        'net_profit', v_net_profit,
        'already_charged', v_already_charged,
        'expected_fee', COALESCE(v_expected_fee, v_already_charged),
        'fee_diff', COALESCE(v_diff, 0),
        'shortfall', COALESCE(v_shortfall, 0),
        'new_balance', COALESCE(v_new_balance, v_curr_balance, 0),
        'new_debt', COALESCE(v_new_debt, v_curr_debt, 0),
        'is_blocked', COALESCE(v_new_blocked, FALSE)
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.superadmin_recalculate_round_result_and_fee(UUID, JSONB, BOOLEAN, BOOLEAN) TO authenticated;

NOTIFY pgrst, 'reload schema';
