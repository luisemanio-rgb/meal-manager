-- ============================================================================
-- Migration 002: Role Helpers, Auth Triggers & Strict Row Level Security (RLS)
-- ============================================================================

-- Helper functions executed with definer rights to check trusted DB role
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid() AND is_active = true;
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((SELECT role = 'admin' AND is_active = true FROM public.profiles WHERE id = auth.uid()), false);
$$;

CREATE OR REPLACE FUNCTION public.is_accountant_or_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((SELECT role IN ('admin', 'accountant') AND is_active = true FROM public.profiles WHERE id = auth.uid()), false);
$$;

-- Signup Trigger: ALWAYS assigns role = 'member'.
-- Public registration can NEVER create an admin or accountant account.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name text;
BEGIN
  v_name := COALESCE(
    NULLIF(trim(NEW.raw_user_meta_data ->> 'full_name'), ''),
    split_part(COALESCE(NEW.email, 'Member'), '@', 1)
  );

  INSERT INTO public.profiles (id, full_name, email, phone, room_number, role, is_active)
  VALUES (
    NEW.id,
    v_name,
    lower(NEW.email),
    NULLIF(trim(NEW.raw_user_meta_data ->> 'phone'), ''),
    NULLIF(trim(NEW.raw_user_meta_data ->> 'room_number'), ''),
    'member',
    true
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Privilege Escalation Guard:
-- Prevents any non-admin authenticated user from modifying their own role or is_active flag.
CREATE OR REPLACE FUNCTION public.protect_profile_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Allow privileged DB sessions (e.g., Supabase SQL Editor / migrations) when auth.uid() is NULL
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF (NEW.role IS DISTINCT FROM OLD.role OR NEW.is_active IS DISTINCT FROM OLD.is_active) THEN
    IF NOT public.is_admin() THEN
      RAISE EXCEPTION 'Permission denied: only an authorized Admin can change roles or account status.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profile_privileged_columns ON public.profiles;
CREATE TRIGGER trg_protect_profile_privileged_columns
BEFORE UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.protect_profile_privileged_columns();

-- Enable RLS on ALL tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meal_automation_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meal_change_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deposits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;

-- Force RLS even for table owners where applicable (Supabase service_role bypasses RLS by design)
ALTER TABLE public.profiles FORCE ROW LEVEL SECURITY;
ALTER TABLE public.meal_automation_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE public.meals FORCE ROW LEVEL SECURITY;
ALTER TABLE public.meal_change_logs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.deposits FORCE ROW LEVEL SECURITY;
ALTER TABLE public.expenses FORCE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- RLS Policies: profiles
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS profiles_select_own_or_staff ON public.profiles;
CREATE POLICY profiles_select_own_or_staff
  ON public.profiles FOR SELECT
  TO authenticated
  USING (id = auth.uid() OR public.is_accountant_or_admin());

DROP POLICY IF EXISTS profiles_update_own_safe ON public.profiles;
CREATE POLICY profiles_update_own_safe
  ON public.profiles FOR UPDATE
  TO authenticated
  USING (id = auth.uid() OR public.is_admin())
  WITH CHECK (id = auth.uid() OR public.is_admin());

-- ----------------------------------------------------------------------------
-- RLS Policies: meal_automation_settings
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS settings_select_authenticated ON public.meal_automation_settings;
CREATE POLICY settings_select_authenticated
  ON public.meal_automation_settings FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS settings_update_admin_only ON public.meal_automation_settings;
CREATE POLICY settings_update_admin_only
  ON public.meal_automation_settings FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- RLS Policies: meal_change_logs
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS logs_select_own_or_admin ON public.meal_change_logs;
CREATE POLICY logs_select_own_or_admin
  ON public.meal_change_logs FOR SELECT
  TO authenticated
  USING (member_id = auth.uid() OR public.is_admin());

-- Writes happen through SECURITY DEFINER RPCs; admins can insert if needed
DROP POLICY IF EXISTS logs_insert_admin_only ON public.meal_change_logs;
CREATE POLICY logs_insert_admin_only
  ON public.meal_change_logs FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- RLS Policies: deposits
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS deposits_select_own_or_staff ON public.deposits;
CREATE POLICY deposits_select_own_or_staff
  ON public.deposits FOR SELECT
  TO authenticated
  USING (member_id = auth.uid() OR public.is_accountant_or_admin());

DROP POLICY IF EXISTS deposits_write_staff_only ON public.deposits;
CREATE POLICY deposits_write_staff_only
  ON public.deposits FOR ALL
  TO authenticated
  USING (public.is_accountant_or_admin())
  WITH CHECK (public.is_accountant_or_admin());

-- ----------------------------------------------------------------------------
-- RLS Policies: expenses
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS expenses_select_authenticated ON public.expenses;
CREATE POLICY expenses_select_authenticated
  ON public.expenses FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS expenses_write_staff_only ON public.expenses;
CREATE POLICY expenses_write_staff_only
  ON public.expenses FOR ALL
  TO authenticated
  USING (public.is_accountant_or_admin())
  WITH CHECK (public.is_accountant_or_admin());
