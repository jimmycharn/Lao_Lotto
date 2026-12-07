-- ============================================================================
-- Migration 281: Test Rounds (งวดทดลอง) & Hard Delete for Empty/Test Rounds
-- ============================================================================
-- 1. Add `is_test_round` flag on `lottery_rounds` (immutable after creation for dealers)
-- 2. Add `test_rounds_created_count` on `profiles` so hard-deleting a test round
--    does not reset the dealer's lifetime test-round quota
-- 3. Add configurable SuperAdmin settings in `system_settings`:
--      - test_round_enabled (boolean, default true)
--      - test_round_max_rounds (int, default 3; 0 = unlimited)
--      - test_round_max_items (int, default 50; 0 = unlimited)
--      - test_round_max_amount (numeric, default 5000; 0 = unlimited)
-- 4. Update `dealer_delete_round` to HARD DELETE immediately when:
--      - round is a test round (`is_test_round = TRUE`), OR
--      - round has NO data (0 submissions AND 0 bet_transfers), OR
--      - dealer has `allow_permanent_round_delete = TRUE`
--    Test rounds are NEVER archived into `round_history` / `user_round_history`.
-- 5. Update `charge_dealer_for_round` to skip charging credit for test rounds.
-- ============================================================================

-- 1. Schema additions
ALTER TABLE public.lottery_rounds
    ADD COLUMN IF NOT EXISTS is_test_round BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS test_rounds_created_count INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_lottery_rounds_is_test_round
    ON public.lottery_rounds (dealer_id, is_test_round)
    WHERE is_test_round = TRUE;

-- 2. Default SuperAdmin settings for Test Rounds
INSERT INTO public.system_settings (key, value, description)
VALUES
    ('test_round_enabled', 'true', 'เปิด/ปิดการใช้งานระบบงวดทดลอง (true/false)'),
    ('test_round_max_rounds', '3', 'จำนวนงวดทดลองสูงสุดต่อเจ้ามือ (0 = ไม่จำกัด)'),
    ('test_round_max_items', '50', 'จำนวนรายการสูงสุดต่องวดทดลอง (0 = ไม่จำกัด)'),
    ('test_round_max_amount', '5000', 'ยอดรวมสูงสุดต่องวดทดลอง (บาท, 0 = ไม่จำกัด)')
ON CONFLICT (key) DO NOTHING;

-- 3. Trigger: Increment dealer's lifetime test_rounds_created_count on test round insert
CREATE OR REPLACE FUNCTION public.increment_dealer_test_round_count()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF COALESCE(NEW.is_test_round, FALSE) = TRUE AND NEW.dealer_id IS NOT NULL THEN
        UPDATE public.profiles
        SET test_rounds_created_count = COALESCE(test_rounds_created_count, 0) + 1
        WHERE id = NEW.dealer_id;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_increment_dealer_test_round_count ON public.lottery_rounds;
CREATE TRIGGER trg_increment_dealer_test_round_count
    AFTER INSERT ON public.lottery_rounds
    FOR EACH ROW
    EXECUTE FUNCTION public.increment_dealer_test_round_count();

-- 4. Trigger: Prevent dealers from toggling is_test_round after round creation
CREATE OR REPLACE FUNCTION public.guard_test_round_flag_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_is_admin BOOLEAN := FALSE;
BEGIN
    IF COALESCE(OLD.is_test_round, FALSE) IS DISTINCT FROM COALESCE(NEW.is_test_round, FALSE) THEN
        SELECT EXISTS (
            SELECT 1 FROM public.profiles
            WHERE id = auth.uid() AND role IN ('admin', 'superadmin')
        ) INTO v_is_admin;

        IF NOT v_is_admin THEN
            RAISE EXCEPTION 'ไม่สามารถเปลี่ยนประเภทงวดจริง/งวดทดลองหลังจากสร้างงวดแล้วได้';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_test_round_flag_immutable ON public.lottery_rounds;
CREATE TRIGGER trg_guard_test_round_flag_immutable
    BEFORE UPDATE ON public.lottery_rounds
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_test_round_flag_immutable();

-- 5. Update dealer_delete_round: Hard delete empty rounds and test rounds immediately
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
    v_is_test_round BOOLEAN := FALSE;
    v_is_empty_round BOOLEAN := FALSE;
    v_sub_count INT := 0;
    v_transfer_count INT := 0;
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

    SELECT * INTO v_round FROM public.lottery_rounds WHERE id = p_round_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', true,
            'round_id', p_round_id,
            'message', 'Round already deleted',
            'deleted_rounds', 0
        );
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = v_caller_id AND role IN ('admin', 'superadmin')
    ) INTO v_is_admin;

    IF v_round.dealer_id != v_caller_id AND NOT v_is_admin THEN
        RAISE EXCEPTION 'Unauthorized: You do not own this round';
    END IF;

    IF v_round.audit_locked_at IS NOT NULL AND NOT v_is_admin THEN
        RAISE EXCEPTION 'งวดนี้ถูกล็อกเพื่อตรวจสอบ (อ่านอย่างเดียว) ไม่สามารถลบได้';
    END IF;

    SELECT COALESCE(allow_permanent_round_delete, FALSE)
    INTO v_allow_permanent
    FROM public.profiles
    WHERE id = v_round.dealer_id;

    v_is_test_round := COALESCE(v_round.is_test_round, FALSE);
    v_round_close_date := COALESCE((v_round.close_time AT TIME ZONE 'Asia/Bangkok')::date, v_round.round_date);

    SELECT
        COUNT(*),
        COALESCE(SUM(CASE WHEN COALESCE(is_deleted, FALSE) = FALSE THEN amount ELSE 0 END), 0)
    INTO v_sub_count, v_total_amt
    FROM public.submissions
    WHERE round_id = p_round_id;

    SELECT COUNT(*)
    INTO v_transfer_count
    FROM public.bet_transfers
    WHERE round_id = p_round_id;

    v_is_empty_round := (v_sub_count = 0 AND v_transfer_count = 0);

    -- Only archive REAL rounds that have been announced and have data
    IF NOT v_is_test_round
       AND NOT v_is_empty_round
       AND (v_round.status = 'announced' OR v_round.is_result_announced = TRUE)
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

        v_transferred_entries := v_transfer_count;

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

    -- Soft delete ONLY for real rounds that have data (unless permanent delete is allowed)
    IF NOT v_allow_permanent AND NOT v_is_test_round AND NOT v_is_empty_round THEN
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

    -- Hard delete immediately for: test rounds, empty rounds, or dealers with allow_permanent_round_delete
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
        'hard_deleted_reason', CASE
            WHEN v_is_test_round THEN 'test_round'
            WHEN v_is_empty_round THEN 'empty_round'
            ELSE 'allow_permanent'
        END,
        'round_id', p_round_id,
        'deleted_submissions', v_sub_count,
        'deleted_rounds', v_deleted_count,
        'archived', v_archived
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.dealer_delete_round(UUID, UUID) TO anon, authenticated;

-- 6. Update charge_dealer_for_round: never charge credit for test rounds
CREATE OR REPLACE FUNCTION public.charge_dealer_for_round(p_round_id UUID, p_dealer_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_is_test_round BOOLEAN := FALSE;
    v_summary round_volume_summary%ROWTYPE;
    v_deduction_result JSONB;
BEGIN
    SELECT COALESCE(is_test_round, FALSE)
    INTO v_is_test_round
    FROM public.lottery_rounds
    WHERE id = p_round_id;

    IF v_is_test_round THEN
        RETURN jsonb_build_object(
            'success', TRUE,
            'fee_amount', 0,
            'skipped_test_round', TRUE,
            'message', 'งวดทดลอง ไม่มีการหักเครดิต'
        );
    END IF;

    -- Get or calculate volume summary
    SELECT * INTO v_summary
    FROM round_volume_summary
    WHERE round_id = p_round_id AND dealer_id = p_dealer_id;

    IF v_summary IS NULL THEN
        PERFORM calculate_round_volume(p_round_id, p_dealer_id);
        SELECT * INTO v_summary
        FROM round_volume_summary
        WHERE round_id = p_round_id AND dealer_id = p_dealer_id;
    END IF;

    IF v_summary.is_charged THEN
        RETURN jsonb_build_object(
            'success', FALSE,
            'error', 'Already charged for this round'
        );
    END IF;

    IF v_summary.fee_amount <= 0 THEN
        UPDATE round_volume_summary
        SET is_charged = TRUE, charged_at = NOW()
        WHERE id = v_summary.id;

        RETURN jsonb_build_object(
            'success', TRUE,
            'fee_amount', 0,
            'message', 'No fee to charge'
        );
    END IF;

    v_deduction_result := deduct_dealer_credit(
        p_dealer_id,
        v_summary.fee_amount,
        'round',
        p_round_id,
        'ค่าบริการงวด ' || p_round_id::TEXT
    );

    UPDATE round_volume_summary
    SET is_charged = TRUE, charged_at = NOW()
    WHERE id = v_summary.id;

    RETURN jsonb_build_object(
        'success', TRUE,
        'fee_amount', v_summary.fee_amount,
        'total_volume', v_summary.total_chargeable_volume,
        'deduction_result', v_deduction_result
    );
END;
$$;
