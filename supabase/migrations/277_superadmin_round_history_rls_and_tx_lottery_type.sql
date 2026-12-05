-- =============================================
-- Migration 277: SuperAdmin SELECT RLS on round_history / user_round_history
-- and auto-persist lottery_type in credit_transactions.metadata
-- =============================================
-- Problem:
--   When a round is deleted from lottery_rounds (archived to round_history),
--   SuperAdmin UI falls back to querying round_history to show the lottery type
--   (ไทย, ลาว, ฮานอย, หุ้น, จับยี่กี่) in Finance -> Credit Transactions.
--   Because round_history & user_round_history only had dealer/user SELECT
--   policies, SuperAdmin received 0 rows and fell back to "หักเครดิต".
-- =============================================

-- 1. Allow SuperAdmin (and admin) to read round_history and user_round_history
DROP POLICY IF EXISTS "Superadmins can view all round history" ON public.round_history;
CREATE POLICY "Superadmins can view all round history"
    ON public.round_history FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM public.profiles
            WHERE profiles.id = auth.uid()
              AND profiles.role IN ('superadmin', 'admin')
        )
    );

DROP POLICY IF EXISTS "Superadmins can view all user round history" ON public.user_round_history;
CREATE POLICY "Superadmins can view all user round history"
    ON public.user_round_history FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM public.profiles
            WHERE profiles.id = auth.uid()
              AND profiles.role IN ('superadmin', 'admin')
        )
    );

-- 2. Backfill lottery_type into credit_transactions.metadata for existing round transactions
UPDATE public.credit_transactions ct
SET metadata = jsonb_set(
    COALESCE(ct.metadata, '{}'::jsonb),
    '{lottery_type}',
    to_jsonb(lr.lottery_type),
    TRUE
)
FROM public.lottery_rounds lr
WHERE ct.reference_type = 'round'
  AND ct.reference_id = lr.id
  AND COALESCE(ct.metadata->>'lottery_type', '') = ''
  AND lr.lottery_type IS NOT NULL;

UPDATE public.credit_transactions ct
SET metadata = jsonb_set(
    COALESCE(ct.metadata, '{}'::jsonb),
    '{lottery_type}',
    to_jsonb(rh.lottery_type),
    TRUE
)
FROM public.round_history rh
WHERE ct.reference_type = 'round'
  AND ct.reference_id = rh.round_id
  AND COALESCE(ct.metadata->>'lottery_type', '') = ''
  AND rh.lottery_type IS NOT NULL;

UPDATE public.credit_transactions ct
SET metadata = jsonb_set(
    COALESCE(ct.metadata, '{}'::jsonb),
    '{lottery_type}',
    to_jsonb(urh.lottery_type),
    TRUE
)
FROM (
    SELECT DISTINCT ON (round_id) round_id, lottery_type
    FROM public.user_round_history
    WHERE round_id IS NOT NULL AND lottery_type IS NOT NULL
) urh
WHERE ct.reference_type = 'round'
  AND ct.reference_id = urh.round_id
  AND COALESCE(ct.metadata->>'lottery_type', '') = '';

-- 3. Trigger on credit_transactions BEFORE INSERT to automatically store lottery_type
--    in metadata whenever reference_type = 'round' so it persists even if the round
--    and round_history are later deleted.
CREATE OR REPLACE FUNCTION public.attach_round_lottery_type_to_credit_tx()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_lottery_type TEXT;
BEGIN
    IF NEW.reference_type = 'round'
       AND NEW.reference_id IS NOT NULL
       AND COALESCE(NEW.metadata->>'lottery_type', '') = '' THEN
        SELECT lottery_type INTO v_lottery_type
        FROM public.lottery_rounds
        WHERE id = NEW.reference_id
        LIMIT 1;

        IF v_lottery_type IS NULL THEN
            SELECT lottery_type INTO v_lottery_type
            FROM public.round_history
            WHERE round_id = NEW.reference_id
            LIMIT 1;
        END IF;

        IF v_lottery_type IS NOT NULL THEN
            NEW.metadata := jsonb_set(
                COALESCE(NEW.metadata, '{}'::jsonb),
                '{lottery_type}',
                to_jsonb(v_lottery_type),
                TRUE
            );
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_credit_transactions_attach_round_meta ON public.credit_transactions;
CREATE TRIGGER trg_credit_transactions_attach_round_meta
    BEFORE INSERT ON public.credit_transactions
    FOR EACH ROW
    EXECUTE FUNCTION public.attach_round_lottery_type_to_credit_tx();
