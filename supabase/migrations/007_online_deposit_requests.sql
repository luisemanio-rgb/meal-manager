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
  payment_instructions text DEFAULT 'Send money including the cash-out charge (ক্যাশ আউট চার্জসহ) to an official mess number above, then submit your Transaction ID.',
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
        COALESCE(' · ' || NULLIF(trim(v_req.note), ''), ''),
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
