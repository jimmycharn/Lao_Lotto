-- =============================================
-- Migration 280: Split Dealer Referral System Controls
-- =============================================
-- Separates dealer referral into 2 independent controls:
--   1. dealer_referral_enabled            -> allow/block new dealer referrals (links/codes)
--   2. dealer_referral_commission_enabled -> allow/pause commission payouts globally
--      (while dealer_referrals.status = 'suspended' pauses payouts per individual pair)
-- Also exposes public RPC get_dealer_referral_status() for anon/authenticated pages
-- such as /register?role=dealer&ref=...
-- =============================================

-- 1. Seed dealer_referral_commission_enabled in system_settings
INSERT INTO public.system_settings (key, value, description)
SELECT
    'dealer_referral_commission_enabled',
    COALESCE((SELECT value FROM public.system_settings WHERE key = 'dealer_referral_enabled' LIMIT 1), 'true'),
    'เปิดแบ่งรายได้ค่าคอมมิชชั่นแนะนำเจ้ามือ (true/false)'
WHERE NOT EXISTS (
    SELECT 1 FROM public.system_settings WHERE key = 'dealer_referral_commission_enabled'
);

-- 2. Public read-only status RPC (accessible by anon on /register and authenticated users)
CREATE OR REPLACE FUNCTION public.get_dealer_referral_status()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_referral_enabled BOOLEAN := TRUE;
    v_commission_enabled BOOLEAN := TRUE;
    v_default_rate NUMERIC := 10.00;
BEGIN
    SELECT COALESCE(LOWER(value) <> 'false', TRUE)
    INTO v_referral_enabled
    FROM public.system_settings
    WHERE key = 'dealer_referral_enabled'
    LIMIT 1;

    SELECT COALESCE(LOWER(value) <> 'false', TRUE)
    INTO v_commission_enabled
    FROM public.system_settings
    WHERE key = 'dealer_referral_commission_enabled'
    LIMIT 1;

    SELECT COALESCE(NULLIF(value, '')::NUMERIC, 10.00)
    INTO v_default_rate
    FROM public.system_settings
    WHERE key = 'default_dealer_referral_rate'
    LIMIT 1;

    RETURN jsonb_build_object(
        'referral_enabled', COALESCE(v_referral_enabled, TRUE),
        'commission_enabled', COALESCE(v_commission_enabled, TRUE),
        'default_rate', COALESCE(v_default_rate, 10.00)
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_dealer_referral_status() TO anon, authenticated;

-- 3. Update bind_dealer_referral: checks dealer_referral_enabled only
CREATE OR REPLACE FUNCTION public.bind_dealer_referral(
    p_referred_dealer_id UUID,
    p_referrer_ref TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_referrer_id UUID;
    v_is_uuid BOOLEAN;
    v_enabled TEXT := 'true';
    v_new_id UUID;
BEGIN
    -- Check if new referral registration is enabled (SuperAdmin can still manually bind via admin UI if desired, or blocked for regular users)
    SELECT value INTO v_enabled FROM public.system_settings WHERE key = 'dealer_referral_enabled';
    IF COALESCE(LOWER(v_enabled), 'true') = 'false' AND NOT public.is_superadmin() THEN
        RETURN jsonb_build_object('success', false, 'message', 'ขณะนี้ระบบปิดรับการแนะนำเจ้ามือชั่วคราว');
    END IF;

    p_referrer_ref := trim(COALESCE(p_referrer_ref, ''));
    IF p_referrer_ref = '' THEN
        RETURN jsonb_build_object('success', false, 'message', 'ไม่ระบุรหัสผู้แนะนำ');
    END IF;

    -- Resolve Referrer (by UUID or member_code)
    v_is_uuid := p_referrer_ref ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    IF v_is_uuid THEN
        SELECT id INTO v_referrer_id FROM public.profiles WHERE id = p_referrer_ref::uuid;
    ELSE
        SELECT id INTO v_referrer_id FROM public.profiles WHERE member_code = p_referrer_ref;
    END IF;

    IF v_referrer_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'message', 'ไม่พบข้อมูลผู้แนะนำ');
    END IF;

    IF v_referrer_id = p_referred_dealer_id THEN
        RETURN jsonb_build_object('success', false, 'message', 'ไม่สามารถแนะนำตัวเองได้');
    END IF;

    -- Leave commission_rate NULL so it dynamically follows global default_dealer_referral_rate unless customized
    INSERT INTO public.dealer_referrals (
        referrer_id,
        referred_dealer_id,
        commission_rate,
        status
    ) VALUES (
        v_referrer_id,
        p_referred_dealer_id,
        NULL,
        'active'
    )
    ON CONFLICT (referred_dealer_id) DO NOTHING
    RETURNING id INTO v_new_id;

    IF v_new_id IS NOT NULL THEN
        RETURN jsonb_build_object('success', true, 'referral_id', v_new_id, 'referrer_id', v_referrer_id);
    ELSE
        RETURN jsonb_build_object('success', false, 'message', 'ดีลเลอร์นี้มีผู้แนะนำอยู่แล้ว');
    END IF;
END;
$$;

-- 4. Update process_dealer_referral_commission: checks dealer_referral_commission_enabled (global)
--    AND dealer_referrals.status = 'active' (per individual pair)
CREATE OR REPLACE FUNCTION public.process_dealer_referral_commission(
    p_dealer_id UUID,
    p_round_id UUID,
    p_lottery_type TEXT,
    p_system_revenue DECIMAL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_referral RECORD;
    v_comm_rate DECIMAL(5, 2);
    v_comm_amount DECIMAL(15, 2);
    v_default_rate DECIMAL(5, 2) := 10.00;
    v_comm_enabled TEXT := 'true';
    v_comm_id UUID;
BEGIN
    -- Check global commission payout switch (independent from new referral registration switch)
    SELECT value INTO v_comm_enabled
    FROM public.system_settings
    WHERE key = 'dealer_referral_commission_enabled';

    IF COALESCE(LOWER(v_comm_enabled), 'true') = 'false' THEN
        RETURN jsonb_build_object('success', false, 'message', 'ระบบปิดการแบ่งรายได้แนะนำชั่วคราว');
    END IF;

    IF p_system_revenue IS NULL OR p_system_revenue <= 0 THEN
        RETURN jsonb_build_object('success', false, 'message', 'ไม่มีรายได้ระบบในงวดนี้');
    END IF;

    -- Find active referral relationship (if status = 'suspended', commission is paused for this dealer)
    SELECT * INTO v_referral
    FROM public.dealer_referrals
    WHERE referred_dealer_id = p_dealer_id AND status = 'active'
    LIMIT 1;

    IF v_referral IS NULL THEN
        RETURN jsonb_build_object('success', false, 'message', 'ดีลเลอร์รายนี้ไม่มีผู้แนะนำหรือถูกปิดการแบ่งรายได้รายบุคคล');
    END IF;

    -- Determine commission rate
    IF v_referral.commission_rate IS NOT NULL THEN
        v_comm_rate := v_referral.commission_rate;
    ELSE
        SELECT COALESCE(NULLIF(value, '')::numeric, 10.00) INTO v_default_rate
        FROM public.system_settings
        WHERE key = 'default_dealer_referral_rate';
        v_comm_rate := v_default_rate;
    END IF;

    IF v_comm_rate <= 0 THEN
        RETURN jsonb_build_object('success', false, 'message', 'อัตราค่าคอมมิชชั่นเป็น 0%');
    END IF;

    v_comm_amount := ROUND((p_system_revenue * (v_comm_rate / 100.0)), 2);

    IF v_comm_amount <= 0 THEN
        RETURN jsonb_build_object('success', false, 'message', 'ยอดคอมมิชชั่นเป็น 0');
    END IF;

    INSERT INTO public.dealer_referral_commissions (
        referral_id,
        referrer_id,
        referred_dealer_id,
        round_id,
        lottery_type,
        system_revenue,
        commission_rate,
        commission_amount,
        status
    ) VALUES (
        v_referral.id,
        v_referral.referrer_id,
        p_dealer_id,
        p_round_id,
        p_lottery_type,
        p_system_revenue,
        v_comm_rate,
        v_comm_amount,
        'completed'
    )
    RETURNING id INTO v_comm_id;

    UPDATE public.profiles
    SET referral_wallet_balance = COALESCE(referral_wallet_balance, 0.00) + v_comm_amount
    WHERE id = v_referral.referrer_id;

    RETURN jsonb_build_object(
        'success', true,
        'commission_id', v_comm_id,
        'referrer_id', v_referral.referrer_id,
        'commission_rate', v_comm_rate,
        'commission_amount', v_comm_amount,
        'system_revenue', p_system_revenue
    );
END;
$$;
