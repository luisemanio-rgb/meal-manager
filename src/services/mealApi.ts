import { createEphemeralSupabaseClient, getSupabaseClient } from '@/lib/supabase';
import { getMonthDateRange } from '@/lib/utils';
import type {
  DailyMealSheetRow,
  DepositRecord,
  DepositRequest,
  ExpenseCategory,
  ExpenseRecord,
  FloorRunningMemberRow,
  FloorRunningSummaryRow,
  MealAutomationSettings,
  MealChangeLog,
  MealMode,
  MealRecord,
  MealSession,
  MealStatus,
  MemberMealSchedule,
  MessManagerContact,
  MessPaymentSettings,
  MonthlySettlementRow,
  MyFinancialSummary,
  OnlinePaymentMethod,
  PaymentMethod,
  Profile,
  UserRole,
} from '@/types/database';

export async function fetchAutomationSettings(): Promise<MealAutomationSettings> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('meal_automation_settings')
    .select('*')
    .eq('id', 1)
    .single();
  if (error) throw new Error(error.message);
  return data as MealAutomationSettings;
}

export async function updateAutomationSettings(
  updates: Partial<
    Pick<
      MealAutomationSettings,
      'automation_enabled' | 'reset_time' | 'activation_time' | 'timezone' | 'manual_override' | 'override_date'
    >
  >,
  updatedBy: string
): Promise<MealAutomationSettings> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('meal_automation_settings')
    .update({ ...updates, updated_by: updatedBy })
    .eq('id', 1)
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return data as MealAutomationSettings;
}

export async function fetchMyMealsForMonth(memberId: string, monthKey: string): Promise<MealRecord[]> {
  const supabase = getSupabaseClient();
  const { start, end } = getMonthDateRange(monthKey);
  const { data, error } = await supabase
    .from('meals')
    .select('*')
    .eq('member_id', memberId)
    .gte('meal_date', start)
    .lte('meal_date', end)
    .order('meal_date', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as MealRecord[];
}

export async function fetchMyMealLogs(memberId: string, limit = 25): Promise<MealChangeLog[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('meal_change_logs')
    .select('*')
    .eq('member_id', memberId)
    .order('changed_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []) as MealChangeLog[];
}

function buildUpcomingMealUpserts(
  memberId: string,
  tomorrowDate: string,
  sessions: MealSession[],
  status: MealStatus,
  daysCount = 60
) {
  const [y, m, d] = tomorrowDate.split('-').map(Number);
  const rows: Array<{
    member_id: string;
    meal_date: string;
    session: MealSession;
    status: MealStatus;
    updated_by: string;
  }> = [];

  for (let offset = 0; offset < daysCount; offset += 1) {
    const dateStr = new Date(Date.UTC(y, m - 1, d + offset)).toISOString().slice(0, 10);
    for (const session of sessions) {
      rows.push({
        member_id: memberId,
        meal_date: dateStr,
        session,
        status,
        updated_by: memberId,
      });
    }
  }
  return rows;
}

export async function setMyMeal(
  session: MealSession,
  status: MealStatus,
  options?: { memberId?: string; mealMode?: MealMode; tomorrowDate?: string }
) {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('set_my_meal', {
    p_session: session,
    p_status: status,
  });
  if (error) throw new Error(error.message);

  // In Auto (Continuous) mode, apply individual Lunch or Dinner ON/OFF across all upcoming days
  // for that session only, keeping the other session intact.
  if (options?.mealMode === 'continuous' && options.memberId && options.tomorrowDate) {
    const rows = buildUpcomingMealUpserts(options.memberId, options.tomorrowDate, [session], status);
    const { error: upsertError } = await supabase
      .from('meals')
      .upsert(rows, { onConflict: 'member_id,meal_date,session' });
    if (upsertError) throw new Error(upsertError.message);
  }

  return data;
}

export async function setMyBothMeals(
  status: MealStatus,
  options?: { memberId?: string; mealMode?: MealMode; tomorrowDate?: string }
) {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('set_my_both_meals', {
    p_status: status,
  });
  if (error) throw new Error(error.message);

  // In Auto (Continuous) mode, ensure ALL upcoming days (tomorrow + next 60 days)
  // match the Both ON / Both OFF toggle across Preview, Live Monitor, and daily billing,
  // even before migration 017 is executed in Supabase SQL Editor.
  if (options?.mealMode === 'continuous' && options.memberId && options.tomorrowDate) {
    const rows = buildUpcomingMealUpserts(
      options.memberId,
      options.tomorrowDate,
      ['lunch', 'dinner'],
      status
    );
    const { error: upsertError } = await supabase
      .from('meals')
      .upsert(rows, { onConflict: 'member_id,meal_date,session' });
    if (upsertError) throw new Error(upsertError.message);
  }

  return data;
}

export async function setMyMealMode(
  mode: MealMode,
  memberId?: string,
  localTodayDate?: string
): Promise<MealMode> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('set_my_meal_mode', {
    p_mode: mode,
  });
  if (error) throw new Error(error.message);

  // Sync any pre-existing future OFF rows when switching to Auto (Continuous),
  // strictly for dates after localTodayDate (enforced by DB RLS).
  if (mode === 'continuous' && memberId && localTodayDate) {
    const { error: syncError } = await supabase
      .from('meals')
      .update({ status: 'ON' })
      .eq('member_id', memberId)
      .gt('meal_date', localTodayDate)
      .eq('status', 'OFF');
    if (syncError) throw new Error(syncError.message);
  }

  return data as MealMode;
}

export async function fetchMyMealSchedules(memberId: string): Promise<MemberMealSchedule[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('member_meal_schedules')
    .select('*')
    .eq('member_id', memberId)
    .order('start_date', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as MemberMealSchedule[];
}

export async function saveMyMealSchedule(params: {
  startDate: string;
  endDate: string;
  status: MealStatus;
  applyLunch: boolean;
  applyDinner: boolean;
  note?: string;
}): Promise<MemberMealSchedule> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('save_member_meal_schedule', {
    p_start_date: params.startDate,
    p_end_date: params.endDate,
    p_status: params.status,
    p_apply_lunch: params.applyLunch,
    p_apply_dinner: params.applyDinner,
    p_note: params.note ?? null,
  });
  if (error) throw new Error(error.message);
  return data as MemberMealSchedule;
}

export async function deleteMyMealSchedule(scheduleId: string): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.rpc('delete_member_meal_schedule', {
    p_schedule_id: scheduleId,
  });
  if (error) throw new Error(error.message);
}

export async function fetchDailyMealSheet(date?: string): Promise<DailyMealSheetRow[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('get_daily_meal_sheet', {
    p_date: date ?? null,
  });
  if (error) throw new Error(error.message);
  return (data ?? []) as DailyMealSheetRow[];
}

export async function adminSetMemberMeal(params: {
  memberId: string;
  mealDate: string;
  session: MealSession;
  status: MealStatus;
  note?: string;
}) {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('admin_set_member_meal', {
    p_member_id: params.memberId,
    p_meal_date: params.mealDate,
    p_session: params.session,
    p_status: params.status,
    p_note: params.note ?? null,
  });
  if (error) throw new Error(error.message);
  return data;
}

export async function adminBulkSetTodayMeals(params: {
  session: MealSession;
  status: MealStatus;
  note?: string;
}): Promise<number> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('admin_bulk_set_today_meals', {
    p_session: params.session,
    p_status: params.status,
    p_note: params.note ?? 'Admin bulk override',
  });
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}

export async function fetchAllProfiles(): Promise<Profile[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .order('full_name', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as Profile[];
}

export async function adminUpdateMemberAccess(params: {
  memberId: string;
  role: UserRole;
  isActive: boolean;
}): Promise<Profile> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('admin_update_member_access', {
    p_member_id: params.memberId,
    p_role: params.role,
    p_is_active: params.isActive,
  });
  if (error) throw new Error(error.message);
  return data as Profile;
}

export async function fetchMealsForMonthAllMembers(monthKey: string): Promise<MealRecord[]> {
  const supabase = getSupabaseClient();
  const { start, end } = getMonthDateRange(monthKey);
  const { data, error } = await supabase
    .from('meals')
    .select('*')
    .gte('meal_date', start)
    .lte('meal_date', end);
  if (error) throw new Error(error.message);
  return (data ?? []) as MealRecord[];
}

export async function fetchRecentMealChangeLogs(limit = 40): Promise<MealChangeLog[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('meal_change_logs')
    .select('*')
    .order('changed_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []) as MealChangeLog[];
}

export async function fetchMyFinancialSummary(monthKey: string): Promise<MyFinancialSummary> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('get_my_financial_summary', {
    p_month: monthKey,
  });
  if (error) throw new Error(error.message);
  const row = Array.isArray(data) ? data[0] : data;
  return row as MyFinancialSummary;
}

export async function fetchMonthlyFinancialSheet(
  monthKey: string
): Promise<MonthlySettlementRow[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('get_monthly_financial_sheet', {
    p_month: monthKey,
  });
  if (error) throw new Error(error.message);
  return (data ?? []) as MonthlySettlementRow[];
}

export async function fetchDepositsForMonth(monthKey: string, memberId?: string): Promise<DepositRecord[]> {
  const supabase = getSupabaseClient();
  const { start, end } = getMonthDateRange(monthKey);
  let query = supabase
    .from('deposits')
    .select('*')
    .gte('deposit_date', start)
    .lte('deposit_date', end)
    .order('deposit_date', { ascending: false });
  if (memberId) {
    query = query.eq('member_id', memberId);
  }
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as DepositRecord[];
}

export async function createDeposit(params: {
  memberId: string;
  depositDate: string;
  amount: number;
  paymentMethod: PaymentMethod;
  note?: string;
  recordedBy: string;
}): Promise<DepositRecord> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('deposits')
    .insert({
      member_id: params.memberId,
      deposit_date: params.depositDate,
      amount: params.amount,
      payment_method: params.paymentMethod,
      note: params.note?.trim() || null,
      recorded_by: params.recordedBy,
    })
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return data as DepositRecord;
}

export async function deleteDeposit(id: string): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.from('deposits').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

export async function fetchMessPaymentSettings(): Promise<MessPaymentSettings> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('mess_payment_settings')
    .select('*')
    .eq('id', 1)
    .single();
  if (error) throw new Error(error.message);
  return data as MessPaymentSettings;
}

export async function updateMessPaymentSettings(
  updates: Partial<
    Pick<
      MessPaymentSettings,
      | 'bkash_number'
      | 'nagad_number'
      | 'rocket_number'
      | 'bank_details'
      | 'bkash_charge_pct'
      | 'nagad_charge_pct'
      | 'rocket_charge_pct'
      | 'payment_instructions'
    >
  >,
  updatedBy: string
): Promise<MessPaymentSettings> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('mess_payment_settings')
    .update({ ...updates, updated_by: updatedBy })
    .eq('id', 1)
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return data as MessPaymentSettings;
}

export async function fetchDepositRequests(memberId?: string): Promise<DepositRequest[]> {
  const supabase = getSupabaseClient();
  let query = supabase
    .from('deposit_requests')
    .select('*')
    .order('created_at', { ascending: false });
  if (memberId) {
    query = query.eq('member_id', memberId);
  }
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as DepositRequest[];
}

export async function submitOnlineDepositRequest(params: {
  memberId: string;
  depositDate: string;
  amount: number;
  cashoutCharge: number;
  totalSent: number;
  paymentMethod: OnlinePaymentMethod;
  senderAccount: string;
  transactionId: string;
  note?: string;
}): Promise<DepositRequest> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('deposit_requests')
    .insert({
      member_id: params.memberId,
      deposit_date: params.depositDate,
      amount: params.amount,
      cashout_charge: params.cashoutCharge,
      total_sent: params.totalSent,
      payment_method: params.paymentMethod,
      sender_account: params.senderAccount.trim(),
      transaction_id: params.transactionId.trim(),
      note: params.note?.trim() || null,
      status: 'pending',
    })
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return data as DepositRequest;
}

export async function reviewDepositRequest(params: {
  requestId: string;
  action: 'approve' | 'reject';
  reviewNote?: string;
}): Promise<DepositRequest> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('review_deposit_request', {
    p_request_id: params.requestId,
    p_action: params.action,
    p_review_note: params.reviewNote ?? null,
  });
  if (error) throw new Error(error.message);
  return data as DepositRequest;
}

export async function updateMealRateSettings(params: {
  mode: 'auto' | 'fixed';
  lunchRate: number;
  dinnerRate: number;
}): Promise<MealAutomationSettings> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('update_meal_rate_settings', {
    p_mode: params.mode,
    p_lunch_rate: params.lunchRate,
    p_dinner_rate: params.dinnerRate,
  });
  if (error) throw new Error(error.message);
  return data as MealAutomationSettings;
}

export async function fetchTodayRunningSummary(date?: string): Promise<FloorRunningSummaryRow[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('get_today_running_summary', {
    p_date: date ?? null,
  });
  if (error) throw new Error(error.message);
  return (data ?? []) as FloorRunningSummaryRow[];
}

export async function fetchFloorRunningMembers(
  roomNumber: string,
  date?: string
): Promise<FloorRunningMemberRow[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('get_floor_running_members', {
    p_date: date ?? null,
    p_room_number: roomNumber,
  });
  if (error) throw new Error(error.message);
  return (data ?? []) as FloorRunningMemberRow[];
}

export async function fetchMessManagerContact(): Promise<MessManagerContact | null> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('get_mess_manager_contact');
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as MessManagerContact[];
  return rows[0] ?? null;
}

export async function fetchExpensesForMonth(monthKey: string): Promise<ExpenseRecord[]> {
  const supabase = getSupabaseClient();
  const { start, end } = getMonthDateRange(monthKey);
  const { data, error } = await supabase
    .from('expenses')
    .select('*')
    .gte('expense_date', start)
    .lte('expense_date', end)
    .order('expense_date', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as ExpenseRecord[];
}

export async function createExpense(params: {
  expenseDate: string;
  title: string;
  category: ExpenseCategory;
  amount: number;
  shopperName?: string;
  note?: string;
  recordedBy: string;
}): Promise<ExpenseRecord> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('expenses')
    .insert({
      expense_date: params.expenseDate,
      title: params.title.trim(),
      category: params.category,
      amount: params.amount,
      shopper_name: params.shopperName?.trim() || null,
      note: params.note?.trim() || null,
      recorded_by: params.recordedBy,
    })
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return data as ExpenseRecord;
}

export async function deleteExpense(id: string): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.from('expenses').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

export async function updateOwnProfile(
  userId: string,
  updates: { full_name: string; phone?: string; room_number?: string; avatar_url?: string | null }
): Promise<Profile> {
  const supabase = getSupabaseClient();
  const payload: Record<string, string | null> = {
    full_name: updates.full_name.trim(),
    phone: updates.phone?.trim() || null,
    room_number: updates.room_number?.trim() || null,
  };
  if (updates.avatar_url !== undefined) {
    payload.avatar_url = updates.avatar_url;
  }
  const { data, error } = await supabase
    .from('profiles')
    .update(payload)
    .eq('id', userId)
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return data as Profile;
}

export async function adminDeleteMember(memberId: string): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.rpc('admin_delete_member', {
    p_member_id: memberId,
  });
  if (error) throw new Error(error.message);
}

export async function adminRecoverMember(memberId: string): Promise<Profile> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('admin_recover_member', {
    p_member_id: memberId,
  });
  if (error) throw new Error(error.message);
  return data as Profile;
}

export async function adminPurgeDeletedMember(memberId: string): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.rpc('admin_purge_deleted_member', {
    p_member_id: memberId,
  });
  if (error) throw new Error(error.message);
}

export async function adminCreateUser(params: {
  email: string;
  password: string;
  fullName: string;
  phone?: string;
  roomNumber: string;
  role: UserRole;
  isActive?: boolean;
}): Promise<{ profile: Profile; autoConfirmed: boolean }> {
  const normalizedEmail = params.email.trim().toLowerCase();
  const fullName = params.fullName.trim();
  const roomNumber = params.roomNumber.trim();
  const phone = params.phone?.trim() || null;
  const isActive = params.isActive ?? true;

  if (!fullName || !normalizedEmail || !roomNumber) {
    throw new Error('Full Name, Email, and Floor / Room number are required.');
  }
  if (params.password.length < 8) {
    throw new Error('Password must be at least 8 characters long.');
  }

  const supabase = getSupabaseClient();
  const ephemeral = createEphemeralSupabaseClient();

  const { data: signUpData, error: signUpErr } = await ephemeral.auth.signUp({
    email: normalizedEmail,
    password: params.password,
    options: {
      data: {
        full_name: fullName,
        phone,
        room_number: roomNumber,
      },
    },
  });

  if (signUpErr) throw new Error(signUpErr.message);

  const createdUser = signUpData.user;
  if (!createdUser) {
    throw new Error('User creation failed. Please try again.');
  }
  if (Array.isArray(createdUser.identities) && createdUser.identities.length === 0) {
    throw new Error('An account with this email already exists.');
  }

  // Finalize profile + confirm email via Admin RPC (migration 019)
  const { data: finalized, error: finalizeErr } = await supabase.rpc('admin_finalize_created_user', {
    p_user_id: createdUser.id,
    p_full_name: fullName,
    p_phone: phone,
    p_room_number: roomNumber,
    p_role: params.role,
    p_is_active: isActive,
  });

  if (!finalizeErr && finalized) {
    return { profile: finalized as Profile, autoConfirmed: true };
  }

  // Graceful fallback if migration 019 SQL hasn't been executed yet
  const isMissingRpc =
    finalizeErr?.code === 'PGRST202' ||
    finalizeErr?.message?.toLowerCase().includes('could not find the function');

  if (!isMissingRpc && finalizeErr) {
    throw new Error(finalizeErr.message);
  }

  await adminUpdateMemberAccess({
    memberId: createdUser.id,
    role: params.role,
    isActive,
  });

  const { data: updatedProfile, error: profErr } = await supabase
    .from('profiles')
    .update({
      full_name: fullName,
      phone,
      room_number: roomNumber,
    })
    .eq('id', createdUser.id)
    .select('*')
    .single();

  if (profErr) throw new Error(profErr.message);
  return {
    profile: updatedProfile as Profile,
    autoConfirmed: Boolean(signUpData.session),
  };
}

export async function adminUpdateMemberProfile(params: {
  memberId: string;
  fullName: string;
  phone?: string;
  roomNumber?: string;
  role: UserRole;
  isActive: boolean;
  mealMode: MealMode;
}): Promise<Profile> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('admin_update_member_profile', {
    p_member_id: params.memberId,
    p_full_name: params.fullName.trim(),
    p_phone: params.phone?.trim() || null,
    p_room_number: params.roomNumber?.trim() || null,
    p_role: params.role,
    p_is_active: params.isActive,
    p_meal_mode: params.mealMode,
  });

  if (!error && data) {
    return data as Profile;
  }

  const isMissingRpc =
    error?.code === 'PGRST202' ||
    error?.message?.toLowerCase().includes('could not find the function');

  if (!isMissingRpc && error) {
    throw new Error(error.message);
  }

  // Fallback to direct Admin RLS profile update if migration 019 isn't applied yet
  const { data: updated, error: profErr } = await supabase
    .from('profiles')
    .update({
      full_name: params.fullName.trim(),
      phone: params.phone?.trim() || null,
      room_number: params.roomNumber?.trim() || null,
      role: params.role,
      is_active: params.isActive,
      meal_mode: params.mealMode,
    })
    .eq('id', params.memberId)
    .select('*')
    .single();

  if (profErr) throw new Error(profErr.message);
  return updated as Profile;
}

export async function adminSendPasswordReset(email: string): Promise<void> {
  const supabase = getSupabaseClient();
  const redirectTo = `${window.location.origin}${window.location.pathname}`;
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
    redirectTo,
  });
  if (error) throw new Error(error.message);
}

export async function fetchFullBackupSnapshot(): Promise<{
  exported_at: string;
  timezone: string;
  tables: Record<string, unknown[]>;
}> {
  const supabase = getSupabaseClient();
  const [
    profilesRes,
    settingsRes,
    paymentSettingsRes,
    mealsRes,
    logsRes,
    schedulesRes,
    depositsRes,
    depositRequestsRes,
    expensesRes,
  ] = await Promise.all([
    supabase.from('profiles').select('*').order('full_name', { ascending: true }),
    supabase.from('meal_automation_settings').select('*'),
    supabase.from('mess_payment_settings').select('*'),
    supabase.from('meals').select('*').order('meal_date', { ascending: false }),
    supabase.from('meal_change_logs').select('*').order('changed_at', { ascending: false }),
    supabase.from('member_meal_schedules').select('*').order('start_date', { ascending: false }),
    supabase.from('deposits').select('*').order('deposit_date', { ascending: false }),
    supabase.from('deposit_requests').select('*').order('created_at', { ascending: false }),
    supabase.from('expenses').select('*').order('expense_date', { ascending: false }),
  ]);

  const errors = [
    profilesRes.error,
    settingsRes.error,
    paymentSettingsRes.error,
    mealsRes.error,
    logsRes.error,
    schedulesRes.error,
    depositsRes.error,
    depositRequestsRes.error,
    expensesRes.error,
  ].filter(Boolean);

  if (errors.length > 0) {
    throw new Error(errors[0]!.message);
  }

  return {
    exported_at: new Date().toISOString(),
    timezone: 'Asia/Dhaka',
    tables: {
      profiles: profilesRes.data ?? [],
      meal_automation_settings: settingsRes.data ?? [],
      mess_payment_settings: paymentSettingsRes.data ?? [],
      meals: mealsRes.data ?? [],
      meal_change_logs: logsRes.data ?? [],
      member_meal_schedules: schedulesRes.data ?? [],
      deposits: depositsRes.data ?? [],
      deposit_requests: depositRequestsRes.data ?? [],
      expenses: expensesRes.data ?? [],
    },
  };
}
