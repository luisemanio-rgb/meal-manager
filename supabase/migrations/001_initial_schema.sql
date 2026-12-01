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

-- 5. Member Deposits (জমা)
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
