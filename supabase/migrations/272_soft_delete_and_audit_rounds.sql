-- Migration: 272_soft_delete_and_audit_rounds.sql
-- Description:
-- 1. Add per-dealer allow_permanent_round_delete permission (default FALSE -> soft delete).
-- 2. Add soft-delete & winning-number audit columns on lottery_rounds + trigger.
-- 3. Update dealer_delete_round to soft-delete when dealer lacks permanent delete permission.
-- 4. Update superadmin_get_dealer_rounds with soft-delete & audit fields.
-- 5. Add superadmin_restore_dealer_round & superadmin_recalculate_round_result_and_fee RPCs.

-- 1. Per-dealer permanent round deletion flag
ALTER TABLE public.profiles
ADD COLUMN IF NOT EXISTS allow_permanent_round_delete BOOLEAN DEFAULT FALSE;

COMMENT ON COLUMN public.profiles.allow_permanent_round_delete IS
'TRUE = dealer can permanently delete rounds via dealer_delete_round; FALSE = soft-delete only (hidden from dealer, retained for SuperAdmin audit)';

-- 2. Audit & soft-delete columns on lottery_rounds (+ ensure charged_credit_amount / outstanding_debt exist)
ALTER TABLE public.lottery_rounds
ADD COLUMN IF NOT EXISTS charged_credit_amount DECIMAL(12,2) DEFAULT 0,
ADD COLUMN IF NOT EXISTS dealer_deleted_at TIMESTAMPTZ DEFAULT NULL,
ADD COLUMN IF NOT EXISTS dealer_deleted_by UUID DEFAULT NULL,
ADD COLUMN IF NOT EXISTS initial_winning_numbers JSONB DEFAULT NULL,
ADD COLUMN IF NOT EXISTS result_edit_count INT DEFAULT 0,
ADD COLUMN IF NOT EXISTS last_result_edited_at TIMESTAMPTZ DEFAULT NULL;

ALTER TABLE public.dealer_credits
ADD COLUMN IF NOT EXISTS outstanding_debt DECIMAL(15,2) DEFAULT 0;

COMMENT ON COLUMN public.lottery_rounds.dealer_deleted_at IS 'Timestamp when dealer soft-deleted (hid) the round; NULL means visible';
COMMENT ON COLUMN public.lottery_rounds.dealer_deleted_by IS 'User ID who soft-deleted the round';
COMMENT ON COLUMN public.lottery_rounds.initial_winning_numbers IS 'First winning numbers announced for this round (immutable audit snapshot)';
COMMENT ON COLUMN public.lottery_rounds.result_edit_count IS 'Number of times winning_numbers were modified after initial announcement';
COMMENT ON COLUMN public.lottery_rounds.last_result_edited_at IS 'Last timestamp winning_numbers were edited after announcement';

-- Backfill initial_winning_numbers for already-announced rounds (additive only)
UPDATE public.lottery_rounds
SET initial_winning_numbers = winning_numbers
WHERE is_result_announced = TRUE
  AND winning_numbers IS NOT NULL
  AND initial_winning_numbers IS NULL;

-- Trigger to track initial winning numbers and subsequent edits
CREATE OR REPLACE FUNCTION public.track_round_winning_numbers_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.is_result_announced = TRUE AND NEW.winning_numbers IS NOT NULL THEN
        IF OLD.initial_winning_numbers IS NULL AND NEW.initial_winning_numbers IS NULL THEN
            NEW.initial_winning_numbers := NEW.winning_numbers;
        ELSIF OLD.is_result_announced = TRUE AND NEW.winning_numbers IS DISTINCT FROM OLD.winning_numbers THEN
            NEW.result_edit_count := COALESCE(OLD.result_edit_count, 0) + 1;
            NEW.last_result_edited_at := NOW();
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_track_round_winning_numbers_audit ON public.lottery_rounds;
CREATE TRIGGER trg_track_round_winning_numbers_audit
    BEFORE UPDATE ON public.lottery_rounds
    FOR EACH ROW
    EXECUTE FUNCTION public.track_round_winning_numbers_audit();

-- 3. Update dealer_delete_round: Soft delete by default unless profile.allow_permanent_round_delete = TRUE
DROP FUNCTION IF EXISTS public.dealer_delete_round(UUID);

CREATE OR REPLACE FUNCTION public.dealer_delete_round(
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
    v_allow_permanent BOOLEAN := FALSE;
    v_sub_count INT := 0;
    v_total_amt NUMERIC := 0;
    v_total_comm NUMERIC := 0;
    v_total_payout NUMERIC := 0;
    v_transferred_amt NUMERIC := 0;
    v_transferred_entries INT := 0;
    v_upstream_comm NUMERIC := 0;
    v_upstream_winnings NUMERIC := 0;
    v_archived BOOLEAN := FALSE;
    v_deleted_count INT := 0;
    v_round_close_date DATE;
BEGIN
    v_caller_id := COALESCE(auth.uid(), p_dealer_id);
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Not authenticated';
    END IF;

    -- Fetch round
    SELECT * INTO v_round FROM public.lottery_rounds WHERE id = p_round_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', true,
            'round_id', p_round_id,
            'message', 'Round already deleted',
            'deleted_rounds', 0
        );
    END IF;

    -- Verify caller is dealer owner or admin/superadmin
    SELECT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = v_caller_id AND role IN ('admin', 'superadmin')
    ) INTO v_is_admin;

    IF v_round.dealer_id != v_caller_id AND NOT v_is_admin THEN
        RAISE EXCEPTION 'Unauthorized: You do not own this round';
    END IF;

    -- Check dealer permission for permanent deletion
    SELECT COALESCE(allow_permanent_round_delete, FALSE)
    INTO v_allow_permanent
    FROM public.profiles
    WHERE id = v_round.dealer_id;

    -- Calculate round date based on close_time (Thai timezone UTC+7)
    v_round_close_date := COALESCE((v_round.close_time AT TIME ZONE 'Asia/Bangkok')::date, v_round.round_date);

    -- Count submissions & active amount
    SELECT
        COUNT(*),
        COALESCE(SUM(CASE WHEN COALESCE(is_deleted, FALSE) = FALSE THEN amount ELSE 0 END), 0)
    INTO v_sub_count, v_total_amt
    FROM public.submissions
    WHERE round_id = p_round_id;

    -- If announced and not yet in round_history, archive summary
    IF (v_round.status = 'announced' OR v_round.is_result_announced = TRUE)
       AND NOT EXISTS (SELECT 1 FROM public.round_history WHERE round_id = p_round_id) THEN

        SELECT
            COALESCE(SUM(amount), 0),
            COALESCE(SUM(commission_amount), 0),
            COALESCE(SUM(
                CASE
                    WHEN is_winner = TRUE THEN
                        CASE
                            WHEN bet_type = '4_set' THEN prize_amount * GREATEST(1, FLOOR(COALESCE(amount, 0) / 120.0))
                            ELSE prize_amount
                        END
                    ELSE 0
                END
            ), 0)
        INTO v_total_amt, v_total_comm, v_total_payout
        FROM public.submissions
        WHERE round_id = p_round_id
          AND COALESCE(is_deleted, FALSE) = FALSE;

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

        INSERT INTO public.round_history (
            dealer_id,
            round_id,
            lottery_type,
            lottery_name,
            round_date,
            open_time,
            close_time,
            total_entries,
            total_amount,
            total_commission,
            total_payout,
            transferred_amount,
            transferred_entries,
            upstream_commission,
            upstream_winnings,
            profit,
            deleted_at,
            winning_numbers
        ) VALUES (
            v_round.dealer_id,
            p_round_id,
            v_round.lottery_type,
            COALESCE(v_round.lottery_name, v_round.lottery_type),
            v_round_close_date,
            v_round.open_time,
            v_round.close_time,
            v_sub_count,
            v_total_amt,
            v_total_comm,
            v_total_payout,
            v_transferred_amt,
            v_transferred_entries,
            v_upstream_comm,
            v_upstream_winnings,
            (v_total_amt - v_total_comm - v_total_payout) + (-v_transferred_amt + v_upstream_comm + v_upstream_winnings),
            NOW(),
            v_round.winning_numbers
        );

        INSERT INTO public.user_round_history (
            user_id,
            dealer_id,
            round_id,
            lottery_type,
            lottery_name,
            round_date,
            open_time,
            close_time,
            total_entries,
            total_amount,
            total_commission,
            total_winnings,
            profit_loss,
            deleted_at,
            winning_numbers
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
            COALESCE(SUM(CASE WHEN s.is_winner = TRUE THEN s.prize_amount ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN s.is_winner = TRUE THEN s.prize_amount ELSE 0 END), 0) + COALESCE(SUM(s.commission_amount), 0) - COALESCE(SUM(s.amount), 0),
            NOW(),
            v_round.winning_numbers
        FROM public.submissions s
        WHERE s.round_id = p_round_id
          AND COALESCE(s.is_deleted, FALSE) = FALSE
        GROUP BY s.user_id;

        v_archived := TRUE;
    END IF;

    -- Soft delete when permanent delete is NOT enabled for this dealer
    IF NOT v_allow_permanent THEN
        UPDATE public.lottery_rounds
        SET
            dealer_deleted_at = NOW(),
            dealer_deleted_by = v_caller_id,
            is_active = FALSE,
            updated_at = NOW()
        WHERE id = p_round_id;

        RETURN jsonb_build_object(
            'success', true,
            'soft_deleted', true,
            'round_id', p_round_id,
            'deleted_submissions', 0,
            'deleted_rounds', 0,
            'archived', v_archived
        );
    END IF;

    -- Permanent delete path (only when allow_permanent_round_delete = TRUE)
    DELETE FROM public.submissions WHERE round_id = p_round_id;
    DELETE FROM public.bet_transfers WHERE round_id = p_round_id;
    UPDATE public.bet_transfers SET target_round_id = NULL WHERE target_round_id = p_round_id;
    DELETE FROM public.type_limits WHERE round_id = p_round_id;
    DELETE FROM public.number_limits WHERE round_id = p_round_id;
    DELETE FROM public.round_pending_credits WHERE round_id = p_round_id;
    DELETE FROM public.ai_analysis_logs WHERE round_id = p_round_id;
    UPDATE public.dealer_billing_records SET round_id = NULL WHERE round_id = p_round_id;
    UPDATE public.dealer_referral_commissions SET round_id = NULL WHERE round_id = p_round_id;

    DELETE FROM public.lottery_rounds WHERE id = p_round_id;
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

    RETURN jsonb_build_object(
        'success', true,
        'soft_deleted', false,
        'round_id', p_round_id,
        'deleted_submissions', v_sub_count,
        'deleted_rounds', v_deleted_count,
        'archived', v_archived
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.dealer_delete_round(UUID, UUID) TO anon, authenticated;

-- 4. Update superadmin_get_dealer_rounds to include soft-delete & audit columns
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
    allow_permanent_round_delete BOOLEAN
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
        COALESCE(lr.charged_credit_amount, 0::NUMERIC) AS charged_credit_amount,
        COALESCE(p.allow_permanent_round_delete, FALSE) AS allow_permanent_round_delete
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
    LEFT JOIN LATERAL public.calculate_round_transfers_summary(lr.id) bt ON TRUE
    LEFT JOIN public.round_history rh ON rh.round_id = lr.id
    WHERE (p_dealer_id IS NULL OR lr.dealer_id = p_dealer_id)
    ORDER BY lr.close_time DESC, lr.round_date DESC, lr.created_at DESC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.superadmin_get_dealer_rounds(UUID) TO authenticated;

-- 5. SuperAdmin RPC: Restore a soft-deleted round back to dealer
CREATE OR REPLACE FUNCTION public.superadmin_restore_dealer_round(p_round_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE profiles.id = auth.uid() AND profiles.role IN ('admin', 'superadmin')
    ) THEN
        RAISE EXCEPTION 'Unauthorized: Only superadmins can restore dealer rounds';
    END IF;

    UPDATE public.lottery_rounds
    SET
        dealer_deleted_at = NULL,
        dealer_deleted_by = NULL,
        updated_at = NOW()
    WHERE id = p_round_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Round not found';
    END IF;

    RETURN jsonb_build_object('success', true, 'round_id', p_round_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.superadmin_restore_dealer_round(UUID) TO authenticated;

-- 6. SuperAdmin RPC: Recalculate round results and adjust fee difference
CREATE OR REPLACE FUNCTION public.superadmin_recalculate_round_result_and_fee(
    p_round_id UUID,
    p_winning_numbers JSONB DEFAULT NULL,
    p_recalculate_fee BOOLEAN DEFAULT TRUE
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
    v_new_balance NUMERIC := 0;
    v_new_debt NUMERIC := 0;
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
                SELECT balance, outstanding_debt INTO v_credit
                FROM public.dealer_credits
                WHERE dealer_id = v_round.dealer_id
                FOR UPDATE;

                IF FOUND THEN
                    v_new_balance := COALESCE(v_credit.balance, 0) - v_diff;
                    v_new_debt := COALESCE(v_credit.outstanding_debt, 0);

                    IF v_diff > 0 AND v_new_balance < 0 THEN
                        v_new_debt := v_new_debt + ABS(v_new_balance);
                    ELSIF v_diff < 0 AND v_new_debt > 0 THEN
                        -- Reduce outstanding debt proportionally if refunding
                        v_new_debt := GREATEST(0, v_new_debt - ABS(v_diff));
                    END IF;

                    UPDATE public.dealer_credits
                    SET
                        balance = v_new_balance,
                        outstanding_debt = v_new_debt,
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
                            WHEN v_diff > 0 THEN format('หักส่วนต่างค่าบริการหลังตรวจผล (เดิม ฿%s -> จริง ฿%s)', v_already_charged, v_expected_fee)
                            ELSE format('คืนส่วนต่างค่าบริการหลังตรวจผล (เดิม ฿%s -> จริง ฿%s)', v_already_charged, v_expected_fee)
                        END,
                        jsonb_build_object(
                            'type', CASE WHEN v_billing_model = 'profit_percentage' THEN 'profit_percentage_deduction' ELSE 'percentage_adjustment' END,
                            'profit', v_net_profit,
                            'profitPercentageRate', v_profit_rate,
                            'adjusted_from', v_already_charged,
                            'expected_fee', v_expected_fee,
                            'fee_diff', v_diff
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
        'fee_diff', COALESCE(v_diff, 0)
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.superadmin_recalculate_round_result_and_fee(UUID, JSONB, BOOLEAN) TO authenticated;

NOTIFY pgrst, 'reload schema';
