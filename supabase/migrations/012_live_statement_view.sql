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
