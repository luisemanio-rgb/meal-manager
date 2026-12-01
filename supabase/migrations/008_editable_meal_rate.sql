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
  GROUP BY COALESCE(NULLIF(trim(p.room_number), ''), 'Unassigned Floor')
  ORDER BY room_number ASC;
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
