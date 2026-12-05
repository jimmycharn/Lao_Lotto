-- Migration: 274_shortfall_debt_and_auto_block.sql
-- Description:
-- 1. Fix double-deduction bug between dealer_credits.balance and outstanding_debt.
-- 2. Update superadmin_recalculate_round_result_and_fee to accept p_block_if_insufficient (default TRUE),
--    clamp balance >= 0 when transferring shortfall to outstanding_debt, and optionally block dealer until debt is cleared.
-- 3. Update add_dealer_credit so top-ups automatically settle outstanding_debt first and only unblock when debt reaches 0.

-- 0. Ensure required prerequisite columns exist (in case migration 106/114 was skipped)
ALTER TABLE public.lottery_rounds
ADD COLUMN IF NOT EXISTS charged_credit_amount DECIMAL(12,2) DEFAULT 0;

ALTER TABLE public.dealer_credits
ADD COLUMN IF NOT EXISTS outstanding_debt DECIMAL(15,2) DEFAULT 0;

-- 1. Update superadmin_recalculate_round_result_and_fee (add p_block_if_insufficient parameter cleanly)
DROP FUNCTION IF EXISTS public.superadmin_recalculate_round_result_and_fee(UUID, JSONB, BOOLEAN);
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

    -- Recalculate winners on active submissions
    SELECT COALESCE(public.calculate_round_winners(p_round_id), 0) INTO v_win_count;

    -- Re-aggregate round financial totals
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

    -- Sync archived round_history & user_round_history if they already exist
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
                        -- Consume positive balance without going negative (prevents double-deduction on next top-up)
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
                        -- Refund: offset outstanding_debt first, then credit remaining to balance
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

-- 2. Update add_dealer_credit so top-ups recover outstanding_debt cleanly & only unblock once debt = 0
CREATE OR REPLACE FUNCTION public.add_dealer_credit(
    p_dealer_id UUID,
    p_amount DECIMAL,
    p_transaction_type TEXT,
    p_reference_type TEXT DEFAULT NULL,
    p_reference_id UUID DEFAULT NULL,
    p_performed_by UUID DEFAULT NULL,
    p_description TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
    v_credit dealer_credits%ROWTYPE;
    v_curr_balance DECIMAL := 0;
    v_curr_debt DECIMAL := 0;
    v_new_balance DECIMAL := 0;
    v_new_debt DECIMAL := 0;
    v_debt_recovered DECIMAL := 0;
    v_should_unblock BOOLEAN := FALSE;
    v_transaction_id UUID;
BEGIN
    SELECT * INTO v_credit
    FROM public.dealer_credits
    WHERE dealer_id = p_dealer_id
    FOR UPDATE;

    IF NOT FOUND THEN
        INSERT INTO public.dealer_credits (dealer_id, balance, outstanding_debt)
        VALUES (p_dealer_id, 0, 0)
        RETURNING * INTO v_credit;
    END IF;

    v_curr_balance := COALESCE(v_credit.balance, 0);
    v_curr_debt := COALESCE(v_credit.outstanding_debt, 0);
    v_new_balance := v_curr_balance + p_amount;
    v_new_debt := v_curr_debt;

    -- Auto-recover outstanding debt on positive top-ups / refunds
    IF p_amount > 0 AND v_curr_debt > 0 AND v_new_balance > 0 THEN
        v_debt_recovered := LEAST(v_curr_debt, v_new_balance);
        v_new_balance := ROUND(v_new_balance - v_debt_recovered, 2);
        v_new_debt := ROUND(v_curr_debt - v_debt_recovered, 2);
    END IF;

    v_should_unblock := (
        COALESCE(v_credit.is_blocked, FALSE) = TRUE
        AND v_credit.blocked_reason IN ('insufficient_credit', 'fee_adjustment_shortfall')
        AND v_new_debt <= 0
        AND v_new_balance >= 0
    );

    UPDATE public.dealer_credits
    SET
        balance = v_new_balance,
        outstanding_debt = v_new_debt,
        updated_at = NOW(),
        is_blocked = CASE WHEN v_should_unblock THEN FALSE ELSE is_blocked END,
        blocked_reason = CASE WHEN v_should_unblock THEN NULL ELSE blocked_reason END,
        blocked_at = CASE WHEN v_should_unblock THEN NULL ELSE blocked_at END
    WHERE dealer_id = p_dealer_id;

    INSERT INTO public.credit_transactions (
        dealer_id,
        transaction_type,
        amount,
        balance_after,
        reference_type,
        reference_id,
        performed_by,
        description
    ) VALUES (
        p_dealer_id,
        p_transaction_type,
        p_amount,
        v_new_balance,
        p_reference_type,
        p_reference_id,
        p_performed_by,
        CASE
            WHEN v_debt_recovered > 0 THEN
                COALESCE(p_description, 'เติมเครดิต') || format(' (หักยอดค้างชำระ ฿%s)', v_debt_recovered)
            ELSE
                p_description
        END
    ) RETURNING id INTO v_transaction_id;

    IF v_debt_recovered > 0 THEN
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
            p_dealer_id,
            'debt_recovery',
            -v_debt_recovered,
            v_new_balance,
            p_reference_type,
            p_reference_id,
            p_performed_by,
            format('หักชำระยอดค้าง ฿%s อัตโนมัติจากการเติมเครดิต', v_debt_recovered),
            jsonb_build_object(
                'debt_before', v_curr_debt,
                'debt_recovered', v_debt_recovered,
                'debt_after', v_new_debt
            )
        );
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'transaction_id', v_transaction_id,
        'new_balance', v_new_balance,
        'debt_recovered', v_debt_recovered,
        'outstanding_debt', v_new_debt
    );
END;
$$;

NOTIFY pgrst, 'reload schema';
