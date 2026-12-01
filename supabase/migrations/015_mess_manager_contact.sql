-- ============================================================================
-- Migration 015: Public-Safe Mess Manager Contact RPC (`get_mess_manager_contact`)
-- Exposes ONLY the active Mess Manager's (Admin) name, phone, floor/room, and photo
-- so it can be displayed on the main home page and navigation menu.
-- ============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS avatar_url text;

CREATE OR REPLACE FUNCTION public.get_mess_manager_contact()
RETURNS TABLE (
  full_name text,
  phone text,
  room_number text,
  avatar_url text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    p.full_name,
    p.phone,
    p.room_number,
    p.avatar_url
  FROM public.profiles p
  WHERE p.is_active = true
    AND p.role = 'admin'
  ORDER BY p.created_at ASC
  LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION public.get_mess_manager_contact() TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
