-- ============================================================================
-- Migration 010: Admin Member Permanent Delete RPC (`admin_delete_member`)
-- Safely removes a member from auth.users (cascading profiles, meals, deposits)
-- while preserving mess ledger integrity by reassigning recorded_by audit columns.
-- ============================================================================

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

  -- Reassign audit references that use ON DELETE RESTRICT before cascading user removal
  UPDATE public.deposits
  SET recorded_by = v_admin_id
  WHERE recorded_by = p_member_id;

  UPDATE public.expenses
  SET recorded_by = v_admin_id
  WHERE recorded_by = p_member_id;

  -- Removing from auth.users cascades to public.profiles -> meals, deposits, deposit_requests, schedules, logs
  DELETE FROM auth.users WHERE id = p_member_id;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_delete_member(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_delete_member(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
