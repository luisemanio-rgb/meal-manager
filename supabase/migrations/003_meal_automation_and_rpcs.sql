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
