import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, CheckCircle2, Copy, Plus } from 'lucide-react';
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

function formatPaymentMethodBadge(method: PaymentMethod): {
  label: string;
  isOnline: boolean;
} {
  if (method === 'cash') {
    return { label: 'Cash', isOnline: false };
  }
  const channel = method === 'online' ? 'Online' : `Online · ${method.toUpperCase()}`;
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

  // Pay Online Modal state
  const [payModalOpen, setPayModalOpen] = useState(false);
  const [payMethod, setPayMethod] = useState<OnlinePaymentMethod>('bkash');
  const [payAmount, setPayAmount] = useState('');
  const [senderAccount, setSenderAccount] = useState('');
  const [trxId, setTrxId] = useState('');
  const [payDate, setPayDate] = useState(dhakaNow.localDate);
  const [payNote, setPayNote] = useState('');
  const [submittingPay, setSubmittingPay] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [paySuccess, setPaySuccess] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [recordFilter, setRecordFilter] = useState<'eaten' | 'skipped' | 'all'>('eaten');

  const loadAll = useCallback(async () => {
    if (!profile) return;
    try {
      const [m, d, l, s, reqs, payCfg] = await Promise.all([
        fetchMyMealsForMonth(profile.id, monthKey),
        fetchDepositsForMonth(monthKey, profile.id),
        fetchMyMealLogs(profile.id, 20),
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

  const { consumedDailyRecords, upcomingRecords, mealCounts, daySummary } = useMemo(() => {
    const mealMap = new Map<string, { lunch?: string; dinner?: string }>();
    for (const m of meals) {
      const entry = mealMap.get(m.meal_date) ?? {};
      if (m.session === 'lunch') entry.lunch = m.status;
      if (m.session === 'dinner') entry.dinner = m.status;
      mealMap.set(m.meal_date, entry);
    }

    const [year, month] = monthKey.split('-').map(Number);
    const totalDaysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const isContinuous = profile?.meal_mode === 'continuous';

    const consumed: Array<{ date: string; lunch: string; dinner: string; count: number; isToday: boolean }> = [];
    const upcoming: Array<{ date: string; lunch: string; dinner: string; count: number }> = [];

    let lunchCount = 0;
    let dinnerCount = 0;
    let daysEaten = 0;
    let daysMissed = 0;

    for (let dayNum = totalDaysInMonth; dayNum >= 1; dayNum -= 1) {
      const dateStr = `${monthKey}-${String(dayNum).padStart(2, '0')}`;
      const existing = mealMap.get(dateStr);

      if (dateStr > dhakaNow.localDate) {
        const lunch = existing?.lunch ?? (isContinuous ? 'ON' : 'OFF');
        const dinner = existing?.dinner ?? (isContinuous ? 'ON' : 'OFF');
        const count = (lunch === 'ON' ? 1 : 0) + (dinner === 'ON' ? 1 : 0);
        upcoming.push({ date: dateStr, lunch, dinner, count });
      } else {
        const isToday = dateStr === dhakaNow.localDate;
        const defaultForToday = isToday && isContinuous ? 'ON' : 'OFF';
        const lunch = existing?.lunch ?? defaultForToday;
        const dinner = existing?.dinner ?? defaultForToday;
        const count = (lunch === 'ON' ? 1 : 0) + (dinner === 'ON' ? 1 : 0);

        if (lunch === 'ON') lunchCount += 1;
        if (dinner === 'ON') dinnerCount += 1;
        if (count > 0) daysEaten += 1;
        else daysMissed += 1;

        consumed.push({ date: dateStr, lunch, dinner, count, isToday });
      }
    }

    upcoming.sort((a, b) => a.date.localeCompare(b.date));

    return {
      consumedDailyRecords: consumed,
      upcomingRecords: upcoming,
      mealCounts: { lunch: lunchCount, dinner: dinnerCount, total: lunchCount + dinnerCount },
      daySummary: { daysEaten, daysMissed },
    };
  }, [meals, monthKey, dhakaNow.localDate, profile?.meal_mode]);

  const filteredDailyRecords = useMemo(() => {
    if (recordFilter === 'eaten') {
      return consumedDailyRecords.filter((row) => row.count > 0);
    }
    if (recordFilter === 'skipped') {
      return consumedDailyRecords.filter((row) => row.count === 0);
    }
    return consumedDailyRecords;
  }, [consumedDailyRecords, recordFilter]);

  const totalDeposited = useMemo(
    () => deposits.reduce((sum, d) => sum + Number(d.amount), 0),
    [deposits]
  );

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

  const selectedAccountNumber = useMemo(() => {
    if (!paymentSettings) return null;
    if (payMethod === 'bkash') return paymentSettings.bkash_number;
    if (payMethod === 'nagad') return paymentSettings.nagad_number;
    if (payMethod === 'rocket') return paymentSettings.rocket_number;
    if (payMethod === 'bank') return paymentSettings.bank_details;
    return null;
  }, [payMethod, paymentSettings]);

  const handleCopyNumber = (key: string, value: string) => {
    void navigator.clipboard?.writeText(value);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1500);
  };

  const handleSubmitOnlinePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setPayError(null);
    setPaySuccess(null);

    if (chargeCalculation.validAmount <= 0) {
      setPayError('Enter a valid deposit amount.');
      return;
    }
    if (!senderAccount.trim() || !trxId.trim()) {
      setPayError('Enter your sender number and Transaction ID.');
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
      setPayModalOpen(false);
      setPaySuccess(
        'Payment submitted for verification. Once approved by Admin, it will be added to your deposits.'
      );
      await loadAll();
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'Unable to submit payment.');
    } finally {
      setSubmittingPay(false);
    }
  };

  if (!profile) return null;

  const cleanInstruction =
    paymentSettings?.payment_instructions && !paymentSettings.payment_instructions.includes('à¦')
      ? paymentSettings.payment_instructions
      : 'Include cash-out charge when sending money, then submit your TrxID.';

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
              History &amp; Deposits
            </h1>
            <p className="text-sm text-slate-500">
              Monthly meal statement, verified deposits, and online payments.
            </p>
          </div>
          <div className="w-44 space-y-1">
            <Label htmlFor="member-month">Month</Label>
            <Input
              id="member-month"
              type="month"
              value={monthKey}
              onChange={(e) => setMonthKey(e.target.value)}
            />
          </div>
        </div>

        {paySuccess && (
          <Alert variant="success" className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{paySuccess}</span>
          </Alert>
        )}

        {/* Monthly Auto-Calculated Summary Cards */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card className="rounded-2xl border-slate-200/90 border-l-4 border-l-blue-600 bg-white shadow-sm">
            <CardHeader className="pb-2">
              <CardDescription className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Meals ({monthKey})
              </CardDescription>
              <CardTitle className="text-2xl font-bold tabular-nums text-slate-900">
                {summary?.my_meals ?? mealCounts.total}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-slate-600">
              Lunch {mealCounts.lunch} · Dinner {mealCounts.dinner} · Rate{' '}
              <strong className="text-slate-900">{formatBDT(summary?.meal_rate ?? 0)}</strong>
            </CardContent>
          </Card>

          <Card className="rounded-2xl border-slate-200/90 border-l-4 border-l-emerald-500 bg-white shadow-sm">
            <CardHeader className="pb-2">
              <CardDescription className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Total Deposit
              </CardDescription>
              <CardTitle className="text-2xl font-bold tabular-nums text-emerald-600">
                {formatBDT(summary?.my_total_deposit ?? totalDeposited)}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-slate-600">
              {deposits.length} confirmed payment(s)
            </CardContent>
          </Card>

          <Card className="rounded-2xl border-slate-200/90 border-l-4 border-l-amber-500 bg-white shadow-sm">
            <CardHeader className="pb-2">
              <CardDescription className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Total Expense
              </CardDescription>
              <CardTitle className="text-2xl font-bold tabular-nums text-slate-900">
                {formatBDT(summary?.my_total_expense ?? 0)}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-slate-600">
              Meals {formatBDT(summary?.my_meal_cost ?? 0)} · Shared{' '}
              {formatBDT(summary?.my_shared_cost ?? 0)}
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
                {(summary?.my_due ?? 0) > 0 ? 'Due to Pay' : 'Balance Receivable'}
              </CardDescription>
              <CardTitle className="text-2xl font-bold tabular-nums text-white">
                {(summary?.my_due ?? 0) > 0
                  ? formatBDT(summary?.my_due ?? 0)
                  : formatBDT(summary?.my_receivable ?? 0)}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-white/85">
              Lunch deducts 2:00 PM · Dinner 8:00 PM
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          {/* My Deposits Card with "+ Pay Online" Dialog Trigger */}
          <Card className="border-slate-200 bg-white shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <CardTitle className="text-base font-semibold text-slate-900">
                  My Deposits ({monthKey})
                </CardTitle>
                <CardDescription className="text-xs text-slate-500">
                  Cash &amp; online deposit ledger
                </CardDescription>
              </div>

              <Dialog open={payModalOpen} onOpenChange={setPayModalOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" className="gap-1.5 bg-slate-900 text-white hover:bg-slate-800">
                    <Plus className="h-3.5 w-3.5" />
                    Pay Online
                  </Button>
                </DialogTrigger>
                <DialogContent className="max-w-lg">
                  <DialogHeader>
                    <DialogTitle>Online Meal Deposit</DialogTitle>
                    <DialogDescription className="text-xs text-slate-600">
                      {cleanInstruction}
                    </DialogDescription>
                  </DialogHeader>

                  {payError && <Alert variant="destructive">{payError}</Alert>}

                  <form onSubmit={handleSubmitOnlinePayment} className="space-y-4">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <Label htmlFor="pay-method">Payment Method</Label>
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

                      <div className="space-y-1.5">
                        <Label htmlFor="pay-date">Date</Label>
                        <Input
                          id="pay-date"
                          type="date"
                          required
                          value={payDate}
                          onChange={(e) => setPayDate(e.target.value)}
                        />
                      </div>
                    </div>

                    {/* Official Receiving Number Box */}
                    <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                      <div>
                        <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                          Send Money To ({payMethod.toUpperCase()})
                        </p>
                        <p className="text-sm font-semibold text-slate-900">
                          {selectedAccountNumber?.trim()
                            ? selectedAccountNumber
                            : 'Not set by Admin yet'}
                        </p>
                      </div>
                      {selectedAccountNumber?.trim() && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => handleCopyNumber(payMethod, selectedAccountNumber)}
                          className="h-8 gap-1 text-xs"
                        >
                          {copiedKey === payMethod ? (
                            <>
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              Copy
                            </>
                          )}
                        </Button>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <Label htmlFor="pay-amount">Deposit Amount (BDT)</Label>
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
                      <div className="space-y-1.5">
                        <Label htmlFor="pay-sender">Sender Number</Label>
                        <Input
                          id="pay-sender"
                          required
                          placeholder="017XXXXXXXX"
                          value={senderAccount}
                          onChange={(e) => setSenderAccount(e.target.value)}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <Label htmlFor="pay-trx">Transaction ID (TrxID)</Label>
                        <Input
                          id="pay-trx"
                          required
                          placeholder="e.g. BL84K92X10"
                          value={trxId}
                          onChange={(e) => setTrxId(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="pay-note">Note (optional)</Label>
                        <Input
                          id="pay-note"
                          placeholder="Optional"
                          value={payNote}
                          onChange={(e) => setPayNote(e.target.value)}
                        />
                      </div>
                    </div>

                    {/* Clean Cash-out Charge Summary */}
                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm">
                      <div className="flex justify-between text-xs text-slate-600">
                        <span>Mess Credit</span>
                        <span className="tabular-nums font-medium">
                          {formatBDT(chargeCalculation.validAmount)}
                        </span>
                      </div>
                      <div className="mt-1 flex justify-between text-xs text-slate-600">
                        <span>Cash-Out Charge ({chargeCalculation.ratePct}%)</span>
                        <span className="tabular-nums font-medium">
                          +{formatBDT(chargeCalculation.charge)}
                        </span>
                      </div>
                      <div className="mt-2 flex justify-between border-t border-slate-200 pt-2 font-semibold text-slate-900">
                        <span>Total to Send (with charge)</span>
                        <span className="tabular-nums text-emerald-700">
                          {formatBDT(chargeCalculation.totalToSend)}
                        </span>
                      </div>
                    </div>

                    <Button
                      type="submit"
                      disabled={submittingPay}
                      className="w-full bg-slate-900 text-white hover:bg-slate-800"
                    >
                      {submittingPay ? 'Submitting...' : 'Submit Payment'}
                    </Button>
                  </form>
                </DialogContent>
              </Dialog>
            </CardHeader>

            <CardContent className="space-y-4 pt-4">
              {deposits.length === 0 && requests.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-500">
                  No deposits recorded for {monthKey}.
                </p>
              ) : (
                <>
                  {deposits.length > 0 && (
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
                              Total Confirmed
                            </td>
                            <td className="py-2.5 text-right tabular-nums text-emerald-700">
                              {formatBDT(totalDeposited)}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  )}

                  {requests.length > 0 && (
                    <div className="border-t border-slate-100 pt-3">
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                        Online Submissions
                      </p>
                      <div className="divide-y divide-slate-100 text-xs">
                        {requests.map((r) => (
                          <div key={r.id} className="flex items-center justify-between py-2">
                            <div>
                              <span className="font-medium text-slate-800">{r.deposit_date}</span> ·{' '}
                              <span className="uppercase">{r.payment_method}</span> · TrxID:{' '}
                              {r.transaction_id}
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="font-semibold tabular-nums">
                                {formatBDT(Number(r.amount))}
                              </span>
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
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>

          {/* Daily Meal Record (Past & Today — Eaten vs Missed/OFF; Upcoming shifted to button dialog) */}
          <Card className="border-slate-200 bg-white shadow-sm">
            <CardHeader className="border-b border-slate-100 pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base font-semibold text-slate-900">
                    Daily Meal Record ({monthKey})
                  </CardTitle>
                  <CardDescription className="text-xs text-slate-500">
                    Dates eaten vs skipped (up to today {dhakaNow.localDate})
                  </CardDescription>
                </div>

                {upcomingRecords.length > 0 && (
                  <Dialog>
                    <DialogTrigger asChild>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="gap-1.5 rounded-xl border-blue-200 bg-blue-50/70 text-xs font-semibold text-blue-700 hover:bg-blue-100"
                      >
                        <CalendarDays className="h-3.5 w-3.5" />
                        Upcoming Meals ({upcomingRecords.length})
                      </Button>
                    </DialogTrigger>
                    <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto">
                      <DialogHeader>
                        <DialogTitle className="flex items-center gap-2">
                          <CalendarDays className="h-5 w-5 text-blue-600" />
                          Upcoming Scheduled Meals ({monthKey})
                        </DialogTitle>
                        <DialogDescription>
                          Future dates after {dhakaNow.localDate}. These are not billed until 2:00 PM / 8:00 PM on their respective day.
                        </DialogDescription>
                      </DialogHeader>
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b border-slate-200 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                              <th className="pb-2 pr-3">Date</th>
                              <th className="pb-2 pr-3">Lunch</th>
                              <th className="pb-2 pr-3">Dinner</th>
                              <th className="pb-2 text-right">Planned</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {upcomingRecords.map((row) => (
                              <tr key={row.date} className="hover:bg-slate-50/70">
                                <td className="py-2 pr-3 font-medium text-slate-900">{row.date}</td>
                                <td className="py-2 pr-3">
                                  <Badge variant={row.lunch === 'ON' ? 'success' : 'secondary'}>
                                    {row.lunch}
                                  </Badge>
                                </td>
                                <td className="py-2 pr-3">
                                  <Badge variant={row.dinner === 'ON' ? 'success' : 'secondary'}>
                                    {row.dinner}
                                  </Badge>
                                </td>
                                <td className="py-2 text-right font-semibold tabular-nums text-slate-700">
                                  {row.count}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </DialogContent>
                  </Dialog>
                )}
              </div>

              {consumedDailyRecords.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs" role="group" aria-label="Daily meal record filter">
                  <button
                    type="button"
                    onClick={() => setRecordFilter('eaten')}
                    aria-pressed={recordFilter === 'eaten'}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-semibold transition-all ${
                      recordFilter === 'eaten'
                        ? 'border-emerald-600 bg-emerald-600 text-white shadow-xs'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                    }`}
                  >
                    Success ({daySummary.daysEaten})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRecordFilter('skipped')}
                    aria-pressed={recordFilter === 'skipped'}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-semibold transition-all ${
                      recordFilter === 'skipped'
                        ? 'border-rose-600 bg-rose-600 text-white shadow-xs'
                        : 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                    }`}
                  >
                    Skipped / OFF ({daySummary.daysMissed})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRecordFilter('all')}
                    aria-pressed={recordFilter === 'all'}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-semibold transition-all ${
                      recordFilter === 'all'
                        ? 'border-slate-800 bg-slate-800 text-white shadow-xs'
                        : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    All ({consumedDailyRecords.length})
                  </button>
                </div>
              )}
            </CardHeader>
            <CardContent className="pt-4">
              {consumedDailyRecords.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-500">
                  No past or today&apos;s meal dates yet for {monthKey}.
                </p>
              ) : filteredDailyRecords.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-500">
                  {recordFilter === 'eaten'
                    ? `No eaten meal days recorded up to today in ${monthKey}.`
                    : `No skipped / OFF meal days recorded up to today in ${monthKey}.`}
                </p>
              ) : (
                <div className="max-h-96 overflow-y-auto overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                        <th className="pb-2.5 pr-3">Date</th>
                        <th className="pb-2.5 pr-3">Lunch</th>
                        <th className="pb-2.5 pr-3">Dinner</th>
                        <th className="pb-2.5 pr-3">Status</th>
                        <th className="pb-2.5 text-right">Meals</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredDailyRecords.map((row) => (
                        <tr key={row.date} className="hover:bg-slate-50/70">
                          <td className="py-2.5 pr-3 font-medium text-slate-900">
                            <span>{row.date}</span>
                            {row.isToday && (
                              <span className="ml-1.5 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                                Today
                              </span>
                            )}
                          </td>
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
                          <td className="py-2.5 pr-3">
                            {row.count === 2 ? (
                              <Badge variant="success">Eaten (2)</Badge>
                            ) : row.count === 1 ? (
                              <Badge variant="warning">
                                {row.lunch === 'ON' ? 'Lunch Only' : 'Dinner Only'}
                              </Badge>
                            ) : (
                              <Badge variant="destructive">Did Not Eat</Badge>
                            )}
                          </td>
                          <td className="py-2.5 text-right font-semibold tabular-nums text-slate-900">
                            {row.count}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-slate-200 bg-slate-50/80 font-semibold text-slate-900">
                        <td className="px-2 py-2.5" colSpan={2}>
                          Consumed Total (Up to Today)
                        </td>
                        <td className="py-2.5 text-xs text-slate-600" colSpan={2}>
                          {mealCounts.lunch} Lunch · {mealCounts.dinner} Dinner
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
        </div>

        {/* Audit Trail */}
        <Card className="border-slate-200 bg-white shadow-sm">
          <CardHeader className="border-b border-slate-100 pb-3">
            <CardTitle className="text-base font-semibold text-slate-900">
              Meal Change History
            </CardTitle>
            <CardDescription className="text-xs text-slate-500">
              Recent ON/OFF updates in Bangladesh time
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
