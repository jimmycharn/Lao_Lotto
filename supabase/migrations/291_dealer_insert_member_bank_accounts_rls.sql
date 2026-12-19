-- Migration: 291_dealer_insert_member_bank_accounts_rls.sql
-- Description:
-- Allow dealers to insert bank accounts into user_bank_accounts on behalf of their active members
-- (e.g., when a member sends their bank account via LINE chat and hasn't added it themselves).

DROP POLICY IF EXISTS "Dealers can insert member bank accounts" ON public.user_bank_accounts;
CREATE POLICY "Dealers can insert member bank accounts" ON public.user_bank_accounts
    FOR INSERT WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.user_dealer_memberships udm
            WHERE udm.user_id = user_bank_accounts.user_id
              AND udm.dealer_id = auth.uid()
              AND udm.status = 'active'
        )
    );
