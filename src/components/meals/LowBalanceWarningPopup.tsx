import React, { useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { getZonedDateParts } from '@/lib/mealSchedule';
import { isSupabaseConfigured } from '@/lib/supabase';
import { formatBDT } from '@/lib/utils';
import { fetchMyFinancialSummary } from '@/services/mealApi';
import { Button } from '@/components/ui/button';

interface LowBalanceWarningPopupProps {
  memberId: string;
  threshold?: number;
  balanceOverride?: number;
}

export const LowBalanceWarningPopup: React.FC<LowBalanceWarningPopupProps> = ({
  memberId,
  threshold = 150,
  balanceOverride,
}) => {
  const [balance, setBalance] = useState<number | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!memberId) return;
    const dismissKey = `low-balance-dismissed-${memberId}`;
    if (sessionStorage.getItem(dismissKey) === '1') {
      return;
    }

    if (typeof balanceOverride === 'number') {
      if (balanceOverride <= threshold) {
        setBalance(balanceOverride);
        setVisible(true);
      }
      return;
    }

    if (!isSupabaseConfigured) return;

    let active = true;
    const check = async () => {
      try {
        const monthKey = getZonedDateParts(new Date(), 'Asia/Dhaka').monthKey;
        const summary = await fetchMyFinancialSummary(monthKey);
        if (!active || !summary) return;
        const remaining = Number(summary.my_total_deposit) - Number(summary.my_total_expense);
        // Show warning when remaining balance is at or below ৳150 (approx 2 days of meals)
        if (remaining <= threshold) {
          setBalance(remaining);
          setVisible(true);
        }
      } catch {
        // Ignore transient network errors
      }
    };
    void check();
    return () => {
      active = false;
    };
  }, [memberId, threshold, balanceOverride]);

  const handleClose = () => {
    sessionStorage.setItem(`low-balance-dismissed-${memberId}`, '1');
    setVisible(false);
  };

  if (!visible || balance === null) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="low-balance-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]"
    >
      <div className="relative w-full max-w-md rounded-xl border border-amber-200 bg-white p-6 shadow-2xl">
        <button
          type="button"
          onClick={handleClose}
          aria-label="Close warning"
          className="absolute right-3.5 top-3.5 rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div className="space-y-2 pr-4">
            <h3 id="low-balance-title" className="text-base font-semibold text-slate-900">
              Low Meal Balance Warning
            </h3>
            <p className="text-sm font-medium text-amber-900">
              আপনার মিলের টাকা অলমোস্ট ফুরিয়ে গেছে, দয়া করে নতুন করে মিলে টাকা দিন।
            </p>
            <p className="text-xs text-slate-500">
              Your current remaining balance is{' '}
              <strong className="text-rose-700">{formatBDT(balance)}</strong> (below{' '}
              {formatBDT(threshold)} / ~2 days of meals). Please add a new deposit with the Mess
              Admin or Accountant.
            </p>
          </div>
        </div>

        <div className="mt-5 flex justify-end">
          <Button
            type="button"
            onClick={handleClose}
            className="bg-slate-900 text-white hover:bg-slate-800"
          >
            Got it
          </Button>
        </div>
      </div>
    </div>
  );
};
