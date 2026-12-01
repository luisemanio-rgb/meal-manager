import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Copy } from 'lucide-react';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { useAuth } from '@/contexts/AuthContext';
import { roundCurrency } from '@/lib/finance';
import { getZonedDateParts } from '@/lib/mealSchedule';
import { formatBDT } from '@/lib/utils';
import {
  fetchDepositRequests,
  fetchDepositsForMonth,
  fetchMessPaymentSettings,
  fetchMyFinancialSummary,
  fetchMyMealLogs,
  fetchMyMealsForMonth,
  submitOnlineDepositRequest,
} from '@/services/mealApi';
import type {
  DepositRecord,
  DepositRequest,
  MealChangeLog,
  MealRecord,
  MessPaymentSettings,
  MyFinancialSummary,
  OnlinePaymentMethod,
  PaymentMethod,
} from '@/types/database';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
  const dhakaNow = useMemo(() => getZonedDateParts(new Date(), 'Asia/Dhaka'), []);
  const [monthKey, setMonthKey] = useState(dhakaNow.monthKey);

  const [meals, setMeals] = useState<MealRecord[]>([]);
  const [deposits, setDeposits] = useState<DepositRecord[]>([]);
  const [requests, setRequests] = useState<DepositRequest[]>([]);
  const [paymentSettings, setPaymentSettings] = useState<MessPaymentSettings | null>(null);
  const [logs, setLogs] = useState<MealChangeLog[]>([]);
  const [summary, setSummary] = useState<MyFinancialSummary | null>(null);

  // Online payment form
  const [payMethod, setPayMethod] = useState<OnlinePaymentMethod>('bkash');
  const [payAmount, setPayAmount] = useState('');
  const [senderAccount, setSenderAccount] = useState('');
  const [trxId, setTrxId] = useState('');
  const [payDate, setPayDate] = useState(dhakaNow.localDate);
  const [payNote, setPayNote] = useState('');
  const [submittingPay, setSubmittingPay] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [paySuccess, setPaySuccess] = useState<string | null>(null);
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    if (!profile) return;
    try {
      const [m, d, l, s, reqs, payCfg] = await Promise.all([
        fetchMyMealsForMonth(profile.id, monthKey),
        fetchDepositsForMonth(monthKey, profile.id),
        fetchMyMealLogs(profile.id, 30),
        fetchMyFinancialSummary(monthKey),
        fetchDepositRequests(profile.id).catch(() => [] as DepositRequest[]),
        fetchMessPaymentSettings().catch(() => null),
      ]);
      setMeals(m);
      setDeposits(d);
      setLogs(l);
      setSummary(s);
      setRequests(reqs);
      setPaymentSettings(payCfg);
    } catch {
      // ignore transient load failure
    }
  }, [profile, monthKey]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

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

  // Compute cash-out charge based on Admin's configured percentages
  const chargeCalculation = useMemo(() => {
    const amountNum = Number(payAmount);
    const validAmount = Number.isFinite(amountNum) && amountNum > 0 ? amountNum : 0;
    let ratePct = 0;
    if (payMethod === 'bkash') ratePct = Number(paymentSettings?.bkash_charge_pct ?? 1.85);
    else if (payMethod === 'nagad') ratePct = Number(paymentSettings?.nagad_charge_pct ?? 1.3);
    else if (payMethod === 'rocket') ratePct = Number(paymentSettings?.rocket_charge_pct ?? 1.67);

    const charge = roundCurrency((validAmount * ratePct) / 100);
    const totalToSend = roundCurrency(validAmount + charge);
    return { validAmount, ratePct, charge, totalToSend };
  }, [payAmount, payMethod, paymentSettings]);

  const handleCopyNumber = (label: string, value: string) => {
    void navigator.clipboard?.writeText(value);
    setCopiedLabel(label);
    window.setTimeout(() => setCopiedLabel(null), 1500);
  };

  const handleSubmitOnlinePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setPayError(null);
    setPaySuccess(null);

    if (chargeCalculation.validAmount <= 0) {
      setPayError('Please enter a valid deposit amount.');
      return;
    }
    if (!senderAccount.trim() || !trxId.trim()) {
      setPayError('Please enter your sender number/account and Transaction ID (TrxID).');
      return;
    }

    setSubmittingPay(true);
    try {
      await submitOnlineDepositRequest({
        memberId: profile.id,
        depositDate: payDate,
        amount: chargeCalculation.validAmount,
        cashoutCharge: chargeCalculation.charge,
        totalSent: chargeCalculation.totalToSend,
        paymentMethod: payMethod,
        senderAccount,
        transactionId: trxId,
        note: payNote,
      });
      setPayAmount('');
      setSenderAccount('');
      setTrxId('');
      setPayNote('');
      setPaySuccess(
        'Online payment submitted for Admin/Accountant verification. Once approved, it will credit to your deposit balance.'
      );
      await loadAll();
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'Unable to submit online payment.');
    } finally {
      setSubmittingPay(false);
    }
  };

  if (!profile) return null;

  const paymentChannels = [
    {
      key: 'bKash',
      number: paymentSettings?.bkash_number,
      charge: `${paymentSettings?.bkash_charge_pct ?? 1.85}%`,
    },
    {
      key: 'Nagad',
      number: paymentSettings?.nagad_number,
      charge: `${paymentSettings?.nagad_charge_pct ?? 1.3}%`,
    },
    {
      key: 'Dutch-Bangla / Rocket',
      number: paymentSettings?.rocket_number,
      charge: `${paymentSettings?.rocket_charge_pct ?? 1.67}%`,
    },
    {
      key: 'Bank',
      number: paymentSettings?.bank_details,
      charge: '0%',
    },
  ].filter((c) => Boolean(c.number && c.number.trim()));

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
              Meal History &amp; Deposits
            </h1>
            <p className="text-sm text-slate-500">
              Monthly meal record, online payment submission (with cash-out charge), and deposit
              ledger.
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
              <CardDescription className="text-xs font-medium uppercase tracking-wider text-slate-500">
                Total Meals ({monthKey})
              </CardDescription>
              <CardTitle className="text-2xl font-semibold tabular-nums text-slate-900">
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
              <CardDescription className="text-xs font-medium uppercase tracking-wider text-slate-500">
                Current Meal Rate
              </CardDescription>
              <CardTitle className="text-2xl font-semibold tabular-nums text-slate-900">
                {formatBDT(summary?.meal_rate ?? 0)}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-slate-500">
              Auto: Total Bazar ÷ Mess Meals
            </CardContent>
          </Card>

          <Card className="border-slate-200 bg-white shadow-sm">
            <CardHeader className="pb-2">
              <CardDescription className="text-xs font-medium uppercase tracking-wider text-slate-500">
                My Deposit (জমা)
              </CardDescription>
              <CardTitle className="text-2xl font-semibold tabular-nums text-emerald-700">
                {formatBDT(summary?.my_total_deposit ?? totalDeposited)}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-slate-500">
              {deposits.length} confirmed payment(s)
            </CardContent>
          </Card>

          <Card className="border-slate-200 bg-white shadow-sm">
            <CardHeader className="pb-2">
              <CardDescription className="text-xs font-medium uppercase tracking-wider text-slate-500">
                My Expense (খরচ)
              </CardDescription>
              <CardTitle className="text-2xl font-semibold tabular-nums text-slate-900">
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
              <CardDescription className="text-xs font-medium uppercase tracking-wider text-slate-600">
                {(summary?.my_due ?? 0) > 0 ? 'Due to Pay (দিবে)' : 'Receivable (পাবে)'}
              </CardDescription>
              <CardTitle
                className={`text-2xl font-semibold tabular-nums ${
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

        {/* Online Payment / Deposit Submission Card */}
        <Card className="border-slate-200 bg-white shadow-sm">
          <CardHeader className="border-b border-slate-100 pb-4">
            <CardTitle className="text-base font-semibold text-slate-900">
              Pay Online (bKash / Nagad / Dutch-Bangla / Bank)
            </CardTitle>
            <CardDescription className="text-xs text-slate-600">
              {paymentSettings?.payment_instructions ||
                'Send money including the cash-out charge (ক্যাশ আউট চার্জসহ পাঠাতে হবে), then submit your Transaction ID below.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5 pt-5">
            {/* Official Receiving Accounts */}
            {paymentChannels.length > 0 ? (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {paymentChannels.map((ch) => (
                  <div
                    key={ch.key}
                    className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 p-3"
                  >
                    <div className="min-w-0 pr-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        {ch.key} · Charge {ch.charge}
                      </p>
                      <p className="truncate text-sm font-semibold text-slate-900">{ch.number}</p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => handleCopyNumber(ch.key, ch.number!)}
                      title={`Copy ${ch.key}`}
                    >
                      {copiedLabel === ch.key ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      ) : (
                        <Copy className="h-4 w-4 text-slate-500" />
                      )}
                    </Button>
                  </div>
                ))}
              </div>
            ) : (
              <Alert variant="warning">
                Admin has not configured bKash/Nagad/Bank numbers yet. Contact the Mess Admin or
                pay in cash.
              </Alert>
            )}

            <Alert variant="warning" className="text-xs">
              <strong>গুরুত্বপূর্ণ (Cash-Out Charge Notice):</strong> বিকাশ, নগদ বা রকেটে পেমেন্ট
              করলে অবশ্যই <strong>ক্যাশ আউট চার্জসহ</strong> সেন্ড মানি করতে হবে। নিচে টাকার পরিমাণ
              লিখলে চার্জসহ মোট কত পাঠাতে হবে তা অটোমেটিক দেখাবে।
            </Alert>

            {payError && <Alert variant="destructive">{payError}</Alert>}
            {paySuccess && <Alert variant="success">{paySuccess}</Alert>}

            <form onSubmit={handleSubmitOnlinePayment} className="grid gap-3 sm:grid-cols-5">
              <div className="space-y-1">
                <Label htmlFor="pay-method">Method</Label>
                <select
                  id="pay-method"
                  className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as OnlinePaymentMethod)}
                >
                  <option value="bkash">bKash</option>
                  <option value="nagad">Nagad</option>
                  <option value="rocket">Dutch-Bangla / Rocket</option>
                  <option value="bank">Bank Transfer</option>
                  <option value="online">Other Online</option>
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="pay-amount">Mess Deposit Amount (BDT)</Label>
                <Input
                  id="pay-amount"
                  type="number"
                  min="1"
                  step="0.01"
                  required
                  placeholder="1000"
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="pay-sender">Sender Number / Account</Label>
                <Input
                  id="pay-sender"
                  required
                  placeholder="017XXXXXXXX"
                  value={senderAccount}
                  onChange={(e) => setSenderAccount(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="pay-trx">Transaction ID (TrxID)</Label>
                <Input
                  id="pay-trx"
                  required
                  placeholder="e.g. BL84K92X10"
                  value={trxId}
                  onChange={(e) => setTrxId(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="pay-date">Date</Label>
                <Input
                  id="pay-date"
                  type="date"
                  required
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                />
              </div>

              <div className="sm:col-span-3 space-y-1">
                <Label htmlFor="pay-note">Note (optional)</Label>
                <Input
                  id="pay-note"
                  placeholder="Optional reference"
                  value={payNote}
                  onChange={(e) => setPayNote(e.target.value)}
                />
              </div>

              <div className="sm:col-span-2 flex flex-col justify-end rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                <div className="flex justify-between text-slate-600">
                  <span>Mess Credit:</span>
                  <span className="font-medium tabular-nums">
                    {formatBDT(chargeCalculation.validAmount)}
                  </span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Cash-Out Charge ({chargeCalculation.ratePct}%):</span>
                  <span className="font-medium tabular-nums">
                    +{formatBDT(chargeCalculation.charge)}
                  </span>
                </div>
                <div className="mt-1 flex justify-between border-t border-slate-200 pt-1 font-semibold text-slate-900">
                  <span>Total to Send (চার্জসহ):</span>
                  <span className="tabular-nums text-emerald-700">
                    {formatBDT(chargeCalculation.totalToSend)}
                  </span>
                </div>
              </div>

              <div className="sm:col-span-5">
                <Button
                  type="submit"
                  disabled={submittingPay}
                  className="bg-slate-900 text-white hover:bg-slate-800"
                >
                  {submittingPay ? 'Submitting Payment...' : 'Submit Online Payment'}
                </Button>
              </div>
            </form>

            {/* Submitted Online Payment Requests */}
            {requests.length > 0 && (
              <div className="pt-2">
                <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Online Payment Requests Status
                </h4>
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-left uppercase text-slate-500">
                        <th className="px-3 py-2">Date</th>
                        <th className="px-3 py-2">Method</th>
                        <th className="px-3 py-2">TrxID / Sender</th>
                        <th className="px-3 py-2 text-right">Credit (Sent)</th>
                        <th className="px-3 py-2 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {requests.map((r) => (
                        <tr key={r.id}>
                          <td className="px-3 py-2 font-medium">{r.deposit_date}</td>
                          <td className="px-3 py-2 uppercase">{r.payment_method}</td>
                          <td className="px-3 py-2 text-slate-600">
                            {r.transaction_id} · {r.sender_account}
                            {r.review_note ? ` (${r.review_note})` : ''}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums font-medium">
                            {formatBDT(Number(r.amount))}
                            {Number(r.total_sent) > 0 && (
                              <span className="block text-[11px] text-slate-400">
                                Sent {formatBDT(Number(r.total_sent))}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <Badge
                              variant={
                                r.status === 'approved'
                                  ? 'success'
                                  : r.status === 'rejected'
                                    ? 'destructive'
                                    : 'warning'
                              }
                              className="capitalize"
                            >
                              {r.status}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <div className="grid gap-6 lg:grid-cols-2">
          {/* Transparent Daily Meal Record */}
          <Card className="border-slate-200 bg-white shadow-sm">
            <CardHeader className="border-b border-slate-100 pb-3">
              <CardTitle className="text-base font-semibold text-slate-900">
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
                            <td className="py-2.5 text-right font-semibold tabular-nums text-slate-900">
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

          {/* Confirmed Deposit Payment Ledger */}
          <Card className="border-slate-200 bg-white shadow-sm">
            <CardHeader className="border-b border-slate-100 pb-3">
              <CardTitle className="text-base font-semibold text-slate-900">
                Confirmed Deposits ({monthKey})
              </CardTitle>
              <CardDescription className="text-xs text-slate-500">
                Verified deposits credited to your account with payment method.
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-4">
              {deposits.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-500">
                  No confirmed deposits for {monthKey}.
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
                            <td className="py-2.5 text-right font-semibold tabular-nums text-emerald-700">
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
                        <td className="py-2.5 text-right tabular-nums text-emerald-700">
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
            <CardTitle className="text-base font-semibold text-slate-900">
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
