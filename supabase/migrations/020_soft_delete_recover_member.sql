-- ============================================================================
-- Migration 020: Soft-Delete & Recover Member Accounts (Trash Bin + Purge)
-- Allows Admin to recover accidentally deleted members with all their meals,
-- deposits, financial history, and login access intact, or purge forever.
-- ============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS deleted_by uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL;

-- 1. Soft-delete member (moves to Deleted / Recoverable state and pauses auth login)
CREATE OR REPLACE FUNCTION public.admin_delete_member(p_member_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_exists boolean;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Permission denied: Admin access required.';
  END IF;

  IF p_member_id IS NULL THEN
    RAISE EXCEPTION 'Member ID is required.';
  END IF;

  IF p_member_id = v_admin_id THEN
    RAISE EXCEPTION 'You cannot delete your own active Admin account.';
  END IF;

  SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id = p_member_id) INTO v_exists;
  IF NOT v_exists THEN
    RAISE EXCEPTION 'Member account not found.';
  END IF;

  UPDATE public.profiles
  SET
    is_active = false,
    deleted_at = now(),
    deleted_by = v_admin_id,
    updated_at = now()
  WHERE id = p_member_id;

  -- Pause Supabase Auth sign-in while keeping the user row recoverable
  UPDATE auth.users
  SET
    banned_until = '2999-12-31T23:59:59Z'::timestamptz,
    updated_at = now()
  WHERE id = p_member_id;
END;
$$;

-- 2. Recover a soft-deleted member (restores login, profile, meals, and deposits)
CREATE OR REPLACE FUNCTION public.admin_recover_member(p_member_id uuid)
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_row public.profiles%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Permission denied: Admin access required.';
  END IF;

  IF p_member_id IS NULL THEN
    RAISE EXCEPTION 'Member ID is required.';
  END IF;

  UPDATE public.profiles
  SET
    is_active = true,
    deleted_at = NULL,
    deleted_by = NULL,
    updated_at = now()
  WHERE id = p_member_id
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Member account not found.';
  END IF;

  UPDATE auth.users
  SET
    banned_until = NULL,
    updated_at = now()
  WHERE id = p_member_id;

  RETURN v_row;
END;
$$;

-- 3. Permanently purge a deleted member from auth.users (irreversible)
CREATE OR REPLACE FUNCTION public.admin_purge_deleted_member(p_member_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_exists boolean;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Permission denied: Admin access required.';
  END IF;

  IF p_member_id IS NULL THEN
    RAISE EXCEPTION 'Member ID is required.';
  END IF;

  IF p_member_id = v_admin_id THEN
    RAISE EXCEPTION 'You cannot delete your own active Admin account.';
  END IF;

  SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id = p_member_id) INTO v_exists;
  IF NOT v_exists THEN
    RAISE EXCEPTION 'Member account not found.';
  END IF;

  UPDATE public.deposits
  SET recorded_by = v_admin_id
  WHERE recorded_by = p_member_id;

  UPDATE public.expenses
  SET recorded_by = v_admin_id
  WHERE recorded_by = p_member_id;

  DELETE FROM auth.users WHERE id = p_member_id;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_delete_member(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_delete_member(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_recover_member(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_recover_member(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_purge_deleted_member(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_purge_deleted_member(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
