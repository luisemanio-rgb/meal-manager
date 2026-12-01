import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Coins, History, Utensils } from 'lucide-react';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { useAuth } from '@/contexts/AuthContext';
import { getZonedDateParts } from '@/lib/mealSchedule';
import { formatBDT } from '@/lib/utils';
import {
  fetchDepositsForMonth,
  fetchMyFinancialSummary,
  fetchMyMealLogs,
  fetchMyMealsForMonth,
} from '@/services/mealApi';
import type {
  DepositRecord,
  MealChangeLog,
  MealRecord,
  MyFinancialSummary,
  PaymentMethod,
} from '@/types/database';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

function formatPaymentMethodBadge(method: PaymentMethod): {
  label: string;
  isOnline: boolean;
} {
  if (method === 'cash') {
    return { label: 'Cash', isOnline: false };
  }
  const channel = method === 'online' ? 'Online' : `Online (${method.toUpperCase()})`;
  return { label: channel, isOnline: true };
}

export const MemberHistoryPage: React.FC = () => {
  const { profile } = useAuth();
  const [monthKey, setMonthKey] = useState(
    () => getZonedDateParts(new Date(), 'Asia/Dhaka').monthKey
  );
  const [meals, setMeals] = useState<MealRecord[]>([]);
  const [deposits, setDeposits] = useState<DepositRecord[]>([]);
  const [logs, setLogs] = useState<MealChangeLog[]>([]);
  const [summary, setSummary] = useState<MyFinancialSummary | null>(null);

  useEffect(() => {
    if (!profile) return;
    let active = true;
    const load = async () => {
      try {
        const [m, d, l, s] = await Promise.all([
          fetchMyMealsForMonth(profile.id, monthKey),
          fetchDepositsForMonth(monthKey, profile.id),
          fetchMyMealLogs(profile.id, 30),
          fetchMyFinancialSummary(monthKey),
        ]);
        if (!active) return;
        setMeals(m);
        setDeposits(d);
        setLogs(l);
        setSummary(s);
      } catch {
        // ignore transient load failure
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [profile, monthKey]);

  const groupedMeals = useMemo(() => {
    const map = new Map<string, { date: string; lunch: string; dinner: string }>();
    for (const m of meals) {
      const existing = map.get(m.meal_date) ?? {
        date: m.meal_date,
        lunch: 'OFF',
        dinner: 'OFF',
      };
      if (m.session === 'lunch') existing.lunch = m.status;
      if (m.session === 'dinner') existing.dinner = m.status;
      map.set(m.meal_date, existing);
    }
    return Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date));
  }, [meals]);

  const mealCounts = useMemo(() => {
    let lunch = 0;
    let dinner = 0;
    for (const row of groupedMeals) {
      if (row.lunch === 'ON') lunch += 1;
      if (row.dinner === 'ON') dinner += 1;
    }
    return { lunch, dinner, total: lunch + dinner };
  }, [groupedMeals]);

  const totalDeposited = useMemo(
    () => deposits.reduce((sum, d) => sum + Number(d.amount), 0),
    [deposits]
  );

  if (!profile) return null;

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
              Meal History &amp; Financial Ledger
            </h1>
            <p className="text-sm text-slate-500">
              Transparent record of daily Lunch &amp; Dinner meals, deposits (Cash / Online), and
              monthly auto-settlement.
            </p>
          </div>
          <div className="w-44 space-y-1">
            <Label htmlFor="member-month">Select Month</Label>
            <Input
              id="member-month"
              type="month"
              value={monthKey}
              onChange={(e) => setMonthKey(e.target.value)}
            />
          </div>
        </div>

        {/* Monthly Auto-Calculated Summary Cards */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <Card className="border-slate-200 bg-white shadow-sm">
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center gap-1.5 text-xs">
                <Utensils className="h-3.5 w-3.5 text-slate-500" />
                Total Meals ({monthKey})
              </CardDescription>
              <CardTitle className="text-2xl text-slate-900">
                {summary?.my_meals ?? mealCounts.total}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-slate-500">
              Lunch: <strong>{mealCounts.lunch}</strong> · Dinner:{' '}
              <strong>{mealCounts.dinner}</strong>
            </CardContent>
          </Card>

          <Card className="border-slate-200 bg-white shadow-sm">
            <CardHeader className="pb-2">
              <CardDescription className="text-xs">Current Meal Rate</CardDescription>
              <CardTitle className="text-2xl text-slate-900">
                {formatBDT(summary?.meal_rate ?? 0)}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-slate-500">
              Auto: Total Bazar ÷ Mess Meals
            </CardContent>
          </Card>

          <Card className="border-slate-200 bg-white shadow-sm">
            <CardHeader className="pb-2">
              <CardDescription className="text-xs">My Deposit (জমা)</CardDescription>
              <CardTitle className="text-2xl text-emerald-700">
                {formatBDT(summary?.my_total_deposit ?? totalDeposited)}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-slate-500">
              {deposits.length} payment(s) recorded
            </CardContent>
          </Card>

          <Card className="border-slate-200 bg-white shadow-sm">
            <CardHeader className="pb-2">
              <CardDescription className="text-xs">My Expense (খরচ)</CardDescription>
              <CardTitle className="text-2xl text-slate-900">
                {formatBDT(summary?.my_total_expense ?? 0)}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-slate-500">
              Meals ({formatBDT(summary?.my_meal_cost ?? 0)}) + Shared (
              {formatBDT(summary?.my_shared_cost ?? 0)})
            </CardContent>
          </Card>

          <Card
            className={
              (summary?.my_due ?? 0) > 0
                ? 'border-rose-200 bg-rose-50/50 shadow-sm'
                : 'border-emerald-200 bg-emerald-50/50 shadow-sm'
            }
          >
            <CardHeader className="pb-2">
              <CardDescription className="text-xs">
                {(summary?.my_due ?? 0) > 0
                  ? 'Due to Pay (দিবে)'
                  : 'Receivable (পাবে)'}
              </CardDescription>
              <CardTitle
                className={`text-2xl ${
                  (summary?.my_due ?? 0) > 0 ? 'text-rose-700' : 'text-emerald-700'
                }`}
              >
                {(summary?.my_due ?? 0) > 0
                  ? formatBDT(summary?.my_due ?? 0)
                  : formatBDT(summary?.my_receivable ?? 0)}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-slate-500">Monthly balance</CardContent>
          </Card>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          {/* Transparent Daily Meal Record */}
          <Card className="border-slate-200 bg-white shadow-sm">
            <CardHeader className="border-b border-slate-100 pb-3">
              <CardTitle className="flex items-center gap-2 text-base text-slate-900">
                <CalendarDays className="h-4 w-4 text-emerald-700" />
                My Daily Meal Record ({monthKey})
              </CardTitle>
              <CardDescription className="text-xs text-slate-500">
                Separate Lunch and Dinner record for each calendar date.
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-4">
              {groupedMeals.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-500">
                  No meals recorded for {monthKey}.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                        <th className="pb-2.5 pr-3">Date</th>
                        <th className="pb-2.5 pr-3">Lunch</th>
                        <th className="pb-2.5 pr-3">Dinner</th>
                        <th className="pb-2.5 text-right">Day Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {groupedMeals.map((row) => {
                        const count =
                          (row.lunch === 'ON' ? 1 : 0) + (row.dinner === 'ON' ? 1 : 0);
                        return (
                          <tr key={row.date} className="hover:bg-slate-50/70">
                            <td className="py-2.5 pr-3 font-medium text-slate-900">{row.date}</td>
                            <td className="py-2.5 pr-3">
                              <Badge variant={row.lunch === 'ON' ? 'success' : 'secondary'}>
                                {row.lunch}
                              </Badge>
                            </td>
                            <td className="py-2.5 pr-3">
                              <Badge variant={row.dinner === 'ON' ? 'success' : 'secondary'}>
                                {row.dinner}
                              </Badge>
                            </td>
                            <td className="py-2.5 text-right font-semibold text-slate-900">
                              {count}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-slate-200 bg-slate-50/80 font-semibold text-slate-900">
                        <td className="px-2 py-2.5">Monthly Total</td>
                        <td className="py-2.5 text-xs text-slate-600">{mealCounts.lunch} Lunch</td>
                        <td className="py-2.5 text-xs text-slate-600">
                          {mealCounts.dinner} Dinner
                        </td>
                        <td className="py-2.5 text-right text-emerald-700">
                          {mealCounts.total} Meals
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Professional Deposit Payment Ledger */}
          <Card className="border-slate-200 bg-white shadow-sm">
            <CardHeader className="border-b border-slate-100 pb-3">
              <CardTitle className="flex items-center gap-2 text-base text-slate-900">
                <Coins className="h-4 w-4 text-emerald-700" />
                My Deposits ({monthKey})
              </CardTitle>
              <CardDescription className="text-xs text-slate-500">
                Verified deposits entered by Admin or Accountant with payment method.
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-4">
              {deposits.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-500">
                  No deposits recorded for {monthKey}.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                        <th className="pb-2.5 pr-3">Date</th>
                        <th className="pb-2.5 pr-3">Method</th>
                        <th className="pb-2.5 pr-3">Note</th>
                        <th className="pb-2.5 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {deposits.map((dep) => {
                        const pm = formatPaymentMethodBadge(dep.payment_method);
                        return (
                          <tr key={dep.id} className="hover:bg-slate-50/70">
                            <td className="py-2.5 pr-3 font-medium text-slate-900">
                              {dep.deposit_date}
                            </td>
                            <td className="py-2.5 pr-3">
                              <Badge variant={pm.isOnline ? 'default' : 'secondary'}>
                                {pm.label}
                              </Badge>
                            </td>
                            <td className="py-2.5 pr-3 text-xs text-slate-500">
                              {dep.note || '—'}
                            </td>
                            <td className="py-2.5 text-right font-semibold text-emerald-700">
                              +{formatBDT(Number(dep.amount))}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-slate-200 bg-slate-50/80 font-semibold text-slate-900">
                        <td colSpan={3} className="px-2 py-2.5">
                          Total Deposited
                        </td>
                        <td className="py-2.5 text-right text-emerald-700">
                          {formatBDT(totalDeposited)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Audit Trail */}
        <Card className="border-slate-200 bg-white shadow-sm">
          <CardHeader className="border-b border-slate-100 pb-3">
            <CardTitle className="flex items-center gap-2 text-base text-slate-900">
              <History className="h-4 w-4 text-slate-600" />
              Meal Selection Audit Log
            </CardTitle>
            <CardDescription className="text-xs text-slate-500">
              Every ON/OFF change with exact Bangladesh timestamp.
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-4">
            {logs.length === 0 ? (
              <p className="py-4 text-sm text-slate-500">No meal change logs yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                      <th className="pb-2">Meal Date</th>
                      <th className="pb-2">Session</th>
                      <th className="pb-2">Status</th>
                      <th className="pb-2">Source</th>
                      <th className="pb-2 text-right">Changed At (BD)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {logs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50/70">
                        <td className="py-2 font-medium">{log.meal_date}</td>
                        <td className="py-2 capitalize">{log.session}</td>
                        <td className="py-2">
                          <Badge
                            variant={log.selected_status === 'ON' ? 'success' : 'secondary'}
                          >
                            {log.selected_status}
                          </Badge>
                        </td>
                        <td className="py-2 text-xs text-slate-500">{log.change_source}</td>
                        <td className="py-2 text-right text-xs text-slate-500">
                          {new Date(log.changed_at).toLocaleString('en-US', {
                            timeZone: 'Asia/Dhaka',
                          })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </DashboardLayout>
  );
};
