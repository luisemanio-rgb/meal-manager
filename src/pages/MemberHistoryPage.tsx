import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Coins, History } from 'lucide-react';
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
} from '@/types/database';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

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

  if (!profile) return null;

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">My Meal History & Ledger</h1>
            <p className="text-sm text-muted-foreground">
              Permanent record of your daily meals, deposits, and monthly balance.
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

        {summary && (
          <Card>
            <CardContent className="grid gap-4 pt-6 sm:grid-cols-5">
              <div>
                <p className="text-xs text-muted-foreground">My Meals</p>
                <p className="text-xl font-bold">{summary.my_meals}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Mess Meal Rate</p>
                <p className="text-xl font-bold">{formatBDT(summary.meal_rate)}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">My Deposit</p>
                <p className="text-xl font-bold text-emerald-700">
                  {formatBDT(summary.my_total_deposit)}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">My Total Expense</p>
                <p className="text-xl font-bold">{formatBDT(summary.my_total_expense)}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">
                  {summary.my_due > 0 ? 'Due (দিবে)' : 'Receivable (পাবে)'}
                </p>
                <p
                  className={`text-xl font-bold ${
                    summary.my_due > 0 ? 'text-rose-700' : 'text-emerald-700'
                  }`}
                >
                  {summary.my_due > 0
                    ? formatBDT(summary.my_due)
                    : formatBDT(summary.my_receivable)}
                </p>
              </div>
            </CardContent>
          </Card>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <CalendarDays className="h-4 w-4 text-primary" />
                Daily Meal Records ({monthKey})
              </CardTitle>
              <CardDescription>Closed dates remain permanently archived.</CardDescription>
            </CardHeader>
            <CardContent>
              {groupedMeals.length === 0 ? (
                <p className="text-sm text-muted-foreground">No meals recorded for this month.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                        <th className="pb-2">Date</th>
                        <th className="pb-2">Lunch</th>
                        <th className="pb-2">Dinner</th>
                        <th className="pb-2 text-right">Meals</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {groupedMeals.map((row) => {
                        const count =
                          (row.lunch === 'ON' ? 1 : 0) + (row.dinner === 'ON' ? 1 : 0);
                        return (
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
                            <td className="py-2 text-right font-semibold">{count}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Coins className="h-4 w-4 text-emerald-600" />
                My Deposits ({monthKey})
              </CardTitle>
              <CardDescription>Payments credited to your mess account.</CardDescription>
            </CardHeader>
            <CardContent>
              {deposits.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No deposits recorded for this month.
                </p>
              ) : (
                <div className="divide-y text-sm">
                  {deposits.map((dep) => (
                    <div key={dep.id} className="flex items-center justify-between py-2.5">
                      <div>
                        <p className="font-medium">{dep.deposit_date}</p>
                        <p className="text-xs text-muted-foreground">
                          Method: <span className="uppercase">{dep.payment_method}</span>
                          {dep.note ? ` · ${dep.note}` : ''}
                        </p>
                      </div>
                      <span className="font-semibold text-emerald-700">
                        +{formatBDT(Number(dep.amount))}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <History className="h-4 w-4 text-primary" />
              Meal Selection Audit Log
            </CardTitle>
            <CardDescription>Every ON/OFF change with exact timestamp.</CardDescription>
          </CardHeader>
          <CardContent>
            {logs.length === 0 ? (
              <p className="text-sm text-muted-foreground">No meal change logs yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                      <th className="pb-2">Meal Date</th>
                      <th className="pb-2">Session</th>
                      <th className="pb-2">Status</th>
                      <th className="pb-2">Source</th>
                      <th className="pb-2 text-right">Changed At (BD)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {logs.map((log) => (
                      <tr key={log.id}>
                        <td className="py-2">{log.meal_date}</td>
                        <td className="py-2 capitalize">{log.session}</td>
                        <td className="py-2">
                          <Badge
                            variant={log.selected_status === 'ON' ? 'success' : 'secondary'}
                          >
                            {log.selected_status}
                          </Badge>
                        </td>
                        <td className="py-2 text-xs text-muted-foreground">{log.change_source}</td>
                        <td className="py-2 text-right text-xs text-muted-foreground">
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
