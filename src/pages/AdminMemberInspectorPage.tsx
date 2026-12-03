import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  KeyRound,
  Loader2,
  Save,
  Shield,
  UtensilsCrossed,
} from 'lucide-react';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { MealCalendarPreviewDialog } from '@/components/meals/MealCalendarPreviewDialog';
import { useAuth } from '@/contexts/AuthContext';
import { getZonedDateParts, resolveMemberDailyMeals } from '@/lib/mealSchedule';
import { getMonthDateRange, formatBDT } from '@/lib/utils';
import { getSupabaseClient, isSupabaseConfigured } from '@/lib/supabase';
import {
  adminSendPasswordReset,
  adminSetMemberMeal,
  adminUpdateMemberProfile,
  fetchAllProfiles,
  fetchDepositRequests,
  fetchDepositsForMonth,
  fetchMonthlyFinancialSheet,
  fetchMyMealLogs,
  fetchMyMealSchedules,
  fetchMyMealsForMonth,
} from '@/services/mealApi';
import type {
  DepositRecord,
  DepositRequest,
  MealChangeLog,
  MealMode,
  MealRecord,
  MealSession,
  MealStatus,
  MemberMealSchedule,
  MonthlySettlementRow,
  Profile,
  UserRole,
} from '@/types/database';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

function addDaysDate(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export const AdminMemberInspectorPage: React.FC = () => {
  const { memberId } = useParams<{ memberId: string }>();
  const { profile: currentAdmin } = useAuth();
  const dhakaNow = useMemo(() => getZonedDateParts(new Date(), 'Asia/Dhaka'), []);
  const todayDate = dhakaNow.localDate;
  const tomorrowDate = useMemo(() => addDaysDate(todayDate, 1), [todayDate]);
  const [monthKey, setMonthKey] = useState(dhakaNow.monthKey);

  const [member, setMember] = useState<Profile | null>(null);
  const [settlementRow, setSettlementRow] = useState<MonthlySettlementRow | null>(null);
  const [meals, setMeals] = useState<MealRecord[]>([]);
  const [deposits, setDeposits] = useState<DepositRecord[]>([]);
  const [requests, setRequests] = useState<DepositRequest[]>([]);
  const [schedules, setSchedules] = useState<MemberMealSchedule[]>([]);
  const [logs, setLogs] = useState<MealChangeLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  // Admin Account Edit Form State
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editRoom, setEditRoom] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('member');
  const [editActive, setEditActive] = useState(true);
  const [editMealMode, setEditMealMode] = useState<MealMode>('daily');
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingMealKey, setSavingMealKey] = useState<string | null>(null);
  const [sendingReset, setSendingReset] = useState(false);

  const loadAccount = useCallback(async () => {
    if (!memberId) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const { start, end } = getMonthDateRange(monthKey);
      const nextDate = addDaysDate(todayDate, 1);
      const nextMonthKey = nextDate.slice(0, 7);

      const [profiles, sheet, m, nextM, d, reqs, scheds, l] = await Promise.all([
        fetchAllProfiles(),
        fetchMonthlyFinancialSheet(monthKey),
        fetchMyMealsForMonth(memberId, monthKey),
        nextMonthKey !== monthKey
          ? fetchMyMealsForMonth(memberId, nextMonthKey)
          : Promise.resolve([] as MealRecord[]),
        fetchDepositsForMonth(monthKey, memberId),
        fetchDepositRequests(memberId).catch(() => [] as DepositRequest[]),
        fetchMyMealSchedules(memberId).catch(() => [] as MemberMealSchedule[]),
        fetchMyMealLogs(memberId, 25),
      ]);

      let targetProfile = profiles.find((p) => p.id === memberId) ?? null;
      if (!targetProfile && isSupabaseConfigured) {
        const supabase = getSupabaseClient();
        const { data } = await supabase.from('profiles').select('*').eq('id', memberId).single();
        targetProfile = (data as Profile) ?? null;
      }

      void start;
      void end;

      setMember(targetProfile);
      if (targetProfile) {
        setEditName(targetProfile.full_name);
        setEditPhone(targetProfile.phone ?? '');
        setEditRoom(targetProfile.room_number ?? '');
        setEditRole(targetProfile.role);
        setEditActive(targetProfile.is_active);
        setEditMealMode(targetProfile.meal_mode ?? 'daily');
      }
      setSettlementRow(sheet.find((r) => r.member_id === memberId) ?? null);
      setMeals([...m, ...nextM]);
      setDeposits(d);
      setRequests(reqs);
      setSchedules(scheds);
      setLogs(l);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load member account.');
    } finally {
      setLoading(false);
    }
  }, [memberId, monthKey, todayDate]);

  useEffect(() => {
    void loadAccount();
  }, [loadAccount]);

  const memberMode: MealMode = member?.meal_mode ?? 'daily';
  const todayMeals = useMemo(
    () => resolveMemberDailyMeals(meals, todayDate, memberMode),
    [meals, todayDate, memberMode]
  );
  const tomorrowMeals = useMemo(
    () => resolveMemberDailyMeals(meals, tomorrowDate, memberMode),
    [meals, tomorrowDate, memberMode]
  );

  const handleSaveAccountChanges = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!member) return;
    setErrorMsg(null);
    setActionMsg(null);
    setSavingProfile(true);
    try {
      await adminUpdateMemberProfile({
        memberId: member.id,
        fullName: editName,
        phone: editPhone,
        roomNumber: editRoom,
        role: editRole,
        isActive: editActive,
        mealMode: editMealMode,
      });
      setActionMsg(`Updated account settings for ${editName.trim()}.`);
      await loadAccount();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update member account.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleAdminMealToggle = async (
    targetDate: string,
    session: MealSession,
    status: MealStatus
  ) => {
    if (!member) return;
    const key = `${targetDate}-${session}-${status}`;
    setErrorMsg(null);
    setActionMsg(null);
    setSavingMealKey(key);
    try {
      await adminSetMemberMeal({
        memberId: member.id,
        mealDate: targetDate,
        session,
        status,
        note: `Admin account access update (${targetDate})`,
      });
      setActionMsg(
        `Set ${member.full_name}'s ${session} on ${targetDate} to ${status}.`
      );
      await loadAccount();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update member meal.');
    } finally {
      setSavingMealKey(null);
    }
  };

  const handleSendPasswordReset = async () => {
    if (!member) return;
    setErrorMsg(null);
    setActionMsg(null);
    setSendingReset(true);
    try {
      await adminSendPasswordReset(member.email);
      setActionMsg(`Password reset email sent to ${member.email}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to send password reset email.');
    } finally {
      setSendingReset(false);
    }
  };

  const isSelf = member?.id === currentAdmin?.id;

  const groupedMeals = useMemo(() => {
    const map = new Map<string, { date: string; lunch: string; dinner: string }>();
    for (const m of meals) {
      if (!m.meal_date.startsWith(monthKey)) continue;
      const existing = map.get(m.meal_date) ?? { date: m.meal_date, lunch: 'OFF', dinner: 'OFF' };
      if (m.session === 'lunch') existing.lunch = m.status;
      if (m.session === 'dinner') existing.dinner = m.status;
      map.set(m.meal_date, existing);
    }
    return Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date));
  }, [meals, monthKey]);

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
          <div className="space-y-1.5">
            <Button variant="ghost" size="sm" asChild className="-ml-2 h-8 px-2 text-slate-600">
              <Link to="/admin/members">
                <ArrowLeft className="mr-1.5 h-4 w-4" />
                Back to Members
              </Link>
            </Button>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-blue-700">
                <Shield className="h-3 w-3" />
                Admin Account Access
              </span>
              {member && (
                <Badge variant={member.is_active ? 'success' : 'destructive'}>
                  {member.is_active ? 'Active' : 'Inactive'}
                </Badge>
              )}
              {member && (
                <Badge variant="outline" className="uppercase">
                  {member.role}
                </Badge>
              )}
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {member ? `${member.full_name} — Account & Statement` : 'Member Account Access'}
            </h1>
            {member && (
              <p className="text-sm text-slate-500">
                {member.email} · {member.room_number || 'Unassigned Floor'} · Mode:{' '}
                <strong className="uppercase text-slate-800">{memberMode}</strong>
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-end gap-2.5">
            {member && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={sendingReset}
                onClick={() => void handleSendPasswordReset()}
                className="gap-1.5"
              >
                {sendingReset ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <KeyRound className="h-3.5 w-3.5 text-amber-600" />
                )}
                Send Password Reset
              </Button>
            )}
            <Button variant="outline" size="sm" asChild className="gap-1.5">
              <Link to="/admin/financials">
                <CreditCard className="h-3.5 w-3.5 text-blue-600" />
                Manage Financials
              </Link>
            </Button>
            <div className="w-40 space-y-1">
              <Label htmlFor="insp-month" className="text-xs">
                Month
              </Label>
              <Input
                id="insp-month"
                type="month"
                value={monthKey}
                onChange={(e) => setMonthKey(e.target.value)}
              />
            </div>
          </div>
        </div>

        {errorMsg && <Alert variant="destructive">{errorMsg}</Alert>}
        {actionMsg && (
          <Alert variant="success" className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{actionMsg}</span>
          </Alert>
        )}

        {loading ? (
          <div className="flex items-center gap-2 py-8 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading member account...
          </div>
        ) : (
          <>
            {/* Admin Direct Account Controls: Profile + Meal Control */}
            {member && (
              <div className="grid gap-6 lg:grid-cols-2">
                {/* Account Settings & Profile Editor */}
                <Card className="border-slate-200 bg-white shadow-sm">
                  <CardHeader className="border-b border-slate-100 pb-3">
                    <CardTitle className="text-base font-semibold text-slate-900">
                      Account &amp; Profile Control
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Update user info, role, active access, and meal mode directly.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="pt-4">
                    <form onSubmit={handleSaveAccountChanges} className="space-y-3.5">
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                          <Label htmlFor="acc-name">Full Name</Label>
                          <Input
                            id="acc-name"
                            required
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="acc-phone">Phone</Label>
                          <Input
                            id="acc-phone"
                            value={editPhone}
                            onChange={(e) => setEditPhone(e.target.value)}
                            placeholder="01XXXXXXXXX"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="acc-room">Floor / Room Number</Label>
                          <Input
                            id="acc-room"
                            value={editRoom}
                            onChange={(e) => setEditRoom(e.target.value)}
                            placeholder="e.g. 3rd Floor"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="acc-mode">Meal Mode</Label>
                          <select
                            id="acc-mode"
                            value={editMealMode}
                            onChange={(e) => setEditMealMode(e.target.value as MealMode)}
                            className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
                          >
                            <option value="daily">Daily Reset</option>
                            <option value="continuous">Auto (Continuous)</option>
                          </select>
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="acc-role">Role</Label>
                          <select
                            id="acc-role"
                            disabled={isSelf}
                            value={editRole}
                            onChange={(e) => setEditRole(e.target.value as UserRole)}
                            className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm disabled:opacity-60"
                          >
                            <option value="member">Member</option>
                            <option value="accountant">Accountant</option>
                            <option value="admin">Admin</option>
                          </select>
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="acc-status">Account Status</Label>
                          <select
                            id="acc-status"
                            disabled={isSelf}
                            value={editActive ? 'active' : 'inactive'}
                            onChange={(e) => setEditActive(e.target.value === 'active')}
                            className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm disabled:opacity-60"
                          >
                            <option value="active">Active</option>
                            <option value="inactive">Inactive</option>
                          </select>
                        </div>
                      </div>

                      <Button type="submit" disabled={savingProfile} className="gap-1.5">
                        {savingProfile ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Saving...
                          </>
                        ) : (
                          <>
                            <Save className="h-4 w-4" />
                            Save Account Changes
                          </>
                        )}
                      </Button>
                    </form>
                  </CardContent>
                </Card>

                {/* Direct User Meal Management */}
                <Card className="border-slate-200 bg-white shadow-sm">
                  <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <div>
                      <CardTitle className="flex items-center gap-2 text-base font-semibold text-slate-900">
                        <UtensilsCrossed className="h-4 w-4 text-emerald-600" />
                        Manage User&apos;s Meals
                      </CardTitle>
                      <CardDescription className="text-xs">
                        Admin override: toggle Today or Tomorrow Lunch &amp; Dinner anytime.
                      </CardDescription>
                    </div>
                    <MealCalendarPreviewDialog
                      monthKey={monthKey}
                      todayDate={todayDate}
                      meals={meals}
                      schedules={schedules}
                      mealMode={memberMode}
                    />
                  </CardHeader>
                  <CardContent className="space-y-4 pt-4">
                    {[
                      { label: `Today (${todayDate})`, date: todayDate, state: todayMeals },
                      { label: `Tomorrow (${tomorrowDate})`, date: tomorrowDate, state: tomorrowMeals },
                    ].map((block) => (
                      <div
                        key={block.date}
                        className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5"
                      >
                        <p className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600">
                          {block.label}
                        </p>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2">
                            <div>
                              <p className="text-xs font-semibold text-slate-800">Lunch</p>
                              <Badge
                                variant={block.state.lunch === 'ON' ? 'success' : 'secondary'}
                                className="mt-0.5 text-[10px]"
                              >
                                {block.state.lunch}
                              </Badge>
                            </div>
                            <div className="flex gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                variant={block.state.lunch === 'ON' ? 'default' : 'outline'}
                                disabled={savingMealKey !== null}
                                onClick={() =>
                                  void handleAdminMealToggle(block.date, 'lunch', 'ON')
                                }
                                aria-label={`${block.date} Lunch ON`}
                                className={
                                  block.state.lunch === 'ON'
                                    ? 'h-8 bg-emerald-600 px-2.5 text-xs text-white hover:bg-emerald-700'
                                    : 'h-8 px-2.5 text-xs'
                                }
                              >
                                ON
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant={block.state.lunch === 'OFF' ? 'destructive' : 'outline'}
                                disabled={savingMealKey !== null}
                                onClick={() =>
                                  void handleAdminMealToggle(block.date, 'lunch', 'OFF')
                                }
                                aria-label={`${block.date} Lunch OFF`}
                                className="h-8 px-2.5 text-xs"
                              >
                                OFF
                              </Button>
                            </div>
                          </div>

                          <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2">
                            <div>
                              <p className="text-xs font-semibold text-slate-800">Dinner</p>
                              <Badge
                                variant={block.state.dinner === 'ON' ? 'success' : 'secondary'}
                                className="mt-0.5 text-[10px]"
                              >
                                {block.state.dinner}
                              </Badge>
                            </div>
                            <div className="flex gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                variant={block.state.dinner === 'ON' ? 'default' : 'outline'}
                                disabled={savingMealKey !== null}
                                onClick={() =>
                                  void handleAdminMealToggle(block.date, 'dinner', 'ON')
                                }
                                aria-label={`${block.date} Dinner ON`}
                                className={
                                  block.state.dinner === 'ON'
                                    ? 'h-8 bg-emerald-600 px-2.5 text-xs text-white hover:bg-emerald-700'
                                    : 'h-8 px-2.5 text-xs'
                                }
                              >
                                ON
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant={block.state.dinner === 'OFF' ? 'destructive' : 'outline'}
                                disabled={savingMealKey !== null}
                                onClick={() =>
                                  void handleAdminMealToggle(block.date, 'dinner', 'OFF')
                                }
                                aria-label={`${block.date} Dinner OFF`}
                                className="h-8 px-2.5 text-xs"
                              >
                                OFF
                              </Button>
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              </div>
            )}
            {settlementRow && (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
                <Card className="border-slate-200 bg-white shadow-sm">
                  <CardHeader className="pb-2">
                    <CardDescription className="text-xs uppercase text-slate-500">
                      Consumed Meals
                    </CardDescription>
                    <CardTitle className="text-2xl tabular-nums">
                      {settlementRow.meals_count}
                    </CardTitle>
                  </CardHeader>
                </Card>
                <Card className="border-slate-200 bg-white shadow-sm">
                  <CardHeader className="pb-2">
                    <CardDescription className="text-xs uppercase text-slate-500">
                      Meal Rate
                    </CardDescription>
                    <CardTitle className="text-2xl tabular-nums">
                      {formatBDT(Number(settlementRow.meal_rate))}
                    </CardTitle>
                  </CardHeader>
                </Card>
                <Card className="border-slate-200 bg-white shadow-sm">
                  <CardHeader className="pb-2">
                    <CardDescription className="text-xs uppercase text-slate-500">
                      Deposit (জমা)
                    </CardDescription>
                    <CardTitle className="text-2xl tabular-nums text-emerald-700">
                      {formatBDT(Number(settlementRow.total_deposit))}
                    </CardTitle>
                  </CardHeader>
                </Card>
                <Card className="border-slate-200 bg-white shadow-sm">
                  <CardHeader className="pb-2">
                    <CardDescription className="text-xs uppercase text-slate-500">
                      Expense (খরচ)
                    </CardDescription>
                    <CardTitle className="text-2xl tabular-nums">
                      {formatBDT(Number(settlementRow.total_expense))}
                    </CardTitle>
                  </CardHeader>
                </Card>
                <Card className="border-slate-200 bg-white shadow-sm">
                  <CardHeader className="pb-2">
                    <CardDescription className="text-xs uppercase text-slate-500">
                      {Number(settlementRow.due_amount) > 0 ? 'Due (দিবে)' : 'Receivable (পাবে)'}
                    </CardDescription>
                    <CardTitle
                      className={`text-2xl tabular-nums ${
                        Number(settlementRow.due_amount) > 0 ? 'text-rose-700' : 'text-emerald-700'
                      }`}
                    >
                      {Number(settlementRow.due_amount) > 0
                        ? formatBDT(Number(settlementRow.due_amount))
                        : formatBDT(Number(settlementRow.receivable_amount))}
                    </CardTitle>
                  </CardHeader>
                </Card>
              </div>
            )}

            <div className="grid gap-6 lg:grid-cols-2">
              <Card className="border-slate-200 bg-white shadow-sm">
                <CardHeader className="border-b border-slate-100 pb-3">
                  <CardTitle className="text-base">Daily Meal Records ({monthKey})</CardTitle>
                </CardHeader>
                <CardContent className="pt-4">
                  {groupedMeals.length === 0 ? (
                    <p className="text-sm text-slate-500">No meal entries for {monthKey}.</p>
                  ) : (
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b text-left text-xs uppercase text-slate-500">
                          <th className="pb-2">Date</th>
                          <th className="pb-2">Lunch</th>
                          <th className="pb-2">Dinner</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {groupedMeals.map((row) => (
                          <tr key={row.date}>
                            <td className="py-2 font-medium">{row.date}</td>
                            <td className="py-2">
                              <Badge variant={row.lunch === 'ON' ? 'success' : 'secondary'}>
                                {row.lunch}
                              </Badge>
                            </td>
                            <td className="py-2">
                              <Badge variant={row.dinner === 'ON' ? 'success' : 'secondary'}>
                                {row.dinner}
                              </Badge>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </CardContent>
              </Card>

              <Card className="border-slate-200 bg-white shadow-sm">
                <CardHeader className="border-b border-slate-100 pb-3">
                  <CardTitle className="text-base">Deposits &amp; Online Requests</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 pt-4">
                  <div>
                    <h4 className="mb-2 text-xs font-semibold uppercase text-slate-500">
                      Confirmed Deposits ({monthKey})
                    </h4>
                    {deposits.length === 0 ? (
                      <p className="text-xs text-slate-500">No deposits recorded.</p>
                    ) : (
                      <div className="divide-y text-sm">
                        {deposits.map((d) => (
                          <div key={d.id} className="flex justify-between py-2">
                            <span>
                              {d.deposit_date} · <strong className="uppercase">{d.payment_method}</strong>
                              {d.note ? ` · ${d.note}` : ''}
                            </span>
                            <span className="font-semibold text-emerald-700">
                              {formatBDT(Number(d.amount))}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {requests.length > 0 && (
                    <div>
                      <h4 className="mb-2 text-xs font-semibold uppercase text-slate-500">
                        Online Payment Submissions
                      </h4>
                      <div className="divide-y text-xs">
                        {requests.map((r) => (
                          <div key={r.id} className="flex items-center justify-between py-2">
                            <span>
                              {r.deposit_date} · {r.payment_method.toUpperCase()} · TrxID:{' '}
                              {r.transaction_id}
                            </span>
                            <Badge
                              variant={
                                r.status === 'approved'
                                  ? 'success'
                                  : r.status === 'rejected'
                                    ? 'destructive'
                                    : 'warning'
                              }
                            >
                              {r.status}
                            </Badge>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {schedules.length > 0 && (
                    <div>
                      <h4 className="mb-2 text-xs font-semibold uppercase text-slate-500">
                        Advance Date Schedules
                      </h4>
                      <div className="divide-y text-xs">
                        {schedules.map((s) => (
                          <div key={s.id} className="flex items-center justify-between py-2">
                            <span>
                              {s.start_date} → {s.end_date}
                            </span>
                            <Badge variant={s.scheduled_status === 'ON' ? 'success' : 'destructive'}>
                              {s.scheduled_status}
                            </Badge>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>

            <Card className="border-slate-200 bg-white shadow-sm">
              <CardHeader className="border-b border-slate-100 pb-3">
                <CardTitle className="text-base">Recent Meal Change Audit Trail</CardTitle>
              </CardHeader>
              <CardContent className="pt-4">
                {logs.length === 0 ? (
                  <p className="text-sm text-slate-500">No change logs.</p>
                ) : (
                  <div className="divide-y text-xs">
                    {logs.map((l) => (
                      <div key={l.id} className="flex items-center justify-between py-2">
                        <span>
                          {l.meal_date} · <strong className="capitalize">{l.session}</strong> →{' '}
                          {l.selected_status} ({l.change_source})
                        </span>
                        <span className="text-slate-500">
                          {new Date(l.changed_at).toLocaleString('en-US', {
                            timeZone: 'Asia/Dhaka',
                          })}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </DashboardLayout>
  );
};
