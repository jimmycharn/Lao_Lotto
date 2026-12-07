-- ============================================================================
-- Migration 285: Add active `bill_count` & exclude deleted rows from `submission_count`
--                in `superadmin_get_dealer_rounds`
-- ============================================================================
-- Previously `submission_count` counted all rows including cancelled/deleted
-- (`is_deleted = true`) submissions, and there was no distinct bill count.
-- Now:
--   - `bill_count`: COUNT(DISTINCT bill_id) for non-deleted submissions
--   - `submission_count`: COUNT(*) for non-deleted submissions
-- ============================================================================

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
    bill_count BIGINT,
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
    audit_lock_reason TEXT,
    is_test_round BOOLEAN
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
        COALESCE(s.bill_count, 0::BIGINT) AS bill_count,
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
        lr.audit_lock_reason,
        COALESCE(lr.is_test_round, FALSE) AS is_test_round
    FROM public.lottery_rounds lr
    JOIN public.profiles p ON p.id = lr.dealer_id
    LEFT JOIN (
        SELECT
            submissions.round_id,
            COUNT(submissions.id) FILTER (WHERE COALESCE(submissions.is_deleted, FALSE) = FALSE) AS sub_count,
            COUNT(DISTINCT COALESCE(NULLIF(submissions.bill_id, ''), submissions.id::TEXT)) FILTER (WHERE COALESCE(submissions.is_deleted, FALSE) = FALSE) AS bill_count,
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
NOTIFY pgrst, 'reload schema';
