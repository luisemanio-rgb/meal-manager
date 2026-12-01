import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calculator,
  Download,
  Loader2,
  Plus,
  Receipt,
  Trash2,
  Wallet,
} from 'lucide-react';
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
  fetchDepositsForMonth,
  fetchExpensesForMonth,
  fetchMonthlyFinancialSheet,
} from '@/services/mealApi';
import type {
  DepositRecord,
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
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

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
      const [profs, sheet, deps, exps] = await Promise.all([
        fetchAllProfiles(),
        fetchMonthlyFinancialSheet(monthKey),
        fetchDepositsForMonth(monthKey),
        fetchExpensesForMonth(monthKey),
      ]);
      setMembers(profs);
      setSettlement(sheet);
      setDeposits(deps);
      setExpenses(exps);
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

  const memberNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of members) m.set(p.id, p.full_name);
    return m;
  }, [members]);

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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Mess Financials & Settlement</h1>
          <p className="text-sm text-muted-foreground">
            Automatic calculation of meal rate, deposits (জমা), expenses (খরচ), dues (দিবে), and
            refunds (ম্যানেজার থেকে পাবে).
          </p>
        </div>
        <div className="flex items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="fin-month">Month</Label>
            <Input
              id="fin-month"
              type="month"
              value={monthKey}
              onChange={(e) => setMonthKey(e.target.value)}
            />
          </div>
          <Button variant="outline" onClick={handleExportCsv} className="gap-2">
            <Download className="h-4 w-4" />
            Export CSV
          </Button>
        </div>
      </div>

      {errorMsg && <Alert variant="destructive">{errorMsg}</Alert>}
      {successMsg && <Alert variant="success">{successMsg}</Alert>}

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Total Mess Meals</CardDescription>
            <CardTitle className="text-2xl">{totals.totalMeals}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Current Meal Rate: <strong>{formatBDT(totals.mealRate)}</strong> / meal
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Total Expenses (Bazar + Utility)</CardDescription>
            <CardTitle className="text-2xl">{formatBDT(totals.totalExpenses)}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Bazar: {formatBDT(totals.totalBazar)} · Shared: {formatBDT(totals.totalUtility)}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Total Deposits (জমা)</CardDescription>
            <CardTitle className="text-2xl text-emerald-700">
              {formatBDT(totals.totalDeposits)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Cash Balance: <strong>{formatBDT(totals.cashBalance)}</strong>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Settlement Summary</CardDescription>
            <CardTitle className="text-xl">
              <span className="text-rose-700">Due {formatBDT(totals.totalDue)}</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Refundable to members: <strong className="text-emerald-700">{formatBDT(totals.totalReceivable)}</strong>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="settlement">
        <TabsList>
          <TabsTrigger value="settlement" className="gap-1.5">
            <Calculator className="h-4 w-4" />
            Monthly Settlement
          </TabsTrigger>
          <TabsTrigger value="deposits" className="gap-1.5">
            <Wallet className="h-4 w-4" />
            Deposits ({deposits.length})
          </TabsTrigger>
          <TabsTrigger value="expenses" className="gap-1.5">
            <Receipt className="h-4 w-4" />
            Bazar & Utility ({expenses.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="settlement">
          <Card>
            <CardHeader>
              <CardTitle>Member Settlement Sheet ({monthKey})</CardTitle>
              <CardDescription>
                Formula: Meal Rate = Total Bazar ÷ Total Meals. Net = Deposit − (Meals × Rate +
                Shared Cost).
              </CardDescription>
            </CardHeader>
            <CardContent>
              {loading ? (
                <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Calculating monthly settlement...
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                        <th className="py-2 pr-3">Name (নাম)</th>
                        <th className="py-2 pr-3 text-right">Meals</th>
                        <th className="py-2 pr-3 text-right">Deposit (জমা)</th>
                        <th className="py-2 pr-3 text-right">Expense (খরচ)</th>
                        <th className="py-2 pr-3 text-right">Will Pay / Due (দিবে)</th>
                        <th className="py-2 text-right">From Manager (পাবে)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {settlement.map((row) => (
                        <tr key={row.member_id} className="hover:bg-muted/40">
                          <td className="py-2.5 pr-3">
                            <div className="font-medium">{row.full_name}</div>
                            {row.room_number && (
                              <div className="text-xs text-muted-foreground">{row.room_number}</div>
                            )}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-medium">{row.meals_count}</td>
                          <td className="py-2.5 pr-3 text-right text-emerald-700 font-medium">
                            {formatBDT(Number(row.total_deposit))}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-medium">
                            {formatBDT(Number(row.total_expense))}
                          </td>
                          <td className="py-2.5 pr-3 text-right">
                            {Number(row.due_amount) > 0 ? (
                              <Badge variant="destructive">
                                {formatBDT(Number(row.due_amount))}
                              </Badge>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </td>
                          <td className="py-2.5 text-right">
                            {Number(row.receivable_amount) > 0 ? (
                              <Badge variant="success">
                                {formatBDT(Number(row.receivable_amount))}
                              </Badge>
                            ) : (
                              <span className="text-muted-foreground">—</span>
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
          <Card>
            <CardHeader>
              <CardTitle>Record Member Deposit (জমা)</CardTitle>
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

          <Card>
            <CardHeader>
              <CardTitle>Deposit Entries ({monthKey})</CardTitle>
            </CardHeader>
            <CardContent>
              {deposits.length === 0 ? (
                <p className="text-sm text-muted-foreground">No deposits recorded this month.</p>
              ) : (
                <div className="divide-y text-sm">
                  {deposits.map((d) => (
                    <div key={d.id} className="flex items-center justify-between py-2.5">
                      <div>
                        <span className="font-semibold">
                          {memberNameMap.get(d.member_id) ?? 'Member'}
                        </span>{' '}
                        <span className="text-xs text-muted-foreground">
                          · {d.deposit_date} · <span className="uppercase">{d.payment_method}</span>
                          {d.note ? ` · ${d.note}` : ''}
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-semibold text-emerald-700">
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
          <Card>
            <CardHeader>
              <CardTitle>Record Bazar or Shared Expense</CardTitle>
              <CardDescription>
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

          <Card>
            <CardHeader>
              <CardTitle>Expense Ledger ({monthKey})</CardTitle>
            </CardHeader>
            <CardContent>
              {expenses.length === 0 ? (
                <p className="text-sm text-muted-foreground">No expenses recorded this month.</p>
              ) : (
                <div className="divide-y text-sm">
                  {expenses.map((ex) => (
                    <div key={ex.id} className="flex items-center justify-between py-2.5">
                      <div>
                        <span className="font-semibold">{ex.title}</span>{' '}
                        <Badge variant="outline" className="ml-1 uppercase">
                          {ex.category}
                        </Badge>
                        <div className="text-xs text-muted-foreground">
                          {ex.expense_date}
                          {ex.shopper_name ? ` · Shopper: ${ex.shopper_name}` : ''}
                          {ex.note ? ` · ${ex.note}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-semibold">{formatBDT(Number(ex.amount))}</span>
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
      </Tabs>
    </div>
  );
};
