import React, { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { getZonedDateParts } from '@/lib/mealSchedule';
import { getMonthDateRange, formatBDT } from '@/lib/utils';
import { getSupabaseClient } from '@/lib/supabase';
import {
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
  MealRecord,
  MemberMealSchedule,
  MonthlySettlementRow,
  Profile,
} from '@/types/database';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export const AdminMemberInspectorPage: React.FC = () => {
  const { memberId } = useParams<{ memberId: string }>();
  const [monthKey, setMonthKey] = useState(
    () => getZonedDateParts(new Date(), 'Asia/Dhaka').monthKey
  );

  const [member, setMember] = useState<Profile | null>(null);
  const [settlementRow, setSettlementRow] = useState<MonthlySettlementRow | null>(null);
  const [meals, setMeals] = useState<MealRecord[]>([]);
  const [deposits, setDeposits] = useState<DepositRecord[]>([]);
  const [requests, setRequests] = useState<DepositRequest[]>([]);
  const [schedules, setSchedules] = useState<MemberMealSchedule[]>([]);
  const [logs, setLogs] = useState<MealChangeLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!memberId) return;
    let active = true;
    const load = async () => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const supabase = getSupabaseClient();
        const { start, end } = getMonthDateRange(monthKey);
        const [profiles, sheet, m, d, reqs, scheds, l] = await Promise.all([
          fetchAllProfiles(),
          fetchMonthlyFinancialSheet(monthKey),
          fetchMyMealsForMonth(memberId, monthKey),
          fetchDepositsForMonth(monthKey, memberId),
          fetchDepositRequests(memberId).catch(() => [] as DepositRequest[]),
          fetchMyMealSchedules(memberId).catch(() => [] as MemberMealSchedule[]),
          fetchMyMealLogs(memberId, 25),
        ]);

        // Also check fallback profile query if inactive
        let targetProfile = profiles.find((p) => p.id === memberId) ?? null;
        if (!targetProfile) {
          const { data } = await supabase.from('profiles').select('*').eq('id', memberId).single();
          targetProfile = (data as Profile) ?? null;
        }

        // Unused range suppression
        void start;
        void end;

        if (!active) return;
        setMember(targetProfile);
        setSettlementRow(sheet.find((r) => r.member_id === memberId) ?? null);
        setMeals(m);
        setDeposits(d);
        setRequests(reqs);
        setSchedules(scheds);
        setLogs(l);
      } catch (err) {
        if (active) {
          setErrorMsg(err instanceof Error ? err.message : 'Failed to load member statement.');
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [memberId, monthKey]);

  const groupedMeals = useMemo(() => {
    const map = new Map<string, { date: string; lunch: string; dinner: string }>();
    for (const m of meals) {
      const existing = map.get(m.meal_date) ?? { date: m.meal_date, lunch: 'OFF', dinner: 'OFF' };
      if (m.session === 'lunch') existing.lunch = m.status;
      if (m.session === 'dinner') existing.dinner = m.status;
      map.set(m.meal_date, existing);
    }
    return Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date));
  }, [meals]);

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
          <div className="space-y-1">
            <Button variant="ghost" size="sm" asChild className="-ml-2 h-8 px-2 text-slate-600">
              <Link to="/admin/members">
                <ArrowLeft className="mr-1.5 h-4 w-4" />
                Back to Members
              </Link>
            </Button>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
              {member ? `${member.full_name} — Member Statement` : 'Member Statement'}
            </h1>
            {member && (
              <p className="text-sm text-slate-500">
                {member.email} · {member.room_number || 'Unassigned Floor'} · Mode:{' '}
                <strong className="uppercase">{member.meal_mode ?? 'daily'}</strong>
              </p>
            )}
          </div>
          <div className="w-44 space-y-1">
            <Label htmlFor="insp-month">Month</Label>
            <Input
              id="insp-month"
              type="month"
              value={monthKey}
              onChange={(e) => setMonthKey(e.target.value)}
            />
          </div>
        </div>

        {errorMsg && <Alert variant="destructive">{errorMsg}</Alert>}

        {loading ? (
          <div className="flex items-center gap-2 py-8 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading member statement...
          </div>
        ) : (
          <>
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
