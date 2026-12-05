-- Migration: 273_audit_lock_dispute_rounds.sql
-- Description:
-- 1. Add audit lock columns (audit_locked_at, audit_locked_by, audit_lock_reason) on lottery_rounds.
-- 2. Add DB-level triggers blocking dealer/member mutations on lottery_rounds, submissions, and bet_transfers while audit-locked.
-- 3. Block dealer_delete_round when a round is audit-locked.
-- 4. Update superadmin_get_dealer_rounds to expose audit lock columns.
-- 5. Update superadmin_restore_dealer_round to support read-only dispute mode (default TRUE) & add superadmin_hide_dealer_round.

-- 1. Audit lock columns on lottery_rounds
ALTER TABLE public.lottery_rounds
ADD COLUMN IF NOT EXISTS audit_locked_at TIMESTAMPTZ DEFAULT NULL,
ADD COLUMN IF NOT EXISTS audit_locked_by UUID DEFAULT NULL,
ADD COLUMN IF NOT EXISTS audit_lock_reason TEXT DEFAULT NULL;

COMMENT ON COLUMN public.lottery_rounds.audit_locked_at IS 'Timestamp when SuperAdmin returned/locked this round as read-only for dealer dispute audit';
COMMENT ON COLUMN public.lottery_rounds.audit_locked_by IS 'SuperAdmin user ID who locked the round for read-only audit';
COMMENT ON COLUMN public.lottery_rounds.audit_lock_reason IS 'Optional reason displayed to the dealer while round is in read-only audit mode';

-- 2. DB-level guard triggers while audit_locked_at IS NOT NULL
CREATE OR REPLACE FUNCTION public.guard_lottery_round_audit_lock()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_is_admin BOOLEAN := FALSE;
BEGIN
    IF OLD.audit_locked_at IS NOT NULL AND v_uid IS NOT NULL THEN
        SELECT EXISTS (
            SELECT 1 FROM public.profiles
            WHERE id = v_uid AND role IN ('admin', 'superadmin')
        ) INTO v_is_admin;

        IF NOT v_is_admin THEN
            RAISE EXCEPTION 'งวดนี้ถูกล็อกเพื่อตรวจสอบ (อ่านอย่างเดียว) ไม่สามารถแก้ไขหรือลบได้';
        END IF;
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_lottery_round_audit_lock ON public.lottery_rounds;
CREATE TRIGGER trg_guard_lottery_round_audit_lock
    BEFORE UPDATE OR DELETE ON public.lottery_rounds
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_lottery_round_audit_lock();

CREATE OR REPLACE FUNCTION public.guard_round_children_audit_lock()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_round_id UUID;
    v_is_locked BOOLEAN := FALSE;
    v_is_admin BOOLEAN := FALSE;
BEGIN
    v_round_id := COALESCE(NEW.round_id, OLD.round_id);
    IF v_round_id IS NOT NULL AND v_uid IS NOT NULL THEN
        SELECT (audit_locked_at IS NOT NULL) INTO v_is_locked
        FROM public.lottery_rounds
        WHERE id = v_round_id;

        IF COALESCE(v_is_locked, FALSE) THEN
            SELECT EXISTS (
                SELECT 1 FROM public.profiles
                WHERE id = v_uid AND role IN ('admin', 'superadmin')
            ) INTO v_is_admin;

            IF NOT v_is_admin THEN
                RAISE EXCEPTION 'งวดนี้ถูกล็อกเพื่อตรวจสอบ (อ่านอย่างเดียว) ไม่สามารถแก้ไขข้อมูลโพยหรือรายการตีออกได้';
            END IF;
        END IF;
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_submissions_audit_lock ON public.submissions;
CREATE TRIGGER trg_guard_submissions_audit_lock
    BEFORE INSERT OR UPDATE OR DELETE ON public.submissions
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_round_children_audit_lock();

DROP TRIGGER IF EXISTS trg_guard_bet_transfers_audit_lock ON public.bet_transfers;
CREATE TRIGGER trg_guard_bet_transfers_audit_lock
    BEFORE INSERT OR UPDATE OR DELETE ON public.bet_transfers
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_round_children_audit_lock();

-- 3. Protect audit-locked rounds inside dealer_delete_round as well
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

    v_round_close_date := COALESCE((v_round.close_time AT TIME ZONE 'Asia/Bangkok')::date, v_round.round_date);

    SELECT
        COUNT(*),
        COALESCE(SUM(CASE WHEN COALESCE(is_deleted, FALSE) = FALSE THEN amount ELSE 0 END), 0)
    INTO v_sub_count, v_total_amt
    FROM public.submissions
    WHERE round_id = p_round_id;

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

-- 4. Update superadmin_get_dealer_rounds to expose audit lock fields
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
        COALESCE(lr.charged_credit_amount, 0::NUMERIC) AS charged_credit_amount,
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
    LEFT JOIN LATERAL public.calculate_round_transfers_summary(lr.id) bt ON TRUE
    LEFT JOIN public.round_history rh ON rh.round_id = lr.id
    WHERE (p_dealer_id IS NULL OR lr.dealer_id = p_dealer_id)
    ORDER BY lr.close_time DESC, lr.round_date DESC, lr.created_at DESC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.superadmin_get_dealer_rounds(UUID) TO authenticated;

-- 5. SuperAdmin RPC: Show round back to dealer (read-only audit lock by default)
DROP FUNCTION IF EXISTS public.superadmin_restore_dealer_round(UUID);
DROP FUNCTION IF EXISTS public.superadmin_restore_dealer_round(UUID, BOOLEAN, TEXT);

CREATE OR REPLACE FUNCTION public.superadmin_restore_dealer_round(
    p_round_id UUID,
    p_read_only BOOLEAN DEFAULT TRUE,
    p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
    v_admin_id UUID := auth.uid();
    v_read_only BOOLEAN := COALESCE(p_read_only, TRUE);
    v_reason TEXT;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE profiles.id = v_admin_id AND profiles.role IN ('admin', 'superadmin')
    ) THEN
        RAISE EXCEPTION 'Unauthorized: Only superadmins can restore dealer rounds';
    END IF;

    v_reason := COALESCE(
        NULLIF(BTRIM(p_reason), ''),
        'ส่งคืนให้เจ้ามือตรวจสอบความถูกต้องของผลรางวัลและค่าธรรมเนียม (อ่านอย่างเดียว)'
    );

    UPDATE public.lottery_rounds
    SET
        dealer_deleted_at = NULL,
        dealer_deleted_by = NULL,
        is_active = CASE WHEN v_read_only THEN FALSE ELSE is_active END,
        audit_locked_at = CASE WHEN v_read_only THEN NOW() ELSE NULL END,
        audit_locked_by = CASE WHEN v_read_only THEN v_admin_id ELSE NULL END,
        audit_lock_reason = CASE WHEN v_read_only THEN v_reason ELSE NULL END,
        updated_at = NOW()
    WHERE id = p_round_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Round not found';
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'round_id', p_round_id,
        'read_only', v_read_only
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.superadmin_restore_dealer_round(UUID, BOOLEAN, TEXT) TO authenticated;

-- 6. SuperAdmin RPC: Hide round back from dealer view (re-soft-delete after dispute check)
DROP FUNCTION IF EXISTS public.superadmin_hide_dealer_round(UUID);

CREATE OR REPLACE FUNCTION public.superadmin_hide_dealer_round(p_round_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
    v_admin_id UUID := auth.uid();
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE profiles.id = v_admin_id AND profiles.role IN ('admin', 'superadmin')
    ) THEN
        RAISE EXCEPTION 'Unauthorized: Only superadmins can hide dealer rounds';
    END IF;

    UPDATE public.lottery_rounds
    SET
        dealer_deleted_at = NOW(),
        dealer_deleted_by = v_admin_id,
        is_active = FALSE,
        audit_locked_at = NULL,
        audit_locked_by = NULL,
        audit_lock_reason = NULL,
        updated_at = NOW()
    WHERE id = p_round_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Round not found';
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'round_id', p_round_id,
        'hidden', true
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.superadmin_hide_dealer_round(UUID) TO authenticated;

-- 7. SuperAdmin RPC: Set per-dealer allow_permanent_round_delete cleanly (bypasses profiles RLS quirks)
CREATE OR REPLACE FUNCTION public.superadmin_set_dealer_permanent_round_delete(
    p_dealer_id UUID,
    p_allow BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
    v_admin_id UUID := auth.uid();
    v_allow BOOLEAN := COALESCE(p_allow, FALSE);
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE profiles.id = v_admin_id AND profiles.role IN ('admin', 'superadmin')
    ) THEN
        RAISE EXCEPTION 'Unauthorized: Only superadmins can update dealer delete permissions';
    END IF;

    UPDATE public.profiles
    SET
        allow_permanent_round_delete = v_allow,
        updated_at = NOW()
    WHERE id = p_dealer_id
      AND role = 'dealer';

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Dealer profile not found';
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'dealer_id', p_dealer_id,
        'allow_permanent_round_delete', v_allow
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.superadmin_set_dealer_permanent_round_delete(UUID, BOOLEAN) TO authenticated;

NOTIFY pgrst, 'reload schema';
