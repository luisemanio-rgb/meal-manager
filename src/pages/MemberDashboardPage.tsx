import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CreditCard } from 'lucide-react';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { MemberMealControl } from '@/components/meals/MemberMealControl';
import { useAuth } from '@/contexts/AuthContext';
import { getZonedDateParts } from '@/lib/mealSchedule';
import { formatBDT } from '@/lib/utils';
import { fetchMyFinancialSummary } from '@/services/mealApi';
import type { MyFinancialSummary } from '@/types/database';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export const MemberDashboardPage: React.FC = () => {
  const { profile } = useAuth();
  const [monthKey] = useState(() => getZonedDateParts(new Date(), 'Asia/Dhaka').monthKey);
  const [summary, setSummary] = useState<MyFinancialSummary | null>(null);

  const loadSummary = useCallback(async () => {
    if (!profile) return;
    try {
      const data = await fetchMyFinancialSummary(monthKey);
      setSummary(data);
    } catch {
      // Non-blocking
    }
  }, [profile, monthKey]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  if (!profile) return null;

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {profile.full_name}
            </h1>
            <p className="text-sm text-slate-500">
              Manage your daily Lunch &amp; Dinner schedule and review monthly mess balances.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              asChild
              className="rounded-xl border-slate-200/90 bg-white text-slate-800 shadow-xs hover:bg-slate-50"
            >
              <Link to="/member/history" className="gap-2">
                <CreditCard className="h-4 w-4 text-blue-600" />
                Deposits &amp; Online Pay
                <ArrowRight className="h-4 w-4 text-slate-400" />
              </Link>
            </Button>
          </div>
        </div>

        <MemberMealControl memberId={profile.id} onMealUpdated={() => void loadSummary()} />

        {/* Personal Financial Snapshot */}
        <div>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-500">
            Monthly Summary ({monthKey})
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Card className="rounded-2xl border-slate-200/90 border-l-4 border-l-blue-600 bg-white shadow-sm">
              <CardHeader className="pb-2">
                <CardDescription className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Meals This Month
                </CardDescription>
                <CardTitle className="text-2xl font-bold tabular-nums text-slate-900">
                  {summary?.my_meals ?? 0}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-slate-600">
                Rate: <strong className="text-slate-900">{formatBDT(summary?.meal_rate ?? 0)}</strong> · 2 PM / 8 PM BD
              </CardContent>
            </Card>

            <Card className="rounded-2xl border-slate-200/90 border-l-4 border-l-emerald-500 bg-white shadow-sm">
              <CardHeader className="pb-2">
                <CardDescription className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Total Deposit (জমা)
                </CardDescription>
                <CardTitle className="text-2xl font-bold tabular-nums text-emerald-600">
                  {formatBDT(summary?.my_total_deposit ?? 0)}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-slate-600">
                Verified cash &amp; online deposits
              </CardContent>
            </Card>

            <Card className="rounded-2xl border-slate-200/90 border-l-4 border-l-amber-500 bg-white shadow-sm">
              <CardHeader className="pb-2">
                <CardDescription className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Total Expense (খরচ)
                </CardDescription>
                <CardTitle className="text-2xl font-bold tabular-nums text-slate-900">
                  {formatBDT(summary?.my_total_expense ?? 0)}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-slate-600">
                Meals ({formatBDT(summary?.my_meal_cost ?? 0)}) + Shared (
                {formatBDT(summary?.my_shared_cost ?? 0)})
              </CardContent>
            </Card>

            <Card
              className={
                (summary?.my_due ?? 0) > 0
                  ? 'rounded-2xl border-0 bg-gradient-to-br from-rose-600 to-rose-700 text-white shadow-md shadow-rose-600/20'
                  : 'rounded-2xl border-0 bg-gradient-to-br from-emerald-600 to-teal-700 text-white shadow-md shadow-emerald-600/20'
              }
            >
              <CardHeader className="pb-2">
                <CardDescription className="text-xs font-semibold uppercase tracking-wider text-white/80">
                  {(summary?.my_due ?? 0) > 0
                    ? 'Due to Pay (দিবে)'
                    : 'Remaining Balance (পাবে)'}
                </CardDescription>
                <CardTitle className="text-2xl font-bold tabular-nums text-white">
                  {(summary?.my_due ?? 0) > 0
                    ? formatBDT(summary?.my_due ?? 0)
                    : formatBDT(summary?.my_receivable ?? 0)}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-white/85">
                Auto-deducts Lunch 2:00 PM · Dinner 8:00 PM
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
};
