import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Calculator, Coins, Receipt, Utensils } from 'lucide-react';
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
      // Non-blocking: meal control remains usable even if financial RPC returns empty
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
            <h1 className="text-2xl font-bold tracking-tight">
              Welcome, {profile.full_name}
            </h1>
            <p className="text-sm text-muted-foreground">
              Manage your daily Lunch & Dinner and track your monthly meal expenses.
            </p>
          </div>
          <Button variant="outline" asChild>
            <Link to="/member/history" className="gap-2">
              View Full History & Ledger
              <ArrowRight className="h-4 w-4" />
            </Link>
          </Button>
        </div>

        <MemberMealControl memberId={profile.id} onMealUpdated={() => void loadSummary()} />

        {/* Personal Financial Snapshot */}
        <div>
          <h2 className="mb-3 text-lg font-semibold">
            My Monthly Financial Summary ({monthKey})
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <Utensils className="h-4 w-4 text-primary" />
                  My Meals This Month
                </CardDescription>
                <CardTitle className="text-2xl">{summary?.my_meals ?? 0}</CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                Current Meal Rate: <strong>{formatBDT(summary?.meal_rate ?? 0)}</strong>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <Coins className="h-4 w-4 text-emerald-600" />
                  My Deposit (জমা)
                </CardDescription>
                <CardTitle className="text-2xl text-emerald-700">
                  {formatBDT(summary?.my_total_deposit ?? 0)}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                Confirmed deposits recorded by Admin/Accountant
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <Receipt className="h-4 w-4 text-slate-600" />
                  My Expense (খরচ)
                </CardDescription>
                <CardTitle className="text-2xl">
                  {formatBDT(summary?.my_total_expense ?? 0)}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                Meals ({formatBDT(summary?.my_meal_cost ?? 0)}) + Shared (
                {formatBDT(summary?.my_shared_cost ?? 0)})
              </CardContent>
            </Card>

            <Card
              className={
                (summary?.my_due ?? 0) > 0
                  ? 'border-rose-200 bg-rose-50/40'
                  : 'border-emerald-200 bg-emerald-50/40'
              }
            >
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <Calculator className="h-4 w-4" />
                  {(summary?.my_due ?? 0) > 0
                    ? 'Due to Pay (দিবে)'
                    : 'Receivable from Manager (পাবে)'}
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
              <CardContent className="text-xs text-muted-foreground">
                Auto-calculated from mess total bazar & meals
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
};
