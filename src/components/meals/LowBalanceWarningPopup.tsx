import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]"
    >
      <div className="relative w-full max-w-sm overflow-hidden rounded-[28px] border border-rose-200/80 bg-gradient-to-b from-rose-100 via-rose-50/70 to-white p-6 text-center shadow-2xl">
        <button
          type="button"
          onClick={handleClose}
          aria-label="Close warning"
          className="absolute right-4 top-4 rounded-full p-1.5 text-slate-500 transition-colors hover:bg-rose-200/60 hover:text-slate-800"
        >
          <X className="h-4 w-4" />
        </button>

        {/* Minimalist playful line-art empty bowl / low wallet illustration */}
        <div className="mx-auto mb-3 mt-1 flex justify-center">
          <svg
            viewBox="0 0 180 100"
            className="h-24 w-44 text-slate-900"
            fill="none"
            aria-hidden="true"
          >
            <line x1="12" y1="84" x2="168" y2="84" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
            {/* Cute upside-down empty meal bowl */}
            <path
              d="M52 84 C52 54, 128 54, 128 84 Z"
              fill="#ffffff"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinejoin="round"
            />
            <path d="M72 59 Q90 48 108 59" stroke="currentColor" strokeWidth="2" fill="none" />
            {/* Sad/sleepy eyes & little alert marks */}
            <path d="M76 72 Q80 75 84 72" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            <path d="M96 72 Q100 75 104 72" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            <circle cx="90" cy="36" r="11" fill="#ffe4e6" stroke="currentColor" strokeWidth="2" />
            <path d="M90 31 V37" stroke="#be123c" strokeWidth="2.2" strokeLinecap="round" />
            <circle cx="90" cy="41.5" r="1.3" fill="#be123c" />
            {/* Tiny motion lines */}
            <path d="M40 68 L32 64 M42 75 L33 76 M140 68 L148 64 M138 75 L147 76" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </div>

        <h3 id="low-balance-title" className="text-xl font-bold tracking-tight text-rose-700">
          Low Meal Balance Warning
        </h3>
        <p className="mt-2 text-sm font-semibold text-slate-800">
          আপনার মিলের টাকা অলমোস্ট ফুরিয়ে গেছে, দয়া করে নতুন করে মিলে টাকা দিন।
        </p>
        <p className="mt-2 text-xs leading-relaxed text-slate-600">
          Remaining balance:{' '}
          <strong className="font-bold text-rose-700">{formatBDT(balance)}</strong> (below{' '}
          {formatBDT(threshold)} / ~2 days of meals).
        </p>

        <div className="mt-5 flex items-center justify-center gap-2.5">
          <Button
            type="button"
            onClick={() => {
              handleClose();
              window.location.hash = '#/member/history';
            }}
            className="rounded-full bg-rose-600 px-5 text-xs font-semibold text-white shadow-md shadow-rose-600/25 hover:bg-rose-700"
          >
            Pay / Add Deposit
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={handleClose}
            className="rounded-full border-slate-300 bg-white px-5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Dismiss
          </Button>
        </div>
      </div>
    </div>
  );
};
