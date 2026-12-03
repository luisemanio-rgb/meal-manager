import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  MessageSquare,
  RefreshCw,
  Send,
  Smartphone,
} from 'lucide-react';
import { isSupabaseConfigured } from '@/lib/supabase';
import {
  fetchFloorRunningMembers,
  fetchTodayRunningSummary,
} from '@/services/mealApi';
import type {
  FloorRunningMemberRow,
  FloorRunningSummaryRow,
} from '@/types/database';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface FloorMealDispatchBoxProps {
  todayDate: string;
  formattedTime: string;
  refreshSignal?: number;
}

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function normalizeWhatsAppPhone(raw: string): string {
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('01') && digits.length === 11) {
    return `88${digits}`;
  }
  return digits;
}

export const FloorMealDispatchBox: React.FC<FloorMealDispatchBoxProps> = ({
  todayDate,
  formattedTime,
  refreshSignal = 0,
}) => {
  const tomorrowDate = useMemo(() => addDays(todayDate, 1), [todayDate]);
  const [targetDay, setTargetDay] = useState<'today' | 'tomorrow'>('today');
  const selectedDate = targetDay === 'today' ? todayDate : tomorrowDate;

  const [floorRows, setFloorRows] = useState<FloorRunningSummaryRow[]>([]);
  const [floorMembers, setFloorMembers] = useState<Record<string, FloorRunningMemberRow[]>>({});
  const [loading, setLoading] = useState(false);
  const [includeNames, setIncludeNames] = useState(true);
  const [phone, setPhone] = useState(() => {
    try {
      return localStorage.getItem('messmeal_dispatch_phone') ?? '';
    } catch {
      return '';
    }
  });
  const [copied, setCopied] = useState(false);
  const [customEditedText, setCustomEditedText] = useState<string | null>(null);

  const loadFloorReport = useCallback(async () => {
    if (!isSupabaseConfigured) return;
    setLoading(true);
    try {
      const summary = await fetchTodayRunningSummary(selectedDate);
      setFloorRows(summary);
      const memberEntries = await Promise.all(
        summary.map(async (row) => {
          try {
            const members = await fetchFloorRunningMembers(row.room_number, selectedDate);
            return [row.room_number, members] as const;
          } catch {
            return [row.room_number, [] as FloorRunningMemberRow[]] as const;
          }
        })
      );
      setFloorMembers(Object.fromEntries(memberEntries));
      setCustomEditedText(null);
    } catch {
      // Keep previous report if transient error occurs
    } finally {
      setLoading(false);
    }
  }, [selectedDate]);

  useEffect(() => {
    void loadFloorReport();
  }, [loadFloorReport, refreshSignal]);

  const handlePhoneChange = (value: string) => {
    setPhone(value);
    try {
      localStorage.setItem('messmeal_dispatch_phone', value);
    } catch {
      // Ignore storage error
    }
  };

  const generatedMessage = useMemo(() => {
    const dayTag = targetDay === 'today' ? 'Today' : 'Tomorrow';
    const totalLunch = floorRows.reduce((sum, r) => sum + Number(r.lunch_on_count), 0);
    const totalDinner = floorRows.reduce((sum, r) => sum + Number(r.dinner_on_count), 0);
    const grandTotal = totalLunch + totalDinner;

    const lines: string[] = [
      `MessMeal Report — ${selectedDate} (${dayTag})`,
      `Time: ${formattedTime} BD`,
      '',
      'Floor-Wise Meal Count:',
    ];

    if (floorRows.length === 0) {
      lines.push('• No floor meal data loaded yet.');
    } else {
      for (const r of floorRows) {
        const lCount = Number(r.lunch_on_count);
        const dCount = Number(r.dinner_on_count);
        const tCount = lCount + dCount;
        lines.push(`• ${r.room_number}: Lunch ${lCount} | Dinner ${dCount} (Total: ${tCount})`);
        if (includeNames) {
          const members = floorMembers[r.room_number] ?? [];
          const lunchNames = members
            .filter((m) => m.lunch_status === 'ON')
            .map((m) => m.full_name);
          const dinnerNames = members
            .filter((m) => m.dinner_status === 'ON')
            .map((m) => m.full_name);
          if (lunchNames.length > 0) {
            lines.push(`  - Lunch ON: ${lunchNames.join(', ')}`);
          }
          if (dinnerNames.length > 0) {
            lines.push(`  - Dinner ON: ${dinnerNames.join(', ')}`);
          }
        }
      }
    }

    lines.push('');
    lines.push(`Grand Total: Lunch ${totalLunch} | Dinner ${totalDinner} (Total: ${grandTotal} Meals)`);
    return lines.join('\n');
  }, [floorRows, floorMembers, includeNames, selectedDate, targetDay, formattedTime]);

  const messageText = customEditedText ?? generatedMessage;

  const waHref = useMemo(() => {
    const waPhone = normalizeWhatsAppPhone(phone);
    const encoded = encodeURIComponent(messageText);
    return waPhone ? `https://wa.me/${waPhone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
  }, [phone, messageText]);

  const smsHref = useMemo(() => {
    const cleanPhone = phone.replace(/[^\d+]/g, '');
    const encoded = encodeURIComponent(messageText);
    return cleanPhone ? `sms:${cleanPhone}?body=${encoded}` : `sms:?body=${encoded}`;
  }, [phone, messageText]);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(messageText);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="space-y-4 rounded-xl border border-emerald-200/80 bg-emerald-50/35 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <MessageSquare className="h-4 w-4 text-emerald-600" />
            Floor-Wise Meal Report (WhatsApp / SMS)
          </h4>
          <p className="text-xs text-slate-600">
            See how many meals each floor will eat and send directly to the cook/manager via WhatsApp or SMS.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setTargetDay('today');
                setCustomEditedText(null);
              }}
              className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                targetDay === 'today'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Today ({todayDate})
            </button>
            <button
              type="button"
              onClick={() => {
                setTargetDay('tomorrow');
                setCustomEditedText(null);
              }}
              className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                targetDay === 'tomorrow'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Tomorrow ({tomorrowDate})
            </button>
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={() => void loadFloorReport()}
            className="h-8 gap-1.5 bg-white text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh Counts
          </Button>
        </div>
      </div>

      {/* Floor Summary Pills */}
      {floorRows.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {floorRows.map((row) => (
            <div
              key={row.room_number}
              className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-xs"
            >
              <span className="font-semibold text-slate-900">{row.room_number}</span>
              <div className="flex items-center gap-1.5">
                <Badge variant="success" className="text-[10px]">
                  L: {row.lunch_on_count}
                </Badge>
                <Badge variant="secondary" className="text-[10px]">
                  D: {row.dinner_on_count}
                </Badge>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Recipient + Include Names Options */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="dispatch-phone" className="text-xs">
            Cook / Recipient Phone (optional for WhatsApp/SMS)
          </Label>
          <Input
            id="dispatch-phone"
            type="tel"
            value={phone}
            onChange={(e) => handlePhoneChange(e.target.value)}
            placeholder="e.g. 017XXXXXXXX (leave blank to pick chat)"
            className="bg-white"
          />
        </div>
        <div className="flex items-end pb-2">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
            <input
              type="checkbox"
              checked={includeNames}
              onChange={(e) => {
                setIncludeNames(e.target.checked);
                setCustomEditedText(null);
              }}
              className="h-4 w-4 rounded border-input text-emerald-600"
            />
            Include member names per floor
          </label>
        </div>
      </div>

      {/* Editable Message Preview */}
      <div className="space-y-1">
        <Label htmlFor="dispatch-msg" className="text-xs">
          Message Preview
        </Label>
        <textarea
          id="dispatch-msg"
          rows={6}
          value={messageText}
          onChange={(e) => setCustomEditedText(e.target.value)}
          className="w-full rounded-xl border border-slate-200 bg-white p-3 font-mono text-xs text-slate-800 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
        />
      </div>

      {/* Action Buttons: WhatsApp, SMS, Copy */}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          asChild
          className="gap-1.5 bg-emerald-600 text-white hover:bg-emerald-700"
        >
          <a href={waHref} target="_blank" rel="noopener noreferrer">
            <Send className="h-3.5 w-3.5" />
            Send WhatsApp
          </a>
        </Button>
        <Button
          type="button"
          size="sm"
          asChild
          className="gap-1.5 bg-blue-600 text-white hover:bg-blue-700"
        >
          <a href={smsHref}>
            <Smartphone className="h-3.5 w-3.5" />
            Send SMS
          </a>
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={handleCopy}
          className="gap-1.5 bg-white"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-600" />
              Copied!
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              Copy Message
            </>
          )}
        </Button>
      </div>
    </div>
  );
};
