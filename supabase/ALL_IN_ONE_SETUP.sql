-- ============================================================================
-- MessMeal Complete Database Setup (Migrations 001 - 015 Combined)
-- Paste into Supabase SQL Editor and click RUN
-- ============================================================================
-- ============================================================================
-- Migration 001: Initial Schema for Mess Meal & Financial Manager
-- Free-tier compatible (Supabase PostgreSQL + RLS + Realtime)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. User Profiles (linked to auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text NOT NULL CHECK (char_length(trim(full_name)) >= 2),
  email text NOT NULL UNIQUE,
  phone text,
  room_number text,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'accountant', 'member')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Meal Automation Settings (singleton row id = 1)
CREATE TABLE IF NOT EXISTS public.meal_automation_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  automation_enabled boolean NOT NULL DEFAULT true,
  reset_time time NOT NULL DEFAULT '00:00:00',
  activation_time time NOT NULL DEFAULT '10:00:00',
  timezone text NOT NULL DEFAULT 'Asia/Dhaka',
  manual_override text NOT NULL DEFAULT 'none' CHECK (manual_override IN ('none', 'force_open', 'force_closed')),
  override_date date,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.meal_automation_settings (
  id, automation_enabled, reset_time, activation_time, timezone, manual_override, override_date
)
VALUES (
  1, true, '00:00:00', '10:00:00', 'Asia/Dhaka', 'none', NULL
)
ON CONFLICT (id) DO NOTHING;

-- 3. Daily Meals (one row per member, Bangladesh calendar date, and session)
--    Absence of a row for today means OFF; yesterday's rows never carry over.
CREATE TABLE IF NOT EXISTS public.meals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  meal_date date NOT NULL,
  session text NOT NULL CHECK (session IN ('lunch', 'dinner')),
  status text NOT NULL CHECK (status IN ('ON', 'OFF')),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT meals_unique_member_date_session UNIQUE (member_id, meal_date, session)
);

CREATE INDEX IF NOT EXISTS idx_meals_date ON public.meals (meal_date);
CREATE INDEX IF NOT EXISTS idx_meals_member_date ON public.meals (member_id, meal_date);

-- 4. Meal Change Audit Logs
CREATE TABLE IF NOT EXISTS public.meal_change_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  meal_date date NOT NULL,
  session text NOT NULL CHECK (session IN ('lunch', 'dinner')),
  selected_status text NOT NULL CHECK (selected_status IN ('ON', 'OFF')),
  changed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  change_source text NOT NULL DEFAULT 'member' CHECK (change_source IN ('member', 'admin_override', 'system_reset')),
  note text,
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_meal_change_logs_member_date ON public.meal_change_logs (member_id, meal_date DESC, changed_at DESC);

-- 5. Member Deposits (à¦œà¦®à¦¾)
CREATE TABLE IF NOT EXISTS public.deposits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  deposit_date date NOT NULL,
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  payment_method text NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash', 'bkash', 'nagad', 'bank', 'other')),
  note text,
  recorded_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_deposits_date ON public.deposits (deposit_date);
CREATE INDEX IF NOT EXISTS idx_deposits_member_date ON public.deposits (member_id, deposit_date);

-- 6. Mess Expenses (Bazar & Shared Utilities)
CREATE TABLE IF NOT EXISTS public.expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_date date NOT NULL,
  title text NOT NULL CHECK (char_length(trim(title)) >= 1),
  category text NOT NULL DEFAULT 'bazar' CHECK (category IN ('bazar', 'utility', 'other')),
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  shopper_name text,
  note text,
  recorded_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_expenses_date ON public.expenses (expense_date);
CREATE INDEX IF NOT EXISTS idx_expenses_category ON public.expenses (category);

-- Updated_at helper trigger
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_touch ON public.profiles;
CREATE TRIGGER trg_profiles_touch
BEFORE UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_settings_touch ON public.meal_automation_settings;
CREATE TRIGGER trg_settings_touch
BEFORE UPDATE ON public.meal_automation_settings
FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_meals_touch ON public.meals;
CREATE TRIGGER trg_meals_touch
BEFORE UPDATE ON public.meals
FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_deposits_touch ON public.deposits;
CREATE TRIGGER trg_deposits_touch
BEFORE UPDATE ON public.deposits
FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_expenses_touch ON public.expenses;
CREATE TRIGGER trg_expenses_touch
BEFORE UPDATE ON public.expenses
FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- Enable Supabase Realtime on key operational tables
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.meals;
    ALTER PUBLICATION supabase_realtime ADD TABLE public.meal_automation_settings;
    ALTER PUBLICATION supabase_realtime ADD TABLE public.deposits;
    ALTER PUBLICATION supabase_realtime ADD TABLE public.expenses;
  END IF;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END;
$$;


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


-- ============================================================================
-- Migration 003: Bangladesh Timezone Meal Automation, Meals RLS & RPCs
-- ============================================================================

-- Evaluate current meal schedule using configured timezone (default Asia/Dhaka, UTC+06:00)
-- Accepts p_now for deterministic SQL testing; defaults to real server time now().
CREATE OR REPLACE FUNCTION public.evaluate_meal_schedule(p_now timestamptz DEFAULT now())
RETURNS TABLE (
  local_date date,
  local_time time,
  timezone text,
  automation_enabled boolean,
  reset_time time,
  activation_time time,
  manual_override text,
  override_active boolean,
  is_open boolean,
  reason text,
  status_message text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cfg public.meal_automation_settings%ROWTYPE;
  v_local_ts timestamp;
  v_date date;
  v_time time;
  v_override_active boolean := false;
  v_is_open boolean := false;
  v_reason text := 'before_activation';
  v_msg text := '';
BEGIN
  SELECT * INTO v_cfg FROM public.meal_automation_settings WHERE id = 1;

  IF NOT FOUND THEN
    v_cfg.automation_enabled := true;
    v_cfg.reset_time := '00:00:00';
    v_cfg.activation_time := '10:00:00';
    v_cfg.timezone := 'Asia/Dhaka';
    v_cfg.manual_override := 'none';
    v_cfg.override_date := NULL;
  END IF;

  v_local_ts := p_now AT TIME ZONE v_cfg.timezone;
  v_date := v_local_ts::date;
  v_time := v_local_ts::time;

  v_override_active := (
    v_cfg.manual_override <> 'none'
    AND (v_cfg.override_date IS NULL OR v_cfg.override_date = v_date)
  );

  IF v_override_active THEN
    IF v_cfg.manual_override = 'force_closed' THEN
      v_is_open := false;
      v_reason := 'admin_disabled';
      v_msg := 'Meal selection is currently disabled by the Admin.';
    ELSE
      v_is_open := true;
      v_reason := 'admin_opened';
      v_msg := 'Meal selection is now available.';
    END IF;
  ELSIF NOT v_cfg.automation_enabled THEN
    -- Automatic scheduling restrictions disabled; members can select unless Admin closes
    v_is_open := true;
    v_reason := 'automation_disabled';
    v_msg := 'Meal selection is now available.';
  ELSE
    -- Automatic scheduling ON
    IF v_cfg.reset_time <= v_cfg.activation_time THEN
      IF v_time < v_cfg.reset_time THEN
        v_is_open := false;
        v_reason := 'before_reset';
        v_msg := 'Previous day''s meal selection is closed.';
      ELSIF v_time < v_cfg.activation_time THEN
        v_is_open := false;
        v_reason := 'before_activation';
        v_msg := 'Meal selection will open at ' || to_char(v_cfg.activation_time, 'FMHH12:MI AM') || '.';
      ELSE
        v_is_open := true;
        v_reason := 'open';
        v_msg := 'Meal selection is now available.';
      END IF;
    ELSE
      -- Wrap-around schedule (e.g. reset 23:00, open 08:00)
      IF v_time >= v_cfg.reset_time OR v_time < v_cfg.activation_time THEN
        v_is_open := false;
        v_reason := 'before_activation';
        v_msg := 'Meal selection will open at ' || to_char(v_cfg.activation_time, 'FMHH12:MI AM') || '.';
      ELSE
        v_is_open := true;
        v_reason := 'open';
        v_msg := 'Meal selection is now available.';
      END IF;
    END IF;
  END IF;

  RETURN QUERY SELECT
    v_date,
    v_time,
    v_cfg.timezone,
    v_cfg.automation_enabled,
    v_cfg.reset_time,
    v_cfg.activation_time,
    v_cfg.manual_override,
    v_override_active,
    v_is_open,
    v_reason,
    v_msg;
END;
$$;

-- Helper returning today's calendar date in the configured Bangladesh timezone
CREATE OR REPLACE FUNCTION public.current_meal_date()
RETURNS date
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT local_date FROM public.evaluate_meal_schedule(now());
$$;

-- RLS Policies for meals (enforces schedule even on direct PostgREST access)
DROP POLICY IF EXISTS meals_select_own_or_staff ON public.meals;
CREATE POLICY meals_select_own_or_staff
  ON public.meals FOR SELECT
  TO authenticated
  USING (member_id = auth.uid() OR public.is_accountant_or_admin());

DROP POLICY IF EXISTS meals_insert_member_or_admin ON public.meals;
CREATE POLICY meals_insert_member_or_admin
  ON public.meals FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_admin()
    OR (
      member_id = auth.uid()
      AND meal_date = public.current_meal_date()
      AND (SELECT is_open FROM public.evaluate_meal_schedule(now())) = true
    )
  );

DROP POLICY IF EXISTS meals_update_member_or_admin ON public.meals;
CREATE POLICY meals_update_member_or_admin
  ON public.meals FOR UPDATE
  TO authenticated
  USING (
    public.is_admin()
    OR (
      member_id = auth.uid()
      AND meal_date = public.current_meal_date()
      AND (SELECT is_open FROM public.evaluate_meal_schedule(now())) = true
    )
  )
  WITH CHECK (
    public.is_admin()
    OR (
      member_id = auth.uid()
      AND meal_date = public.current_meal_date()
      AND (SELECT is_open FROM public.evaluate_meal_schedule(now())) = true
    )
  );

DROP POLICY IF EXISTS meals_delete_admin_only ON public.meals;
CREATE POLICY meals_delete_admin_only
  ON public.meals FOR DELETE
  TO authenticated
  USING (public.is_admin());

-- Member RPC: Set today's Lunch or Dinner status with full server-side validation & audit log
CREATE OR REPLACE FUNCTION public.set_my_meal(
  p_session text,
  p_status text
)
RETURNS TABLE (
  meal_date date,
  session text,
  status text,
  updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_sched record;
  v_active boolean;
  v_row public.meals%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT is_active INTO v_active FROM public.profiles WHERE id = v_uid;
  IF NOT COALESCE(v_active, false) THEN
    RAISE EXCEPTION 'Your account is inactive. Contact the Admin.';
  END IF;

  IF p_session NOT IN ('lunch', 'dinner') THEN
    RAISE EXCEPTION 'Invalid session. Must be lunch or dinner.';
  END IF;

  IF p_status NOT IN ('ON', 'OFF') THEN
    RAISE EXCEPTION 'Invalid status. Must be ON or OFF.';
  END IF;

  SELECT * INTO v_sched FROM public.evaluate_meal_schedule(now());

  IF NOT v_sched.is_open THEN
    RAISE EXCEPTION '%', v_sched.status_message;
  END IF;

  INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
  VALUES (v_uid, v_sched.local_date, p_session, p_status, v_uid)
  ON CONFLICT ON CONSTRAINT meals_unique_member_date_session
  DO UPDATE SET
    status = EXCLUDED.status,
    updated_by = v_uid,
    updated_at = now()
  RETURNING * INTO v_row;

  INSERT INTO public.meal_change_logs (
    member_id, meal_date, session, selected_status, changed_by, change_source
  )
  VALUES (
    v_uid, v_sched.local_date, p_session, p_status, v_uid, 'member'
  );

  RETURN QUERY SELECT v_row.meal_date, v_row.session, v_row.status, v_row.updated_at;
END;
$$;

-- Admin RPC: Correct or override any member's meal for any date
CREATE OR REPLACE FUNCTION public.admin_set_member_meal(
  p_member_id uuid,
  p_meal_date date,
  p_session text,
  p_status text,
  p_note text DEFAULT NULL
)
RETURNS TABLE (
  member_id uuid,
  meal_date date,
  session text,
  status text,
  updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.meals%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Permission denied: Admin access required.';
  END IF;

  IF p_session NOT IN ('lunch', 'dinner') THEN
    RAISE EXCEPTION 'Invalid session.';
  END IF;

  IF p_status NOT IN ('ON', 'OFF') THEN
    RAISE EXCEPTION 'Invalid status.';
  END IF;

  INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
  VALUES (p_member_id, p_meal_date, p_session, p_status, auth.uid())
  ON CONFLICT ON CONSTRAINT meals_unique_member_date_session
  DO UPDATE SET
    status = EXCLUDED.status,
    updated_by = auth.uid(),
    updated_at = now()
  RETURNING * INTO v_row;

  INSERT INTO public.meal_change_logs (
    member_id, meal_date, session, selected_status, changed_by, change_source, note
  )
  VALUES (
    p_member_id, p_meal_date, p_session, p_status, auth.uid(), 'admin_override', p_note
  );

  RETURN QUERY SELECT v_row.member_id, v_row.meal_date, v_row.session, v_row.status, v_row.updated_at;
END;
$$;

-- Admin RPC: Bulk set today's meal status for all active members
CREATE OR REPLACE FUNCTION public.admin_bulk_set_today_meals(
  p_session text,
  p_status text,
  p_note text DEFAULT 'Admin bulk meal update'
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today date;
  v_count integer := 0;
  v_member record;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Permission denied: Admin access required.';
  END IF;

  IF p_session NOT IN ('lunch', 'dinner') OR p_status NOT IN ('ON', 'OFF') THEN
    RAISE EXCEPTION 'Invalid session or status.';
  END IF;

  v_today := public.current_meal_date();

  FOR v_member IN SELECT id FROM public.profiles WHERE is_active = true LOOP
    INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
    VALUES (v_member.id, v_today, p_session, p_status, auth.uid())
    ON CONFLICT (member_id, meal_date, session)
    DO UPDATE SET
      status = EXCLUDED.status,
      updated_by = auth.uid(),
      updated_at = now();

    INSERT INTO public.meal_change_logs (
      member_id, meal_date, session, selected_status, changed_by, change_source, note
    )
    VALUES (
      v_member.id, v_today, p_session, p_status, auth.uid(), 'admin_override', p_note
    );

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

-- Admin / Accountant RPC: Get daily meal attendance sheet (defaults all unset members to OFF)
CREATE OR REPLACE FUNCTION public.get_daily_meal_sheet(p_date date DEFAULT NULL)
RETURNS TABLE (
  member_id uuid,
  full_name text,
  room_number text,
  role text,
  lunch_status text,
  dinner_status text,
  lunch_updated_at timestamptz,
  dinner_updated_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target_date date;
BEGIN
  IF NOT public.is_accountant_or_admin() THEN
    RAISE EXCEPTION 'Permission denied: Admin or Accountant access required.';
  END IF;

  v_target_date := COALESCE(p_date, public.current_meal_date());

  RETURN QUERY
  SELECT
    p.id AS member_id,
    p.full_name,
    p.room_number,
    p.role,
    COALESCE(l.status, 'OFF') AS lunch_status,
    COALESCE(d.status, 'OFF') AS dinner_status,
    l.updated_at AS lunch_updated_at,
    d.updated_at AS dinner_updated_at
  FROM public.profiles p
  LEFT JOIN public.meals l
    ON l.member_id = p.id AND l.meal_date = v_target_date AND l.session = 'lunch'
  LEFT JOIN public.meals d
    ON d.member_id = p.id AND d.meal_date = v_target_date AND d.session = 'dinner'
  WHERE p.is_active = true
  ORDER BY p.full_name ASC;
END;
$$;

-- Member RPC: Get own monthly financial summary (preserves privacy of other members)
CREATE OR REPLACE FUNCTION public.get_my_financial_summary(p_month text)
RETURNS TABLE (
  month_key text,
  total_mess_meals bigint,
  total_bazar numeric,
  total_utility numeric,
  active_members bigint,
  meal_rate numeric,
  shared_per_member numeric,
  my_meals bigint,
  my_meal_cost numeric,
  my_shared_cost numeric,
  my_total_expense numeric,
  my_total_deposit numeric,
  my_due numeric,
  my_receivable numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_start date;
  v_end date;
  v_total_meals bigint;
  v_total_bazar numeric;
  v_total_utility numeric;
  v_active_members bigint;
  v_meal_rate numeric;
  v_shared_per_member numeric;
  v_my_meals bigint;
  v_my_deposit numeric;
  v_my_meal_cost numeric;
  v_my_total_expense numeric;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  v_start := to_date(p_month || '-01', 'YYYY-MM-DD');
  v_end := (v_start + interval '1 month' - interval '1 day')::date;

  SELECT COUNT(*) INTO v_total_meals
  FROM public.meals
  WHERE meal_date BETWEEN v_start AND v_end AND status = 'ON';

  SELECT COALESCE(SUM(amount), 0) INTO v_total_bazar
  FROM public.expenses
  WHERE expense_date BETWEEN v_start AND v_end AND category = 'bazar';

  SELECT COALESCE(SUM(amount), 0) INTO v_total_utility
  FROM public.expenses
  WHERE expense_date BETWEEN v_start AND v_end AND category IN ('utility', 'other');

  SELECT COUNT(*) INTO v_active_members
  FROM public.profiles WHERE is_active = true;

  v_meal_rate := CASE WHEN v_total_meals > 0 THEN round(v_total_bazar / v_total_meals, 2) ELSE 0 END;
  v_shared_per_member := CASE WHEN v_active_members > 0 THEN round(v_total_utility / v_active_members, 2) ELSE 0 END;

  SELECT COUNT(*) INTO v_my_meals
  FROM public.meals
  WHERE member_id = v_uid AND meal_date BETWEEN v_start AND v_end AND status = 'ON';

  SELECT COALESCE(SUM(amount), 0) INTO v_my_deposit
  FROM public.deposits
  WHERE member_id = v_uid AND deposit_date BETWEEN v_start AND v_end;

  v_my_meal_cost := round(v_my_meals * v_meal_rate, 2);
  v_my_total_expense := round(v_my_meal_cost + v_shared_per_member, 2);

  RETURN QUERY SELECT
    p_month,
    v_total_meals,
    v_total_bazar,
    v_total_utility,
    v_active_members,
    v_meal_rate,
    v_shared_per_member,
    v_my_meals,
    v_my_meal_cost,
    v_shared_per_member,
    v_my_total_expense,
    v_my_deposit,
    GREATEST(0, round(v_my_total_expense - v_my_deposit, 2)),
    GREATEST(0, round(v_my_deposit - v_my_total_expense, 2));
END;
$$;

-- Admin / Accountant RPC: Full monthly financial settlement sheet across all members
CREATE OR REPLACE FUNCTION public.get_monthly_financial_sheet(p_month text)
RETURNS TABLE (
  member_id uuid,
  full_name text,
  room_number text,
  meals_count bigint,
  meal_rate numeric,
  meal_cost numeric,
  shared_cost numeric,
  total_expense numeric,
  total_deposit numeric,
  due_amount numeric,
  receivable_amount numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_start date;
  v_end date;
  v_total_meals bigint;
  v_total_bazar numeric;
  v_total_utility numeric;
  v_active_members bigint;
  v_meal_rate numeric;
  v_shared_per_member numeric;
BEGIN
  IF NOT public.is_accountant_or_admin() THEN
    RAISE EXCEPTION 'Permission denied: Admin or Accountant access required.';
  END IF;

  v_start := to_date(p_month || '-01', 'YYYY-MM-DD');
  v_end := (v_start + interval '1 month' - interval '1 day')::date;

  SELECT COUNT(*) INTO v_total_meals
  FROM public.meals
  WHERE meal_date BETWEEN v_start AND v_end AND status = 'ON';

  SELECT COALESCE(SUM(amount), 0) INTO v_total_bazar
  FROM public.expenses
  WHERE expense_date BETWEEN v_start AND v_end AND category = 'bazar';

  SELECT COALESCE(SUM(amount), 0) INTO v_total_utility
  FROM public.expenses
  WHERE expense_date BETWEEN v_start AND v_end AND category IN ('utility', 'other');

  SELECT COUNT(*) INTO v_active_members
  FROM public.profiles WHERE is_active = true;

  v_meal_rate := CASE WHEN v_total_meals > 0 THEN round(v_total_bazar / v_total_meals, 2) ELSE 0 END;
  v_shared_per_member := CASE WHEN v_active_members > 0 THEN round(v_total_utility / v_active_members, 2) ELSE 0 END;

  RETURN QUERY
  WITH member_meals AS (
    SELECT m.member_id, COUNT(*)::bigint AS cnt
    FROM public.meals m
    WHERE m.meal_date BETWEEN v_start AND v_end AND m.status = 'ON'
    GROUP BY m.member_id
  ),
  member_deposits AS (
    SELECT d.member_id, COALESCE(SUM(d.amount), 0) AS total_dep
    FROM public.deposits d
    WHERE d.deposit_date BETWEEN v_start AND v_end
    GROUP BY d.member_id
  )
  SELECT
    p.id,
    p.full_name,
    p.room_number,
    COALESCE(mm.cnt, 0) AS meals_count,
    v_meal_rate AS meal_rate,
    round(COALESCE(mm.cnt, 0) * v_meal_rate, 2) AS meal_cost,
    v_shared_per_member AS shared_cost,
    round(COALESCE(mm.cnt, 0) * v_meal_rate + v_shared_per_member, 2) AS total_expense,
    COALESCE(md.total_dep, 0) AS total_deposit,
    GREATEST(0, round((COALESCE(mm.cnt, 0) * v_meal_rate + v_shared_per_member) - COALESCE(md.total_dep, 0), 2)) AS due_amount,
    GREATEST(0, round(COALESCE(md.total_dep, 0) - (COALESCE(mm.cnt, 0) * v_meal_rate + v_shared_per_member), 2)) AS receivable_amount
  FROM public.profiles p
  LEFT JOIN member_meals mm ON mm.member_id = p.id
  LEFT JOIN member_deposits md ON md.member_id = p.id
  WHERE p.is_active = true
  ORDER BY p.full_name ASC;
END;
$$;


-- ============================================================================
-- Migration 004: Secure Initial Admin Bootstrap & Role Management
-- ============================================================================

-- One-time initial Admin promotion function.
-- Can ONLY be executed from Supabase SQL Editor (postgres / service_role).
-- Refuses to execute if an Admin already exists in public.profiles.
CREATE OR REPLACE FUNCTION public.promote_initial_admin(target_email text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_count integer;
  v_user_id uuid;
BEGIN
  SELECT COUNT(*) INTO v_admin_count FROM public.profiles WHERE role = 'admin';
  IF v_admin_count > 0 THEN
    RAISE EXCEPTION 'An Admin account already exists. Use the Admin Panel to manage additional roles.';
  END IF;

  SELECT id INTO v_user_id FROM public.profiles WHERE lower(email) = lower(trim(target_email));
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'No user profile found for email: %. Create the user in Supabase Auth first.', target_email;
  END IF;

  UPDATE public.profiles
  SET role = 'admin', is_active = true, updated_at = now()
  WHERE id = v_user_id;

  RETURN 'Successfully promoted ' || lower(trim(target_email)) || ' to initial Admin.';
END;
$$;

-- Revoke public/authenticated execution of bootstrap function so no frontend user can ever call it
REVOKE ALL ON FUNCTION public.promote_initial_admin(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.promote_initial_admin(text) FROM anon;
REVOKE ALL ON FUNCTION public.promote_initial_admin(text) FROM authenticated;

-- Admin-only RPC to manage member roles (member <-> accountant, or promote co-admin) and active status
CREATE OR REPLACE FUNCTION public.admin_update_member_access(
  p_member_id uuid,
  p_role text,
  p_is_active boolean
)
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_updated public.profiles%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Permission denied: Admin access required.';
  END IF;

  IF p_role NOT IN ('admin', 'accountant', 'member') THEN
    RAISE EXCEPTION 'Invalid role.';
  END IF;

  IF p_member_id = auth.uid() AND (p_role <> 'admin' OR p_is_active = false) THEN
    RAISE EXCEPTION 'You cannot demote or deactivate your own active Admin account.';
  END IF;

  UPDATE public.profiles
  SET role = p_role, is_active = p_is_active, updated_at = now()
  WHERE id = p_member_id
  RETURNING * INTO v_updated;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Member not found.';
  END IF;

  RETURN v_updated;
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_update_member_access(uuid, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.evaluate_meal_schedule(timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_meal_date() TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_my_meal(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_member_meal(uuid, date, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_bulk_set_today_meals(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_daily_meal_sheet(date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_financial_summary(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_monthly_financial_sheet(text) TO authenticated;


-- ============================================================================
-- Migration 005: Explicit Schema & Table Grants for `authenticated` Role
-- Required when Supabase "Grant API access to new tables automatically" is off.
-- RLS policies still strictly enforce per-row and per-role security.
-- ============================================================================

GRANT USAGE ON SCHEMA public TO authenticated;

GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT, UPDATE ON public.meal_automation_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.meals TO authenticated;
GRANT SELECT, INSERT ON public.meal_change_logs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.deposits TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.expenses TO authenticated;

-- Backfill profiles for any auth.users created before trigger/grants were applied
INSERT INTO public.profiles (id, full_name, email, phone, room_number, role, is_active)
SELECT
  u.id,
  COALESCE(NULLIF(trim(u.raw_user_meta_data ->> 'full_name'), ''), split_part(COALESCE(u.email, 'Member'), '@', 1)),
  lower(u.email),
  NULLIF(trim(u.raw_user_meta_data ->> 'phone'), ''),
  NULLIF(trim(u.raw_user_meta_data ->> 'room_number'), ''),
  'member',
  true
FROM auth.users u
ON CONFLICT (id) DO NOTHING;


-- ============================================================================
-- Migration 006:
-- 1. Fix ambiguous "meal_date" column reference in set_my_meal & admin_set_member_meal
-- 2. Add atomic set_my_both_meals(p_status) RPC for Both ON / Both OFF button
-- 3. Add member meal_mode ('daily' | 'continuous') + set_my_meal_mode RPC
-- 4. Add member_meal_schedules table + RLS + save/delete RPCs for date-range scheduling
-- ============================================================================

-- 1. Add meal_mode column to profiles ('daily' resets OFF at midnight, 'continuous' stays ON unless turned OFF)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS meal_mode text NOT NULL DEFAULT 'daily'
  CHECK (meal_mode IN ('daily', 'continuous'));

-- 2. Fix set_my_meal
CREATE OR REPLACE FUNCTION public.set_my_meal(
  p_session text,
  p_status text
)
RETURNS TABLE (
  meal_date date,
  session text,
  status text,
  updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_sched record;
  v_active boolean;
  v_row public.meals%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT is_active INTO v_active FROM public.profiles WHERE id = v_uid;
  IF NOT COALESCE(v_active, false) THEN
    RAISE EXCEPTION 'Your account is inactive. Contact the Admin.';
  END IF;

  IF p_session NOT IN ('lunch', 'dinner') THEN
    RAISE EXCEPTION 'Invalid session. Must be lunch or dinner.';
  END IF;

  IF p_status NOT IN ('ON', 'OFF') THEN
    RAISE EXCEPTION 'Invalid status. Must be ON or OFF.';
  END IF;

  SELECT * INTO v_sched FROM public.evaluate_meal_schedule(now());

  IF NOT v_sched.is_open THEN
    RAISE EXCEPTION '%', v_sched.status_message;
  END IF;

  INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
  VALUES (v_uid, v_sched.local_date, p_session, p_status, v_uid)
  ON CONFLICT ON CONSTRAINT meals_unique_member_date_session
  DO UPDATE SET
    status = EXCLUDED.status,
    updated_by = v_uid,
    updated_at = now()
  RETURNING * INTO v_row;

  INSERT INTO public.meal_change_logs (
    member_id, meal_date, session, selected_status, changed_by, change_source
  )
  VALUES (
    v_uid, v_sched.local_date, p_session, p_status, v_uid, 'member'
  );

  RETURN QUERY SELECT v_row.meal_date, v_row.session, v_row.status, v_row.updated_at;
END;
$$;

-- 3. Fix admin_set_member_meal
CREATE OR REPLACE FUNCTION public.admin_set_member_meal(
  p_member_id uuid,
  p_meal_date date,
  p_session text,
  p_status text,
  p_note text DEFAULT NULL
)
RETURNS TABLE (
  member_id uuid,
  meal_date date,
  session text,
  status text,
  updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.meals%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Permission denied: Admin access required.';
  END IF;

  IF p_session NOT IN ('lunch', 'dinner') THEN
    RAISE EXCEPTION 'Invalid session.';
  END IF;

  IF p_status NOT IN ('ON', 'OFF') THEN
    RAISE EXCEPTION 'Invalid status.';
  END IF;

  INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
  VALUES (p_member_id, p_meal_date, p_session, p_status, auth.uid())
  ON CONFLICT ON CONSTRAINT meals_unique_member_date_session
  DO UPDATE SET
    status = EXCLUDED.status,
    updated_by = auth.uid(),
    updated_at = now()
  RETURNING * INTO v_row;

  INSERT INTO public.meal_change_logs (
    member_id, meal_date, session, selected_status, changed_by, change_source, note
  )
  VALUES (
    p_member_id, p_meal_date, p_session, p_status, auth.uid(), 'admin_override', p_note
  );

  RETURN QUERY SELECT v_row.member_id, v_row.meal_date, v_row.session, v_row.status, v_row.updated_at;
END;
$$;

-- 4. Atomic "Both ON / Both OFF" RPC for today
CREATE OR REPLACE FUNCTION public.set_my_both_meals(p_status text)
RETURNS date
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_sched record;
  v_active boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT is_active INTO v_active FROM public.profiles WHERE id = v_uid;
  IF NOT COALESCE(v_active, false) THEN
    RAISE EXCEPTION 'Your account is inactive. Contact the Admin.';
  END IF;

  IF p_status NOT IN ('ON', 'OFF') THEN
    RAISE EXCEPTION 'Invalid status. Must be ON or OFF.';
  END IF;

  SELECT * INTO v_sched FROM public.evaluate_meal_schedule(now());

  IF NOT v_sched.is_open THEN
    RAISE EXCEPTION '%', v_sched.status_message;
  END IF;

  INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
  VALUES
    (v_uid, v_sched.local_date, 'lunch', p_status, v_uid),
    (v_uid, v_sched.local_date, 'dinner', p_status, v_uid)
  ON CONFLICT ON CONSTRAINT meals_unique_member_date_session
  DO UPDATE SET
    status = EXCLUDED.status,
    updated_by = v_uid,
    updated_at = now();

  INSERT INTO public.meal_change_logs (
    member_id, meal_date, session, selected_status, changed_by, change_source, note
  )
  VALUES
    (v_uid, v_sched.local_date, 'lunch', p_status, v_uid, 'member', 'Both meals quick toggle'),
    (v_uid, v_sched.local_date, 'dinner', p_status, v_uid, 'member', 'Both meals quick toggle');

  RETURN v_sched.local_date;
END;
$$;

-- 5. Member preference: Daily Reset vs Continuous Auto-ON
CREATE OR REPLACE FUNCTION public.set_my_meal_mode(p_mode text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_today date := public.current_meal_date();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF p_mode NOT IN ('daily', 'continuous') THEN
    RAISE EXCEPTION 'Invalid mode. Must be daily or continuous.';
  END IF;

  UPDATE public.profiles
  SET meal_mode = p_mode, updated_at = now()
  WHERE id = v_uid;

  -- If switching to continuous auto-ON, ensure today has ON rows unless explicitly set OFF
  IF p_mode = 'continuous' THEN
    INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
    VALUES
      (v_uid, v_today, 'lunch', 'ON', v_uid),
      (v_uid, v_today, 'dinner', 'ON', v_uid)
    ON CONFLICT ON CONSTRAINT meals_unique_member_date_session DO NOTHING;
  END IF;

  RETURN p_mode;
END;
$$;

-- 6. Member Date-Range Meal Scheduling Table & RLS
CREATE TABLE IF NOT EXISTS public.member_meal_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  start_date date NOT NULL,
  end_date date NOT NULL,
  apply_lunch boolean NOT NULL DEFAULT true,
  apply_dinner boolean NOT NULL DEFAULT true,
  scheduled_status text NOT NULL CHECK (scheduled_status IN ('ON', 'OFF')),
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT member_meal_schedules_valid_range CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_member_meal_schedules_member ON public.member_meal_schedules (member_id, start_date);

DROP TRIGGER IF EXISTS trg_member_meal_schedules_touch ON public.member_meal_schedules;
CREATE TRIGGER trg_member_meal_schedules_touch
BEFORE UPDATE ON public.member_meal_schedules
FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

ALTER TABLE public.member_meal_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_meal_schedules FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.member_meal_schedules TO authenticated;

DROP POLICY IF EXISTS schedules_select_own_or_admin ON public.member_meal_schedules;
CREATE POLICY schedules_select_own_or_admin
  ON public.member_meal_schedules FOR SELECT
  TO authenticated
  USING (member_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS schedules_write_own_or_admin ON public.member_meal_schedules;
CREATE POLICY schedules_write_own_or_admin
  ON public.member_meal_schedules FOR ALL
  TO authenticated
  USING (member_id = auth.uid() OR public.is_admin())
  WITH CHECK (member_id = auth.uid() OR public.is_admin());

-- 7. Save Date-Range Schedule & apply across dates
CREATE OR REPLACE FUNCTION public.save_member_meal_schedule(
  p_start_date date,
  p_end_date date,
  p_status text,
  p_apply_lunch boolean DEFAULT true,
  p_apply_dinner boolean DEFAULT true,
  p_note text DEFAULT NULL
)
RETURNS public.member_meal_schedules
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_sched record;
  v_active boolean;
  v_d date;
  v_row public.member_meal_schedules%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT is_active INTO v_active FROM public.profiles WHERE id = v_uid;
  IF NOT COALESCE(v_active, false) THEN
    RAISE EXCEPTION 'Your account is inactive.';
  END IF;

  IF p_status NOT IN ('ON', 'OFF') THEN
    RAISE EXCEPTION 'Invalid status. Must be ON or OFF.';
  END IF;

  IF NOT p_apply_lunch AND NOT p_apply_dinner THEN
    RAISE EXCEPTION 'Select at least Lunch or Dinner.';
  END IF;

  IF p_end_date < p_start_date THEN
    RAISE EXCEPTION 'End date must be on or after start date.';
  END IF;

  IF (p_end_date - p_start_date) > 60 THEN
    RAISE EXCEPTION 'Schedule range cannot exceed 60 days at once.';
  END IF;

  SELECT * INTO v_sched FROM public.evaluate_meal_schedule(now());

  IF p_start_date < v_sched.local_date THEN
    RAISE EXCEPTION 'Cannot schedule past dates (before %).', v_sched.local_date;
  END IF;

  IF p_start_date = v_sched.local_date AND NOT v_sched.is_open THEN
    RAISE EXCEPTION 'Today (%) is currently locked (%). Start the schedule from tomorrow or wait until selection opens.', v_sched.local_date, v_sched.status_message;
  END IF;

  INSERT INTO public.member_meal_schedules (
    member_id, start_date, end_date, apply_lunch, apply_dinner, scheduled_status, note
  )
  VALUES (
    v_uid, p_start_date, p_end_date, p_apply_lunch, p_apply_dinner, p_status, NULLIF(trim(p_note), '')
  )
  RETURNING * INTO v_row;

  v_d := p_start_date;
  WHILE v_d <= p_end_date LOOP
    IF p_apply_lunch THEN
      INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
      VALUES (v_uid, v_d, 'lunch', p_status, v_uid)
      ON CONFLICT ON CONSTRAINT meals_unique_member_date_session
      DO UPDATE SET status = EXCLUDED.status, updated_by = v_uid, updated_at = now();

      INSERT INTO public.meal_change_logs (
        member_id, meal_date, session, selected_status, changed_by, change_source, note
      )
      VALUES (
        v_uid, v_d, 'lunch', p_status, v_uid, 'member', COALESCE(NULLIF(trim(p_note), ''), 'Scheduled date range')
      );
    END IF;

    IF p_apply_dinner THEN
      INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
      VALUES (v_uid, v_d, 'dinner', p_status, v_uid)
      ON CONFLICT ON CONSTRAINT meals_unique_member_date_session
      DO UPDATE SET status = EXCLUDED.status, updated_by = v_uid, updated_at = now();

      INSERT INTO public.meal_change_logs (
        member_id, meal_date, session, selected_status, changed_by, change_source, note
      )
      VALUES (
        v_uid, v_d, 'dinner', p_status, v_uid, 'member', COALESCE(NULLIF(trim(p_note), ''), 'Scheduled date range')
      );
    END IF;

    v_d := v_d + 1;
  END LOOP;

  RETURN v_row;
END;
$$;

-- 8. Delete a schedule (reverts strictly future unserved meals > today)
CREATE OR REPLACE FUNCTION public.delete_member_meal_schedule(p_schedule_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_today date := public.current_meal_date();
  v_row public.member_meal_schedules%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT * INTO v_row
  FROM public.member_meal_schedules
  WHERE id = p_schedule_id AND (member_id = v_uid OR public.is_admin());

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Schedule not found or permission denied.';
  END IF;

  DELETE FROM public.meals
  WHERE member_id = v_row.member_id
    AND meal_date > v_today
    AND meal_date BETWEEN v_row.start_date AND v_row.end_date
    AND (
      (v_row.apply_lunch AND session = 'lunch')
      OR (v_row.apply_dinner AND session = 'dinner')
    );

  DELETE FROM public.member_meal_schedules WHERE id = v_row.id;
END;
$$;

-- 9. Update get_daily_meal_sheet so continuous-mode members default to ON unless explicitly set OFF
CREATE OR REPLACE FUNCTION public.get_daily_meal_sheet(p_date date DEFAULT NULL)
RETURNS TABLE (
  member_id uuid,
  full_name text,
  room_number text,
  role text,
  lunch_status text,
  dinner_status text,
  lunch_updated_at timestamptz,
  dinner_updated_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target_date date;
BEGIN
  IF NOT public.is_accountant_or_admin() THEN
    RAISE EXCEPTION 'Permission denied: Admin or Accountant access required.';
  END IF;

  v_target_date := COALESCE(p_date, public.current_meal_date());

  RETURN QUERY
  SELECT
    p.id AS member_id,
    p.full_name,
    p.room_number,
    p.role,
    COALESCE(l.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) AS lunch_status,
    COALESCE(d.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) AS dinner_status,
    l.updated_at AS lunch_updated_at,
    d.updated_at AS dinner_updated_at
  FROM public.profiles p
  LEFT JOIN public.meals l
    ON l.member_id = p.id AND l.meal_date = v_target_date AND l.session = 'lunch'
  LEFT JOIN public.meals d
    ON d.member_id = p.id AND d.meal_date = v_target_date AND d.session = 'dinner'
  WHERE p.is_active = true
  ORDER BY p.full_name ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_my_meal(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_member_meal(uuid, date, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_my_both_meals(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_my_meal_mode(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_member_meal_schedule(date, date, text, boolean, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_member_meal_schedule(uuid) TO authenticated;

-- Allow explicit 'online' payment_method in deposits alongside cash/bkash/nagad/bank/other
ALTER TABLE public.deposits DROP CONSTRAINT IF EXISTS deposits_payment_method_check;
ALTER TABLE public.deposits
  ADD CONSTRAINT deposits_payment_method_check
  CHECK (payment_method IN ('cash', 'online', 'bkash', 'nagad', 'bank', 'other'));

NOTIFY pgrst, 'reload schema';


-- ============================================================================
-- Migration 007: Online Payment / Deposit Request Workflow & Mess Payment Info
-- Free-tier compatible (bKash / Nagad / Rocket / Bank Transfer + Admin approval)
-- ============================================================================

-- 1. Allow 'rocket' in deposits.payment_method
ALTER TABLE public.deposits DROP CONSTRAINT IF EXISTS deposits_payment_method_check;
ALTER TABLE public.deposits
  ADD CONSTRAINT deposits_payment_method_check
  CHECK (payment_method IN ('cash', 'online', 'bkash', 'nagad', 'rocket', 'bank', 'other'));

-- 2. Mess Receiving Payment Accounts & Cash-Out Charge Rates (singleton id = 1)
CREATE TABLE IF NOT EXISTS public.mess_payment_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  bkash_number text,
  nagad_number text,
  rocket_number text,
  bank_details text,
  bkash_charge_pct numeric(5, 2) NOT NULL DEFAULT 1.85 CHECK (bkash_charge_pct >= 0),
  nagad_charge_pct numeric(5, 2) NOT NULL DEFAULT 1.30 CHECK (nagad_charge_pct >= 0),
  rocket_charge_pct numeric(5, 2) NOT NULL DEFAULT 1.67 CHECK (rocket_charge_pct >= 0),
  payment_instructions text DEFAULT 'Send money including the cash-out charge to an official mess number above, then submit your Transaction ID.',
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.mess_payment_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

DROP TRIGGER IF EXISTS trg_mess_payment_settings_touch ON public.mess_payment_settings;
CREATE TRIGGER trg_mess_payment_settings_touch
BEFORE UPDATE ON public.mess_payment_settings
FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

ALTER TABLE public.mess_payment_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mess_payment_settings FORCE ROW LEVEL SECURITY;
GRANT SELECT, UPDATE ON public.mess_payment_settings TO authenticated;

DROP POLICY IF EXISTS payment_settings_select_auth ON public.mess_payment_settings;
CREATE POLICY payment_settings_select_auth
  ON public.mess_payment_settings FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS payment_settings_update_staff ON public.mess_payment_settings;
CREATE POLICY payment_settings_update_staff
  ON public.mess_payment_settings FOR UPDATE
  TO authenticated
  USING (public.is_accountant_or_admin())
  WITH CHECK (public.is_accountant_or_admin());

-- 3. Online Deposit Requests submitted by Members
CREATE TABLE IF NOT EXISTS public.deposit_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  deposit_date date NOT NULL,
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  cashout_charge numeric(12, 2) NOT NULL DEFAULT 0 CHECK (cashout_charge >= 0),
  total_sent numeric(12, 2) NOT NULL DEFAULT 0 CHECK (total_sent >= 0),
  payment_method text NOT NULL CHECK (payment_method IN ('online', 'bkash', 'nagad', 'rocket', 'bank')),
  sender_account text NOT NULL CHECK (char_length(trim(sender_account)) >= 3),
  transaction_id text NOT NULL CHECK (char_length(trim(transaction_id)) >= 3),
  note text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  review_note text,
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_deposit_requests_member ON public.deposit_requests (member_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_deposit_requests_status ON public.deposit_requests (status, created_at DESC);

DROP TRIGGER IF EXISTS trg_deposit_requests_touch ON public.deposit_requests;
CREATE TRIGGER trg_deposit_requests_touch
BEFORE UPDATE ON public.deposit_requests
FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

ALTER TABLE public.deposit_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deposit_requests FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON public.deposit_requests TO authenticated;

DROP POLICY IF EXISTS dep_req_select_own_or_staff ON public.deposit_requests;
CREATE POLICY dep_req_select_own_or_staff
  ON public.deposit_requests FOR SELECT
  TO authenticated
  USING (member_id = auth.uid() OR public.is_accountant_or_admin());

DROP POLICY IF EXISTS dep_req_insert_own ON public.deposit_requests;
CREATE POLICY dep_req_insert_own
  ON public.deposit_requests FOR INSERT
  TO authenticated
  WITH CHECK (
    member_id = auth.uid()
    AND status = 'pending'
    AND reviewed_by IS NULL
    AND reviewed_at IS NULL
  );

DROP POLICY IF EXISTS dep_req_update_staff ON public.deposit_requests;
CREATE POLICY dep_req_update_staff
  ON public.deposit_requests FOR UPDATE
  TO authenticated
  USING (public.is_accountant_or_admin())
  WITH CHECK (public.is_accountant_or_admin());

-- 4. RPC: Admin / Accountant approves or rejects an online payment request
CREATE OR REPLACE FUNCTION public.review_deposit_request(
  p_request_id uuid,
  p_action text,
  p_review_note text DEFAULT NULL
)
RETURNS public.deposit_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req public.deposit_requests%ROWTYPE;
BEGIN
  IF NOT public.is_accountant_or_admin() THEN
    RAISE EXCEPTION 'Permission denied: Admin or Accountant access required.';
  END IF;

  IF p_action NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'Invalid action. Must be approve or reject.';
  END IF;

  SELECT * INTO v_req FROM public.deposit_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Deposit request not found.';
  END IF;

  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'This payment request has already been processed (%).', v_req.status;
  END IF;

  IF p_action = 'approve' THEN
    INSERT INTO public.deposits (
      member_id, deposit_date, amount, payment_method, note, recorded_by
    )
    VALUES (
      v_req.member_id,
      v_req.deposit_date,
      v_req.amount,
      v_req.payment_method,
      'TrxID: ' || v_req.transaction_id || ' (' || v_req.sender_account || ')' ||
        COALESCE(' Â· ' || NULLIF(trim(v_req.note), ''), ''),
      auth.uid()
    );

    UPDATE public.deposit_requests
    SET
      status = 'approved',
      review_note = NULLIF(trim(p_review_note), ''),
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      updated_at = now()
    WHERE id = p_request_id
    RETURNING * INTO v_req;
  ELSE
    UPDATE public.deposit_requests
    SET
      status = 'rejected',
      review_note = NULLIF(trim(p_review_note), ''),
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      updated_at = now()
    WHERE id = p_request_id
    RETURNING * INTO v_req;
  END IF;

  RETURN v_req;
END;
$$;

GRANT EXECUTE ON FUNCTION public.review_deposit_request(uuid, text, text) TO authenticated;

-- 5. RPC: Safe aggregate + floor-wise "Today's & Tomorrow's Running Meals" summary
--    Accessible to BOTH public visitors (anon) and signed-in members (authenticated).
--    Returns ONLY floor-level aggregate counts; ZERO names, emails, phones, or balances.
CREATE OR REPLACE FUNCTION public.get_today_running_summary(p_date date DEFAULT NULL)
RETURNS TABLE (
  meal_date date,
  room_number text,
  active_members bigint,
  lunch_on_count bigint,
  dinner_on_count bigint,
  total_running_meals bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target_date date;
BEGIN
  v_target_date := COALESCE(p_date, public.current_meal_date());

  RETURN QUERY
  SELECT
    v_target_date AS meal_date,
    COALESCE(NULLIF(trim(p.room_number), ''), 'Unassigned Floor') AS room_number,
    COUNT(p.id)::bigint AS active_members,
    COUNT(*) FILTER (
      WHERE COALESCE(l.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) = 'ON'
    )::bigint AS lunch_on_count,
    COUNT(*) FILTER (
      WHERE COALESCE(d.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) = 'ON'
    )::bigint AS dinner_on_count,
    (
      COUNT(*) FILTER (
        WHERE COALESCE(l.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) = 'ON'
      ) +
      COUNT(*) FILTER (
        WHERE COALESCE(d.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) = 'ON'
      )
    )::bigint AS total_running_meals
  FROM public.profiles p
  LEFT JOIN public.meals l
    ON l.member_id = p.id AND l.meal_date = v_target_date AND l.session = 'lunch'
  LEFT JOIN public.meals d
    ON d.member_id = p.id AND d.meal_date = v_target_date AND d.session = 'dinner'
  WHERE p.is_active = true
  GROUP BY COALESCE(NULLIF(trim(p.room_number), ''), 'Unassigned Floor')
  ORDER BY room_number ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_today_running_summary(date) TO anon, authenticated;

-- 6. Fix financial RPCs: count ONLY consumed meals up to today (BD time), NOT future scheduled dates
CREATE OR REPLACE FUNCTION public.get_my_financial_summary(p_month text)
RETURNS TABLE (
  month_key text,
  total_mess_meals bigint,
  total_bazar numeric,
  total_utility numeric,
  active_members bigint,
  meal_rate numeric,
  shared_per_member numeric,
  my_meals bigint,
  my_meal_cost numeric,
  my_shared_cost numeric,
  my_total_expense numeric,
  my_total_deposit numeric,
  my_due numeric,
  my_receivable numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_start date;
  v_end date;
  v_effective_end date;
  v_total_meals bigint;
  v_total_bazar numeric;
  v_total_utility numeric;
  v_active_members bigint;
  v_meal_rate numeric;
  v_shared_per_member numeric;
  v_my_meals bigint;
  v_my_deposit numeric;
  v_my_meal_cost numeric;
  v_my_total_expense numeric;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  v_start := to_date(p_month || '-01', 'YYYY-MM-DD');
  v_end := (v_start + interval '1 month' - interval '1 day')::date;
  v_effective_end := LEAST(v_end, public.current_meal_date());

  SELECT COUNT(*) INTO v_total_meals
  FROM public.meals
  WHERE meal_date BETWEEN v_start AND v_effective_end AND status = 'ON';

  SELECT COALESCE(SUM(amount), 0) INTO v_total_bazar
  FROM public.expenses
  WHERE expense_date BETWEEN v_start AND v_end AND category = 'bazar';

  SELECT COALESCE(SUM(amount), 0) INTO v_total_utility
  FROM public.expenses
  WHERE expense_date BETWEEN v_start AND v_end AND category IN ('utility', 'other');

  SELECT COUNT(*) INTO v_active_members
  FROM public.profiles WHERE is_active = true;

  v_meal_rate := CASE WHEN v_total_meals > 0 THEN round(v_total_bazar / v_total_meals, 2) ELSE 0 END;
  v_shared_per_member := CASE WHEN v_active_members > 0 THEN round(v_total_utility / v_active_members, 2) ELSE 0 END;

  SELECT COUNT(*) INTO v_my_meals
  FROM public.meals
  WHERE member_id = v_uid AND meal_date BETWEEN v_start AND v_effective_end AND status = 'ON';

  SELECT COALESCE(SUM(amount), 0) INTO v_my_deposit
  FROM public.deposits
  WHERE member_id = v_uid AND deposit_date BETWEEN v_start AND v_end;

  v_my_meal_cost := round(v_my_meals * v_meal_rate, 2);
  v_my_total_expense := round(v_my_meal_cost + v_shared_per_member, 2);

  RETURN QUERY SELECT
    p_month,
    v_total_meals,
    v_total_bazar,
    v_total_utility,
    v_active_members,
    v_meal_rate,
    v_shared_per_member,
    v_my_meals,
    v_my_meal_cost,
    v_shared_per_member,
    v_my_total_expense,
    v_my_deposit,
    GREATEST(0, round(v_my_total_expense - v_my_deposit, 2)),
    GREATEST(0, round(v_my_deposit - v_my_total_expense, 2));
END;
$$;

CREATE OR REPLACE FUNCTION public.get_monthly_financial_sheet(p_month text)
RETURNS TABLE (
  member_id uuid,
  full_name text,
  room_number text,
  meals_count bigint,
  meal_rate numeric,
  meal_cost numeric,
  shared_cost numeric,
  total_expense numeric,
  total_deposit numeric,
  due_amount numeric,
  receivable_amount numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_start date;
  v_end date;
  v_effective_end date;
  v_total_meals bigint;
  v_total_bazar numeric;
  v_total_utility numeric;
  v_active_members bigint;
  v_meal_rate numeric;
  v_shared_per_member numeric;
BEGIN
  IF NOT public.is_accountant_or_admin() THEN
    RAISE EXCEPTION 'Permission denied: Admin or Accountant access required.';
  END IF;

  v_start := to_date(p_month || '-01', 'YYYY-MM-DD');
  v_end := (v_start + interval '1 month' - interval '1 day')::date;
  v_effective_end := LEAST(v_end, public.current_meal_date());

  SELECT COUNT(*) INTO v_total_meals
  FROM public.meals
  WHERE meal_date BETWEEN v_start AND v_effective_end AND status = 'ON';

  SELECT COALESCE(SUM(amount), 0) INTO v_total_bazar
  FROM public.expenses
  WHERE expense_date BETWEEN v_start AND v_end AND category = 'bazar';

  SELECT COALESCE(SUM(amount), 0) INTO v_total_utility
  FROM public.expenses
  WHERE expense_date BETWEEN v_start AND v_end AND category IN ('utility', 'other');

  SELECT COUNT(*) INTO v_active_members
  FROM public.profiles WHERE is_active = true;

  v_meal_rate := CASE WHEN v_total_meals > 0 THEN round(v_total_bazar / v_total_meals, 2) ELSE 0 END;
  v_shared_per_member := CASE WHEN v_active_members > 0 THEN round(v_total_utility / v_active_members, 2) ELSE 0 END;

  RETURN QUERY
  WITH member_meals AS (
    SELECT m.member_id, COUNT(*)::bigint AS cnt
    FROM public.meals m
    WHERE m.meal_date BETWEEN v_start AND v_effective_end AND m.status = 'ON'
    GROUP BY m.member_id
  ),
  member_deposits AS (
    SELECT d.member_id, COALESCE(SUM(d.amount), 0) AS total_dep
    FROM public.deposits d
    WHERE d.deposit_date BETWEEN v_start AND v_end
    GROUP BY d.member_id
  )
  SELECT
    p.id,
    p.full_name,
    p.room_number,
    COALESCE(mm.cnt, 0) AS meals_count,
    v_meal_rate AS meal_rate,
    round(COALESCE(mm.cnt, 0) * v_meal_rate, 2) AS meal_cost,
    v_shared_per_member AS shared_cost,
    round(COALESCE(mm.cnt, 0) * v_meal_rate + v_shared_per_member, 2) AS total_expense,
    COALESCE(md.total_dep, 0) AS total_deposit,
    GREATEST(0, round((COALESCE(mm.cnt, 0) * v_meal_rate + v_shared_per_member) - COALESCE(md.total_dep, 0), 2)) AS due_amount,
    GREATEST(0, round(COALESCE(md.total_dep, 0) - (COALESCE(mm.cnt, 0) * v_meal_rate + v_shared_per_member), 2)) AS receivable_amount
  FROM public.profiles p
  LEFT JOIN member_meals mm ON mm.member_id = p.id
  LEFT JOIN member_deposits md ON md.member_id = p.id
  WHERE p.is_active = true
  ORDER BY p.full_name ASC;
END;
$$;

NOTIFY pgrst, 'reload schema';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.deposit_requests;
    ALTER PUBLICATION supabase_realtime ADD TABLE public.mess_payment_settings;
  END IF;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END;
$$;

NOTIFY pgrst, 'reload schema';


-- ============================================================================
-- Migration 008: Editable Meal Rate (Fixed Lunch/Dinner Rate or Auto from Bazar)
-- Allows Admin/Accountant to set fixed Lunch & Dinner rates directly OR use Auto Bazar math.
-- ============================================================================

ALTER TABLE public.meal_automation_settings
  ADD COLUMN IF NOT EXISTS meal_rate_mode text NOT NULL DEFAULT 'auto'
  CHECK (meal_rate_mode IN ('auto', 'fixed'));

ALTER TABLE public.meal_automation_settings
  ADD COLUMN IF NOT EXISTS fixed_lunch_rate numeric(10, 2) NOT NULL DEFAULT 0 CHECK (fixed_lunch_rate >= 0);

ALTER TABLE public.meal_automation_settings
  ADD COLUMN IF NOT EXISTS fixed_dinner_rate numeric(10, 2) NOT NULL DEFAULT 0 CHECK (fixed_dinner_rate >= 0);

-- RPC for Admin or Accountant to update Meal Rate settings safely
CREATE OR REPLACE FUNCTION public.update_meal_rate_settings(
  p_mode text,
  p_lunch_rate numeric,
  p_dinner_rate numeric
)
RETURNS public.meal_automation_settings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.meal_automation_settings%ROWTYPE;
BEGIN
  IF NOT public.is_accountant_or_admin() THEN
    RAISE EXCEPTION 'Permission denied: Admin or Accountant access required.';
  END IF;

  IF p_mode NOT IN ('auto', 'fixed') THEN
    RAISE EXCEPTION 'Invalid meal_rate_mode. Must be auto or fixed.';
  END IF;

  IF p_lunch_rate < 0 OR p_dinner_rate < 0 THEN
    RAISE EXCEPTION 'Meal rates cannot be negative.';
  END IF;

  UPDATE public.meal_automation_settings
  SET
    meal_rate_mode = p_mode,
    fixed_lunch_rate = round(p_lunch_rate, 2),
    fixed_dinner_rate = round(p_dinner_rate, 2),
    updated_by = auth.uid(),
    updated_at = now()
  WHERE id = 1
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

GRANT EXECUTE ON FUNCTION public.update_meal_rate_settings(text, numeric, numeric) TO authenticated;

-- Update get_my_financial_summary to respect fixed Lunch/Dinner rates OR auto bazar rate
-- AND automatically deduct today's Lunch at 2:00 PM (14:00) & today's Dinner at 8:00 PM (20:00) Asia/Dhaka time
CREATE OR REPLACE FUNCTION public.get_my_financial_summary(p_month text)
RETURNS TABLE (
  month_key text,
  total_mess_meals bigint,
  total_bazar numeric,
  total_utility numeric,
  active_members bigint,
  meal_rate numeric,
  shared_per_member numeric,
  my_meals bigint,
  my_meal_cost numeric,
  my_shared_cost numeric,
  my_total_expense numeric,
  my_total_deposit numeric,
  my_due numeric,
  my_receivable numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_cfg public.meal_automation_settings%ROWTYPE;
  v_tz text;
  v_local_ts timestamp;
  v_today date;
  v_now_time time;
  v_start date;
  v_end date;
  v_past_end date;
  v_total_meals bigint;
  v_total_bazar numeric;
  v_total_utility numeric;
  v_active_members bigint;
  v_meal_rate numeric;
  v_shared_per_member numeric;
  v_my_lunch bigint;
  v_my_dinner bigint;
  v_my_meals bigint;
  v_my_deposit numeric;
  v_my_meal_cost numeric;
  v_my_total_expense numeric;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT * INTO v_cfg FROM public.meal_automation_settings WHERE id = 1;
  v_tz := COALESCE(NULLIF(trim(v_cfg.timezone), ''), 'Asia/Dhaka');
  v_local_ts := now() AT TIME ZONE v_tz;
  v_today := v_local_ts::date;
  v_now_time := v_local_ts::time;

  v_start := to_date(p_month || '-01', 'YYYY-MM-DD');
  v_end := (v_start + interval '1 month' - interval '1 day')::date;
  v_past_end := LEAST(v_end, v_today - 1);

  -- Total mess meals consumed: past days (< today) + today's Lunch (>= 14:00) + today's Dinner (>= 20:00)
  SELECT
    COALESCE((
      SELECT COUNT(*)
      FROM public.meals m
      WHERE m.meal_date BETWEEN v_start AND v_past_end AND m.status = 'ON'
    ), 0)
    + CASE
        WHEN v_today BETWEEN v_start AND v_end THEN (
          SELECT
            (CASE WHEN v_now_time >= time '14:00:00' THEN
              COUNT(*) FILTER (
                WHERE COALESCE(l.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) = 'ON'
              )
            ELSE 0 END)
            +
            (CASE WHEN v_now_time >= time '20:00:00' THEN
              COUNT(*) FILTER (
                WHERE COALESCE(d.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) = 'ON'
              )
            ELSE 0 END)
          FROM public.profiles p
          LEFT JOIN public.meals l
            ON l.member_id = p.id AND l.meal_date = v_today AND l.session = 'lunch'
          LEFT JOIN public.meals d
            ON d.member_id = p.id AND d.meal_date = v_today AND d.session = 'dinner'
          WHERE p.is_active = true
        )
        ELSE 0
      END
  INTO v_total_meals;

  SELECT COALESCE(SUM(amount), 0) INTO v_total_bazar
  FROM public.expenses
  WHERE expense_date BETWEEN v_start AND v_end AND category = 'bazar';

  SELECT COALESCE(SUM(amount), 0) INTO v_total_utility
  FROM public.expenses
  WHERE expense_date BETWEEN v_start AND v_end AND category IN ('utility', 'other');

  SELECT COUNT(*) INTO v_active_members
  FROM public.profiles WHERE is_active = true;

  v_shared_per_member := CASE WHEN v_active_members > 0 THEN round(v_total_utility / v_active_members, 2) ELSE 0 END;

  -- Member's own consumed lunch & dinner count (today deducts at 2:00 PM / 8:00 PM)
  SELECT
    COALESCE((
      SELECT COUNT(*)
      FROM public.meals m
      WHERE m.member_id = v_uid
        AND m.meal_date BETWEEN v_start AND v_past_end
        AND m.status = 'ON'
        AND m.session = 'lunch'
    ), 0)
    + CASE
        WHEN v_today BETWEEN v_start AND v_end AND v_now_time >= time '14:00:00' THEN (
          SELECT COUNT(*)
          FROM public.profiles p
          LEFT JOIN public.meals l
            ON l.member_id = p.id AND l.meal_date = v_today AND l.session = 'lunch'
          WHERE p.id = v_uid
            AND p.is_active = true
            AND COALESCE(l.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) = 'ON'
        )
        ELSE 0
      END,
    COALESCE((
      SELECT COUNT(*)
      FROM public.meals m
      WHERE m.member_id = v_uid
        AND m.meal_date BETWEEN v_start AND v_past_end
        AND m.status = 'ON'
        AND m.session = 'dinner'
    ), 0)
    + CASE
        WHEN v_today BETWEEN v_start AND v_end AND v_now_time >= time '20:00:00' THEN (
          SELECT COUNT(*)
          FROM public.profiles p
          LEFT JOIN public.meals d
            ON d.member_id = p.id AND d.meal_date = v_today AND d.session = 'dinner'
          WHERE p.id = v_uid
            AND p.is_active = true
            AND COALESCE(d.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) = 'ON'
        )
        ELSE 0
      END
  INTO v_my_lunch, v_my_dinner;

  v_my_meals := COALESCE(v_my_lunch, 0) + COALESCE(v_my_dinner, 0);

  IF v_cfg.meal_rate_mode = 'fixed' THEN
    v_meal_rate := round((COALESCE(v_cfg.fixed_lunch_rate, 0) + COALESCE(v_cfg.fixed_dinner_rate, 0)) / 2.0, 2);
    v_my_meal_cost := round(
      COALESCE(v_my_lunch, 0) * COALESCE(v_cfg.fixed_lunch_rate, 0)
      + COALESCE(v_my_dinner, 0) * COALESCE(v_cfg.fixed_dinner_rate, 0),
      2
    );
  ELSE
    v_meal_rate := CASE WHEN v_total_meals > 0 THEN round(v_total_bazar / v_total_meals, 2) ELSE 0 END;
    v_my_meal_cost := round(v_my_meals * v_meal_rate, 2);
  END IF;

  SELECT COALESCE(SUM(amount), 0) INTO v_my_deposit
  FROM public.deposits
  WHERE member_id = v_uid AND deposit_date BETWEEN v_start AND v_end;

  v_my_total_expense := round(v_my_meal_cost + v_shared_per_member, 2);

  RETURN QUERY SELECT
    p_month,
    v_total_meals,
    v_total_bazar,
    v_total_utility,
    v_active_members,
    v_meal_rate,
    v_shared_per_member,
    v_my_meals,
    v_my_meal_cost,
    v_shared_per_member,
    v_my_total_expense,
    v_my_deposit,
    GREATEST(0, round(v_my_total_expense - v_my_deposit, 2)),
    GREATEST(0, round(v_my_deposit - v_my_total_expense, 2));
END;
$$;

-- Update get_monthly_financial_sheet to respect fixed Lunch/Dinner rates OR auto bazar rate
-- AND automatically deduct today's Lunch at 2:00 PM (14:00) & Dinner at 8:00 PM (20:00)
CREATE OR REPLACE FUNCTION public.get_monthly_financial_sheet(p_month text)
RETURNS TABLE (
  member_id uuid,
  full_name text,
  room_number text,
  meals_count bigint,
  meal_rate numeric,
  meal_cost numeric,
  shared_cost numeric,
  total_expense numeric,
  total_deposit numeric,
  due_amount numeric,
  receivable_amount numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cfg public.meal_automation_settings%ROWTYPE;
  v_tz text;
  v_local_ts timestamp;
  v_today date;
  v_now_time time;
  v_start date;
  v_end date;
  v_past_end date;
  v_total_meals bigint;
  v_total_bazar numeric;
  v_total_utility numeric;
  v_active_members bigint;
  v_meal_rate numeric;
  v_shared_per_member numeric;
BEGIN
  IF NOT public.is_accountant_or_admin() THEN
    RAISE EXCEPTION 'Permission denied: Admin or Accountant access required.';
  END IF;

  SELECT * INTO v_cfg FROM public.meal_automation_settings WHERE id = 1;
  v_tz := COALESCE(NULLIF(trim(v_cfg.timezone), ''), 'Asia/Dhaka');
  v_local_ts := now() AT TIME ZONE v_tz;
  v_today := v_local_ts::date;
  v_now_time := v_local_ts::time;

  v_start := to_date(p_month || '-01', 'YYYY-MM-DD');
  v_end := (v_start + interval '1 month' - interval '1 day')::date;
  v_past_end := LEAST(v_end, v_today - 1);

  SELECT
    COALESCE((
      SELECT COUNT(*)
      FROM public.meals m
      WHERE m.meal_date BETWEEN v_start AND v_past_end AND m.status = 'ON'
    ), 0)
    + CASE
        WHEN v_today BETWEEN v_start AND v_end THEN (
          SELECT
            (CASE WHEN v_now_time >= time '14:00:00' THEN
              COUNT(*) FILTER (
                WHERE COALESCE(l.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) = 'ON'
              )
            ELSE 0 END)
            +
            (CASE WHEN v_now_time >= time '20:00:00' THEN
              COUNT(*) FILTER (
                WHERE COALESCE(d.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) = 'ON'
              )
            ELSE 0 END)
          FROM public.profiles p
          LEFT JOIN public.meals l
            ON l.member_id = p.id AND l.meal_date = v_today AND l.session = 'lunch'
          LEFT JOIN public.meals d
            ON d.member_id = p.id AND d.meal_date = v_today AND d.session = 'dinner'
          WHERE p.is_active = true
        )
        ELSE 0
      END
  INTO v_total_meals;

  SELECT COALESCE(SUM(amount), 0) INTO v_total_bazar
  FROM public.expenses
  WHERE expense_date BETWEEN v_start AND v_end AND category = 'bazar';

  SELECT COALESCE(SUM(amount), 0) INTO v_total_utility
  FROM public.expenses
  WHERE expense_date BETWEEN v_start AND v_end AND category IN ('utility', 'other');

  SELECT COUNT(*) INTO v_active_members
  FROM public.profiles WHERE is_active = true;

  v_shared_per_member := CASE WHEN v_active_members > 0 THEN round(v_total_utility / v_active_members, 2) ELSE 0 END;

  IF v_cfg.meal_rate_mode = 'fixed' THEN
    v_meal_rate := round((COALESCE(v_cfg.fixed_lunch_rate, 0) + COALESCE(v_cfg.fixed_dinner_rate, 0)) / 2.0, 2);
  ELSE
    v_meal_rate := CASE WHEN v_total_meals > 0 THEN round(v_total_bazar / v_total_meals, 2) ELSE 0 END;
  END IF;

  RETURN QUERY
  WITH past_member_meals AS (
    SELECT
      m.member_id,
      COUNT(*) FILTER (WHERE m.session = 'lunch')::bigint AS lunch_cnt,
      COUNT(*) FILTER (WHERE m.session = 'dinner')::bigint AS dinner_cnt
    FROM public.meals m
    WHERE m.meal_date BETWEEN v_start AND v_past_end AND m.status = 'ON'
    GROUP BY m.member_id
  ),
  today_member_meals AS (
    SELECT
      p.id AS member_id,
      CASE
        WHEN v_today BETWEEN v_start AND v_end
          AND v_now_time >= time '14:00:00'
          AND COALESCE(l.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) = 'ON'
        THEN 1::bigint ELSE 0::bigint
      END AS lunch_cnt,
      CASE
        WHEN v_today BETWEEN v_start AND v_end
          AND v_now_time >= time '20:00:00'
          AND COALESCE(d.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) = 'ON'
        THEN 1::bigint ELSE 0::bigint
      END AS dinner_cnt
    FROM public.profiles p
    LEFT JOIN public.meals l
      ON l.member_id = p.id AND l.meal_date = v_today AND l.session = 'lunch'
    LEFT JOIN public.meals d
      ON d.member_id = p.id AND d.meal_date = v_today AND d.session = 'dinner'
    WHERE p.is_active = true
  ),
  member_meals AS (
    SELECT
      p.id AS member_id,
      (COALESCE(pm.lunch_cnt, 0) + COALESCE(tm.lunch_cnt, 0))::bigint AS lunch_cnt,
      (COALESCE(pm.dinner_cnt, 0) + COALESCE(tm.dinner_cnt, 0))::bigint AS dinner_cnt,
      (COALESCE(pm.lunch_cnt, 0) + COALESCE(tm.lunch_cnt, 0) + COALESCE(pm.dinner_cnt, 0) + COALESCE(tm.dinner_cnt, 0))::bigint AS cnt
    FROM public.profiles p
    LEFT JOIN past_member_meals pm ON pm.member_id = p.id
    LEFT JOIN today_member_meals tm ON tm.member_id = p.id
    WHERE p.is_active = true
  ),
  member_deposits AS (
    SELECT d.member_id, COALESCE(SUM(d.amount), 0) AS total_dep
    FROM public.deposits d
    WHERE d.deposit_date BETWEEN v_start AND v_end
    GROUP BY d.member_id
  ),
  computed AS (
    SELECT
      p.id,
      p.full_name,
      p.room_number,
      COALESCE(mm.cnt, 0) AS meals_count,
      v_meal_rate AS meal_rate,
      CASE
        WHEN v_cfg.meal_rate_mode = 'fixed' THEN
          round(
            COALESCE(mm.lunch_cnt, 0) * COALESCE(v_cfg.fixed_lunch_rate, 0)
            + COALESCE(mm.dinner_cnt, 0) * COALESCE(v_cfg.fixed_dinner_rate, 0),
            2
          )
        ELSE
          round(COALESCE(mm.cnt, 0) * v_meal_rate, 2)
      END AS m_cost,
      v_shared_per_member AS s_cost,
      COALESCE(md.total_dep, 0) AS t_dep
    FROM public.profiles p
    LEFT JOIN member_meals mm ON mm.member_id = p.id
    LEFT JOIN member_deposits md ON md.member_id = p.id
    WHERE p.is_active = true
  )
  SELECT
    c.id,
    c.full_name,
    c.room_number,
    c.meals_count,
    c.meal_rate,
    c.m_cost AS meal_cost,
    c.s_cost AS shared_cost,
    round(c.m_cost + c.s_cost, 2) AS total_expense,
    c.t_dep AS total_deposit,
    GREATEST(0, round((c.m_cost + c.s_cost) - c.t_dep, 2)) AS due_amount,
    GREATEST(0, round(c.t_dep - (c.m_cost + c.s_cost), 2)) AS receivable_amount
  FROM computed c
  ORDER BY c.full_name ASC;
END;
$$;

-- 4. Ensure public Today's Running Summary RPC exists & is granted to anon + authenticated
CREATE OR REPLACE FUNCTION public.get_today_running_summary(p_date date DEFAULT NULL)
RETURNS TABLE (
  meal_date date,
  room_number text,
  active_members bigint,
  lunch_on_count bigint,
  dinner_on_count bigint,
  total_running_meals bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target_date date;
BEGIN
  v_target_date := COALESCE(p_date, public.current_meal_date());

  RETURN QUERY
  SELECT
    v_target_date AS meal_date,
    COALESCE(NULLIF(trim(p.room_number), ''), 'Unassigned Floor') AS room_number,
    COUNT(p.id)::bigint AS active_members,
    COUNT(*) FILTER (
      WHERE COALESCE(l.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) = 'ON'
    )::bigint AS lunch_on_count,
    COUNT(*) FILTER (
      WHERE COALESCE(d.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) = 'ON'
    )::bigint AS dinner_on_count,
    (
      COUNT(*) FILTER (
        WHERE COALESCE(l.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) = 'ON'
      ) +
      COUNT(*) FILTER (
        WHERE COALESCE(d.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) = 'ON'
      )
    )::bigint AS total_running_meals
  FROM public.profiles p
  LEFT JOIN public.meals l
    ON l.member_id = p.id AND l.meal_date = v_target_date AND l.session = 'lunch'
  LEFT JOIN public.meals d
    ON d.member_id = p.id AND d.meal_date = v_target_date AND d.session = 'dinner'
  WHERE p.is_active = true
  GROUP BY 2
  ORDER BY 2 ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_today_running_summary(date) TO anon, authenticated;

-- 4. RPC: Floor-wise member meal status list (names + lunch/dinner ON/OFF only; zero financial/contact info)
CREATE OR REPLACE FUNCTION public.get_floor_running_members(
  p_date date DEFAULT NULL,
  p_room_number text DEFAULT NULL
)
RETURNS TABLE (
  full_name text,
  lunch_status text,
  dinner_status text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target_date date;
BEGIN
  v_target_date := COALESCE(p_date, public.current_meal_date());

  RETURN QUERY
  SELECT
    p.full_name,
    COALESCE(l.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END)::text AS lunch_status,
    COALESCE(d.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END)::text AS dinner_status
  FROM public.profiles p
  LEFT JOIN public.meals l
    ON l.member_id = p.id AND l.meal_date = v_target_date AND l.session = 'lunch'
  LEFT JOIN public.meals d
    ON d.member_id = p.id AND d.meal_date = v_target_date AND d.session = 'dinner'
  WHERE p.is_active = true
    AND (
      p_room_number IS NULL
      OR COALESCE(NULLIF(trim(p.room_number), ''), 'Unassigned Floor') = trim(p_room_number)
    )
  ORDER BY p.full_name ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_floor_running_members(date, text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';


-- ============================================================================
-- Migration 009: Next-Day Booking & Midnight Permanent Cut-Off Lock
-- Rule:
--   - Members CANNOT alter today's meals (locked permanently at 12:00 AM midnight).
--   - During today's open window (default 10:00 AM -> 11:59 PM Asia/Dhaka),
--     members toggle TOMORROW's meals (current_meal_date() + 1).
--   - After 12:00 AM midnight, yesterday's tomorrow becomes today and locks permanently.
--   - Admin retains emergency override permissions on any date.
-- ============================================================================

-- 1. Enforce next-day-only member writes in RLS on public.meals
DROP POLICY IF EXISTS meals_insert_member_or_admin ON public.meals;
CREATE POLICY meals_insert_member_or_admin
  ON public.meals FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_admin()
    OR (
      member_id = auth.uid()
      AND meal_date > public.current_meal_date()
      AND (SELECT is_open FROM public.evaluate_meal_schedule(now())) = true
    )
  );

DROP POLICY IF EXISTS meals_update_member_or_admin ON public.meals;
CREATE POLICY meals_update_member_or_admin
  ON public.meals FOR UPDATE
  TO authenticated
  USING (
    public.is_admin()
    OR (
      member_id = auth.uid()
      AND meal_date > public.current_meal_date()
      AND (SELECT is_open FROM public.evaluate_meal_schedule(now())) = true
    )
  )
  WITH CHECK (
    public.is_admin()
    OR (
      member_id = auth.uid()
      AND meal_date > public.current_meal_date()
      AND (SELECT is_open FROM public.evaluate_meal_schedule(now())) = true
    )
  );

-- 2. Member RPC: Set TOMORROW's Lunch or Dinner status before midnight cut-off
CREATE OR REPLACE FUNCTION public.set_my_meal(p_session text, p_status text)
RETURNS TABLE (
  meal_date date,
  session text,
  status text,
  updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_sched record;
  v_target_date date;
  v_active boolean;
  v_row public.meals%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT is_active INTO v_active FROM public.profiles WHERE id = v_uid;
  IF NOT COALESCE(v_active, false) THEN
    RAISE EXCEPTION 'Your account is inactive. Contact the Admin.';
  END IF;

  IF p_session NOT IN ('lunch', 'dinner') THEN
    RAISE EXCEPTION 'Invalid session. Must be lunch or dinner.';
  END IF;

  IF p_status NOT IN ('ON', 'OFF') THEN
    RAISE EXCEPTION 'Invalid status. Must be ON or OFF.';
  END IF;

  SELECT * INTO v_sched FROM public.evaluate_meal_schedule(now());

  IF NOT v_sched.is_open THEN
    RAISE EXCEPTION '%', v_sched.status_message;
  END IF;

  -- Members always book/cancel TOMORROW's meals before 12:00 AM midnight; today is permanently locked
  v_target_date := (v_sched.local_date + interval '1 day')::date;

  INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
  VALUES (v_uid, v_target_date, p_session, p_status, v_uid)
  ON CONFLICT ON CONSTRAINT meals_unique_member_date_session
  DO UPDATE SET
    status = EXCLUDED.status,
    updated_by = v_uid,
    updated_at = now()
  RETURNING * INTO v_row;

  INSERT INTO public.meal_change_logs (
    member_id, meal_date, session, selected_status, changed_by, change_source
  )
  VALUES (
    v_uid, v_target_date, p_session, p_status, v_uid, 'member'
  );

  RETURN QUERY SELECT v_row.meal_date, v_row.session, v_row.status, v_row.updated_at;
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_my_meal(text, text) TO authenticated;

-- 3. Atomic "Both ON / Both OFF" RPC for TOMORROW before midnight cut-off
CREATE OR REPLACE FUNCTION public.set_my_both_meals(p_status text)
RETURNS date
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_sched record;
  v_target_date date;
  v_active boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT is_active INTO v_active FROM public.profiles WHERE id = v_uid;
  IF NOT COALESCE(v_active, false) THEN
    RAISE EXCEPTION 'Your account is inactive. Contact the Admin.';
  END IF;

  IF p_status NOT IN ('ON', 'OFF') THEN
    RAISE EXCEPTION 'Invalid status. Must be ON or OFF.';
  END IF;

  SELECT * INTO v_sched FROM public.evaluate_meal_schedule(now());

  IF NOT v_sched.is_open THEN
    RAISE EXCEPTION '%', v_sched.status_message;
  END IF;

  v_target_date := (v_sched.local_date + interval '1 day')::date;

  INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
  VALUES
    (v_uid, v_target_date, 'lunch', p_status, v_uid),
    (v_uid, v_target_date, 'dinner', p_status, v_uid)
  ON CONFLICT ON CONSTRAINT meals_unique_member_date_session
  DO UPDATE SET
    status = EXCLUDED.status,
    updated_by = v_uid,
    updated_at = now();

  INSERT INTO public.meal_change_logs (
    member_id, meal_date, session, selected_status, changed_by, change_source, note
  )
  VALUES
    (v_uid, v_target_date, 'lunch', p_status, v_uid, 'member', 'Both meals quick toggle'),
    (v_uid, v_target_date, 'dinner', p_status, v_uid, 'member', 'Both meals quick toggle');

  RETURN v_target_date;
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_my_both_meals(text) TO authenticated;

-- 4. Update set_my_meal_mode: switching to continuous ensures TOMORROW has ON rows (today remains locked)
CREATE OR REPLACE FUNCTION public.set_my_meal_mode(p_mode text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_tomorrow date := (public.current_meal_date() + interval '1 day')::date;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF p_mode NOT IN ('daily', 'continuous') THEN
    RAISE EXCEPTION 'Invalid mode. Must be daily or continuous.';
  END IF;

  UPDATE public.profiles
  SET meal_mode = p_mode, updated_at = now()
  WHERE id = v_uid;

  IF p_mode = 'continuous' THEN
    INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
    VALUES
      (v_uid, v_tomorrow, 'lunch', 'ON', v_uid),
      (v_uid, v_tomorrow, 'dinner', 'ON', v_uid)
    ON CONFLICT ON CONSTRAINT meals_unique_member_date_session DO NOTHING;
  END IF;

  RETURN p_mode;
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_my_meal_mode(text) TO authenticated;

-- 5. Update save_my_meal_schedule: today and past dates are permanently locked for members
CREATE OR REPLACE FUNCTION public.save_my_meal_schedule(
  p_start_date date,
  p_end_date date,
  p_status text,
  p_apply_lunch boolean DEFAULT true,
  p_apply_dinner boolean DEFAULT true,
  p_note text DEFAULT NULL
)
RETURNS public.member_meal_schedules
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_active boolean;
  v_sched record;
  v_d date;
  v_row public.member_meal_schedules%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT is_active INTO v_active FROM public.profiles WHERE id = v_uid;
  IF NOT COALESCE(v_active, false) THEN
    RAISE EXCEPTION 'Your account is inactive.';
  END IF;

  IF p_status NOT IN ('ON', 'OFF') THEN
    RAISE EXCEPTION 'Invalid status. Must be ON or OFF.';
  END IF;

  IF NOT p_apply_lunch AND NOT p_apply_dinner THEN
    RAISE EXCEPTION 'Select at least Lunch or Dinner.';
  END IF;

  IF p_end_date < p_start_date THEN
    RAISE EXCEPTION 'End date must be on or after start date.';
  END IF;

  IF (p_end_date - p_start_date) > 60 THEN
    RAISE EXCEPTION 'Schedule range cannot exceed 60 days at once.';
  END IF;

  SELECT * INTO v_sched FROM public.evaluate_meal_schedule(now());

  IF p_start_date <= v_sched.local_date THEN
    RAISE EXCEPTION 'Today (%) and past dates are permanently locked after 12:00 AM midnight. Schedule from tomorrow (%) or later.', v_sched.local_date, (v_sched.local_date + interval '1 day')::date;
  END IF;

  IF p_start_date = (v_sched.local_date + interval '1 day')::date AND NOT v_sched.is_open THEN
    RAISE EXCEPTION 'Selection for tomorrow (%) is currently locked (%).', p_start_date, v_sched.status_message;
  END IF;

  INSERT INTO public.member_meal_schedules (
    member_id, start_date, end_date, apply_lunch, apply_dinner, scheduled_status, note
  )
  VALUES (
    v_uid, p_start_date, p_end_date, p_apply_lunch, p_apply_dinner, p_status, NULLIF(trim(p_note), '')
  )
  RETURNING * INTO v_row;

  v_d := p_start_date;
  WHILE v_d <= p_end_date LOOP
    IF p_apply_lunch THEN
      INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
      VALUES (v_uid, v_d, 'lunch', p_status, v_uid)
      ON CONFLICT ON CONSTRAINT meals_unique_member_date_session
      DO UPDATE SET status = EXCLUDED.status, updated_by = v_uid, updated_at = now();

      INSERT INTO public.meal_change_logs (
        member_id, meal_date, session, selected_status, changed_by, change_source, note
      )
      VALUES (
        v_uid, v_d, 'lunch', p_status, v_uid, 'member', COALESCE(NULLIF(trim(p_note), ''), 'Scheduled date range')
      );
    END IF;

    IF p_apply_dinner THEN
      INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
      VALUES (v_uid, v_d, 'dinner', p_status, v_uid)
      ON CONFLICT ON CONSTRAINT meals_unique_member_date_session
      DO UPDATE SET status = EXCLUDED.status, updated_by = v_uid, updated_at = now();

      INSERT INTO public.meal_change_logs (
        member_id, meal_date, session, selected_status, changed_by, change_source, note
      )
      VALUES (
        v_uid, v_d, 'dinner', p_status, v_uid, 'member', COALESCE(NULLIF(trim(p_note), ''), 'Scheduled date range')
      );
    END IF;

    v_d := (v_d + interval '1 day')::date;
  END LOOP;

  RETURN v_row;
END;
$$;

GRANT EXECUTE ON FUNCTION public.save_my_meal_schedule(date, date, text, boolean, boolean, text) TO authenticated;

-- 6. Ensure public Today's Running Summary & Floor Members RPCs exist without column ambiguity
CREATE OR REPLACE FUNCTION public.get_today_running_summary(p_date date DEFAULT NULL)
RETURNS TABLE (
  meal_date date,
  room_number text,
  active_members bigint,
  lunch_on_count bigint,
  dinner_on_count bigint,
  total_running_meals bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target_date date;
BEGIN
  v_target_date := COALESCE(p_date, public.current_meal_date());

  RETURN QUERY
  SELECT
    v_target_date AS meal_date,
    COALESCE(NULLIF(trim(p.room_number), ''), 'Unassigned Floor') AS room_number,
    COUNT(p.id)::bigint AS active_members,
    COUNT(*) FILTER (
      WHERE COALESCE(l.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) = 'ON'
    )::bigint AS lunch_on_count,
    COUNT(*) FILTER (
      WHERE COALESCE(d.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) = 'ON'
    )::bigint AS dinner_on_count,
    (
      COUNT(*) FILTER (
        WHERE COALESCE(l.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) = 'ON'
      ) +
      COUNT(*) FILTER (
        WHERE COALESCE(d.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) = 'ON'
      )
    )::bigint AS total_running_meals
  FROM public.profiles p
  LEFT JOIN public.meals l
    ON l.member_id = p.id AND l.meal_date = v_target_date AND l.session = 'lunch'
  LEFT JOIN public.meals d
    ON d.member_id = p.id AND d.meal_date = v_target_date AND d.session = 'dinner'
  WHERE p.is_active = true
  GROUP BY 2
  ORDER BY 2 ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_today_running_summary(date) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_floor_running_members(
  p_date date DEFAULT NULL,
  p_room_number text DEFAULT NULL
)
RETURNS TABLE (
  full_name text,
  lunch_status text,
  dinner_status text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target_date date;
BEGIN
  v_target_date := COALESCE(p_date, public.current_meal_date());

  RETURN QUERY
  SELECT
    p.full_name,
    COALESCE(l.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END)::text AS lunch_status,
    COALESCE(d.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END)::text AS dinner_status
  FROM public.profiles p
  LEFT JOIN public.meals l
    ON l.member_id = p.id AND l.meal_date = v_target_date AND l.session = 'lunch'
  LEFT JOIN public.meals d
    ON d.member_id = p.id AND d.meal_date = v_target_date AND d.session = 'dinner'
  WHERE p.is_active = true
    AND (
      p_room_number IS NULL
      OR COALESCE(NULLIF(trim(p.room_number), ''), 'Unassigned Floor') = trim(p_room_number)
    )
  ORDER BY p.full_name ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_floor_running_members(date, text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';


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


-- ============================================================================
-- Migration 011: Preserve Past & Today's Locked Meals Across Meal Mode Switches
-- Rules:
--   1. Past dates (< today) and Today (<= today) are NEVER altered or erased when
--      switching Daily <-> Auto (Continuous).
--   2. Switching Daily -> Auto (Continuous) freezes Today as OFF (if unset) so
--      today or prior off days are NEVER retroactively charged; it enables ON
--      starting from TOMORROW (current_meal_date() + 1) for the next 45 days.
--   3. Switching Auto (Continuous) -> Daily freezes Today as ON (preserving
--      consumed meals) and resets ONLY future dates (> today) to OFF.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_my_meal_mode(p_mode text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_today date := public.current_meal_date();
  v_tomorrow date := (public.current_meal_date() + interval '1 day')::date;
  v_horizon date := (public.current_meal_date() + interval '45 days')::date;
  v_old_mode text;
  v_preserved_today_status text;
  v_d date;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF p_mode NOT IN ('daily', 'continuous') THEN
    RAISE EXCEPTION 'Invalid mode. Must be daily or continuous.';
  END IF;

  SELECT meal_mode INTO v_old_mode
  FROM public.profiles
  WHERE id = v_uid;

  -- Freeze TODAY's locked status before changing profile meal_mode so today or prior days never flip or disappear
  v_preserved_today_status := CASE WHEN v_old_mode = 'continuous' THEN 'ON' ELSE 'OFF' END;

  INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
  VALUES
    (v_uid, v_today, 'lunch', v_preserved_today_status, v_uid),
    (v_uid, v_today, 'dinner', v_preserved_today_status, v_uid)
  ON CONFLICT ON CONSTRAINT meals_unique_member_date_session DO NOTHING;

  UPDATE public.profiles
  SET meal_mode = p_mode, updated_at = now()
  WHERE id = v_uid;

  IF p_mode = 'continuous' THEN
    -- Populate future days starting TOMORROW (never today or past dates)
    v_d := v_tomorrow;
    WHILE v_d <= v_horizon LOOP
      INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
      VALUES
        (v_uid, v_d, 'lunch', 'ON', v_uid),
        (v_uid, v_d, 'dinner', 'ON', v_uid)
      ON CONFLICT ON CONSTRAINT meals_unique_member_date_session DO NOTHING;
      v_d := (v_d + interval '1 day')::date;
    END LOOP;
  ELSE
    -- Switching back to Daily: reset ONLY future unconsumed dates (> today); NEVER touch meal_date <= today
    UPDATE public.meals
    SET status = 'OFF', updated_by = v_uid, updated_at = now()
    WHERE member_id = v_uid
      AND meal_date > v_today
      AND status = 'ON';
  END IF;

  RETURN p_mode;
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_my_meal_mode(text) TO authenticated;

NOTIFY pgrst, 'reload schema';


-- ============================================================================
-- Migration 012: Live Statement Summary View in Supabase Table Editor
-- View name: public.monthly_member_statements
-- Appears in Supabase Dashboard -> Table Editor so the owner/admin can inspect
-- every member's live Deposits, Meals, Expenses, Due & Remaining Balance
-- directly in the database even if the website frontend ever goes offline.
-- ============================================================================

CREATE OR REPLACE VIEW public.monthly_member_statements
WITH (security_invoker = true)
AS
WITH cfg AS (
  SELECT
    COALESCE(NULLIF(trim(timezone), ''), 'Asia/Dhaka') AS tz,
    meal_rate_mode,
    COALESCE(fixed_lunch_rate, 0) AS fixed_lunch_rate,
    COALESCE(fixed_dinner_rate, 0) AS fixed_dinner_rate
  FROM public.meal_automation_settings
  WHERE id = 1
),
clock AS (
  SELECT
    (now() AT TIME ZONE c.tz)::date AS today,
    (now() AT TIME ZONE c.tz)::time AS now_time,
    date_trunc('month', (now() AT TIME ZONE c.tz)::date)::date AS month_start,
    (date_trunc('month', (now() AT TIME ZONE c.tz)::date) + interval '1 month' - interval '1 day')::date AS month_end,
    to_char((now() AT TIME ZONE c.tz)::date, 'YYYY-MM') AS month_key,
    c.meal_rate_mode,
    c.fixed_lunch_rate,
    c.fixed_dinner_rate
  FROM cfg c
),
past_meals AS (
  SELECT
    m.member_id,
    COUNT(*) FILTER (WHERE m.session = 'lunch')::bigint AS lunch_cnt,
    COUNT(*) FILTER (WHERE m.session = 'dinner')::bigint AS dinner_cnt
  FROM public.meals m, clock clk
  WHERE m.meal_date >= clk.month_start
    AND m.meal_date < clk.today
    AND m.meal_date <= clk.month_end
    AND m.status = 'ON'
  GROUP BY m.member_id
),
today_meals AS (
  SELECT
    p.id AS member_id,
    CASE
      WHEN clk.now_time >= time '14:00:00'
        AND COALESCE(l.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) = 'ON'
      THEN 1::bigint ELSE 0::bigint
    END AS lunch_cnt,
    CASE
      WHEN clk.now_time >= time '20:00:00'
        AND COALESCE(d.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) = 'ON'
      THEN 1::bigint ELSE 0::bigint
    END AS dinner_cnt
  FROM public.profiles p
  CROSS JOIN clock clk
  LEFT JOIN public.meals l
    ON l.member_id = p.id AND l.meal_date = clk.today AND l.session = 'lunch'
  LEFT JOIN public.meals d
    ON d.member_id = p.id AND d.meal_date = clk.today AND d.session = 'dinner'
  WHERE p.is_active = true
),
member_meals AS (
  SELECT
    p.id AS member_id,
    (COALESCE(pm.lunch_cnt, 0) + COALESCE(tm.lunch_cnt, 0))::bigint AS lunch_cnt,
    (COALESCE(pm.dinner_cnt, 0) + COALESCE(tm.dinner_cnt, 0))::bigint AS dinner_cnt,
    (COALESCE(pm.lunch_cnt, 0) + COALESCE(tm.lunch_cnt, 0) + COALESCE(pm.dinner_cnt, 0) + COALESCE(tm.dinner_cnt, 0))::bigint AS total_meals
  FROM public.profiles p
  LEFT JOIN past_meals pm ON pm.member_id = p.id
  LEFT JOIN today_meals tm ON tm.member_id = p.id
  WHERE p.is_active = true
),
mess_totals AS (
  SELECT
    COALESCE((SELECT SUM(total_meals) FROM member_meals), 0)::bigint AS total_mess_meals,
    COALESCE((
      SELECT SUM(e.amount) FROM public.expenses e, clock clk
      WHERE e.expense_date BETWEEN clk.month_start AND clk.month_end AND e.category = 'bazar'
    ), 0) AS total_bazar,
    COALESCE((
      SELECT SUM(e.amount) FROM public.expenses e, clock clk
      WHERE e.expense_date BETWEEN clk.month_start AND clk.month_end AND e.category IN ('utility', 'other')
    ), 0) AS total_utility,
    (SELECT COUNT(*) FROM public.profiles WHERE is_active = true)::bigint AS active_members
),
member_deposits AS (
  SELECT d.member_id, COALESCE(SUM(d.amount), 0) AS total_deposit
  FROM public.deposits d, clock clk
  WHERE d.deposit_date BETWEEN clk.month_start AND clk.month_end
  GROUP BY d.member_id
),
calc AS (
  SELECT
    clk.month_key,
    p.id AS member_id,
    p.full_name,
    p.email,
    p.phone,
    COALESCE(NULLIF(trim(p.room_number), ''), 'Unassigned') AS floor_room,
    COALESCE(mm.lunch_cnt, 0) AS lunch_meals,
    COALESCE(mm.dinner_cnt, 0) AS dinner_meals,
    COALESCE(mm.total_meals, 0) AS total_meals,
    CASE
      WHEN clk.meal_rate_mode = 'fixed' THEN
        round((clk.fixed_lunch_rate + clk.fixed_dinner_rate) / 2.0, 2)
      WHEN mt.total_mess_meals > 0 THEN
        round(mt.total_bazar / mt.total_mess_meals, 2)
      ELSE 0
    END AS meal_rate,
    CASE
      WHEN clk.meal_rate_mode = 'fixed' THEN
        round(COALESCE(mm.lunch_cnt, 0) * clk.fixed_lunch_rate + COALESCE(mm.dinner_cnt, 0) * clk.fixed_dinner_rate, 2)
      WHEN mt.total_mess_meals > 0 THEN
        round(COALESCE(mm.total_meals, 0) * round(mt.total_bazar / mt.total_mess_meals, 2), 2)
      ELSE 0
    END AS meal_cost,
    CASE
      WHEN mt.active_members > 0 THEN round(mt.total_utility / mt.active_members, 2)
      ELSE 0
    END AS shared_cost,
    COALESCE(md.total_deposit, 0) AS total_deposit
  FROM public.profiles p
  CROSS JOIN clock clk
  CROSS JOIN mess_totals mt
  LEFT JOIN member_meals mm ON mm.member_id = p.id
  LEFT JOIN member_deposits md ON md.member_id = p.id
  WHERE p.is_active = true
)
SELECT
  c.month_key,
  c.full_name,
  c.floor_room,
  c.phone,
  c.email,
  c.lunch_meals,
  c.dinner_meals,
  c.total_meals,
  c.meal_rate,
  c.meal_cost,
  c.shared_cost,
  round(c.meal_cost + c.shared_cost, 2) AS total_expense,
  c.total_deposit,
  GREATEST(0, round((c.meal_cost + c.shared_cost) - c.total_deposit, 2)) AS due_amount,
  GREATEST(0, round(c.total_deposit - (c.meal_cost + c.shared_cost), 2)) AS remaining_balance,
  c.member_id
FROM calc c
ORDER BY c.full_name ASC;

-- Restrict API access so ONLY Supabase Dashboard owner (postgres role) inspects all balances in Table Editor
REVOKE ALL ON public.monthly_member_statements FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';


-- ============================================================================
-- Migration 013: Profile Photo (Avatar) Support
-- Adds avatar_url column on public.profiles so members can upload/update
-- their profile photo inside Account & Security Settings.
-- ============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS avatar_url text;

NOTIFY pgrst, 'reload schema';


-- ============================================================================
-- Migration 014: Lock Meal Mode Switches Under Same Cut-Off Schedule
-- Members can switch Daily <-> Auto (Continuous) ONLY while meal selection
-- is open (schedule.is_open = true). Locked windows block mode switches too.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_my_meal_mode(p_mode text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_sched record;
  v_today date;
  v_tomorrow date;
  v_horizon date;
  v_old_mode text;
  v_preserved_today_status text;
  v_d date;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF p_mode NOT IN ('daily', 'continuous') THEN
    RAISE EXCEPTION 'Invalid mode. Must be daily or continuous.';
  END IF;

  SELECT * INTO v_sched FROM public.evaluate_meal_schedule(now());

  IF NOT v_sched.is_open THEN
    RAISE EXCEPTION 'Meal mode is currently locked: %', v_sched.status_message;
  END IF;

  v_today := v_sched.local_date;
  v_tomorrow := (v_today + interval '1 day')::date;
  v_horizon := (v_today + interval '45 days')::date;

  SELECT meal_mode INTO v_old_mode
  FROM public.profiles
  WHERE id = v_uid;

  -- Freeze TODAY's locked status before changing profile meal_mode
  v_preserved_today_status := CASE WHEN v_old_mode = 'continuous' THEN 'ON' ELSE 'OFF' END;

  INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
  VALUES
    (v_uid, v_today, 'lunch', v_preserved_today_status, v_uid),
    (v_uid, v_today, 'dinner', v_preserved_today_status, v_uid)
  ON CONFLICT ON CONSTRAINT meals_unique_member_date_session DO NOTHING;

  UPDATE public.profiles
  SET meal_mode = p_mode, updated_at = now()
  WHERE id = v_uid;

  IF p_mode = 'continuous' THEN
    v_d := v_tomorrow;
    WHILE v_d <= v_horizon LOOP
      INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
      VALUES
        (v_uid, v_d, 'lunch', 'ON', v_uid),
        (v_uid, v_d, 'dinner', 'ON', v_uid)
      ON CONFLICT ON CONSTRAINT meals_unique_member_date_session DO NOTHING;
      v_d := (v_d + interval '1 day')::date;
    END LOOP;
  ELSE
    UPDATE public.meals
    SET status = 'OFF', updated_by = v_uid, updated_at = now()
    WHERE member_id = v_uid
      AND meal_date > v_today
      AND status = 'ON';
  END IF;

  RETURN p_mode;
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_my_meal_mode(text) TO authenticated;

NOTIFY pgrst, 'reload schema';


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

