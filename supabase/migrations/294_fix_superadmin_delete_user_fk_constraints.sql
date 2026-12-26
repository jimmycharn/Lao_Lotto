-- Migration: 294_fix_superadmin_delete_user_fk_constraints.sql
-- Description: Fix foreign key constraint violation (submissions_submitted_by_fkey and other nullable audit FKs)
--              when SuperAdmin deletes a user via delete_user_by_superadmin.

-- 1. Update submissions.submitted_by FK to ON DELETE SET NULL so deleting a submitter
--    preserves existing bet submissions without blocking user deletion.
ALTER TABLE public.submissions
  DROP CONSTRAINT IF EXISTS submissions_submitted_by_fkey;

ALTER TABLE public.submissions
  ADD CONSTRAINT submissions_submitted_by_fkey
  FOREIGN KEY (submitted_by)
  REFERENCES public.profiles(id)
  ON DELETE SET NULL;

-- 2. Upgrade delete_user_by_superadmin RPC to safely nullify any remaining nullable
--    NO ACTION / RESTRICT foreign keys referencing public.profiles(id) or auth.users(id)
--    before deleting the user.
CREATE OR REPLACE FUNCTION public.delete_user_by_superadmin(target_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_fk RECORD;
BEGIN
  -- Verify calling user is superadmin
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'superadmin'
  ) THEN
    RAISE EXCEPTION 'Unauthorized: Only superadmins can delete users';
  END IF;

  -- Prevent deleting self
  IF target_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot delete your own superadmin account';
  END IF;

  -- Nullify all nullable NO ACTION / RESTRICT FK columns referencing public.profiles(id)
  FOR v_fk IN
    SELECT
      ns.nspname AS schema_name,
      cls.relname AS table_name,
      att.attname AS column_name
    FROM pg_constraint con
    JOIN pg_class cls ON cls.oid = con.conrelid
    JOIN pg_namespace ns ON ns.oid = cls.relnamespace
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = con.conkey[1]
    WHERE con.contype = 'f'
      AND con.confrelid = 'public.profiles'::regclass
      AND con.confdeltype IN ('a', 'r') -- NO ACTION or RESTRICT
      AND array_length(con.conkey, 1) = 1
      AND NOT att.attnotnull
  LOOP
    EXECUTE format(
      'UPDATE %I.%I SET %I = NULL WHERE %I = $1',
      v_fk.schema_name, v_fk.table_name, v_fk.column_name, v_fk.column_name
    ) USING target_user_id;
  END LOOP;

  -- Delete from public.profiles (cascades owned rows with ON DELETE CASCADE)
  DELETE FROM public.profiles WHERE id = target_user_id;

  -- Delete from auth.users
  DELETE FROM auth.users WHERE id = target_user_id;
END;
$$;
