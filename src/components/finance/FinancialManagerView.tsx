import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Database, Download, Loader2, Plus, Trash2, X } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { getZonedDateParts } from '@/lib/mealSchedule';
import { getSupabaseClient, isSupabaseConfigured } from '@/lib/supabase';
import { formatBDT } from '@/lib/utils';
import {
  createDeposit,
  createExpense,
  deleteDeposit,
  deleteExpense,
  fetchAllProfiles,
  fetchAutomationSettings,
  fetchDepositRequests,
  fetchDepositsForMonth,
  fetchExpensesForMonth,
  fetchFullBackupSnapshot,
  fetchMessPaymentSettings,
  fetchMonthlyFinancialSheet,
  reviewDepositRequest,
  updateMealRateSettings,
  updateMessPaymentSettings,
} from '@/services/mealApi';
import type {
  DepositRecord,
  DepositRequest,
  ExpenseCategory,
  ExpenseRecord,
  MonthlySettlementRow,
  PaymentMethod,
  Profile,
} from '@/types/database';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

export const FinancialManagerView: React.FC = () => {
  const { profile } = useAuth();
  const dhakaNow = useMemo(() => getZonedDateParts(new Date(), 'Asia/Dhaka'), []);
  const [monthKey, setMonthKey] = useState(dhakaNow.monthKey);

  const [members, setMembers] = useState<Profile[]>([]);
  const [settlement, setSettlement] = useState<MonthlySettlementRow[]>([]);
  const [deposits, setDeposits] = useState<DepositRecord[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [depositRequests, setDepositRequests] = useState<DepositRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Payment Account Settings
  const [bkashNum, setBkashNum] = useState('');
  const [nagadNum, setNagadNum] = useState('');
  const [rocketNum, setRocketNum] = useState('');
  const [bankDetails, setBankDetails] = useState('');
  const [bkashChargePct, setBkashChargePct] = useState('1.85');
  const [nagadChargePct, setNagadChargePct] = useState('1.30');
  const [rocketChargePct, setRocketChargePct] = useState('1.67');
  const [payInstructions, setPayInstructions] = useState('');
  const [savingPaySettings, setSavingPaySettings] = useState(false);

  // Editable Meal Rate Modal
  const [rateModalOpen, setRateModalOpen] = useState(false);
  const [mealRateMode, setMealRateMode] = useState<'auto' | 'fixed'>('auto');
  const [fixedLunchRate, setFixedLunchRate] = useState('0');
  const [fixedDinnerRate, setFixedDinnerRate] = useState('0');
  const [savingMealRate, setSavingMealRate] = useState(false);
  const [downloadingBackup, setDownloadingBackup] = useState(false);

  // Deposit form
  const [depMemberId, setDepMemberId] = useState('');
  const [depDate, setDepDate] = useState(dhakaNow.localDate);
  const [depAmount, setDepAmount] = useState('');
  const [depMethod, setDepMethod] = useState<PaymentMethod>('cash');
  const [depNote, setDepNote] = useState('');
  const [savingDep, setSavingDep] = useState(false);

  // Expense form
  const [expDate, setExpDate] = useState(dhakaNow.localDate);
  const [expTitle, setExpTitle] = useState('');
  const [expCategory, setExpCategory] = useState<ExpenseCategory>('bazar');
  const [expAmount, setExpAmount] = useState('');
  const [expShopper, setExpShopper] = useState('');
  const [expNote, setExpNote] = useState('');
  const [savingExp, setSavingExp] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [profs, sheet, deps, exps, reqs, payCfg, autoCfg] = await Promise.all([
        fetchAllProfiles(),
        fetchMonthlyFinancialSheet(monthKey),
        fetchDepositsForMonth(monthKey),
        fetchExpensesForMonth(monthKey),
        fetchDepositRequests().catch(() => [] as DepositRequest[]),
        fetchMessPaymentSettings().catch(() => null),
        fetchAutomationSettings().catch(() => null),
      ]);
      setMembers(profs);
      setSettlement(sheet);
      setDeposits(deps);
      setExpenses(exps);
      setDepositRequests(reqs);

      if (autoCfg) {
        setMealRateMode(autoCfg.meal_rate_mode ?? 'auto');
        setFixedLunchRate(String(autoCfg.fixed_lunch_rate ?? 0));
        setFixedDinnerRate(String(autoCfg.fixed_dinner_rate ?? 0));
      }

      if (payCfg) {
        setBkashNum(payCfg.bkash_number ?? '');
        setNagadNum(payCfg.nagad_number ?? '');
        setRocketNum(payCfg.rocket_number ?? '');
        setBankDetails(payCfg.bank_details ?? '');
        setBkashChargePct(String(payCfg.bkash_charge_pct ?? 1.85));
        setNagadChargePct(String(payCfg.nagad_charge_pct ?? 1.3));
        setRocketChargePct(String(payCfg.rocket_charge_pct ?? 1.67));
        setPayInstructions(payCfg.payment_instructions ?? '');
      }

      if (!depMemberId && profs.length > 0) {
        const firstActive = profs.find((p) => p.is_active) ?? profs[0];
        setDepMemberId(firstActive.id);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load financial data.');
    } finally {
      setLoading(false);
    }
  }, [monthKey, depMemberId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    const supabase = getSupabaseClient();
    const channel = supabase
      .channel('financial-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'deposits' }, () => {
        void loadAll();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'expenses' }, () => {
        void loadAll();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meals' }, () => {
        void loadAll();
      })
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'deposit_requests' },
        () => {
          void loadAll();
        }
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadAll]);

  const totals = useMemo(() => {
    const totalMeals = settlement.reduce((s, r) => s + Number(r.meals_count), 0);
    const totalBazar = expenses
      .filter((e) => e.category === 'bazar')
      .reduce((s, e) => s + Number(e.amount), 0);
    const totalUtility = expenses
      .filter((e) => e.category !== 'bazar')
      .reduce((s, e) => s + Number(e.amount), 0);
    const totalExpenses = totalBazar + totalUtility;
    const totalDeposits = deposits.reduce((s, d) => s + Number(d.amount), 0);
    const mealRate = settlement[0]?.meal_rate ?? (totalMeals > 0 ? totalBazar / totalMeals : 0);
    const totalDue = settlement.reduce((s, r) => s + Number(r.due_amount), 0);
    const totalReceivable = settlement.reduce((s, r) => s + Number(r.receivable_amount), 0);

    return {
      totalMeals,
      totalBazar,
      totalUtility,
      totalExpenses,
      totalDeposits,
      mealRate,
      cashBalance: totalDeposits - totalExpenses,
      totalDue,
      totalReceivable,
    };
  }, [settlement, expenses, deposits]);

  const pendingRequests = useMemo(
    () => depositRequests.filter((r) => r.status === 'pending'),
    [depositRequests]
  );

  const memberNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of members) m.set(p.id, p.full_name);
    return m;
  }, [members]);

  const handleSaveMealRate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    const lRate = Number(fixedLunchRate);
    const dRate = Number(fixedDinnerRate);
    if (!Number.isFinite(lRate) || lRate < 0 || !Number.isFinite(dRate) || dRate < 0) {
      setErrorMsg('Enter valid non-negative Lunch and Dinner rates.');
      return;
    }
    setSavingMealRate(true);
    try {
      await updateMealRateSettings({
        mode: mealRateMode,
        lunchRate: lRate,
        dinnerRate: dRate,
      });
      setRateModalOpen(false);
      setSuccessMsg(
        mealRateMode === 'fixed'
          ? `Fixed Meal Rates saved (Lunch: ${formatBDT(lRate)}, Dinner: ${formatBDT(dRate)}).`
          : 'Switched Meal Rate to Auto-calculated from Bazar.'
      );
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update meal rate.');
    } finally {
      setSavingMealRate(false);
    }
  };

  const handleSavePaymentSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setSavingPaySettings(true);
    try {
      await updateMessPaymentSettings(
        {
          bkash_number: bkashNum.trim() || null,
          nagad_number: nagadNum.trim() || null,
          rocket_number: rocketNum.trim() || null,
          bank_details: bankDetails.trim() || null,
          bkash_charge_pct: Number(bkashChargePct) || 0,
          nagad_charge_pct: Number(nagadChargePct) || 0,
          rocket_charge_pct: Number(rocketChargePct) || 0,
          payment_instructions: payInstructions.trim() || null,
        },
        profile.id
      );
      setSuccessMsg('Official bKash / Nagad / Dutch-Bangla payment numbers & charges saved.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update payment settings.');
    } finally {
      setSavingPaySettings(false);
    }
  };

  const handleReviewRequest = async (req: DepositRequest, action: 'approve' | 'reject') => {
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await reviewDepositRequest({ requestId: req.id, action });
      setSuccessMsg(
        action === 'approve'
          ? `Approved ${formatBDT(Number(req.amount))} deposit for ${memberNameMap.get(req.member_id) ?? 'Member'}.`
          : `Rejected online payment request from ${memberNameMap.get(req.member_id) ?? 'Member'}.`
      );
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to process request.');
    }
  };

  const handleAddDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    const amountNum = Number(depAmount);
    if (!depMemberId || !Number.isFinite(amountNum) || amountNum <= 0) {
      setErrorMsg('Please select a member and enter a valid deposit amount.');
      return;
    }
    setSavingDep(true);
    try {
      await createDeposit({
        memberId: depMemberId,
        depositDate: depDate,
        amount: amountNum,
        paymentMethod: depMethod,
        note: depNote,
        recordedBy: profile.id,
      });
      setDepAmount('');
      setDepNote('');
      setSuccessMsg('Member deposit recorded and balances recalculated.');
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save deposit.');
    } finally {
      setSavingDep(false);
    }
  };

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    const amountNum = Number(expAmount);
    if (!expTitle.trim() || !Number.isFinite(amountNum) || amountNum <= 0) {
      setErrorMsg('Please enter an expense description and valid amount.');
      return;
    }
    setSavingExp(true);
    try {
      await createExpense({
        expenseDate: expDate,
        title: expTitle,
        category: expCategory,
        amount: amountNum,
        shopperName: expShopper,
        note: expNote,
        recordedBy: profile.id,
      });
      setExpTitle('');
      setExpAmount('');
      setExpShopper('');
      setExpNote('');
      setSuccessMsg('Expense saved and meal rate updated automatically.');
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save expense.');
    } finally {
      setSavingExp(false);
    }
  };

  const handleExportCsv = () => {
    const header = [
      'Member',
      'Room',
      'Meals',
      'Meal Rate',
      'Meal Cost',
      'Shared Cost',
      'Total Expense',
      'Total Deposit',
      'Due (Pay Manager)',
      'Receivable (From Manager)',
    ];
    const lines = [
      header.join(','),
      ...settlement.map((r) =>
        [
          `"${r.full_name.replace(/"/g, '""')}"`,
          `"${(r.room_number ?? '').replace(/"/g, '""')}"`,
          r.meals_count,
          r.meal_rate,
          r.meal_cost,
          r.shared_cost,
          r.total_expense,
          r.total_deposit,
          r.due_amount,
          r.receivable_amount,
        ].join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `mess-settlement-${monthKey}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadBackup = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setDownloadingBackup(true);
    try {
      const snapshot = await fetchFullBackupSnapshot();
      const json = JSON.stringify(snapshot, null, 2);
      const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `messmeal-full-backup-${dhakaNow.localDate}.json`;
      link.click();
      URL.revokeObjectURL(url);
      setSuccessMsg(
        `Full database backup downloaded (${Object.keys(snapshot.tables).length} tables). Save it safely on your device or Google Drive.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to export full backup.');
    } finally {
      setDownloadingBackup(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Financials &amp; Settlement
          </h1>
          <p className="text-sm text-slate-500">
            Meal rate, deposits (জমা), expenses (খরচ), online payment approvals, and monthly
            settlement.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="fin-month">Month</Label>
            <Input
              id="fin-month"
              type="month"
              value={monthKey}
              onChange={(e) => setMonthKey(e.target.value)}
            />
          </div>
          <Dialog open={rateModalOpen} onOpenChange={setRateModalOpen}>
            <DialogTrigger asChild>
              <Button variant="default" className="bg-slate-900 text-white hover:bg-slate-800">
                Edit Meal Rate
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle>Meal Rate Settings</DialogTitle>
                <DialogDescription className="text-xs text-slate-500">
                  Set fixed Lunch and Dinner rates directly, or calculate automatically from Bazar
                  expenses.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleSaveMealRate} className="space-y-4">
                <div className="grid grid-cols-2 rounded-lg bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() => setMealRateMode('fixed')}
                    className={`rounded-md py-2 text-xs font-medium transition-all ${
                      mealRateMode === 'fixed'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600'
                    }`}
                  >
                    Fixed Rate (Manual)
                  </button>
                  <button
                    type="button"
                    onClick={() => setMealRateMode('auto')}
                    className={`rounded-md py-2 text-xs font-medium transition-all ${
                      mealRateMode === 'auto'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600'
                    }`}
                  >
                    Auto from Bazar
                  </button>
                </div>

                {mealRateMode === 'fixed' ? (
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="fixed-lunch-rate">Lunch Rate (BDT)</Label>
                      <Input
                        id="fixed-lunch-rate"
                        type="number"
                        step="0.01"
                        min="0"
                        required
                        value={fixedLunchRate}
                        onChange={(e) => setFixedLunchRate(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="fixed-dinner-rate">Dinner Rate (BDT)</Label>
                      <Input
                        id="fixed-dinner-rate"
                        type="number"
                        step="0.01"
                        min="0"
                        required
                        value={fixedDinnerRate}
                        onChange={(e) => setFixedDinnerRate(e.target.value)}
                      />
                    </div>
                  </div>
                ) : (
                  <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                    Meal Rate = Total Bazar Expenses ÷ Total Consumed Meals.
                  </p>
                )}

                <Button
                  type="submit"
                  disabled={savingMealRate}
                  className="w-full bg-slate-900 text-white hover:bg-slate-800"
                >
                  {savingMealRate ? 'Saving...' : 'Save Meal Rate'}
                </Button>
              </form>
            </DialogContent>
          </Dialog>
          <Button variant="outline" onClick={handleExportCsv} className="gap-2">
            <Download className="h-4 w-4" />
            Export CSV
          </Button>
          <Button
            variant="outline"
            onClick={() => void handleDownloadBackup()}
            disabled={downloadingBackup}
            className="gap-2 border-blue-200 text-blue-700 hover:bg-blue-50"
          >
            {downloadingBackup ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Database className="h-4 w-4" />
            )}
            Backup Data (.json)
          </Button>
        </div>
      </div>

      {errorMsg && <Alert variant="destructive">{errorMsg}</Alert>}
      {successMsg && <Alert variant="success">{successMsg}</Alert>}

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Card className="rounded-2xl border-slate-200/90 border-l-4 border-l-blue-600 bg-white shadow-sm">
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Total Mess Meals
            </CardDescription>
            <CardTitle className="text-2xl font-bold tabular-nums text-slate-900">
              {totals.totalMeals}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-slate-600">
            {mealRateMode === 'fixed' ? (
              <>
                Fixed: Lunch <strong className="text-slate-900">{formatBDT(Number(fixedLunchRate))}</strong>{' '}
                · Dinner <strong className="text-slate-900">{formatBDT(Number(fixedDinnerRate))}</strong>
              </>
            ) : (
              <>
                Auto Meal Rate: <strong className="text-slate-900">{formatBDT(totals.mealRate)}</strong>{' '}
                / meal
              </>
            )}
          </CardContent>
        </Card>
        <Card className="rounded-2xl border-slate-200/90 border-l-4 border-l-amber-500 bg-white shadow-sm">
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Total Expenses
            </CardDescription>
            <CardTitle className="text-2xl font-bold tabular-nums text-slate-900">
              {formatBDT(totals.totalExpenses)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-slate-600">
            Bazar: {formatBDT(totals.totalBazar)} · Shared: {formatBDT(totals.totalUtility)}
          </CardContent>
        </Card>
        <Card className="rounded-2xl border-slate-200/90 border-l-4 border-l-emerald-500 bg-white shadow-sm">
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Total Deposits (জমা)
            </CardDescription>
            <CardTitle className="text-2xl font-bold tabular-nums text-emerald-600">
              {formatBDT(totals.totalDeposits)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-slate-600">
            Cash Balance: <strong className="text-slate-900">{formatBDT(totals.cashBalance)}</strong>
          </CardContent>
        </Card>
        <Card className="rounded-2xl border-slate-200/90 border-l-4 border-l-indigo-600 bg-white shadow-sm">
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-medium uppercase tracking-wider text-slate-500">
              Settlement Summary
            </CardDescription>
            <CardTitle className="text-xl font-semibold tabular-nums text-rose-700">
              Due {formatBDT(totals.totalDue)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-slate-500">
            Refundable:{' '}
            <strong className="text-emerald-700">{formatBDT(totals.totalReceivable)}</strong>
          </CardContent>
        </Card>
        <Card
          className={
            totals.cashBalance >= 0
              ? 'rounded-2xl border-0 bg-gradient-to-br from-emerald-600 to-teal-700 text-white shadow-md shadow-emerald-600/20'
              : 'rounded-2xl border-0 bg-gradient-to-br from-rose-600 to-rose-700 text-white shadow-md shadow-rose-600/20'
          }
        >
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-semibold uppercase tracking-wider text-white/85">
              Cash in Hand (হাতে আছে)
            </CardDescription>
            <CardTitle className="text-2xl font-bold tabular-nums text-white">
              {formatBDT(totals.cashBalance)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-white/85">
            Deposit ({formatBDT(totals.totalDeposits)}) − Expense ({formatBDT(totals.totalExpenses)})
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="settlement">
        <TabsList className="flex-wrap">
          <TabsTrigger value="settlement">Monthly Settlement</TabsTrigger>
          <TabsTrigger value="online-approvals">
            Online Approvals {pendingRequests.length > 0 ? `(${pendingRequests.length})` : ''}
          </TabsTrigger>
          <TabsTrigger value="deposits">Deposits ({deposits.length})</TabsTrigger>
          <TabsTrigger value="expenses">Bazar &amp; Utility ({expenses.length})</TabsTrigger>
          <TabsTrigger value="payment-accounts">Payment Accounts</TabsTrigger>
        </TabsList>

        <TabsContent value="settlement">
          <Card className="border-slate-200 bg-white shadow-sm">
            <CardHeader>
              <CardTitle className="text-base">Member Settlement Sheet ({monthKey})</CardTitle>
              <CardDescription className="text-xs">
                Meal Rate = Total Bazar ÷ Total Meals. Net = Deposit − (Meals × Rate + Shared
                Cost).
              </CardDescription>
            </CardHeader>
            <CardContent>
              {loading ? (
                <div className="flex items-center gap-2 py-8 text-sm text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Calculating monthly settlement...
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                        <th className="py-2.5 pr-3">Name (নাম)</th>
                        <th className="py-2.5 pr-3 text-right">Meals</th>
                        <th className="py-2.5 pr-3 text-right">Deposit (জমা)</th>
                        <th className="py-2.5 pr-3 text-right">Expense (খরচ)</th>
                        <th className="py-2.5 pr-3 text-right">Due (দিবে)</th>
                        <th className="py-2.5 text-right">Receivable (পাবে)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {settlement.map((row) => (
                        <tr key={row.member_id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 pr-3">
                            {profile?.role === 'admin' ? (
                              <Link
                                to={`/admin/members/${row.member_id}`}
                                className="font-medium text-slate-900 underline-offset-2 hover:text-emerald-700 hover:underline"
                              >
                                {row.full_name}
                              </Link>
                            ) : (
                              <div className="font-medium text-slate-900">{row.full_name}</div>
                            )}
                            {row.room_number && (
                              <div className="text-xs text-slate-500">{row.room_number}</div>
                            )}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-medium tabular-nums">
                            {row.meals_count}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-medium tabular-nums text-emerald-700">
                            {formatBDT(Number(row.total_deposit))}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-medium tabular-nums">
                            {formatBDT(Number(row.total_expense))}
                          </td>
                          <td className="py-2.5 pr-3 text-right tabular-nums">
                            {Number(row.due_amount) > 0 ? (
                              <Badge variant="destructive">
                                {formatBDT(Number(row.due_amount))}
                              </Badge>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-2.5 text-right tabular-nums">
                            {Number(row.receivable_amount) > 0 ? (
                              <Badge variant="success">
                                {formatBDT(Number(row.receivable_amount))}
                              </Badge>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="online-approvals">
          <Card className="border-slate-200 bg-white shadow-sm">
            <CardHeader>
              <CardTitle className="text-base">Online Payment Verification Queue</CardTitle>
              <CardDescription className="text-xs">
                Verify Transaction IDs received on your bKash / Nagad / Dutch-Bangla / Bank
                accounts and approve to credit the member&apos;s balance.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {depositRequests.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-500">
                  No online payment requests submitted yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                        <th className="py-2 pr-3">Member &amp; Date</th>
                        <th className="py-2 pr-3">Channel &amp; TrxID</th>
                        <th className="py-2 pr-3 text-right">Mess Credit</th>
                        <th className="py-2 pr-3 text-right">Sent (w/ Charge)</th>
                        <th className="py-2 text-right">Action / Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {depositRequests.map((req) => (
                        <tr key={req.id}>
                          <td className="py-2.5 pr-3">
                            <div className="font-medium text-slate-900">
                              {memberNameMap.get(req.member_id) ?? 'Member'}
                            </div>
                            <div className="text-xs text-slate-500">{req.deposit_date}</div>
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="text-xs font-semibold uppercase text-slate-700">
                              {req.payment_method} · TrxID: {req.transaction_id}
                            </div>
                            <div className="text-xs text-slate-500">
                              From: {req.sender_account}
                              {req.note ? ` · ${req.note}` : ''}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3 text-right font-semibold tabular-nums text-emerald-700">
                            {formatBDT(Number(req.amount))}
                          </td>
                          <td className="py-2.5 pr-3 text-right text-xs tabular-nums text-slate-600">
                            {formatBDT(Number(req.total_sent || req.amount))}
                          </td>
                          <td className="py-2.5 text-right">
                            {req.status === 'pending' ? (
                              <div className="inline-flex gap-1.5">
                                <Button
                                  size="sm"
                                  className="h-8 bg-emerald-600 px-2.5 text-xs text-white hover:bg-emerald-700"
                                  onClick={() => void handleReviewRequest(req, 'approve')}
                                >
                                  <Check className="mr-1 h-3.5 w-3.5" />
                                  Approve
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-8 border-rose-200 px-2.5 text-xs text-rose-700 hover:bg-rose-50"
                                  onClick={() => void handleReviewRequest(req, 'reject')}
                                >
                                  <X className="mr-1 h-3.5 w-3.5" />
                                  Reject
                                </Button>
                              </div>
                            ) : (
                              <Badge
                                variant={req.status === 'approved' ? 'success' : 'destructive'}
                                className="capitalize"
                              >
                                {req.status}
                              </Badge>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="deposits" className="space-y-4">
          <Card className="border-slate-200 bg-white shadow-sm">
            <CardHeader>
              <CardTitle className="text-base">Record Member Deposit (জমা)</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleAddDeposit} className="grid gap-3 sm:grid-cols-5">
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="dep-member">Member</Label>
                  <select
                    id="dep-member"
                    className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
                    value={depMemberId}
                    onChange={(e) => setDepMemberId(e.target.value)}
                  >
                    {members
                      .filter((m) => m.is_active)
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.full_name}
                        </option>
                      ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="dep-date">Date</Label>
                  <Input
                    id="dep-date"
                    type="date"
                    required
                    value={depDate}
                    onChange={(e) => setDepDate(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="dep-amount">Amount (BDT)</Label>
                  <Input
                    id="dep-amount"
                    type="number"
                    step="0.01"
                    min="1"
                    required
                    placeholder="1000"
                    value={depAmount}
                    onChange={(e) => setDepAmount(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="dep-method">Method</Label>
                  <select
                    id="dep-method"
                    className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
                    value={depMethod}
                    onChange={(e) => setDepMethod(e.target.value as PaymentMethod)}
                  >
                    <option value="cash">Cash</option>
                    <option value="online">Online (Transfer)</option>
                    <option value="bkash">Online · bKash</option>
                    <option value="nagad">Online · Nagad</option>
                    <option value="rocket">Online · Dutch-Bangla / Rocket</option>
                    <option value="bank">Online · Bank</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div className="space-y-1 sm:col-span-4">
                  <Label htmlFor="dep-note">Note (optional)</Label>
                  <Input
                    id="dep-note"
                    placeholder="e.g. 1st installment"
                    value={depNote}
                    onChange={(e) => setDepNote(e.target.value)}
                  />
                </div>
                <div className="flex items-end">
                  <Button type="submit" className="w-full gap-1.5" disabled={savingDep}>
                    <Plus className="h-4 w-4" />
                    Add Deposit
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          <Card className="border-slate-200 bg-white shadow-sm">
            <CardHeader>
              <CardTitle className="text-base">Deposit Entries ({monthKey})</CardTitle>
            </CardHeader>
            <CardContent>
              {deposits.length === 0 ? (
                <p className="text-sm text-slate-500">No deposits recorded this month.</p>
              ) : (
                <div className="divide-y divide-slate-100 text-sm">
                  {deposits.map((d) => (
                    <div key={d.id} className="flex items-center justify-between py-2.5">
                      <div>
                        <span className="font-semibold text-slate-900">
                          {memberNameMap.get(d.member_id) ?? 'Member'}
                        </span>{' '}
                        <span className="text-xs text-slate-500">
                          · {d.deposit_date} ·{' '}
                          <Badge variant={d.payment_method === 'cash' ? 'secondary' : 'default'}>
                            {d.payment_method === 'cash'
                              ? 'Cash'
                              : `Online (${d.payment_method.toUpperCase()})`}
                          </Badge>
                          {d.note ? ` · ${d.note}` : ''}
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-semibold tabular-nums text-emerald-700">
                          {formatBDT(Number(d.amount))}
                        </span>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={async () => {
                            await deleteDeposit(d.id);
                            await loadAll();
                          }}
                          aria-label="Delete deposit"
                        >
                          <Trash2 className="h-4 w-4 text-rose-600" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="expenses" className="space-y-4">
          <Card className="border-slate-200 bg-white shadow-sm">
            <CardHeader>
              <CardTitle className="text-base">Record Bazar or Shared Expense</CardTitle>
              <CardDescription className="text-xs">
                Bazar expenses divide by total meals (Meal Rate). Utility/Other divide equally among
                active members.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleAddExpense} className="grid gap-3 sm:grid-cols-5">
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="exp-title">Description</Label>
                  <Input
                    id="exp-title"
                    required
                    placeholder="e.g. Chicken, Rice & Vegetables"
                    value={expTitle}
                    onChange={(e) => setExpTitle(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="exp-cat">Category</Label>
                  <select
                    id="exp-cat"
                    className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
                    value={expCategory}
                    onChange={(e) => setExpCategory(e.target.value as ExpenseCategory)}
                  >
                    <option value="bazar">Bazar (Meal Cost)</option>
                    <option value="utility">Utility (Gas/Maid/Wifi)</option>
                    <option value="other">Other Shared</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="exp-date">Date</Label>
                  <Input
                    id="exp-date"
                    type="date"
                    required
                    value={expDate}
                    onChange={(e) => setExpDate(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="exp-amount">Amount (BDT)</Label>
                  <Input
                    id="exp-amount"
                    type="number"
                    step="0.01"
                    min="1"
                    required
                    placeholder="850"
                    value={expAmount}
                    onChange={(e) => setExpAmount(e.target.value)}
                  />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="exp-shopper">Shopper / Paid By (optional)</Label>
                  <Input
                    id="exp-shopper"
                    placeholder="e.g. Fahim"
                    value={expShopper}
                    onChange={(e) => setExpShopper(e.target.value)}
                  />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="exp-note">Note (optional)</Label>
                  <Input
                    id="exp-note"
                    placeholder="Optional details"
                    value={expNote}
                    onChange={(e) => setExpNote(e.target.value)}
                  />
                </div>
                <div className="flex items-end">
                  <Button type="submit" className="w-full gap-1.5" disabled={savingExp}>
                    <Plus className="h-4 w-4" />
                    Add Expense
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          <Card className="border-slate-200 bg-white shadow-sm">
            <CardHeader>
              <CardTitle className="text-base">Expense Ledger ({monthKey})</CardTitle>
            </CardHeader>
            <CardContent>
              {expenses.length === 0 ? (
                <p className="text-sm text-slate-500">No expenses recorded this month.</p>
              ) : (
                <div className="divide-y divide-slate-100 text-sm">
                  {expenses.map((ex) => (
                    <div key={ex.id} className="flex items-center justify-between py-2.5">
                      <div>
                        <span className="font-semibold text-slate-900">{ex.title}</span>{' '}
                        <Badge variant="outline" className="ml-1 uppercase">
                          {ex.category}
                        </Badge>
                        <div className="text-xs text-slate-500">
                          {ex.expense_date}
                          {ex.shopper_name ? ` · Shopper: ${ex.shopper_name}` : ''}
                          {ex.note ? ` · ${ex.note}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-semibold tabular-nums">
                          {formatBDT(Number(ex.amount))}
                        </span>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={async () => {
                            await deleteExpense(ex.id);
                            await loadAll();
                          }}
                          aria-label="Delete expense"
                        >
                          <Trash2 className="h-4 w-4 text-rose-600" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="payment-accounts">
          <Card className="border-slate-200 bg-white shadow-sm">
            <CardHeader>
              <CardTitle className="text-base">
                Mess Payment Accounts &amp; Cash-Out Charge Rates
              </CardTitle>
              <CardDescription className="text-xs">
                Add or edit your official bKash, Nagad, Dutch-Bangla (Rocket), and Bank numbers.
                Members see these numbers along with the required cash-out charge calculation.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSavePaymentSettings} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="cfg-bkash">bKash Number</Label>
                    <Input
                      id="cfg-bkash"
                      placeholder="017XXXXXXXX"
                      value={bkashNum}
                      onChange={(e) => setBkashNum(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="cfg-bkash-pct">bKash Cash-Out Charge (%)</Label>
                    <Input
                      id="cfg-bkash-pct"
                      type="number"
                      step="0.01"
                      min="0"
                      value={bkashChargePct}
                      onChange={(e) => setBkashChargePct(e.target.value)}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="cfg-nagad">Nagad Number</Label>
                    <Input
                      id="cfg-nagad"
                      placeholder="018XXXXXXXX"
                      value={nagadNum}
                      onChange={(e) => setNagadNum(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="cfg-nagad-pct">Nagad Cash-Out Charge (%)</Label>
                    <Input
                      id="cfg-nagad-pct"
                      type="number"
                      step="0.01"
                      min="0"
                      value={nagadChargePct}
                      onChange={(e) => setNagadChargePct(e.target.value)}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="cfg-rocket">Dutch-Bangla / Rocket Number</Label>
                    <Input
                      id="cfg-rocket"
                      placeholder="019XXXXXXXX"
                      value={rocketNum}
                      onChange={(e) => setRocketNum(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="cfg-rocket-pct">Rocket Cash-Out Charge (%)</Label>
                    <Input
                      id="cfg-rocket-pct"
                      type="number"
                      step="0.01"
                      min="0"
                      value={rocketChargePct}
                      onChange={(e) => setRocketChargePct(e.target.value)}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="cfg-bank">Dutch-Bangla / Bank Account Details (optional)</Label>
                  <Input
                    id="cfg-bank"
                    placeholder="e.g. DBBL Acct: 123.456.7890, Account Name: ..."
                    value={bankDetails}
                    onChange={(e) => setBankDetails(e.target.value)}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="cfg-inst">Payment Instructions for Members</Label>
                  <Input
                    id="cfg-inst"
                    placeholder="Send money including cash-out charge (ক্যাশ আউট চার্জসহ)..."
                    value={payInstructions}
                    onChange={(e) => setPayInstructions(e.target.value)}
                  />
                </div>

                <Button
                  type="submit"
                  disabled={savingPaySettings}
                  className="bg-slate-900 text-white hover:bg-slate-800"
                >
                  {savingPaySettings ? 'Saving Payment Accounts...' : 'Save Payment Settings'}
                </Button>
              </form>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
};
