-- ============================================================================
-- PostgreSQL Verification Script for Schedule & RLS Logic
-- Run in Supabase SQL Editor inside a rolled-back transaction (safe, leaves no test data).
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_sched record;
BEGIN
  -- 1. Before 10:00 AM Bangladesh Time (09:59:59 +06:00)
  SELECT * INTO v_sched
  FROM public.evaluate_meal_schedule('2026-12-01 09:59:59+06'::timestamptz);
  ASSERT v_sched.local_date = DATE '2026-12-01', 'Expected BD date 2026-12-01';
  ASSERT v_sched.is_open = false, 'Expected selection locked before 10:00 AM';
  ASSERT v_sched.status_message = 'Meal selection will open at 10:00 AM.', 'Unexpected lock message';

  -- 2. At 10:00 AM Bangladesh Time (10:00:00 +06:00)
  SELECT * INTO v_sched
  FROM public.evaluate_meal_schedule('2026-12-01 10:00:00+06'::timestamptz);
  ASSERT v_sched.is_open = true, 'Expected selection open at 10:00 AM';
  ASSERT v_sched.status_message = 'Meal selection is now available.', 'Unexpected open message';

  -- 3. Midnight Reset boundary (2026-12-01 18:00:00 UTC = 2026-12-02 00:00:00 +06:00)
  SELECT * INTO v_sched
  FROM public.evaluate_meal_schedule('2026-12-01 18:00:00+00'::timestamptz);
  ASSERT v_sched.local_date = DATE '2026-12-02', 'Expected BD midnight rollover to 2026-12-02';
  ASSERT v_sched.is_open = false, 'Expected selection locked immediately after midnight reset';

  RAISE NOTICE 'ALL POSTGRESQL BANGLADESH TIMEZONE SCHEDULE ASSERTIONS PASSED.';
END;
$$;

ROLLBACK;
